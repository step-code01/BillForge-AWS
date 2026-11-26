"""API Gateway HTTP API v2 Lambda handler for BillForge REST endpoints."""

from __future__ import annotations

import base64
import csv
import io
import json
import re
import urllib.parse
import uuid
import zipfile
from typing import Any, Optional

from common.auth import DEMO_USERS, extract_auth_user, login_user
from common.config import Settings, resolve_signing_secret
from common.mailer import parse_mailing_list, send_batch_digest_email, send_invoice_email
from common.metrics import log_json
from common.models import utc_now_iso
from common.security import verify_signature
from common.storage import StorageBackend, get_storage


_CORS_HEADERS = {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,Authorization",
}


def _json_response(status_code: int, body: dict[str, Any]) -> dict[str, Any]:
    return {
        "statusCode": status_code,
        "headers": _CORS_HEADERS,
        "body": json.dumps(body, default=str),
    }


def _sanitize_filename(filename: str) -> str:
    base = filename.strip().split("/")[-1].split("\\")[-1]
    cleaned = re.sub(r"[^A-Za-z0-9._-]", "_", base)
    if not cleaned.lower().endswith(".csv"):
        cleaned = f"{cleaned}.csv"
    return cleaned[:80] or "batch.csv"


def _parse_json_body(event: dict[str, Any]) -> dict[str, Any]:
    raw_body = event.get("body") or ""
    if event.get("isBase64Encoded"):
        raw_body = base64.b64decode(raw_body).decode("utf-8")
    if not raw_body:
        return {}
    return json.loads(raw_body)


def _build_verify_url(cfg: Settings, inv: dict[str, Any]) -> str:
    sig_q = urllib.parse.quote(str(inv.get("verification_sig", "")))
    return f"{cfg.frontend_base_url}/verify/{inv['invoice_id']}?sig={sig_q}"


def _build_audit_manifest_csv(cfg: Settings, invoices: list[dict[str, Any]]) -> bytes:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "invoice_id",
            "invoice_number",
            "issue_date",
            "seller_name",
            "buyer_name",
            "buyer_email",
            "tax_type",
            "subtotal",
            "tax_amount",
            "total_amount",
            "pdf_sha256",
            "verify_url",
        ]
    )
    for inv in invoices:
        writer.writerow(
            [
                inv["invoice_id"],
                inv["invoice_number"],
                inv["issue_date"],
                inv["seller_name"],
                inv["buyer_name"],
                inv["buyer_email"],
                inv["tax_type"],
                inv["subtotal"],
                inv["tax_amount"],
                inv["total_amount"],
                inv.get("pdf_sha256", ""),
                _build_verify_url(cfg, inv),
            ]
        )
    return buf.getvalue().encode("utf-8")


def _public_invoice_view(inv: dict[str, Any]) -> dict[str, Any]:
    """Return safe public invoice fields without leaking full verification_sig."""
    sig = str(inv.get("verification_sig", ""))
    return {
        "invoice_id": inv["invoice_id"],
        "batch_id": inv["batch_id"],
        "invoice_number": inv["invoice_number"],
        "issue_date": inv["issue_date"],
        "due_date": inv["due_date"],
        "seller_name": inv["seller_name"],
        "seller_gstin": inv["seller_gstin"],
        "buyer_name": inv["buyer_name"],
        "buyer_gstin": inv["buyer_gstin"],
        "item_description": inv["item_description"],
        "hsn_sac": inv["hsn_sac"],
        "quantity": inv["quantity"],
        "unit_price": inv["unit_price"],
        "tax_type": inv["tax_type"],
        "gst_rate": inv["gst_rate"],
        "cgst_amount": inv["cgst_amount"],
        "sgst_amount": inv["sgst_amount"],
        "igst_amount": inv["igst_amount"],
        "subtotal": inv["subtotal"],
        "tax_amount": inv["tax_amount"],
        "total_amount": inv["total_amount"],
        "currency": inv["currency"],
        "status": inv["status"],
        "pdf_sha256": inv.get("pdf_sha256", ""),
        "generated_at": inv.get("generated_at", ""),
        "revoked_at": inv.get("revoked_at", ""),
        "revoke_reason": inv.get("revoke_reason", ""),
        "verification_sig_prefix": sig[:16],
    }


def handle_request(
    event: dict[str, Any],
    storage: Optional[StorageBackend] = None,
    settings: Optional[Settings] = None,
) -> dict[str, Any]:
    cfg = settings or Settings.from_env()
    store = storage or get_storage(cfg)

    method = (
        event.get("requestContext", {}).get("http", {}).get("method")
        or event.get("httpMethod")
        or "GET"
    ).upper()
    path = (event.get("rawPath") or event.get("path") or "/").rstrip("/") or "/"
    query = event.get("queryStringParameters") or {}

    if method == "OPTIONS":
        return {"statusCode": 204, "headers": _CORS_HEADERS, "body": ""}

    auth_provider = (
        "cognito" if (cfg.mode == "aws" and cfg.cognito_client_id) else "local"
    )

    if method == "GET" and path == "/api/health":
        return _json_response(
            200,
            {
                "status": "ok",
                "service": "BillForge",
                "mode": cfg.mode,
                "ses_configured": bool(cfg.ses_sender_email),
                "auth_provider": auth_provider,
            },
        )

    if method == "POST" and path == "/api/auth/login":
        try:
            body = _parse_json_body(event)
        except json.JSONDecodeError:
            return _json_response(400, {"error": "Invalid JSON body"})
        email = str(body.get("email") or "").strip()
        password = str(body.get("password") or "")
        try:
            result = login_user(cfg, email, password)
            return _json_response(200, result)
        except ValueError as exc:
            return _json_response(401, {"error": str(exc)})

    verify_match = re.fullmatch(r"/api/verify/([A-Za-z0-9_-]+)", path)
    if method == "GET" and verify_match:
        invoice_id = verify_match.group(1)
        provided_sig = str(query.get("sig") or "").strip()
        inv = store.get_invoice(invoice_id)
        if not inv:
            return _json_response(
                404,
                {
                    "status": "NOT_FOUND",
                    "verified": False,
                    "invoice_id": invoice_id,
                    "message": "No invoice record matches this Invoice ID in the BillForge ledger.",
                },
            )

        if not provided_sig:
            return _json_response(
                200,
                {
                    "status": "TAMPERED",
                    "verified": False,
                    "invoice_id": invoice_id,
                    "message": "Missing cryptographic signature (?sig=). Scan the QR code directly from the invoice PDF.",
                },
            )

        signing_secret = resolve_signing_secret(cfg)
        if verify_signature(inv, provided_sig, signing_secret):
            if inv.get("status") == "REVOKED":
                return _json_response(
                    200,
                    {
                        "status": "REVOKED",
                        "verified": False,
                        "invoice_id": invoice_id,
                        "message": "This invoice was revoked by the issuer and is no longer valid.",
                        "invoice": _public_invoice_view(inv),
                    },
                )
            return _json_response(
                200,
                {
                    "status": "VERIFIED",
                    "verified": True,
                    "invoice_id": invoice_id,
                    "message": "Authentic invoice verified against cryptographic HMAC signature and DynamoDB ledger.",
                    "invoice": _public_invoice_view(inv),
                },
            )

        return _json_response(
            200,
            {
                "status": "TAMPERED",
                "verified": False,
                "invoice_id": invoice_id,
                "message": "Cryptographic signature mismatch! This QR link or invoice record may have been forged or altered.",
            },
        )

    auth_user = extract_auth_user(event, cfg)
    if not auth_user:
        return _json_response(401, {"error": "Authentication required"})

    if method == "GET" and path == "/api/auth/me":
        return _json_response(
            200,
            {
                "user": auth_user.to_dict(),
                "auth_provider": auth_provider,
            },
        )

    if method == "POST" and path == "/api/batches/upload-url":
        if not auth_user.is_admin():
            return _json_response(403, {"error": "Admin role required for this action"})
        try:
            body = _parse_json_body(event)
        except json.JSONDecodeError:
            return _json_response(400, {"error": "Invalid JSON body"})

        filename = str(body.get("filename") or "").strip()
        if not filename:
            return _json_response(400, {"error": "Field 'filename' is required"})

        auto_email = bool(body.get("auto_email", False))
        mailing_list = parse_mailing_list(body.get("mailing_list"))

        safe_name = _sanitize_filename(filename)
        batch_id = f"BATCH-{uuid.uuid4().hex[:8].upper()}"
        s3_key = f"uploads/{batch_id}/{safe_name}"

        # Persist initial batch intent so S3 ingest preserves auto_email & mailing_list
        store.create_batch(
            {
                "batch_id": batch_id,
                "filename": safe_name,
                "s3_key": s3_key,
                "status": "PENDING_UPLOAD",
                "total_count": 0,
                "completed_count": 0,
                "failed_count": 0,
                "error_count": 0,
                "total_billed": "0.00",
                "total_render_ms": 0,
                "auto_email": auto_email,
                "mailing_list": mailing_list,
                "errors": [],
                "created_at": utc_now_iso(),
            }
        )

        upload_url = store.generate_presigned_put_url(
            key=s3_key, content_type="text/csv", batch_id=batch_id
        )
        log_json(
            "INFO",
            "upload_url_issued",
            batch_id=batch_id,
            s3_key=s3_key,
            auto_email=auto_email,
        )
        return _json_response(
            200,
            {
                "batch_id": batch_id,
                "filename": safe_name,
                "s3_key": s3_key,
                "upload_url": upload_url,
                "auto_email": auto_email,
                "mailing_list": mailing_list,
                "expires_in": cfg.presigned_expiry_seconds,
            },
        )

    if method == "GET" and path == "/api/batches":
        batches = store.list_batches(limit=25)
        return _json_response(200, {"batches": batches})

    batch_match = re.fullmatch(r"/api/batches/([A-Za-z0-9_-]+)", path)
    if method == "GET" and batch_match:
        batch_id = batch_match.group(1)
        batch = store.get_batch(batch_id)
        if not batch:
            return _json_response(404, {"error": f"Batch '{batch_id}' not found"})
        invoices = store.list_batch_invoices(batch_id)
        email_logs = store.list_batch_email_logs(batch_id)
        return _json_response(
            200, {"batch": batch, "invoices": invoices, "email_logs": email_logs}
        )

    zip_match = re.fullmatch(r"/api/batches/([A-Za-z0-9_-]+)/download-zip", path)
    if method == "GET" and zip_match:
        batch_id = zip_match.group(1)
        batch = store.get_batch(batch_id)
        if not batch:
            return _json_response(404, {"error": f"Batch '{batch_id}' not found"})

        invoices = [
            inv
            for inv in store.list_batch_invoices(batch_id)
            if inv.get("status") == "COMPLETED" and inv.get("s3_key")
        ]
        if not invoices:
            return _json_response(
                409,
                {"error": f"Batch '{batch_id}' has no completed PDFs available yet."},
            )

        zip_buf = io.BytesIO()
        with zipfile.ZipFile(zip_buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for inv in invoices:
                pdf_bytes = store.get_object_bytes(inv["s3_key"])
                pdf_name = f"{inv['invoice_number']}_{inv['invoice_id']}.pdf".replace(" ", "_")
                zf.writestr(pdf_name, pdf_bytes)
            zf.writestr("audit_manifest.csv", _build_audit_manifest_csv(cfg, invoices))

        zip_key = f"exports/{batch_id}/BillForge_{batch_id}.zip"
        zip_filename = f"BillForge_{batch_id}.zip"
        store.put_object_bytes(zip_key, zip_buf.getvalue(), content_type="application/zip")
        download_url = store.generate_presigned_get_url(
            zip_key, zip_filename, content_type="application/zip"
        )
        return _json_response(
            200,
            {
                "batch_id": batch_id,
                "filename": zip_filename,
                "invoice_count": len(invoices),
                "download_url": download_url,
                "expires_in": cfg.presigned_expiry_seconds,
            },
        )

    audit_match = re.fullmatch(r"/api/batches/([A-Za-z0-9_-]+)/audit-csv", path)
    if method == "GET" and audit_match:
        batch_id = audit_match.group(1)
        batch = store.get_batch(batch_id)
        if not batch:
            return _json_response(404, {"error": f"Batch '{batch_id}' not found"})

        invoices = [
            inv
            for inv in store.list_batch_invoices(batch_id)
            if inv.get("status") == "COMPLETED"
        ]
        if not invoices:
            return _json_response(
                409,
                {"error": f"Batch '{batch_id}' has no completed invoices to export yet."},
            )

        csv_bytes = _build_audit_manifest_csv(cfg, invoices)
        csv_key = f"exports/{batch_id}/BillForge_{batch_id}_audit.csv"
        csv_filename = f"BillForge_{batch_id}_audit.csv"
        store.put_object_bytes(csv_key, csv_bytes, content_type="text/csv")
        download_url = store.generate_presigned_get_url(
            csv_key, csv_filename, content_type="text/csv"
        )
        return _json_response(
            200,
            {
                "batch_id": batch_id,
                "filename": csv_filename,
                "invoice_count": len(invoices),
                "download_url": download_url,
                "expires_in": cfg.presigned_expiry_seconds,
            },
        )

    dispatch_match = re.fullmatch(r"/api/batches/([A-Za-z0-9_-]+)/dispatch-emails", path)
    if method == "POST" and dispatch_match:
        if not auth_user.is_admin():
            return _json_response(403, {"error": "Admin role required for this action"})
        batch_id = dispatch_match.group(1)
        batch = store.get_batch(batch_id)
        if not batch:
            return _json_response(404, {"error": f"Batch '{batch_id}' not found"})

        try:
            body = _parse_json_body(event)
        except json.JSONDecodeError:
            return _json_response(400, {"error": "Invalid JSON body"})

        send_to_buyers = bool(body.get("send_to_buyers", True))
        if "mailing_list" in body:
            mailing_list = parse_mailing_list(body.get("mailing_list"))
        else:
            mailing_list = parse_mailing_list(batch.get("mailing_list"))

        invoices = [
            inv
            for inv in store.list_batch_invoices(batch_id)
            if inv.get("status") == "COMPLETED" and inv.get("s3_key")
        ]
        if not invoices and not mailing_list:
            return _json_response(
                409,
                {"error": "No completed invoices or mailing list recipients to dispatch."},
            )

        dispatched_logs: list[dict[str, Any]] = []
        if send_to_buyers:
            for inv in invoices:
                try:
                    pdf_bytes = store.get_object_bytes(inv["s3_key"])
                    entry = send_invoice_email(
                        invoice=inv,
                        pdf_bytes=pdf_bytes,
                        verify_url=_build_verify_url(cfg, inv),
                        settings=cfg,
                        storage=store,
                    )
                    store.update_invoice_email_status(inv["invoice_id"], entry["status"])
                    dispatched_logs.append(entry)
                except Exception as exc:
                    store.update_invoice_email_status(inv["invoice_id"], "FAILED")
                    fail_entry = {
                        "log_id": f"MAIL-{uuid.uuid4().hex[:8].upper()}",
                        "batch_id": batch_id,
                        "invoice_id": inv["invoice_id"],
                        "recipient": str(inv.get("buyer_email") or ""),
                        "kind": "INVOICE_PDF",
                        "subject": f"Tax Invoice {inv['invoice_number']}",
                        "status": "FAILED",
                        "detail": str(exc)[:300],
                        "sent_at": utc_now_iso(),
                    }
                    store.save_email_log(batch_id, fail_entry)
                    dispatched_logs.append(fail_entry)

        if mailing_list:
            try:
                digest_logs = send_batch_digest_email(
                    batch=batch,
                    mailing_list=mailing_list,
                    settings=cfg,
                    storage=store,
                )
                dispatched_logs.extend(digest_logs)
            except Exception as exc:
                for recipient in mailing_list:
                    fail_digest = {
                        "log_id": f"DIGEST-{uuid.uuid4().hex[:8].upper()}",
                        "batch_id": batch_id,
                        "invoice_id": "",
                        "recipient": recipient,
                        "kind": "BATCH_DIGEST",
                        "subject": f"BillForge Batch Digest: {batch['filename']}",
                        "status": "FAILED",
                        "detail": str(exc)[:300],
                        "sent_at": utc_now_iso(),
                    }
                    store.save_email_log(batch_id, fail_digest)
                    dispatched_logs.append(fail_digest)

        return _json_response(
            200,
            {
                "batch_id": batch_id,
                "dispatched_count": len(dispatched_logs),
                "logs": dispatched_logs,
            },
        )

    dl_match = re.fullmatch(r"/api/invoices/([A-Za-z0-9_-]+)/download", path)
    if method == "GET" and dl_match:
        invoice_id = dl_match.group(1)
        inv = store.get_invoice(invoice_id)
        if not inv:
            return _json_response(404, {"error": f"Invoice '{invoice_id}' not found"})
        if inv.get("status") not in ("COMPLETED", "REVOKED") or not inv.get("s3_key"):
            return _json_response(
                409,
                {
                    "error": f"Invoice '{invoice_id}' PDF is not ready (status: {inv.get('status')})"
                },
            )
        inline = str(query.get("inline") or "").lower() in ("1", "true")
        filename = f"{inv['invoice_number']}_{invoice_id}.pdf".replace(" ", "_")
        download_url = store.generate_presigned_get_url(
            inv["s3_key"],
            filename,
            content_type="application/pdf",
            inline=inline,
        )
        return _json_response(
            200,
            {
                "invoice_id": invoice_id,
                "filename": filename,
                "download_url": download_url,
                "expires_in": cfg.presigned_expiry_seconds,
            },
        )

    revoke_match = re.fullmatch(r"/api/invoices/([A-Za-z0-9_-]+)/revoke", path)
    if method == "POST" and revoke_match:
        if not auth_user.is_admin():
            return _json_response(403, {"error": "Admin role required for this action"})
        invoice_id = revoke_match.group(1)
        inv = store.get_invoice(invoice_id)
        if not inv:
            return _json_response(404, {"error": f"Invoice '{invoice_id}' not found"})

        if inv.get("status") == "REVOKED":
            return _json_response(
                200,
                {
                    "invoice_id": invoice_id,
                    "status": "REVOKED",
                    "revoked_at": inv.get("revoked_at", ""),
                    "revoke_reason": inv.get("revoke_reason", ""),
                },
            )

        if inv.get("status") != "COMPLETED":
            return _json_response(
                409,
                {
                    "error": f"Only COMPLETED invoices can be revoked (current status: {inv.get('status')})"
                },
            )

        try:
            body = _parse_json_body(event)
        except json.JSONDecodeError:
            return _json_response(400, {"error": "Invalid JSON body"})

        reason = str(body.get("reason") or "Revoked by organizer").strip() or "Revoked by organizer"
        revoked_at = utc_now_iso()
        updated = store.revoke_invoice(invoice_id, reason, revoked_at) or {}
        log_json("INFO", "invoice_revoked", invoice_id=invoice_id, reason=reason)
        return _json_response(
            200,
            {
                "invoice_id": invoice_id,
                "status": "REVOKED",
                "revoked_at": updated.get("revoked_at", revoked_at),
                "revoke_reason": updated.get("revoke_reason", reason),
            },
        )

    return _json_response(404, {"error": f"Route not found: {method} {path}"})


def lambda_handler(event: dict[str, Any], context: Optional[Any] = None) -> dict[str, Any]:
    """AWS Lambda entry point for API Gateway HTTP API v2."""
    return handle_request(event)
