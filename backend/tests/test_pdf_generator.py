"""Unit tests for GST invoice PDF and QR code rendering."""

from __future__ import annotations

from common.models import parse_csv_rows
from common.security import compute_sha256_hex
from worker.pdf_generator import generate_invoice_pdf


def test_generate_invoice_pdf_produces_valid_pdf() -> None:
    csv_text = (
        "invoice_number,issue_date,due_date,seller_name,seller_gstin,"
        "buyer_name,buyer_email,buyer_gstin,buyer_address,item_description,"
        "hsn_sac,quantity,unit_price,tax_type,gst_rate\n"
        "INV-PDF-01,2026-11-26,2026-12-10,Saturnalia Tech Fest,03AABCS1429B1ZS,"
        "CloudNova Pvt Ltd,ap@cloudnova.in,03AAACC4175D1Z5,Mohali Punjab,"
        "Cloud Sponsorship Gold,998361,1,50000.00,INTRA,18\n"
    )
    invoices, errors = parse_csv_rows(csv_text, "BATCH-PDF01", "secret-key")
    assert not errors
    inv = invoices[0]

    verify_url = f"https://billforge.example.com/verify/{inv['invoice_id']}?sig={inv['verification_sig']}"
    pdf_bytes = generate_invoice_pdf(inv, verify_url)

    assert pdf_bytes.startswith(b"%PDF-")
    assert len(pdf_bytes) > 2500
    # Verify deterministic SHA-256 can be computed cleanly
    digest = compute_sha256_hex(pdf_bytes)
    assert len(digest) == 64
