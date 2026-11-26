"""GST Tax Invoice PDF renderer matching BillForge's Zinc/Carbon enterprise aesthetic."""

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
    img = qr.make_image(fill_color="#09090b", back_color="#ffffff")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    buf.seek(0)
    return buf


def generate_invoice_pdf(invoice: dict[str, Any], verify_url: str) -> bytes:
    """Render an A4 GST Tax Invoice PDF in Zinc/Carbon monochrome styling with QR code."""
    pdf = FPDF(orientation="P", unit="mm", format="A4")
    pdf.set_auto_page_break(auto=True, margin=15)
    pdf.add_page()

    # Carbon Black top header bar (#09090B, 36mm prominent banner + subtle bottom rule)
    pdf.set_fill_color(9, 9, 11)
    pdf.rect(0, 0, 210, 36, style="F")
    pdf.set_draw_color(39, 39, 42)  # #27272A
    pdf.set_line_width(0.4)
    pdf.line(0, 36, 210, 36)

    # Vector BillForge Forged-B monogram (14mm badge) matching web console & favicon
    pdf.set_fill_color(250, 250, 250)  # #FAFAFA badge
    pdf.rect(14, 11, 14, 14, style="F")
    pdf.set_fill_color(9, 9, 11)  # #09090B monogram fills
    scale = 11.6 / 24.0

    def _map_pts(pts: list[tuple[float, float]]) -> list[tuple[float, float]]:
        return [(15.2 + px * scale, 12.2 + py * scale) for px, py in pts]

    # Left spine
    pdf.polygon(_map_pts([(4, 3), (8.2, 3), (8.2, 21), (4, 21)]), style="F")
    # Upper forged ingot
    pdf.polygon(
        _map_pts([(9.8, 3), (15.8, 3), (19, 6.2), (19, 8.4), (16.2, 11.2), (9.8, 11.2)]),
        style="F",
    )
    # Lower forged ingot
    pdf.polygon(
        _map_pts([(9.8, 12.8), (17.2, 12.8), (20, 15.6), (20, 18), (17, 21), (9.8, 21)]),
        style="F",
    )

    pdf.set_xy(32, 10.5)
    pdf.set_font("Helvetica", "B", 21)
    pdf.set_text_color(250, 250, 250)  # #FAFAFA
    pdf.cell(84, 8, "BillForge", new_x=XPos.RIGHT, new_y=YPos.TOP)

    pdf.set_font("Helvetica", "B", 15)
    pdf.set_text_color(250, 250, 250)
    pdf.cell(80, 8, "TAX INVOICE", align="R", new_x=XPos.LMARGIN, new_y=YPos.NEXT)

    pdf.set_xy(32, 19.5)
    pdf.set_font("Helvetica", "", 9.5)
    pdf.set_text_color(161, 161, 170)  # #A1A1AA
    pdf.cell(
        96,
        6,
        "Cloud-Verified GST Billing & Cryptographic Ledger",
        new_x=XPos.RIGHT,
        new_y=YPos.TOP,
    )

    # Bordered dark pill for Invoice ID on the right
    inv_id_text = str(invoice["invoice_id"])
    pill_w = 42
    pill_x = 196 - pill_w
    pdf.set_fill_color(31, 32, 36)  # #1F2024
    pdf.set_draw_color(63, 63, 70)  # #3F3F46
    pdf.set_line_width(0.25)
    pdf.rect(pill_x, 19.5, pill_w, 6.2, style="DF")
    pdf.set_xy(pill_x, 19.6)
    pdf.set_font("Courier", "B", 9.5)
    pdf.set_text_color(244, 244, 245)  # #F4F4F5
    pdf.cell(pill_w, 6, inv_id_text, align="C", new_x=XPos.LMARGIN, new_y=YPos.NEXT)

    # Metadata bar (#FAFAFA fill, #E4E4E7 hairline border)
    pdf.set_y(43)
    pdf.set_line_width(0.25)
    pdf.set_fill_color(250, 250, 250)
    pdf.set_draw_color(228, 228, 231)
    pdf.rect(14, 43, 182, 17, style="DF")

    pdf.set_xy(18, 46)
    pdf.set_font("Helvetica", "B", 7.5)
    pdf.set_text_color(113, 113, 122)  # #71717A
    pdf.cell(48, 4, "INVOICE NUMBER", new_x=XPos.RIGHT, new_y=YPos.TOP)
    pdf.cell(42, 4, "ISSUE DATE", new_x=XPos.RIGHT, new_y=YPos.TOP)
    pdf.cell(42, 4, "DUE DATE", new_x=XPos.RIGHT, new_y=YPos.TOP)
    pdf.cell(42, 4, "TAX REGIME", new_x=XPos.LMARGIN, new_y=YPos.NEXT)

    pdf.set_x(18)
    pdf.set_font("Courier", "B", 9.5)
    pdf.set_text_color(9, 9, 11)
    regime = (
        "CGST + SGST (Intra)"
        if invoice["tax_type"] == "INTRA"
        else "IGST (Inter-State)"
    )
    pdf.cell(48, 6, str(invoice["invoice_number"]), new_x=XPos.RIGHT, new_y=YPos.TOP)
    pdf.set_font("Helvetica", "B", 9.5)
    pdf.cell(42, 6, str(invoice["issue_date"]), new_x=XPos.RIGHT, new_y=YPos.TOP)
    pdf.cell(42, 6, str(invoice["due_date"]), new_x=XPos.RIGHT, new_y=YPos.TOP)
    pdf.set_font("Helvetica", "B", 9)
    pdf.cell(42, 6, regime, new_x=XPos.LMARGIN, new_y=YPos.NEXT)

    # Seller & Buyer hairline blocks
    y_parties = 66
    pdf.set_fill_color(255, 255, 255)
    pdf.set_draw_color(228, 228, 231)
    pdf.rect(14, y_parties, 88, 37, style="DF")
    pdf.rect(108, y_parties, 88, 37, style="DF")

    pdf.set_xy(18, y_parties + 3.5)
    pdf.set_font("Helvetica", "B", 7.5)
    pdf.set_text_color(113, 113, 122)
    pdf.cell(80, 4, "BILLED BY (SELLER)", new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.set_x(18)
    pdf.set_font("Helvetica", "B", 10)
    pdf.set_text_color(9, 9, 11)
    pdf.multi_cell(80, 5, str(invoice["seller_name"]))
    pdf.set_x(18)
    pdf.set_font("Courier", "", 8.5)
    pdf.set_text_color(82, 82, 91)  # #52525B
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
        f"BATCH: {invoice['batch_id']}",
        new_x=XPos.LMARGIN,
        new_y=YPos.NEXT,
    )

    pdf.set_xy(112, y_parties + 3.5)
    pdf.set_font("Helvetica", "B", 7.5)
    pdf.set_text_color(113, 113, 122)
    pdf.cell(80, 4, "BILLED TO (RECIPIENT)", new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.set_x(112)
    pdf.set_font("Helvetica", "B", 10)
    pdf.set_text_color(9, 9, 11)
    pdf.cell(80, 5, str(invoice["buyer_name"])[:42], new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.set_x(112)
    pdf.set_font("Courier", "", 8.5)
    pdf.set_text_color(82, 82, 91)
    pdf.cell(
        80,
        4.5,
        f"GSTIN: {invoice['buyer_gstin']}",
        new_x=XPos.LMARGIN,
        new_y=YPos.NEXT,
    )
    pdf.set_x(112)
    pdf.set_font("Helvetica", "", 8.5)
    pdf.cell(
        80,
        4.5,
        f"Email: {invoice['buyer_email']}"[:46],
        new_x=XPos.LMARGIN,
        new_y=YPos.NEXT,
    )
    pdf.set_x(112)
    pdf.multi_cell(80, 4.2, str(invoice["buyer_address"])[:95])

    # Line items table header (Zinc 100 #F4F4F5 fill, #52525B uppercase labels)
    y_table = 110
    pdf.set_xy(14, y_table)
    pdf.set_fill_color(244, 244, 245)  # #F4F4F5
    pdf.set_draw_color(228, 228, 231)
    pdf.set_text_color(82, 82, 91)
    pdf.set_font("Helvetica", "B", 7.5)
    pdf.cell(68, 8, "  ITEM / SERVICE DESCRIPTION", border="TB", fill=True, new_x=XPos.RIGHT, new_y=YPos.TOP)
    pdf.cell(22, 8, "HSN/SAC", border="TB", align="C", fill=True, new_x=XPos.RIGHT, new_y=YPos.TOP)
    pdf.cell(16, 8, "QTY", border="TB", align="R", fill=True, new_x=XPos.RIGHT, new_y=YPos.TOP)
    pdf.cell(26, 8, "UNIT RATE", border="TB", align="R", fill=True, new_x=XPos.RIGHT, new_y=YPos.TOP)
    pdf.cell(18, 8, "GST %", border="TB", align="R", fill=True, new_x=XPos.RIGHT, new_y=YPos.TOP)
    pdf.cell(32, 8, "TAXABLE VALUE  ", border="TB", align="R", fill=True, new_x=XPos.LMARGIN, new_y=YPos.NEXT)

    # Line item row
    pdf.set_x(14)
    pdf.set_fill_color(255, 255, 255)
    pdf.set_text_color(9, 9, 11)
    pdf.set_font("Helvetica", "", 9)

    desc = str(invoice["item_description"])[:55]
    pdf.cell(68, 11, f"  {desc}", border="B", fill=True, new_x=XPos.RIGHT, new_y=YPos.TOP)
    pdf.set_font("Courier", "", 8.5)
    pdf.cell(22, 11, str(invoice["hsn_sac"]), border="B", align="C", fill=True, new_x=XPos.RIGHT, new_y=YPos.TOP)
    pdf.set_font("Helvetica", "", 9)
    pdf.cell(16, 11, str(invoice["quantity"]), border="B", align="R", fill=True, new_x=XPos.RIGHT, new_y=YPos.TOP)
    pdf.cell(26, 11, _fmt_inr(invoice["unit_price"]), border="B", align="R", fill=True, new_x=XPos.RIGHT, new_y=YPos.TOP)
    pdf.cell(18, 11, f"{invoice['gst_rate']}%", border="B", align="R", fill=True, new_x=XPos.RIGHT, new_y=YPos.TOP)
    pdf.cell(32, 11, f"{_fmt_inr(invoice['subtotal'])}  ", border="B", align="R", fill=True, new_x=XPos.LMARGIN, new_y=YPos.NEXT)

    # Tax & Totals summary box (right aligned)
    y_totals = pdf.get_y() + 8
    pdf.set_xy(114, y_totals)
    pdf.set_font("Helvetica", "", 9)
    pdf.set_text_color(82, 82, 91)
    pdf.cell(42, 6.5, "Taxable Subtotal", new_x=XPos.RIGHT, new_y=YPos.TOP)
    pdf.set_text_color(9, 9, 11)
    pdf.cell(40, 6.5, _fmt_inr(invoice["subtotal"]), align="R", new_x=XPos.LMARGIN, new_y=YPos.NEXT)

    pdf.set_text_color(82, 82, 91)
    if invoice["tax_type"] == "INTRA":
        pdf.set_x(114)
        pdf.cell(42, 6.5, f"CGST ({invoice['cgst_rate']}%)", new_x=XPos.RIGHT, new_y=YPos.TOP)
        pdf.set_text_color(9, 9, 11)
        pdf.cell(40, 6.5, _fmt_inr(invoice["cgst_amount"]), align="R", new_x=XPos.LMARGIN, new_y=YPos.NEXT)
        pdf.set_text_color(82, 82, 91)
        pdf.set_x(114)
        pdf.cell(42, 6.5, f"SGST ({invoice['sgst_rate']}%)", new_x=XPos.RIGHT, new_y=YPos.TOP)
        pdf.set_text_color(9, 9, 11)
        pdf.cell(40, 6.5, _fmt_inr(invoice["sgst_amount"]), align="R", new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    else:
        pdf.set_x(114)
        pdf.cell(42, 6.5, f"IGST ({invoice['igst_rate']}%)", new_x=XPos.RIGHT, new_y=YPos.TOP)
        pdf.set_text_color(9, 9, 11)
        pdf.cell(40, 6.5, _fmt_inr(invoice["igst_amount"]), align="R", new_x=XPos.LMARGIN, new_y=YPos.NEXT)

    pdf.set_x(114)
    pdf.set_draw_color(9, 9, 11)
    pdf.set_fill_color(250, 250, 250)
    pdf.set_font("Helvetica", "B", 10.5)
    pdf.set_text_color(9, 9, 11)
    pdf.cell(42, 9.5, " Grand Total", border="TB", fill=True, new_x=XPos.RIGHT, new_y=YPos.TOP)
    pdf.cell(
        40,
        9.5,
        f"{_fmt_inr(invoice['total_amount'])} ",
        border="TB",
        align="R",
        fill=True,
        new_x=XPos.LMARGIN,
        new_y=YPos.NEXT,
    )

    # Cryptographic QR Verification Panel (#FAFAFA fill, #E4E4E7 hairline)
    y_qr = 186
    pdf.set_fill_color(250, 250, 250)
    pdf.set_draw_color(228, 228, 231)
    pdf.rect(14, y_qr, 182, 52, style="DF")

    qr_stream = _build_qr_png_bytes(verify_url)
    pdf.image(qr_stream, x=19, y=y_qr + 5, w=42, h=42)

    # Subtle #059669 semantic dot + verification label
    pdf.set_fill_color(5, 150, 105)
    pdf.ellipse(67, y_qr + 8.5, 2.2, 2.2, style="F")

    pdf.set_xy(71.5, y_qr + 6.8)
    pdf.set_font("Helvetica", "B", 8)
    pdf.set_text_color(6, 95, 70)  # #065F46
    pdf.cell(
        118,
        5,
        "CRYPTOGRAPHICALLY SIGNED · AWS DYNAMODB LEDGER",
        new_x=XPos.LMARGIN,
        new_y=YPos.NEXT,
    )

    pdf.set_x(67)
    pdf.set_font("Helvetica", "B", 10.5)
    pdf.set_text_color(9, 9, 11)
    pdf.cell(
        124,
        6,
        "Invoice Authenticity Verification",
        new_x=XPos.LMARGIN,
        new_y=YPos.NEXT,
    )

    pdf.set_x(67)
    pdf.set_font("Helvetica", "", 8.5)
    pdf.set_text_color(82, 82, 91)
    pdf.multi_cell(
        124,
        4.3,
        "Scan this QR code or upload this PDF on the BillForge Verify portal to validate its "
        "HMAC-SHA256 signature and SHA-256 binary digest.",
    )

    pdf.set_xy(67, y_qr + 30.5)
    pdf.set_font("Courier", "B", 8)
    pdf.set_text_color(9, 9, 11)
    pdf.cell(
        124,
        4.8,
        f"ID: {invoice['invoice_id']}  |  HMAC: {invoice['verification_sig'][:16]}...",
        new_x=XPos.LMARGIN,
        new_y=YPos.NEXT,
    )
    pdf.set_x(67)
    pdf.set_font("Courier", "", 7)
    pdf.set_text_color(113, 113, 122)
    pdf.multi_cell(124, 3.8, f"URL: {verify_url}")

    # Footer
    pdf.set_xy(14, 272)
    pdf.set_font("Helvetica", "", 8)
    pdf.set_text_color(113, 113, 122)
    pdf.cell(
        182,
        5,
        "BillForge Cloud Invoice Engine  |  Electronically issued GST document  |  No physical signature required.",
        align="C",
    )

    return bytes(pdf.output())
