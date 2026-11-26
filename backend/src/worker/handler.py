"""SQS background worker Lambda handler for parallel PDF, QR, and SES dispatch."""

from __future__ import annotations

import json
import time
import urllib.parse
import uuid
from typing import Any, Optional

from common.config import Settings
from common.mailer import send_batch_digest_email, send_invoice_email
from common.metrics import emit_emf_metric, log_json
from common.models import utc_now_iso
from common.security import compute_sha256_hex
from common.storage import StorageBackend, get_storage
from worker.pdf_generator import generate_invoice_pdf


def process_invoice_job(
    job: dict[str, Any],
    storage: StorageBackend,
    settings: Settings,
) -> dict[str, Any]:
    """Generate a PDF invoice with QR code, upload to S3, update DDB, and dispatch email."""
    start = time.perf_counter()
    batch_id = job["batch_id"]
    invoice = job["invoice"]
    invoice_id = invoice["invoice_id"]

    sig_q = urllib.parse.quote(invoice["verification_sig"])
    verify_url = f"{settings.frontend_base_url}/verify/{invoice_id}?sig={sig_q}"

    pdf_bytes = generate_invoice_pdf(invoice, verify_url)
    pdf_sha256 = compute_sha256_hex(pdf_bytes)
    s3_key = f"invoices/{batch_id}/{invoice_id}.pdf"
    storage.put_object_bytes(s3_key, pdf_bytes, content_type="application/pdf")

    render_ms = max(1, int((time.perf_counter() - start) * 1000))
    generated_at = utc_now_iso()
    just_completed, updated_batch = storage.mark_invoice_completed(
        batch_id=batch_id,
        invoice_id=invoice_id,
        s3_key=s3_key,
        pdf_sha256=pdf_sha256,
        render_ms=render_ms,
        generated_at=generated_at,
    )

    if job.get("auto_email"):
        try:
            mail_entry = send_invoice_email(
                invoice={**invoice, "pdf_sha256": pdf_sha256},
                pdf_bytes=pdf_bytes,
                verify_url=verify_url,
                settings=settings,
                storage=storage,
            )
            storage.update_invoice_email_status(invoice_id, mail_entry["status"])
        except Exception as mail_exc:
            log_json(
                "ERROR",
                "invoice_email_failed",
                batch_id=batch_id,
                invoice_id=invoice_id,
                error=str(mail_exc),
            )
            storage.update_invoice_email_status(invoice_id, "FAILED")
            storage.save_email_log(
                batch_id,
                {
                    "log_id": f"MAIL-{uuid.uuid4().hex[:8].upper()}",
                    "batch_id": batch_id,
                    "invoice_id": invoice_id,
                    "recipient": str(invoice.get("buyer_email") or ""),
                    "kind": "INVOICE_PDF",
                    "subject": f"Tax Invoice {invoice['invoice_number']}",
                    "status": "FAILED",
                    "detail": str(mail_exc)[:300],
                    "sent_at": utc_now_iso(),
                },
            )

        mailing_list = job.get("mailing_list") or []
        if just_completed and mailing_list:
            try:
                send_batch_digest_email(
                    batch=updated_batch,
                    mailing_list=mailing_list,
                    settings=settings,
                    storage=storage,
                )
            except Exception as digest_exc:
                log_json(
                    "ERROR",
                    "batch_digest_email_failed",
                    batch_id=batch_id,
                    error=str(digest_exc),
                )

    log_json(
        "INFO",
        "invoice_generated",
        batch_id=batch_id,
        invoice_id=invoice_id,
        s3_key=s3_key,
        render_ms=render_ms,
        pdf_sha256=pdf_sha256[:16],
    )
    emit_emf_metric(
        metrics={
            "InvoiceRenderDurationMs": (float(render_ms), "Milliseconds"),
            "InvoicesGenerated": (1.0, "Count"),
        },
        dimensions={"Service": "PdfWorker"},
    )
    return {
        "invoice_id": invoice_id,
        "s3_key": s3_key,
        "pdf_sha256": pdf_sha256,
        "render_ms": render_ms,
    }


def lambda_handler(event: dict[str, Any], context: Optional[Any] = None) -> dict[str, Any]:
    """AWS Lambda SQS Event Source Mapping entry point with partial batch failure reporting."""
    settings = Settings.from_env()
    storage = get_storage(settings)
    batch_item_failures: list[dict[str, str]] = []

    for record in event.get("Records", []):
        msg_id = record.get("messageId", "unknown")
        job: Optional[dict[str, Any]] = None
        try:
            job = json.loads(record["body"])
            process_invoice_job(job=job, storage=storage, settings=settings)
        except Exception as exc:
            log_json(
                "ERROR",
                "invoice_worker_failed",
                message_id=msg_id,
                error=str(exc),
            )
            emit_emf_metric(
                metrics={"InvoicesFailed": (1.0, "Count")},
                dimensions={"Service": "PdfWorker"},
            )
            if job and "batch_id" in job and "invoice" in job:
                try:
                    storage.mark_invoice_failed(
                        batch_id=job["batch_id"],
                        invoice_id=job["invoice"]["invoice_id"],
                        error_message=str(exc),
                    )
                except Exception:
                    pass
            batch_item_failures.append({"itemIdentifier": msg_id})

    return {"batchItemFailures": batch_item_failures}
