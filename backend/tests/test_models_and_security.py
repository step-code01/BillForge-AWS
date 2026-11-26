"""Unit tests for CSV GST math, validation, and HMAC/SHA-256 security."""

from __future__ import annotations

from common.models import parse_csv_rows
from common.security import compute_sha256_hex, compute_verification_sig, verify_signature


VALID_CSV = """invoice_number,issue_date,due_date,seller_name,seller_gstin,buyer_name,buyer_email,buyer_gstin,buyer_address,item_description,hsn_sac,quantity,unit_price,tax_type,gst_rate
INV-001,2026-11-26,2026-12-10,Acme Cloud,03AABCA1234F1Z5,Buyer One,b1@example.com,03AABCB5678G1Z2,Patiala Punjab,Consulting,998314,2,5000.00,INTRA,18
INV-002,2026-11-26,2026-12-10,Acme Cloud,03AABCA1234F1Z5,Buyer Two,b2@example.com,29AABCC9012H1Z1,Bengaluru Karnataka,Hosting,998315,1,10000.00,INTER,18
"""


def test_parse_intra_and_inter_gst_math() -> None:
    invoices, errors = parse_csv_rows(VALID_CSV, "BATCH-TEST01", "super-secret")
    assert errors == []
    assert len(invoices) == 2

    intra = invoices[0]
    assert intra["subtotal"] == "10000.00"
    assert intra["cgst_rate"] == "9.00"
    assert intra["sgst_rate"] == "9.00"
    assert intra["igst_rate"] == "0.00"
    assert intra["cgst_amount"] == "900.00"
    assert intra["sgst_amount"] == "900.00"
    assert intra["igst_amount"] == "0.00"
    assert intra["tax_amount"] == "1800.00"
    assert intra["total_amount"] == "11800.00"

    inter = invoices[1]
    assert inter["subtotal"] == "10000.00"
    assert inter["cgst_amount"] == "0.00"
    assert inter["sgst_amount"] == "0.00"
    assert inter["igst_amount"] == "1800.00"
    assert inter["total_amount"] == "11800.00"


def test_malformed_rows_are_isolated() -> None:
    bad_csv = VALID_CSV + "INV-003,2026-11-26,2026-12-10,Acme Cloud,03AABCA1234F1Z5,Buyer Three,b3@example.com,,Delhi,Bad Qty,998314,-5,100,INVALID,18\n"
    invoices, errors = parse_csv_rows(bad_csv, "BATCH-TEST02", "super-secret")
    assert len(invoices) == 2
    assert len(errors) == 1
    assert errors[0]["row"] == 4


def test_hmac_signature_and_tamper_rejection() -> None:
    invoices, _ = parse_csv_rows(VALID_CSV, "BATCH-TEST03", "secret-123")
    inv = invoices[0]
    sig = compute_verification_sig(inv, "secret-123")
    assert len(sig) == 32
    assert verify_signature(inv, sig, "secret-123") is True
    assert verify_signature(inv, "deadbeef" * 4, "secret-123") is False
    assert verify_signature(inv, "", "secret-123") is False

    tampered = dict(inv)
    tampered["total_amount"] = "999999.00"
    assert verify_signature(tampered, sig, "secret-123") is False


def test_sha256_fingerprint_sensitivity() -> None:
    original = b"%PDF-1.4\nBillForge sample payload"
    modified = b"%PDF-1.4\nBillForge sample payloae"
    assert compute_sha256_hex(original) != compute_sha256_hex(modified)
    assert len(compute_sha256_hex(original)) == 64
