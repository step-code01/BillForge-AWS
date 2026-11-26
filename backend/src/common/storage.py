"""Storage abstraction supporting both AWS (S3/SQS/DynamoDB) and Local Dev mode."""

from __future__ import annotations

import json
import os
import threading
import urllib.parse
from decimal import Decimal
from pathlib import Path
from typing import Any, Callable, Optional

from common.config import Settings


def _strip_ddb_keys(item: dict[str, Any]) -> dict[str, Any]:
    """Remove internal DynamoDB primary/GSI keys before returning API payloads."""
    return {
        k: v
        for k, v in item.items()
        if k not in ("PK", "SK", "GSI1PK", "GSI1SK", "entity_type")
    }


def _normalize_numbers(obj: Any) -> Any:
    """Convert DynamoDB Decimal values into int/float for JSON serialization."""
    if isinstance(obj, Decimal):
        return int(obj) if obj == obj.to_integral_value() else float(obj)
    if isinstance(obj, list):
        return [_normalize_numbers(i) for i in obj]
    if isinstance(obj, dict):
        return {k: _normalize_numbers(v) for k, v in obj.items()}
    return obj


class StorageBackend:
    """Abstract storage interface implemented by AwsStorageBackend and LocalStorageBackend."""

    def generate_presigned_put_url(
        self, key: str, content_type: str = "text/csv", batch_id: str = ""
    ) -> str:
        raise NotImplementedError

    def generate_presigned_get_url(
        self,
        key: str,
        filename: str,
        content_type: str = "application/pdf",
        inline: bool = False,
    ) -> str:
        raise NotImplementedError

    def get_object_bytes(self, key: str) -> bytes:
        raise NotImplementedError

    def put_object_bytes(
        self, key: str, data: bytes, content_type: str = "application/pdf"
    ) -> None:
        raise NotImplementedError

    def enqueue_invoice_jobs(self, jobs: list[dict[str, Any]]) -> None:
        raise NotImplementedError

    def create_batch(self, batch: dict[str, Any]) -> None:
        raise NotImplementedError

    def put_invoice(self, invoice: dict[str, Any]) -> None:
        raise NotImplementedError

    def get_batch(self, batch_id: str) -> Optional[dict[str, Any]]:
        raise NotImplementedError

    def list_batches(self, limit: int = 25) -> list[dict[str, Any]]:
        raise NotImplementedError

    def list_batch_invoices(self, batch_id: str) -> list[dict[str, Any]]:
        raise NotImplementedError

    def get_invoice(self, invoice_id: str) -> Optional[dict[str, Any]]:
        raise NotImplementedError

    def mark_invoice_completed(
        self,
        batch_id: str,
        invoice_id: str,
        s3_key: str,
        pdf_sha256: str,
        render_ms: int,
        generated_at: str,
    ) -> tuple[bool, dict[str, Any]]:
        raise NotImplementedError

    def mark_invoice_failed(
        self, batch_id: str, invoice_id: str, error_message: str
    ) -> None:
        raise NotImplementedError

    def update_invoice_email_status(self, invoice_id: str, email_status: str) -> None:
        raise NotImplementedError

    def save_email_log(self, batch_id: str, entry: dict[str, Any]) -> None:
        raise NotImplementedError

    def list_batch_email_logs(self, batch_id: str) -> list[dict[str, Any]]:
        raise NotImplementedError

    def revoke_invoice(
        self, invoice_id: str, reason: str, revoked_at: str
    ) -> Optional[dict[str, Any]]:
        raise NotImplementedError


class AwsStorageBackend(StorageBackend):
    """Production AWS adapter using boto3 for S3, SQS, and DynamoDB."""

    def __init__(self, settings: Settings) -> None:
        import boto3
        from botocore.config import Config

        region = (
            os.environ.get("AWS_REGION")
            or os.environ.get("AWS_DEFAULT_REGION")
            or "us-east-1"
        )
        self.settings = settings
        self.s3 = boto3.client(
            "s3",
            region_name=region,
            endpoint_url=f"https://s3.{region}.amazonaws.com",
            config=Config(signature_version="s3v4", s3={"addressing_style": "virtual"}),
        )
        self.sqs = boto3.client("sqs", region_name=region)
        self.ddb_resource = boto3.resource("dynamodb", region_name=region)
        self.table = self.ddb_resource.Table(settings.ddb_table)

    def generate_presigned_put_url(
        self, key: str, content_type: str = "text/csv", batch_id: str = ""
    ) -> str:
        return self.s3.generate_presigned_url(
            ClientMethod="put_object",
            Params={
                "Bucket": self.settings.s3_bucket,
                "Key": key,
                "ContentType": content_type,
            },
            ExpiresIn=self.settings.presigned_expiry_seconds,
        )

    def generate_presigned_get_url(
        self,
        key: str,
        filename: str,
        content_type: str = "application/pdf",
        inline: bool = False,
    ) -> str:
        safe_name = filename.replace('"', "")
        disposition = "inline" if inline else "attachment"
        return self.s3.generate_presigned_url(
            ClientMethod="get_object",
            Params={
                "Bucket": self.settings.s3_bucket,
                "Key": key,
                "ResponseContentDisposition": f'{disposition}; filename="{safe_name}"',
                "ResponseContentType": content_type,
            },
            ExpiresIn=self.settings.presigned_expiry_seconds,
        )

    def get_object_bytes(self, key: str) -> bytes:
        resp = self.s3.get_object(Bucket=self.settings.s3_bucket, Key=key)
        return resp["Body"].read()

    def put_object_bytes(
        self, key: str, data: bytes, content_type: str = "application/pdf"
    ) -> None:
        self.s3.put_object(
            Bucket=self.settings.s3_bucket,
            Key=key,
            Body=data,
            ContentType=content_type,
            ServerSideEncryption="AES256",
        )

    def enqueue_invoice_jobs(self, jobs: list[dict[str, Any]]) -> None:
        for i in range(0, len(jobs), 10):
            chunk = jobs[i : i + 10]
            entries = [
                {
                    "Id": f"msg-{idx}",
                    "MessageBody": json.dumps(job),
                }
                for idx, job in enumerate(chunk)
            ]
            resp = self.sqs.send_message_batch(
                QueueUrl=self.settings.sqs_queue_url, Entries=entries
            )
            failed = resp.get("Failed", [])
            if failed:
                raise RuntimeError(f"SQS send_message_batch partial failure: {failed}")

    def create_batch(self, batch: dict[str, Any]) -> None:
        item = {
            **batch,
            "PK": f"BATCH#{batch['batch_id']}",
            "SK": "METADATA",
            "GSI1PK": "BATCHES",
            "GSI1SK": f"{batch['created_at']}#{batch['batch_id']}",
            "entity_type": "BATCH",
        }
        self.table.put_item(Item=item)

    def put_invoice(self, invoice: dict[str, Any]) -> None:
        item = {
            **invoice,
            "PK": f"INV#{invoice['invoice_id']}",
            "SK": "METADATA",
            "GSI1PK": f"BATCH#{invoice['batch_id']}",
            "GSI1SK": f"INV#{invoice['invoice_id']}",
            "entity_type": "INVOICE",
        }
        self.table.put_item(Item=item)

    def get_batch(self, batch_id: str) -> Optional[dict[str, Any]]:
        resp = self.table.get_item(Key={"PK": f"BATCH#{batch_id}", "SK": "METADATA"})
        item = resp.get("Item")
        return _normalize_numbers(_strip_ddb_keys(item)) if item else None

    def list_batches(self, limit: int = 25) -> list[dict[str, Any]]:
        from boto3.dynamodb.conditions import Key

        resp = self.table.query(
            IndexName="GSI1",
            KeyConditionExpression=Key("GSI1PK").eq("BATCHES"),
            ScanIndexForward=False,
            Limit=limit,
        )
        return [_normalize_numbers(_strip_ddb_keys(i)) for i in resp.get("Items", [])]

    def list_batch_invoices(self, batch_id: str) -> list[dict[str, Any]]:
        from boto3.dynamodb.conditions import Key

        items: list[dict[str, Any]] = []
        last_key = None
        while True:
            kwargs: dict[str, Any] = {
                "IndexName": "GSI1",
                "KeyConditionExpression": Key("GSI1PK").eq(f"BATCH#{batch_id}"),
            }
            if last_key:
                kwargs["ExclusiveStartKey"] = last_key
            resp = self.table.query(**kwargs)
            items.extend(
                _normalize_numbers(_strip_ddb_keys(i)) for i in resp.get("Items", [])
            )
            last_key = resp.get("LastEvaluatedKey")
            if not last_key:
                break
        items.sort(key=lambda inv: inv.get("invoice_number", ""))
        return items

    def get_invoice(self, invoice_id: str) -> Optional[dict[str, Any]]:
        resp = self.table.get_item(Key={"PK": f"INV#{invoice_id}", "SK": "METADATA"})
        item = resp.get("Item")
        return _normalize_numbers(_strip_ddb_keys(item)) if item else None

    def _finalize_batch_status_if_done(
        self, batch_id: str, attrs: dict[str, Any]
    ) -> tuple[bool, dict[str, Any]]:
        total = int(attrs.get("total_count", 0))
        completed = int(attrs.get("completed_count", 0))
        failed = int(attrs.get("failed_count", 0))
        normalized = _normalize_numbers(_strip_ddb_keys(attrs))
        if total > 0 and (completed + failed) >= total:
            final_status = "COMPLETED_WITH_ERRORS" if failed > 0 else "COMPLETED"
            self.table.update_item(
                Key={"PK": f"BATCH#{batch_id}", "SK": "METADATA"},
                UpdateExpression="SET #st = :st",
                ExpressionAttributeNames={"#st": "status"},
                ExpressionAttributeValues={":st": final_status},
            )
            normalized["status"] = final_status
            return (completed + failed == total), normalized
        return False, normalized

    def mark_invoice_completed(
        self,
        batch_id: str,
        invoice_id: str,
        s3_key: str,
        pdf_sha256: str,
        render_ms: int,
        generated_at: str,
    ) -> tuple[bool, dict[str, Any]]:
        self.table.update_item(
            Key={"PK": f"INV#{invoice_id}", "SK": "METADATA"},
            UpdateExpression=(
                "SET #st = :st, s3_key = :sk, pdf_sha256 = :sha, "
                "render_ms = :rms, generated_at = :ga, error_message = :em"
            ),
            ExpressionAttributeNames={"#st": "status"},
            ExpressionAttributeValues={
                ":st": "COMPLETED",
                ":sk": s3_key,
                ":sha": pdf_sha256,
                ":rms": render_ms,
                ":ga": generated_at,
                ":em": "",
            },
        )
        batch_resp = self.table.update_item(
            Key={"PK": f"BATCH#{batch_id}", "SK": "METADATA"},
            UpdateExpression="ADD completed_count :one, total_render_ms :rms",
            ExpressionAttributeValues={":one": 1, ":rms": render_ms},
            ReturnValues="ALL_NEW",
        )
        return self._finalize_batch_status_if_done(
            batch_id, batch_resp.get("Attributes", {})
        )

    def mark_invoice_failed(
        self, batch_id: str, invoice_id: str, error_message: str
    ) -> None:
        self.table.update_item(
            Key={"PK": f"INV#{invoice_id}", "SK": "METADATA"},
            UpdateExpression="SET #st = :st, error_message = :em",
            ExpressionAttributeNames={"#st": "status"},
            ExpressionAttributeValues={
                ":st": "FAILED",
                ":em": error_message[:500],
            },
        )
        batch_resp = self.table.update_item(
            Key={"PK": f"BATCH#{batch_id}", "SK": "METADATA"},
            UpdateExpression="ADD failed_count :one",
            ExpressionAttributeValues={":one": 1},
            ReturnValues="ALL_NEW",
        )
        self._finalize_batch_status_if_done(batch_id, batch_resp.get("Attributes", {}))

    def update_invoice_email_status(self, invoice_id: str, email_status: str) -> None:
        self.table.update_item(
            Key={"PK": f"INV#{invoice_id}", "SK": "METADATA"},
            UpdateExpression="SET email_status = :es",
            ExpressionAttributeValues={":es": email_status},
        )

    def save_email_log(self, batch_id: str, entry: dict[str, Any]) -> None:
        item = {
            **entry,
            "PK": f"BATCH#{batch_id}",
            "SK": f"EMAIL#{entry['sent_at']}#{entry['log_id']}",
            "entity_type": "EMAIL_LOG",
        }
        self.table.put_item(Item=item)

    def list_batch_email_logs(self, batch_id: str) -> list[dict[str, Any]]:
        from boto3.dynamodb.conditions import Key

        resp = self.table.query(
            KeyConditionExpression=Key("PK").eq(f"BATCH#{batch_id}")
            & Key("SK").begins_with("EMAIL#"),
            ScanIndexForward=False,
        )
        return [_normalize_numbers(_strip_ddb_keys(i)) for i in resp.get("Items", [])]

    def revoke_invoice(
        self, invoice_id: str, reason: str, revoked_at: str
    ) -> Optional[dict[str, Any]]:
        resp = self.table.update_item(
            Key={"PK": f"INV#{invoice_id}", "SK": "METADATA"},
            UpdateExpression="SET #st = :st, revoked_at = :ra, revoke_reason = :rr",
            ExpressionAttributeNames={"#st": "status"},
            ExpressionAttributeValues={
                ":st": "REVOKED",
                ":ra": revoked_at,
                ":rr": reason[:300],
            },
            ReturnValues="ALL_NEW",
        )
        attrs = resp.get("Attributes")
        return _normalize_numbers(_strip_ddb_keys(attrs)) if attrs else None


class LocalStorageBackend(StorageBackend):
    """Thread-safe local filesystem/JSON simulator for S3, SQS, and DynamoDB."""

    _lock = threading.RLock()

    def __init__(
        self,
        settings: Settings,
        on_enqueue: Optional[Callable[[list[dict[str, Any]]], None]] = None,
    ) -> None:
        self.settings = settings
        self.on_enqueue = on_enqueue
        self.base_dir = Path(settings.local_data_dir)
        self.s3_dir = self.base_dir / "s3"
        self.ddb_path = self.base_dir / "ddb.json"
        self.s3_dir.mkdir(parents=True, exist_ok=True)
        with self._lock:
            if not self.ddb_path.exists():
                self.ddb_path.write_text(
                    json.dumps({"batches": {}, "invoices": {}, "email_logs": {}}),
                    encoding="utf-8",
                )

    def _read_db(self) -> dict[str, dict[str, Any]]:
        if not self.ddb_path.exists():
            return {"batches": {}, "invoices": {}, "email_logs": {}}
        data = json.loads(self.ddb_path.read_text(encoding="utf-8"))
        data.setdefault("email_logs", {})
        return data

    def _write_db(self, data: dict[str, dict[str, Any]]) -> None:
        tmp = self.ddb_path.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, indent=2), encoding="utf-8")
        tmp.replace(self.ddb_path)

    def _resolve_s3_path(self, key: str) -> Path:
        clean_key = key.lstrip("/")
        target = (self.s3_dir / clean_key).resolve()
        if not str(target).startswith(str(self.s3_dir.resolve())):
            raise ValueError(f"Invalid S3 key path: {key}")
        return target

    def generate_presigned_put_url(
        self, key: str, content_type: str = "text/csv", batch_id: str = ""
    ) -> str:
        encoded_key = urllib.parse.quote(key.lstrip("/"), safe="/")
        qs = urllib.parse.urlencode({"op": "put", "batch_id": batch_id})
        return f"{self.settings.local_api_base_url}/_local_s3/{encoded_key}?{qs}"

    def generate_presigned_get_url(
        self,
        key: str,
        filename: str,
        content_type: str = "application/pdf",
        inline: bool = False,
    ) -> str:
        encoded_key = urllib.parse.quote(key.lstrip("/"), safe="/")
        params: dict[str, str] = {
            "op": "get",
            "filename": filename,
            "content_type": content_type,
        }
        if inline:
            params["inline"] = "1"
        qs = urllib.parse.urlencode(params)
        return f"{self.settings.local_api_base_url}/_local_s3/{encoded_key}?{qs}"

    def get_object_bytes(self, key: str) -> bytes:
        path = self._resolve_s3_path(key)
        if not path.exists():
            raise FileNotFoundError(f"S3 object not found: {key}")
        return path.read_bytes()

    def put_object_bytes(
        self, key: str, data: bytes, content_type: str = "application/pdf"
    ) -> None:
        path = self._resolve_s3_path(key)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)

    def enqueue_invoice_jobs(self, jobs: list[dict[str, Any]]) -> None:
        if self.on_enqueue is not None:
            self.on_enqueue(jobs)

    def create_batch(self, batch: dict[str, Any]) -> None:
        with self._lock:
            db = self._read_db()
            db["batches"][batch["batch_id"]] = dict(batch)
            self._write_db(db)

    def put_invoice(self, invoice: dict[str, Any]) -> None:
        with self._lock:
            db = self._read_db()
            db["invoices"][invoice["invoice_id"]] = dict(invoice)
            self._write_db(db)

    def get_batch(self, batch_id: str) -> Optional[dict[str, Any]]:
        with self._lock:
            db = self._read_db()
            batch = db["batches"].get(batch_id)
            return dict(batch) if batch else None

    def list_batches(self, limit: int = 25) -> list[dict[str, Any]]:
        with self._lock:
            db = self._read_db()
            batches = list(db["batches"].values())
            batches.sort(key=lambda b: b.get("created_at", ""), reverse=True)
            return batches[:limit]

    def list_batch_invoices(self, batch_id: str) -> list[dict[str, Any]]:
        with self._lock:
            db = self._read_db()
            invs = [
                dict(v)
                for v in db["invoices"].values()
                if v.get("batch_id") == batch_id
            ]
            invs.sort(key=lambda inv: inv.get("invoice_number", ""))
            return invs

    def get_invoice(self, invoice_id: str) -> Optional[dict[str, Any]]:
        with self._lock:
            db = self._read_db()
            inv = db["invoices"].get(invoice_id)
            return dict(inv) if inv else None

    def mark_invoice_completed(
        self,
        batch_id: str,
        invoice_id: str,
        s3_key: str,
        pdf_sha256: str,
        render_ms: int,
        generated_at: str,
    ) -> tuple[bool, dict[str, Any]]:
        with self._lock:
            db = self._read_db()
            inv = db["invoices"].get(invoice_id)
            if inv:
                inv["status"] = "COMPLETED"
                inv["s3_key"] = s3_key
                inv["pdf_sha256"] = pdf_sha256
                inv["render_ms"] = render_ms
                inv["generated_at"] = generated_at
                inv["error_message"] = ""
            batch = db["batches"].get(batch_id)
            just_completed = False
            if batch:
                batch["completed_count"] = int(batch.get("completed_count", 0)) + 1
                batch["total_render_ms"] = int(batch.get("total_render_ms", 0)) + render_ms
                total = int(batch.get("total_count", 0))
                done = batch["completed_count"] + int(batch.get("failed_count", 0))
                if total > 0 and done >= total:
                    batch["status"] = (
                        "COMPLETED_WITH_ERRORS"
                        if int(batch.get("failed_count", 0)) > 0
                        else "COMPLETED"
                    )
                    just_completed = done == total
            self._write_db(db)
            return just_completed, dict(batch) if batch else {}

    def mark_invoice_failed(
        self, batch_id: str, invoice_id: str, error_message: str
    ) -> None:
        with self._lock:
            db = self._read_db()
            inv = db["invoices"].get(invoice_id)
            if inv:
                inv["status"] = "FAILED"
                inv["error_message"] = error_message[:500]
            batch = db["batches"].get(batch_id)
            if batch:
                batch["failed_count"] = int(batch.get("failed_count", 0)) + 1
                total = int(batch.get("total_count", 0))
                done = int(batch.get("completed_count", 0)) + batch["failed_count"]
                if total > 0 and done >= total:
                    batch["status"] = "COMPLETED_WITH_ERRORS"
            self._write_db(db)

    def update_invoice_email_status(self, invoice_id: str, email_status: str) -> None:
        with self._lock:
            db = self._read_db()
            inv = db["invoices"].get(invoice_id)
            if inv:
                inv["email_status"] = email_status
                self._write_db(db)

    def save_email_log(self, batch_id: str, entry: dict[str, Any]) -> None:
        with self._lock:
            db = self._read_db()
            logs = db["email_logs"].setdefault(batch_id, [])
            logs.insert(0, dict(entry))
            self._write_db(db)

    def list_batch_email_logs(self, batch_id: str) -> list[dict[str, Any]]:
        with self._lock:
            db = self._read_db()
            return [dict(item) for item in db["email_logs"].get(batch_id, [])]

    def revoke_invoice(
        self, invoice_id: str, reason: str, revoked_at: str
    ) -> Optional[dict[str, Any]]:
        with self._lock:
            db = self._read_db()
            inv = db["invoices"].get(invoice_id)
            if not inv:
                return None
            inv["status"] = "REVOKED"
            inv["revoked_at"] = revoked_at
            inv["revoke_reason"] = reason[:300]
            self._write_db(db)
            return dict(inv)


_LOCAL_ENQUEUE_HOOK: Optional[Callable[[list[dict[str, Any]]], None]] = None


def set_local_enqueue_hook(hook: Optional[Callable[[list[dict[str, Any]]], None]]) -> None:
    global _LOCAL_ENQUEUE_HOOK
    _LOCAL_ENQUEUE_HOOK = hook


def get_storage(settings: Optional[Settings] = None) -> StorageBackend:
    cfg = settings or Settings.from_env()
    if cfg.mode == "aws":
        return AwsStorageBackend(cfg)
    return LocalStorageBackend(cfg, on_enqueue=_LOCAL_ENQUEUE_HOOK)
