"""GST Tax Invoice PDF renderer with embedded QR verification code."""

from __future__ import annotations

import io
from decimal import Decimal
from typing import Any

import qrcode
from fpdf import FPDF
from fpdf.enums import XPos, YPos


def _fmt_inr(value: str | float | Decimal) -> str:
    amount = Decimal(str(value))
    return f"INR {amount:,.2f}"


def _build_qr_png_bytes(url: str) -> io.BytesIO:
    qr = qrcode.QRCode(
        version=None,
        error_correction=qrcode.constants.ERROR_CORRECT_M,
        box_size=8,
        border=2,
    )
    qr.add_data(url)
    qr.make(fit=True)
    img = qr.make_image(fill_color="#0f172a", back_color="#ffffff")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    buf.seek(0)
    return buf


def generate_invoice_pdf(invoice: dict[str, Any], verify_url: str) -> bytes:
    """Render an A4 GST Tax Invoice PDF with embedded QR code and return raw PDF bytes."""
    pdf = FPDF(orientation="P", unit="mm", format="A4")
    pdf.set_auto_page_break(auto=True, margin=15)
    pdf.add_page()

    # Header accent bar
    pdf.set_fill_color(15, 23, 42)  # Slate 900
    pdf.rect(0, 0, 210, 34, style="F")

    pdf.set_xy(14, 9)
    pdf.set_font("Helvetica", "B", 18)
    pdf.set_text_color(255, 255, 255)
    pdf.cell(95, 8, "BillForge", new_x=XPos.RIGHT, new_y=YPos.TOP)

    pdf.set_font("Helvetica", "B", 15)
    pdf.set_text_color(56, 189, 248)  # Sky 400
    pdf.cell(87, 8, "TAX INVOICE", align="R", new_x=XPos.LMARGIN, new_y=YPos.NEXT)

    pdf.set_x(14)
    pdf.set_font("Helvetica", "", 9)
    pdf.set_text_color(203, 213, 225)
    pdf.cell(
        95,
        5,
        "Cloud-Verified GST Billing & Authenticity Engine",
        new_x=XPos.RIGHT,
        new_y=YPos.TOP,
    )
    pdf.cell(
        87,
        5,
        f"Invoice ID: {invoice['invoice_id']}",
        align="R",
        new_x=XPos.LMARGIN,
        new_y=YPos.NEXT,
    )

    # Metadata bar
    pdf.set_y(40)
    pdf.set_fill_color(241, 245, 249)
    pdf.set_draw_color(226, 232, 240)
    pdf.rect(14, 40, 182, 18, style="DF")

    pdf.set_xy(18, 43)
    pdf.set_font("Helvetica", "B", 8)
    pdf.set_text_color(100, 116, 139)
    pdf.cell(46, 4, "INVOICE NUMBER", new_x=XPos.RIGHT, new_y=YPos.TOP)
    pdf.cell(44, 4, "ISSUE DATE", new_x=XPos.RIGHT, new_y=YPos.TOP)
    pdf.cell(44, 4, "DUE DATE", new_x=XPos.RIGHT, new_y=YPos.TOP)
    pdf.cell(40, 4, "TAX REGIME", new_x=XPos.LMARGIN, new_y=YPos.NEXT)

    pdf.set_x(18)
    pdf.set_font("Helvetica", "B", 10)
    pdf.set_text_color(15, 23, 42)
    regime = (
        "CGST + SGST (Intra-State)"
        if invoice["tax_type"] == "INTRA"
        else "IGST (Inter-State)"
    )
    pdf.cell(46, 6, str(invoice["invoice_number"]), new_x=XPos.RIGHT, new_y=YPos.TOP)
    pdf.cell(44, 6, str(invoice["issue_date"]), new_x=XPos.RIGHT, new_y=YPos.TOP)
    pdf.cell(44, 6, str(invoice["due_date"]), new_x=XPos.RIGHT, new_y=YPos.TOP)
    pdf.set_font("Helvetica", "B", 9)
    pdf.cell(40, 6, regime, new_x=XPos.LMARGIN, new_y=YPos.NEXT)

    # Seller & Buyer blocks
    y_parties = 64
    pdf.set_draw_color(226, 232, 240)
    pdf.rect(14, y_parties, 88, 36)
    pdf.rect(108, y_parties, 88, 36)

    pdf.set_xy(18, y_parties + 3)
    pdf.set_font("Helvetica", "B", 8)
    pdf.set_text_color(100, 116, 139)
    pdf.cell(80, 4, "BILLED BY (SELLER)", new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.set_x(18)
    pdf.set_font("Helvetica", "B", 10)
    pdf.set_text_color(15, 23, 42)
    pdf.multi_cell(80, 5, str(invoice["seller_name"]))
    pdf.set_x(18)
    pdf.set_font("Helvetica", "", 9)
    pdf.set_text_color(51, 65, 85)
    pdf.cell(
        80,
        5,
        f"GSTIN: {invoice['seller_gstin']}",
        new_x=XPos.LMARGIN,
        new_y=YPos.NEXT,
    )
    pdf.set_x(18)
    pdf.cell(
        80,
        5,
        f"Batch Ref: {invoice['batch_id']}",
        new_x=XPos.LMARGIN,
        new_y=YPos.NEXT,
    )

    pdf.set_xy(112, y_parties + 3)
    pdf.set_font("Helvetica", "B", 8)
    pdf.set_text_color(100, 116, 139)
    pdf.cell(80, 4, "BILLED TO (RECIPIENT)", new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.set_x(112)
    pdf.set_font("Helvetica", "B", 10)
    pdf.set_text_color(15, 23, 42)
    pdf.cell(80, 5, str(invoice["buyer_name"])[:42], new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.set_x(112)
    pdf.set_font("Helvetica", "", 8.5)
    pdf.set_text_color(51, 65, 85)
    pdf.cell(
        80,
        4.5,
        f"GSTIN: {invoice['buyer_gstin']}",
        new_x=XPos.LMARGIN,
        new_y=YPos.NEXT,
    )
    pdf.set_x(112)
    pdf.cell(
        80,
        4.5,
        f"Email: {invoice['buyer_email']}"[:46],
        new_x=XPos.LMARGIN,
        new_y=YPos.NEXT,
    )
    pdf.set_x(112)
    pdf.multi_cell(80, 4.2, str(invoice["buyer_address"])[:95])

    # Line items table header
    y_table = 108
    pdf.set_xy(14, y_table)
    pdf.set_fill_color(15, 23, 42)
    pdf.set_text_color(255, 255, 255)
    pdf.set_font("Helvetica", "B", 8.5)
    pdf.cell(68, 8, "  Item / Service Description", fill=True, new_x=XPos.RIGHT, new_y=YPos.TOP)
    pdf.cell(22, 8, "HSN/SAC", align="C", fill=True, new_x=XPos.RIGHT, new_y=YPos.TOP)
    pdf.cell(16, 8, "Qty", align="R", fill=True, new_x=XPos.RIGHT, new_y=YPos.TOP)
    pdf.cell(26, 8, "Unit Rate", align="R", fill=True, new_x=XPos.RIGHT, new_y=YPos.TOP)
    pdf.cell(18, 8, "GST %", align="R", fill=True, new_x=XPos.RIGHT, new_y=YPos.TOP)
    pdf.cell(32, 8, "Taxable Value  ", align="R", fill=True, new_x=XPos.LMARGIN, new_y=YPos.NEXT)

    # Line item row
    pdf.set_x(14)
    pdf.set_fill_color(248, 250, 252)
    pdf.set_text_color(15, 23, 42)
    pdf.set_font("Helvetica", "", 9)

    desc = str(invoice["item_description"])[:55]
    pdf.cell(68, 10, f"  {desc}", border="B", fill=True, new_x=XPos.RIGHT, new_y=YPos.TOP)
    pdf.cell(22, 10, str(invoice["hsn_sac"]), border="B", align="C", fill=True, new_x=XPos.RIGHT, new_y=YPos.TOP)
    pdf.cell(16, 10, str(invoice["quantity"]), border="B", align="R", fill=True, new_x=XPos.RIGHT, new_y=YPos.TOP)
    pdf.cell(26, 10, _fmt_inr(invoice["unit_price"]), border="B", align="R", fill=True, new_x=XPos.RIGHT, new_y=YPos.TOP)
    pdf.cell(18, 10, f"{invoice['gst_rate']}%", border="B", align="R", fill=True, new_x=XPos.RIGHT, new_y=YPos.TOP)
    pdf.cell(32, 10, f"{_fmt_inr(invoice['subtotal'])}  ", border="B", align="R", fill=True, new_x=XPos.LMARGIN, new_y=YPos.NEXT)

    # Tax & Totals summary box (right aligned)
    y_totals = pdf.get_y() + 8
    pdf.set_xy(114, y_totals)
    pdf.set_font("Helvetica", "", 9.5)
    pdf.set_text_color(51, 65, 85)
    pdf.cell(42, 6, "Taxable Subtotal", new_x=XPos.RIGHT, new_y=YPos.TOP)
    pdf.cell(40, 6, _fmt_inr(invoice["subtotal"]), align="R", new_x=XPos.LMARGIN, new_y=YPos.NEXT)

    if invoice["tax_type"] == "INTRA":
        pdf.set_x(114)
        pdf.cell(42, 6, f"CGST ({invoice['cgst_rate']}%)", new_x=XPos.RIGHT, new_y=YPos.TOP)
        pdf.cell(40, 6, _fmt_inr(invoice["cgst_amount"]), align="R", new_x=XPos.LMARGIN, new_y=YPos.NEXT)
        pdf.set_x(114)
        pdf.cell(42, 6, f"SGST ({invoice['sgst_rate']}%)", new_x=XPos.RIGHT, new_y=YPos.TOP)
        pdf.cell(40, 6, _fmt_inr(invoice["sgst_amount"]), align="R", new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    else:
        pdf.set_x(114)
        pdf.cell(42, 6, f"IGST ({invoice['igst_rate']}%)", new_x=XPos.RIGHT, new_y=YPos.TOP)
        pdf.cell(40, 6, _fmt_inr(invoice["igst_amount"]), align="R", new_x=XPos.LMARGIN, new_y=YPos.NEXT)

    pdf.set_x(114)
    pdf.set_draw_color(15, 23, 42)
    pdf.set_fill_color(241, 245, 249)
    pdf.set_font("Helvetica", "B", 11)
    pdf.set_text_color(15, 23, 42)
    pdf.cell(42, 9, " Grand Total", border="TB", fill=True, new_x=XPos.RIGHT, new_y=YPos.TOP)
    pdf.cell(
        40,
        9,
        f"{_fmt_inr(invoice['total_amount'])} ",
        border="TB",
        align="R",
        fill=True,
        new_x=XPos.LMARGIN,
        new_y=YPos.NEXT,
    )

    # Cryptographic QR Verification Panel
    y_qr = 185
    pdf.set_fill_color(248, 250, 252)
    pdf.set_draw_color(148, 163, 184)
    pdf.rect(14, y_qr, 182, 52, style="DF")

    qr_stream = _build_qr_png_bytes(verify_url)
    pdf.image(qr_stream, x=19, y=y_qr + 5, w=42, h=42)

    pdf.set_xy(67, y_qr + 7)
    pdf.set_font("Helvetica", "B", 11)
    pdf.set_text_color(15, 23, 42)
    pdf.cell(
        124,
        6,
        "CRYPTOGRAPHIC AUTHENTICITY VERIFICATION",
        new_x=XPos.LMARGIN,
        new_y=YPos.NEXT,
    )

    pdf.set_x(67)
    pdf.set_font("Helvetica", "", 8.5)
    pdf.set_text_color(51, 65, 85)
    pdf.multi_cell(
        124,
        4.5,
        "Scan this QR code with any smartphone camera or upload this PDF on the "
        "BillForge Verify portal to verify invoice integrity against the AWS DynamoDB ledger.",
    )

    pdf.set_xy(67, y_qr + 29)
    pdf.set_font("Helvetica", "B", 8.5)
    pdf.set_text_color(15, 23, 42)
    pdf.cell(
        124,
        5,
        f"Invoice ID: {invoice['invoice_id']}   |   HMAC Signature: {invoice['verification_sig'][:16]}...",
        new_x=XPos.LMARGIN,
        new_y=YPos.NEXT,
    )
    pdf.set_x(67)
    pdf.set_font("Helvetica", "", 7.5)
    pdf.set_text_color(71, 85, 105)
    pdf.multi_cell(124, 4, f"Verify URL: {verify_url}")

    # Footer
    pdf.set_xy(14, 272)
    pdf.set_font("Helvetica", "I", 8)
    pdf.set_text_color(100, 116, 139)
    pdf.cell(
        182,
        5,
        "Generated electronically by BillForge AWS Serverless Invoice Engine. No physical signature required.",
        align="C",
    )

    return bytes(pdf.output())
