"""Generate an AWS Academy-style architecture diagram (SVG + PNG) for BillForge."""

from __future__ import annotations

import html
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DOCS_DIR = ROOT / "docs"
SVG_PATH = DOCS_DIR / "architecture.svg"
PNG_PATH = DOCS_DIR / "architecture.png"

WIDTH = 1540
HEIGHT = 860

COLORS = {
    "storage": "#3F8624",
    "security": "#DD344C",
    "compute": "#ED7100",
    "app": "#E7157B",
    "database": "#3B48CC",
    "ink": "#161E2D",
    "muted": "#4A5568",
    "border": "#232F3E",
    "dashed": "#C92A2A",
}


def esc(text: str) -> str:
    return html.escape(text, quote=True)


def icon_glyph(kind: str) -> str:
    """Crisp white SVG icon glyphs scaled to a 64x64 box centered at (0, 0)."""
    if kind == "s3":
        return """
        <path d="M-15,-14 L15,-14 L11,16 L-11,16 Z" fill="none" stroke="#FFFFFF" stroke-width="2.4" stroke-linejoin="round"/>
        <ellipse cx="0" cy="-14" rx="15" ry="4.5" fill="none" stroke="#FFFFFF" stroke-width="2.4"/>
        <path d="M-11,-3 C-5,1 5,1 11,-3" fill="none" stroke="#FFFFFF" stroke-width="2"/>
        <path d="M-9,6 C-4,9 4,9 9,6" fill="none" stroke="#FFFFFF" stroke-width="2"/>
        """
    if kind == "cognito":
        return """
        <circle cx="0" cy="-8" r="7" fill="none" stroke="#FFFFFF" stroke-width="2.4"/>
        <path d="M-13,13 C-13,4 13,4 13,13" fill="none" stroke="#FFFFFF" stroke-width="2.4" stroke-linecap="round"/>
        <rect x="8" y="-17" width="11" height="9" rx="2" fill="#FFFFFF"/>
        <circle cx="13.5" cy="-12.5" r="1.6" fill="#DD344C"/>
        """
    if kind == "apigw":
        return """
        <path d="M-16,-12 L-8,-12 L-8,12 L-16,12" fill="none" stroke="#FFFFFF" stroke-width="2.4" stroke-linejoin="round"/>
        <path d="M16,-12 L8,-12 L8,12 L16,12" fill="none" stroke="#FFFFFF" stroke-width="2.4" stroke-linejoin="round"/>
        <line x1="-18" y1="0" x2="-4" y2="0" stroke="#FFFFFF" stroke-width="2.4"/>
        <line x1="4" y1="0" x2="18" y2="0" stroke="#FFFFFF" stroke-width="2.4"/>
        <rect x="-4" y="-6" width="8" height="12" rx="1.5" fill="#FFFFFF"/>
        """
    if kind == "lambda":
        return """
        <path d="M-11,-15 L-3,-15 L11,15 L4,15 L-1,3 L-8,15 L-14,15 L-4,-3 L-7,-9 L-11,-9 Z" fill="#FFFFFF"/>
        """
    if kind == "ddb":
        return """
        <ellipse cx="0" cy="-13" rx="14" ry="4.5" fill="none" stroke="#FFFFFF" stroke-width="2.3"/>
        <path d="M-14,-13 L-14,11 C-14,14 14,14 14,11 L14,-13" fill="none" stroke="#FFFFFF" stroke-width="2.3"/>
        <path d="M-14,-5 C-14,-2 14,-2 14,-5 M-14,3 C-14,6 14,6 14,3" fill="none" stroke="#FFFFFF" stroke-width="2"/>
        <polygon points="3,-8 -3,1 2,1 -1,10 6,-1 1,-1" fill="#FFFFFF"/>
        """
    if kind == "sqs":
        return """
        <rect x="-17" y="-13" width="34" height="26" rx="2.5" fill="none" stroke="#FFFFFF" stroke-width="2.2"/>
        <rect x="-12" y="-8" width="6" height="16" fill="#FFFFFF"/>
        <rect x="-3" y="-8" width="6" height="16" fill="#FFFFFF"/>
        <rect x="6" y="-8" width="6" height="16" fill="#FFFFFF"/>
        """
    if kind == "dlq":
        return """
        <rect x="-17" y="-13" width="34" height="26" rx="2.5" fill="none" stroke="#FFFFFF" stroke-width="2.2" stroke-dasharray="4 2"/>
        <polygon points="0,-8 -8,7 8,7" fill="none" stroke="#FFFFFF" stroke-width="2"/>
        <line x1="0" y1="-3" x2="0" y2="2" stroke="#FFFFFF" stroke-width="2"/>
        <circle cx="0" cy="4.6" r="1.1" fill="#FFFFFF"/>
        """
    if kind == "ssm":
        return """
        <circle cx="-6" cy="-2" r="7" fill="none" stroke="#FFFFFF" stroke-width="2.4"/>
        <path d="M1,-2 L16,-2 L16,5 M11,-2 L11,4" fill="none" stroke="#FFFFFF" stroke-width="2.4" stroke-linecap="round"/>
        """
    if kind == "ses":
        return """
        <rect x="-17" y="-11" width="34" height="22" rx="2.5" fill="none" stroke="#FFFFFF" stroke-width="2.3"/>
        <path d="M-16,-10 L0,2 L16,-10" fill="none" stroke="#FFFFFF" stroke-width="2.3" stroke-linejoin="round"/>
        """
    if kind == "cloudwatch":
        return """
        <polyline points="-16,8 -6,-2 2,4 14,-10" fill="none" stroke="#FFFFFF" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
        <rect x="-17" y="-14" width="34" height="28" rx="2.5" fill="none" stroke="#FFFFFF" stroke-width="2"/>
        """
    if kind == "sns":
        return """
        <circle cx="-11" cy="0" r="4.5" fill="#FFFFFF"/>
        <circle cx="11" cy="-10" r="4" fill="none" stroke="#FFFFFF" stroke-width="2.2"/>
        <circle cx="11" cy="0" r="4" fill="none" stroke="#FFFFFF" stroke-width="2.2"/>
        <circle cx="11" cy="10" r="4" fill="none" stroke="#FFFFFF" stroke-width="2.2"/>
        <path d="M-6,-2 L7,-9 M-6,0 L7,0 M-6,2 L7,9" stroke="#FFFFFF" stroke-width="2"/>
        """
    if kind == "iam":
        return """
        <path d="M0,-16 L13,-10 L13,1 C13,10 6,15 0,18 C-6,15 -13,10 -13,1 L-13,-10 Z" fill="none" stroke="#FFFFFF" stroke-width="2.3"/>
        <path d="M-5,1 L-1,5 L7,-4" fill="none" stroke="#FFFFFF" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>
        """
    return ""


def draw_service(
    cx: int,
    cy: int,
    kind: str,
    color: str,
    title: str,
    subtitle: str = "",
) -> str:
    """Render an AWS service square icon and centered labels underneath."""
    parts = [
        f'<g transform="translate({cx},{cy})">',
        f'  <rect x="-32" y="-32" width="64" height="64" rx="6" fill="{color}"/>',
        f'  {icon_glyph(kind)}',
        f'  <text x="0" y="50" text-anchor="middle" font-size="13.5" font-weight="700" fill="{COLORS["ink"]}">{esc(title)}</text>',
    ]
    if subtitle:
        parts.append(
            f'  <text x="0" y="67" text-anchor="middle" font-size="11.5" font-weight="500" fill="{COLORS["muted"]}">{esc(subtitle)}</text>'
        )
    parts.append("</g>")
    return "\n".join(parts)


def draw_actor(cx: int, cy: int, title: str, subtitle: str) -> str:
    """Render an external AWS Academy-style double-person actor outside the cloud border."""
    return f"""
<g transform="translate({cx},{cy})">
  <circle cx="-7" cy="-12" r="7" fill="none" stroke="{COLORS["ink"]}" stroke-width="2"/>
  <path d="M-20,14 C-20,1 6,1 6,14" fill="none" stroke="{COLORS["ink"]}" stroke-width="2"/>
  <circle cx="9" cy="-14" r="6" fill="none" stroke="{COLORS["ink"]}" stroke-width="2"/>
  <path d="M2,11 C4,1 21,1 21,11" fill="none" stroke="{COLORS["ink"]}" stroke-width="2"/>
  <text x="0" y="34" text-anchor="middle" font-size="13" font-weight="700" fill="{COLORS["ink"]}">{esc(title)}</text>
  <text x="0" y="50" text-anchor="middle" font-size="11" fill="{COLORS["muted"]}">{esc(subtitle)}</text>
</g>
"""


def draw_arrow(
    points: list[tuple[int, int]],
    label: str = "",
    lx: int = 0,
    ly: int = 0,
    anchor: str = "middle",
    dashed: bool = False,
    color: str = "#232F3E",
    bidir: bool = False,
) -> str:
    pts = " ".join(f"{x},{y}" for x, y in points)
    marker_end = 'marker-end="url(#arrow-red)"' if dashed else 'marker-end="url(#arrow)"'
    marker_start = 'marker-start="url(#arrow-start)"' if bidir else ""
    dash_attr = 'stroke-dasharray="6 4"' if dashed else ""
    line = (
        f'<polyline points="{pts}" fill="none" stroke="{color}" stroke-width="1.8" '
        f'stroke-linejoin="round" {dash_attr} {marker_start} {marker_end}/>'
    )
    if not label:
        return line
    lines = label.split("\n")
    box_w = max(len(line_str) for line_str in lines) * 6.4 + 14
    box_h = len(lines) * 14 + 6
    bx = lx - box_w / 2 if anchor == "middle" else (lx - 4 if anchor == "start" else lx - box_w + 4)
    by = ly - 12
    tspans = "".join(
        f'<tspan x="{lx}" dy="{0 if idx == 0 else 14}">{esc(line_str)}</tspan>'
        for idx, line_str in enumerate(lines)
    )
    return (
        f"{line}\n"
        f'<rect x="{bx:.1f}" y="{by:.1f}" width="{box_w:.1f}" height="{box_h:.1f}" '
        f'rx="3" fill="#FFFFFF" fill-opacity="0.92"/>\n'
        f'<text x="{lx}" y="{ly}" text-anchor="{anchor}" font-size="11.5" font-weight="600" '
        f'fill="{color}">{tspans}</text>'
    )


def build_svg() -> str:
    elements: list[str] = []

    # Header bar
    elements.append(
        f"""
<defs>
  <linearGradient id="banner-grad" x1="0" y1="0" x2="1" y2="0">
    <stop offset="0%" stop-color="#132538"/>
    <stop offset="60%" stop-color="#0E4B5A"/>
    <stop offset="100%" stop-color="#127A84"/>
  </linearGradient>
  <marker id="arrow" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto">
    <path d="M 0 1.2 L 9 5 L 0 8.8 z" fill="#232F3E"/>
  </marker>
  <marker id="arrow-start" viewBox="0 0 10 10" refX="1.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto">
    <path d="M 10 1.2 L 1 5 L 10 8.8 z" fill="#232F3E"/>
  </marker>
  <marker id="arrow-red" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto">
    <path d="M 0 1.2 L 9 5 L 0 8.8 z" fill="#C92A2A"/>
  </marker>
</defs>

<rect width="{WIDTH}" height="{HEIGHT}" fill="#FFFFFF"/>
<rect x="0" y="0" width="{WIDTH}" height="64" fill="url(#banner-grad)"/>
<text x="32" y="39" font-size="23" font-weight="700" fill="#FFFFFF" letter-spacing="-0.3">BillForge Serverless AWS Architecture</text>
<text x="1508" y="31" text-anchor="end" font-size="14" font-weight="700" fill="#FFFFFF">AWS CLOUD (ap-south-1)</text>
<text x="1508" y="48" text-anchor="end" font-size="11.5" fill="#D4EEF2">Event-Driven GST Invoicing &amp; Cryptographic Verification</text>
"""
    )

    # Outer AWS Cloud border
    elements.append(
        f"""
<rect x="195" y="88" width="1145" height="744" rx="4" fill="#FFFFFF" stroke="{COLORS["border"]}" stroke-width="1.8"/>
<rect x="195" y="88" width="108" height="24" fill="{COLORS["border"]}"/>
<text x="249" y="104" text-anchor="middle" font-size="12" font-weight="700" fill="#FFFFFF">AWS Cloud</text>
"""
    )

    # Subtle IAM Least-Privilege note box bottom-left inside AWS Cloud
    elements.append(
        f"""
<rect x="218" y="758" width="388" height="58" rx="4" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="1.2"/>
<text x="232" y="779" font-size="12" font-weight="700" fill="{COLORS["ink"]}">IAM Least-Privilege Execution Roles (3 Scoped Policies)</text>
<text x="232" y="797" font-size="11" fill="{COLORS["muted"]}">ApiHandlerRole (DDB + S3 uploads/exports + SSM + SES) | BatchIngestRole (S3 uploads + SQS)</text>
<text x="232" y="810" font-size="11" fill="{COLORS["muted"]}">PdfWorkerRole (SQS consume + S3 invoices/ PutObject + DDB update + SES)</text>
"""
    )

    # External Actors
    elements.append(draw_actor(84, 190, "Admin (Organizer)", "CSV batches, mail, revoke"))
    elements.append(draw_actor(84, 420, "Auditor (Read-Only)", "Ledger & Audit CSV export"))
    elements.append(draw_actor(84, 650, "QR Code Verifier", "Buyer / Public verification"))
    elements.append(draw_actor(1445, 395, "Buyer Email Inbox", "PDF attachment + digest"))
    elements.append(draw_actor(1445, 725, "Ops / Finance Alerts", "DLQ failure notifications"))

    # Column 1: Frontend, Auth, API Gateway
    elements.append(draw_service(335, 190, "s3", COLORS["storage"], "Amazon S3 Website", "React 19 + Vite Console"))
    elements.append(draw_service(335, 420, "cognito", COLORS["security"], "Amazon Cognito", "User Pool (Admin / Auditor)"))
    elements.append(draw_service(335, 650, "apigw", COLORS["app"], "API Gateway HTTP API", "JWT Auth + Public /verify"))

    # Column 2: Storage, Secrets, API Lambda
    elements.append(draw_service(610, 190, "s3", COLORS["storage"], "Private S3 Bucket", "uploads/ | invoices/ | exports/"))
    elements.append(draw_service(610, 420, "ssm", COLORS["app"], "SSM Parameter Store", "/billforge/signing-secret"))
    elements.append(draw_service(610, 650, "lambda", COLORS["compute"], "Lambda: BillForgeApi", "IAM: ApiHandlerRole"))

    # Column 3: Ingest, SQS, DynamoDB
    elements.append(draw_service(885, 190, "lambda", COLORS["compute"], "Lambda: BillForgeIngest", "IAM: BatchIngestRole"))
    elements.append(draw_service(885, 420, "sqs", COLORS["app"], "Amazon SQS Queue", "BatchSize: 5 | Retry: 3"))
    elements.append(draw_service(885, 650, "ddb", COLORS["database"], "Amazon DynamoDB", "BillForgeTable (PK/SK + GSI1)"))

    # Column 4: Worker, SES, DLQ, CloudWatch, SNS
    elements.append(draw_service(1210, 190, "lambda", COLORS["compute"], "Lambda: BillForgeWorker", "IAM: PdfWorkerRole"))
    elements.append(draw_service(1210, 395, "ses", COLORS["security"], "Amazon SES", "SendRawEmail (PDF & Digest)"))
    elements.append(draw_service(1210, 560, "dlq", COLORS["app"], "SQS Dead-Letter Queue", "billforge-invoice-dlq"))
    elements.append(draw_service(1065, 725, "cloudwatch", COLORS["app"], "Amazon CloudWatch", "EMF Dashboard + Alarm"))
    elements.append(draw_service(1235, 725, "sns", COLORS["app"], "Amazon SNS", "DLQ Alert Topic"))

    # Orthogonal Arrows (carefully routed to avoid any box or line crossing)
    arrows = [
        # 1. Admin -> S3 Website
        draw_arrow([(125, 185), (295, 185)], "1. Open Portal", 242, 174),
        # Admin direct Pre-Signed CSV upload along upper corridor y=122 -> S3 Private
        draw_arrow([(125, 168), (158, 168), (158, 122), (602, 122), (602, 150)], "4. Direct Pre-Signed CSV PUT (300s)", 435, 114),
        # Admin + Auditor -> Cognito Sign In
        draw_arrow([(125, 200), (158, 200), (158, 404), (295, 404)], "2. Admin Sign-In", 245, 394),
        draw_arrow([(125, 420), (295, 420)], "Auditor Sign-In", 245, 437),
        # Auditor authenticated API requests via corridor y=536
        draw_arrow([(125, 436), (172, 436), (172, 540), (310, 540), (310, 610)], "3. Bearer JWT", 248, 530),
        # Public QR Verifier -> API Gateway (horizontal straight)
        draw_arrow([(125, 650), (295, 650)], "GET /api/verify (Public)", 242, 639),
        # Cognito <-> API Gateway vertical JWT check
        draw_arrow([(335, 492), (335, 610)], "JWT Claims", 374, 558),
        # API Gateway -> BillForgeApi Lambda
        draw_arrow([(375, 650), (570, 650)], "Invoke API", 495, 668),
        # BillForgeApi Lambda <-> DynamoDB
        draw_arrow([(650, 650), (845, 650)], "O(1) Ledger & GSI1", 748, 639, bidir=True),
        # BillForgeApi Lambda <-> SSM Parameter Store (vertical)
        draw_arrow([(610, 610), (610, 492)], "Read HMAC Secret", 610, 554),
        # BillForgeApi Lambda -> Private S3 Bucket via left corridor x=442
        draw_arrow([(570, 632), (442, 632), (442, 198), (570, 198)], "Pre-Signed URLs &\nBatch ZIP Exports", 442, 318),
        # Private S3 Bucket -> BillForgeIngest Lambda
        draw_arrow([(650, 190), (845, 190)], "5. s3:ObjectCreated (.csv)", 748, 179),
        # BillForgeIngest Lambda -> SSM Parameter Store via x=735 corridor
        draw_arrow([(845, 206), (735, 206), (735, 420), (650, 420)], "Read Secret &\nSign HMAC", 735, 315),
        # BillForgeIngest Lambda -> SQS Queue (vertical)
        draw_arrow([(885, 262), (885, 380)], "6. SendMessageBatch", 885, 326),
        # BillForgeIngest Lambda -> DynamoDB via shared DDB write bus at x=985 (label high at y=282)
        draw_arrow([(925, 180), (985, 180), (985, 634), (925, 634)], "Write BATCH# &\nQUEUED Invoices", 985, 282),
        # SQS Queue -> BillForgeWorker Lambda via x=1075 corridor
        draw_arrow([(925, 412), (1075, 412), (1075, 198), (1170, 198)], "7. Event Trigger\n(Max 5 msgs)", 1098, 294),
        # BillForgeWorker Lambda -> Private S3 Bucket along top corridor y=140
        draw_arrow([(1210, 150), (1210, 140), (632, 140), (632, 150)], "8a. PutObject PDF (AES-256)", 955, 134),
        # BillForgeWorker Lambda -> DynamoDB joining x=985 bus at y=166
        draw_arrow([(1170, 166), (985, 166)], "8b. Status + SHA-256", 1078, 157),
        # BillForgeWorker Lambda -> Amazon SES -> Buyer Inbox
        draw_arrow([(1210, 262), (1210, 355)], "8c. Attach PDF", 1210, 314),
        draw_arrow([(1250, 395), (1410, 395)], "SES Delivery", 1368, 384),
        # SQS -> Dead-Letter Queue (dashed red)
        draw_arrow([(925, 438), (955, 438), (955, 560), (1170, 560)], "After 3 failures", 1085, 549, dashed=True, color=COLORS["dashed"]),
        # DLQ -> CloudWatch Alarm -> SNS -> Ops Alerts
        draw_arrow([(1210, 632), (1210, 668), (1065, 668), (1065, 686)], "DLQ Depth >= 1", 1138, 660),
        draw_arrow([(1105, 725), (1195, 725)], "Alert", 1150, 714),
        draw_arrow([(1275, 725), (1410, 725)], "SNS Email", 1368, 714),
    ]
    elements.extend(arrows)

    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {WIDTH} {HEIGHT}" '
        f'width="{WIDTH}" height="{HEIGHT}" font-family="Inter, Arial, Helvetica, sans-serif">\n'
        + "\n".join(elements)
        + "\n</svg>\n"
    )


def main() -> None:
    DOCS_DIR.mkdir(parents=True, exist_ok=True)
    SVG_PATH.write_text(build_svg(), encoding="utf-8")
    print(f"Wrote {SVG_PATH}")
    subprocess.run(
        [
            "magick",
            "-density",
            "150",
            str(SVG_PATH),
            "-background",
            "white",
            "-alpha",
            "remove",
            str(PNG_PATH),
        ],
        check=True,
    )
    print(f"Rendered {PNG_PATH}")


if __name__ == "__main__":
    main()
