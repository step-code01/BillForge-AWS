"""Batch ingestion Lambda handler triggered by S3 ObjectCreated events."""

from __future__ import annotations

import urllib.parse
from decimal import Decimal
from typing import Any, Optional

from common.config import Settings, resolve_signing_secret
from common.metrics import emit_emf_metric, log_json
from common.models import parse_csv_rows, utc_now_iso
from common.storage import StorageBackend, get_storage


def _extract_batch_id_and_filename(key: str) -> tuple[str, str]:
    clean = key.lstrip("/")
    parts = clean.split("/")
    # Expected: uploads/<batch_id>/<filename>.csv
    if len(parts) >= 3 and parts[0] == "uploads":
        return parts[1], parts[-1]
    return f"BATCH-{clean.replace('/', '-')[:12].upper()}", parts[-1]


def process_s3_csv(
    bucket: str,
    key: str,
    storage: StorageBackend,
    settings: Settings,
) -> dict[str, Any]:
    """Read CSV from S3, validate rows, persist DynamoDB records, and fan out to SQS."""
    batch_id, filename = _extract_batch_id_and_filename(key)
    existing = storage.get_batch(batch_id) or {}
    auto_email = bool(existing.get("auto_email", False))
    mailing_list = list(existing.get("mailing_list") or [])
    created_at = existing.get("created_at") or utc_now_iso()

    raw_bytes = storage.get_object_bytes(key)
    csv_text = raw_bytes.decode("utf-8-sig", errors="replace")

    signing_secret = resolve_signing_secret(settings)
    invoices, row_errors = parse_csv_rows(csv_text, batch_id, signing_secret)
    total_billed = sum((Decimal(inv["total_amount"]) for inv in invoices), Decimal("0.00"))

    if not invoices:
        batch_record = {
            "batch_id": batch_id,
            "filename": filename,
            "s3_key": key,
            "status": "FAILED",
            "total_count": 0,
            "completed_count": 0,
            "failed_count": len(row_errors),
            "error_count": len(row_errors),
            "total_billed": "0.00",
            "total_render_ms": 0,
            "auto_email": auto_email,
            "mailing_list": mailing_list,
            "errors": row_errors[:25],
            "created_at": created_at,
        }
        storage.create_batch(batch_record)
        log_json(
            "ERROR",
            "batch_ingest_failed_no_valid_rows",
            batch_id=batch_id,
            s3_key=key,
            error_count=len(row_errors),
        )
        return batch_record

    batch_record = {
        "batch_id": batch_id,
        "filename": filename,
        "s3_key": key,
        "status": "PROCESSING",
        "total_count": len(invoices),
        "completed_count": 0,
        "failed_count": 0,
        "error_count": len(row_errors),
        "total_billed": f"{total_billed:.2f}",
        "total_render_ms": 0,
        "auto_email": auto_email,
        "mailing_list": mailing_list,
        "errors": row_errors[:25],
        "created_at": created_at,
    }
    storage.create_batch(batch_record)

    for inv in invoices:
        storage.put_invoice(inv)

    jobs = [
        {
            "batch_id": batch_id,
            "invoice": inv,
            "auto_email": auto_email,
            "mailing_list": mailing_list,
        }
        for inv in invoices
    ]
    storage.enqueue_invoice_jobs(jobs)

    log_json(
        "INFO",
        "batch_ingested",
        batch_id=batch_id,
        bucket=bucket,
        s3_key=key,
        queued_count=len(invoices),
        row_errors=len(row_errors),
        auto_email=auto_email,
    )
    emit_emf_metric(
        metrics={"BatchRowCount": (float(len(invoices)), "Count")},
        dimensions={"Service": "BatchIngest"},
    )
    return batch_record


def lambda_handler(event: dict[str, Any], context: Optional[Any] = None) -> dict[str, Any]:
    """AWS Lambda entry point for S3 ObjectCreated notifications."""
    settings = Settings.from_env()
    storage = get_storage(settings)
    processed: list[str] = []

    for record in event.get("Records", []):
        s3_info = record.get("s3", {})
        bucket = s3_info.get("bucket", {}).get("name", settings.s3_bucket)
        raw_key = s3_info.get("object", {}).get("key", "")
        key = urllib.parse.unquote_plus(raw_key)
        if not key:
            continue
        batch = process_s3_csv(bucket=bucket, key=key, storage=storage, settings=settings)
        processed.append(batch["batch_id"])

    return {"processed_batches": processed}
