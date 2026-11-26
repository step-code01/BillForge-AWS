"""Automated invoice email & batch digest dispatcher via Amazon SES or Local Outbox."""

from __future__ import annotations

import html
import re
import uuid
from email.mime.application import MIMEApplication
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from pathlib import Path
from typing import Any

from common.config import Settings
from common.metrics import log_json
from common.models import utc_now_iso
from common.storage import StorageBackend


def parse_mailing_list(raw: Any) -> list[str]:
    """Normalize a list or comma/semicolon-separated string of email addresses."""
    if not raw:
        return []
    if isinstance(raw, list):
        candidates = [str(item).strip() for item in raw]
    else:
        candidates = [part.strip() for part in re.split(r"[,;\s]+", str(raw)) if part.strip()]

    seen: set[str] = set()
    valid: list[str] = []
    for email in candidates:
        if "@" not in email:
            continue
        _, domain = email.split("@", 1)
        if "." not in domain:
            continue
        lowered = email.lower()
        if lowered not in seen:
            seen.add(lowered)
            valid.append(email)
    return valid


def _write_local_eml(settings: Settings, filename: str, raw_bytes: bytes) -> None:
    outbox = Path(settings.local_data_dir) / "outbox"
    outbox.mkdir(parents=True, exist_ok=True)
    (outbox / filename).write_bytes(raw_bytes)


def send_invoice_email(
    invoice: dict[str, Any],
    pdf_bytes: bytes,
    verify_url: str,
    settings: Settings,
    storage: StorageBackend,
) -> dict[str, Any]:
    """Send an individual GST PDF invoice email to buyer_email via SES or Local Outbox."""
    recipient = str(invoice.get("buyer_email") or "").strip()
    batch_id = invoice["batch_id"]
    invoice_id = invoice["invoice_id"]
    inv_num = invoice["invoice_number"]
    log_id = f"MAIL-{uuid.uuid4().hex[:8].upper()}"
    sent_at = utc_now_iso()

    if not recipient or "@" not in recipient:
        entry = {
            "log_id": log_id,
            "batch_id": batch_id,
            "invoice_id": invoice_id,
            "recipient": recipient or "(missing)",
            "kind": "INVOICE_PDF",
            "subject": f"GST Invoice {inv_num}",
            "status": "FAILED",
            "detail": "Missing or invalid buyer_email",
            "sent_at": sent_at,
        }
        storage.save_email_log(batch_id, entry)
        return entry

    subject = f"Tax Invoice {inv_num} from {invoice['seller_name']} ({invoice_id})"
    html_body = f"""
    <html>
      <body style="font-family: Inter, -apple-system, sans-serif; color: #061b31; line-height: 1.5;">
        <h2 style="margin-bottom: 4px;">Tax Invoice {html.escape(inv_num)}</h2>
        <p style="color: #425466; margin-top: 0;">Issued by <strong>{html.escape(invoice['seller_name'])}</strong> (GSTIN: {html.escape(invoice['seller_gstin'])})</p>
        <p>Hello {html.escape(invoice['buyer_name'])},</p>
        <p>Your GST tax invoice (<strong>{html.escape(invoice_id)}</strong>) for <strong>INR {html.escape(str(invoice['total_amount']))}</strong> is attached as a PDF.</p>
        <p>
          <a href="{html.escape(verify_url)}" style="display:inline-block;padding:10px 16px;background:#533AFD;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600;">
            Verify Invoice Authenticity
          </a>
        </p>
        <p style="font-size:12px;color:#425466;">SHA-256 Digest: <code>{html.escape(invoice.get('pdf_sha256', ''))}</code></p>
      </body>
    </html>
    """.strip()

    msg = MIMEMultipart("mixed")
    msg["Subject"] = subject
    msg["From"] = settings.ses_sender_email or "billing@billforge.local"
    msg["To"] = recipient
    msg.attach(MIMEText(html_body, "html", "utf-8"))

    attachment = MIMEApplication(pdf_bytes, _subtype="pdf")
    pdf_filename = f"{inv_num}_{invoice_id}.pdf".replace(" ", "_")
    attachment.add_header("Content-Disposition", "attachment", filename=pdf_filename)
    msg.attach(attachment)

    if settings.mode == "aws" and settings.ses_sender_email:
        import boto3

        ses = boto3.client("ses")
        resp = ses.send_raw_email(
            Source=settings.ses_sender_email,
            Destinations=[recipient],
            RawMessage={"Data": msg.as_bytes()},
        )
        status = "SENT"
        detail = f"SES MessageId: {resp.get('MessageId', '')}"
    else:
        if settings.mode == "local":
            _write_local_eml(settings, f"{batch_id}_{invoice_id}_{log_id}.eml", msg.as_bytes())
        status = "SIMULATED"
        detail = (
            "Recorded in local outbox (SES_SENDER_EMAIL not configured)"
            if settings.mode == "aws"
            else "Saved to local outbox (.local_data/outbox)"
        )

    entry = {
        "log_id": log_id,
        "batch_id": batch_id,
        "invoice_id": invoice_id,
        "recipient": recipient,
        "kind": "INVOICE_PDF",
        "subject": subject,
        "status": status,
        "detail": detail,
        "sent_at": sent_at,
    }
    storage.save_email_log(batch_id, entry)
    log_json(
        "INFO",
        "invoice_email_dispatched",
        batch_id=batch_id,
        invoice_id=invoice_id,
        recipient=recipient,
        status=status,
    )
    return entry


def send_batch_digest_email(
    batch: dict[str, Any],
    mailing_list: list[str],
    settings: Settings,
    storage: StorageBackend,
) -> list[dict[str, Any]]:
    """Send a batch completion digest to configured finance/audit mailing-list recipients."""
    recipients = parse_mailing_list(mailing_list)
    if not recipients:
        return []

    batch_id = batch["batch_id"]
    portal_url = f"{settings.frontend_base_url}/batches/{batch_id}"
    subject = f"BillForge Batch Digest: {batch['filename']} ({batch_id})"
    html_body = f"""
    <html>
      <body style="font-family: Inter, -apple-system, sans-serif; color: #061b31; line-height: 1.5;">
        <h2>Batch Processing Summary &bull; {html.escape(batch_id)}</h2>
        <p>File: <code>{html.escape(batch['filename'])}</code></p>
        <ul>
          <li><strong>Status:</strong> {html.escape(str(batch.get('status', 'COMPLETED')))}</li>
          <li><strong>Completed PDFs:</strong> {batch.get('completed_count', 0)} / {batch.get('total_count', 0)}</li>
          <li><strong>Failed Jobs:</strong> {batch.get('failed_count', 0)}</li>
          <li><strong>Total Billed:</strong> INR {html.escape(str(batch.get('total_billed', '0.00')))}</li>
        </ul>
        <p>
          <a href="{html.escape(portal_url)}" style="display:inline-block;padding:10px 16px;background:#533AFD;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600;">
            Open Batch in BillForge Portal
          </a>
        </p>
      </body>
    </html>
    """.strip()

    logs: list[dict[str, Any]] = []
    for recipient in recipients:
        log_id = f"DIGEST-{uuid.uuid4().hex[:8].upper()}"
        sent_at = utc_now_iso()
        if settings.mode == "aws" and settings.ses_sender_email:
            import boto3

            ses = boto3.client("ses")
            resp = ses.send_email(
                Source=settings.ses_sender_email,
                Destination={"ToAddresses": [recipient]},
                Message={
                    "Subject": {"Data": subject, "Charset": "UTF-8"},
                    "Body": {"Html": {"Data": html_body, "Charset": "UTF-8"}},
                },
            )
            status = "SENT"
            detail = f"SES MessageId: {resp.get('MessageId', '')}"
        else:
            if settings.mode == "local":
                msg = MIMEText(html_body, "html", "utf-8")
                msg["Subject"] = subject
                msg["From"] = "billing@billforge.local"
                msg["To"] = recipient
                _write_local_eml(settings, f"{batch_id}_DIGEST_{log_id}.eml", msg.as_bytes())
            status = "SIMULATED"
            detail = (
                "Recorded in local outbox (SES_SENDER_EMAIL not configured)"
                if settings.mode == "aws"
                else "Saved to local outbox (.local_data/outbox)"
            )

        entry = {
            "log_id": log_id,
            "batch_id": batch_id,
            "invoice_id": "",
            "recipient": recipient,
            "kind": "BATCH_DIGEST",
            "subject": subject,
            "status": status,
            "detail": detail,
            "sent_at": sent_at,
        }
        storage.save_email_log(batch_id, entry)
        logs.append(entry)

    return logs
