"""CSV invoice parsing, validation, and deterministic GST Decimal calculation."""

from __future__ import annotations

import csv
import io
import uuid
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Any

from common.security import compute_verification_sig


REQUIRED_CSV_COLUMNS = (
    "invoice_number",
    "issue_date",
    "due_date",
    "seller_name",
    "seller_gstin",
    "buyer_name",
    "buyer_email",
    "buyer_gstin",
    "buyer_address",
    "item_description",
    "hsn_sac",
    "quantity",
    "unit_price",
    "tax_type",
    "gst_rate",
)

TWO_PLACES = Decimal("0.01")
HUNDRED = Decimal("100")


def _quantize_money(value: Decimal) -> Decimal:
    return value.quantize(TWO_PLACES, rounding=ROUND_HALF_UP)


def _parse_decimal(raw: str, field_name: str, *, allow_zero: bool = False) -> Decimal:
    text = (raw or "").strip()
    if not text:
        raise ValueError(f"Missing numeric value for '{field_name}'")
    try:
        val = Decimal(text)
    except InvalidOperation as exc:
        raise ValueError(f"Invalid decimal '{text}' for '{field_name}'") from exc
    if allow_zero:
        if val < 0:
            raise ValueError(f"'{field_name}' cannot be negative")
    elif val <= 0:
        raise ValueError(f"'{field_name}' must be greater than zero")
    return val


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def parse_csv_rows(
    csv_text: str, batch_id: str, signing_secret: str
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Parse and validate CSV rows into InvoiceRecord dicts and row-level errors."""
    if not csv_text or not csv_text.strip():
        return [], [{"row": 0, "error": "CSV file is empty"}]

    reader = csv.DictReader(io.StringIO(csv_text))
    if not reader.fieldnames:
        return [], [{"row": 0, "error": "CSV header row is missing"}]

    normalized_headers = [h.strip() for h in reader.fieldnames if h is not None]
    reader.fieldnames = normalized_headers
    missing_cols = [c for c in REQUIRED_CSV_COLUMNS if c not in normalized_headers]
    if missing_cols:
        return [], [
            {
                "row": 1,
                "error": f"Missing required CSV columns: {', '.join(missing_cols)}",
            }
        ]

    valid_invoices: list[dict[str, Any]] = []
    row_errors: list[dict[str, Any]] = []
    created_at = utc_now_iso()

    for row_idx, raw_row in enumerate(reader, start=2):
        # Skip completely blank lines
        if not any((v or "").strip() for v in raw_row.values()):
            continue

        try:
            row = {k: (v or "").strip() for k, v in raw_row.items() if k is not None}

            for required_text in (
                "invoice_number",
                "issue_date",
                "due_date",
                "seller_name",
                "seller_gstin",
                "buyer_name",
                "buyer_email",
                "buyer_address",
                "item_description",
                "hsn_sac",
                "tax_type",
            ):
                if not row.get(required_text):
                    raise ValueError(f"Missing required field '{required_text}'")

            tax_type = row["tax_type"].upper()
            if tax_type not in ("INTRA", "INTER"):
                raise ValueError(
                    f"Invalid tax_type '{row['tax_type']}'; expected INTRA or INTER"
                )

            quantity = _parse_decimal(row["quantity"], "quantity")
            unit_price = _parse_decimal(row["unit_price"], "unit_price")
            gst_rate = _parse_decimal(row["gst_rate"], "gst_rate", allow_zero=True)
            if gst_rate > HUNDRED:
                raise ValueError("gst_rate cannot exceed 100")

            subtotal = _quantize_money(quantity * unit_price)

            if tax_type == "INTRA":
                half_rate = gst_rate / Decimal("2")
                cgst_rate = _quantize_money(half_rate)
                sgst_rate = _quantize_money(half_rate)
                igst_rate = Decimal("0.00")
                cgst_amount = _quantize_money(subtotal * cgst_rate / HUNDRED)
                sgst_amount = _quantize_money(subtotal * sgst_rate / HUNDRED)
                igst_amount = Decimal("0.00")
            else:
                cgst_rate = Decimal("0.00")
                sgst_rate = Decimal("0.00")
                igst_rate = _quantize_money(gst_rate)
                cgst_amount = Decimal("0.00")
                sgst_amount = Decimal("0.00")
                igst_amount = _quantize_money(subtotal * igst_rate / HUNDRED)

            tax_amount = _quantize_money(cgst_amount + sgst_amount + igst_amount)
            total_amount = _quantize_money(subtotal + tax_amount)

            invoice_id = f"INV-{uuid.uuid4().hex[:8].upper()}"
            buyer_gstin = row.get("buyer_gstin") or "UNREGISTERED"

            invoice: dict[str, Any] = {
                "invoice_id": invoice_id,
                "batch_id": batch_id,
                "invoice_number": row["invoice_number"],
                "issue_date": row["issue_date"],
                "due_date": row["due_date"],
                "seller_name": row["seller_name"],
                "seller_gstin": row["seller_gstin"],
                "buyer_name": row["buyer_name"],
                "buyer_email": row["buyer_email"],
                "buyer_gstin": buyer_gstin,
                "buyer_address": row["buyer_address"],
                "item_description": row["item_description"],
                "hsn_sac": row["hsn_sac"],
                "quantity": str(quantity.normalize()),
                "unit_price": f"{_quantize_money(unit_price):.2f}",
                "tax_type": tax_type,
                "gst_rate": f"{_quantize_money(gst_rate):.2f}",
                "cgst_rate": f"{cgst_rate:.2f}",
                "sgst_rate": f"{sgst_rate:.2f}",
                "igst_rate": f"{igst_rate:.2f}",
                "subtotal": f"{subtotal:.2f}",
                "cgst_amount": f"{cgst_amount:.2f}",
                "sgst_amount": f"{sgst_amount:.2f}",
                "igst_amount": f"{igst_amount:.2f}",
                "tax_amount": f"{tax_amount:.2f}",
                "total_amount": f"{total_amount:.2f}",
                "currency": "INR",
                "status": "QUEUED",
                "email_status": "NOT_SENT",
                "created_at": created_at,
                "s3_key": "",
                "pdf_sha256": "",
                "render_ms": 0,
                "generated_at": "",
                "error_message": "",
            }
            invoice["verification_sig"] = compute_verification_sig(invoice, signing_secret)
            valid_invoices.append(invoice)
        except Exception as exc:
            row_errors.append({"row": row_idx, "error": str(exc)})

    return valid_invoices, row_errors
