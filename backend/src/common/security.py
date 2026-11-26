"""Cryptographic signing and SHA-256 verification helpers for BillForge."""

from __future__ import annotations

import hashlib
import hmac
import json
from typing import Any


_CANONICAL_FIELDS = (
    "invoice_id",
    "batch_id",
    "invoice_number",
    "issue_date",
    "seller_gstin",
    "buyer_name",
    "buyer_gstin",
    "subtotal",
    "tax_amount",
    "total_amount",
    "currency",
)


def canonical_invoice_payload(invoice: dict[str, Any]) -> str:
    """Serialize immutable invoice fields deterministically for HMAC signing."""
    payload = {field: str(invoice.get(field, "")) for field in _CANONICAL_FIELDS}
    return json.dumps(payload, sort_keys=True, separators=(",", ":"))


def compute_verification_sig(invoice: dict[str, Any], secret: str) -> str:
    """Compute a 32-char (128-bit) hex HMAC-SHA256 signature for QR verification."""
    canonical = canonical_invoice_payload(invoice).encode("utf-8")
    digest = hmac.new(secret.encode("utf-8"), canonical, hashlib.sha256).hexdigest()
    return digest[:32]


def verify_signature(invoice: dict[str, Any], provided_sig: str, secret: str) -> bool:
    """Constant-time check comparing a provided QR signature against expected HMAC."""
    if not provided_sig or not isinstance(provided_sig, str):
        return False
    expected = compute_verification_sig(invoice, secret)
    return hmac.compare_digest(expected, provided_sig.strip().lower())


def compute_sha256_hex(data: bytes) -> str:
    """Return full lowercase SHA-256 hex digest of raw bytes (used for PDF tamper checks)."""
    return hashlib.sha256(data).hexdigest()
