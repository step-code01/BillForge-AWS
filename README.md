# BillForge

BillForge is an event-driven GST batch invoicing and verification application built on AWS. Users upload a CSV of billing records through the web portal, which triggers parallel serverless workers to generate GST-compliant PDF invoices with embedded QR codes, store them in a private S3 bucket, record SHA-256 checksums in DynamoDB, and optionally email recipients via Amazon SES.

---

## Architecture

```mermaid
flowchart LR
    Browser["Web Console (React + Vite)"] -->|"1. POST /api/batches/upload-url"| APIGW["API Gateway (HTTP API v2)"]
    APIGW --> ApiFn["BillForgeApi Lambda"]
    ApiFn <-->|"Read signing secret"| SSM["SSM Parameter Store"]
    ApiFn -->|"2. Pre-Signed PUT URL"| Browser
    Browser -->|"3. Direct CSV upload"| S3["Private S3 Bucket"]
    S3 -->|"4. s3:ObjectCreated (uploads/*.csv)"| IngestFn["BillForgeIngest Lambda"]
    IngestFn -->|"5. Write Batch & QUEUED Invoices"| DDB["DynamoDB (BillForgeTable)"]
    IngestFn -->|"6. SendMessageBatch"| SQS["SQS Queue"]
    SQS -.->|"After 3 failed attempts"| DLQ["SQS Dead-Letter Queue"]
    DLQ -->|"Metric >= 1"| Alarm["CloudWatch Alarm -> SNS Topic"]
    SQS -->|"7. Event Source Mapping"| WorkerFn["BillForgeWorker Lambda"]
    WorkerFn -->|"8. PutObject (AES-256)"| S3
    WorkerFn -->|"9. Update status + pdf_sha256"| DDB
    WorkerFn -->|"10. Invoice PDF & digest emails"| SES["Amazon SES"]
    WorkerFn -->|"11. JSON logs & EMF metrics"| CW["CloudWatch Dashboard"]
    Verifier["Auditor / Recipient"] -->|"12. GET /api/verify/{invoiceId}?sig=..."| APIGW
```

### Request and Job Flow
1. **Upload URL & Direct S3 Transfer**: The browser sends file metadata (and optional auto-email / mailing-list settings) to `POST /api/batches/upload-url`. `BillForgeApi` creates a `PENDING_UPLOAD` batch entry in DynamoDB and returns a 300-second Pre-Signed `PUT` URL so CSV payloads never pass through API Gateway.
2. **S3 Event Ingestion**: S3 triggers `BillForgeIngest` on `uploads/*.csv`. The handler parses each row using `Decimal` arithmetic (`INTRA` CGST+SGST or `INTER` IGST), computes an HMAC-SHA256 verification signature from the secret stored in SSM Parameter Store, writes `BATCH#` and `INV#` records to DynamoDB, and fans out individual jobs via `sqs:SendMessageBatch`.
3. **Parallel Worker Rendering**: SQS invokes `BillForgeWorker` (`BatchSize: 5`, `ReportBatchItemFailures` enabled). Each worker renders an A4 PDF with `fpdf2` and an embedded QR code (`qrcode`), computes the PDF's SHA-256 digest, writes the file to `invoices/<batch_id>/<invoice_id>.pdf` (`AES256`), and atomically increments DynamoDB batch counters.
4. **Delivery & Exports**: If auto-email is enabled, workers email each buyer's PDF via Amazon SES (`SendRawEmail`) and send a completion digest to the configured mailing list when the last invoice finishes. Completed batches can also be downloaded as a single ZIP bundle (`PDFs + audit_manifest.csv`) or CSV manifest via Pre-Signed `GET` URLs.
5. **Public Verification and Revocation**: Scanning an invoice QR code opens `/verify/<invoice_id>?sig=<hmac>`, which checks the HMAC signature and status against DynamoDB in `O(1)` time. Auditors can also drop a PDF file on the verify page to compare its client-side Web Crypto SHA-256 hash byte-for-byte against `pdf_sha256` in DynamoDB. Organizers can revoke an issued invoice (`POST /api/invoices/{id}/revoke`), causing subsequent QR checks to return `REVOKED` with the revocation reason and timestamp.

---

## Course and AWS Mapping (UCS531 / AWS Academy)

| Area | Implementation |
| :--- | :--- |
| **Compute & Elasticity** | `AWS Lambda` (`api`, `ingest`, `worker`) triggered asynchronously by S3 and SQS, scaling out during batch bursts and costing nothing while idle. |
| **Storage & Lifecycle** | Private `Amazon S3` bucket (`PublicAccessBlock` enabled, `AES256` encryption) with 300s Pre-Signed URLs and lifecycle rules expiring `uploads/` (30 days) and `exports/` (7 days). |
| **Messaging & Fault Tolerance** | `Amazon SQS` with `maxReceiveCount: 3` redrive to a Dead-Letter Queue (`billforge-invoice-dlq`), monitored by a CloudWatch Alarm linked to an `Amazon SNS` topic. |
| **NoSQL Data Modeling** | Single-table `Amazon DynamoDB` (`PK`, `SK`, and `GSI1`) using `PAY_PER_REQUEST` billing, atomic `ADD` counters, and indexed queries for batches, invoices, and email logs. |
| **IAM & Secrets** | Three separate IAM roles (`ApiHandlerRole`, `BatchIngestRole`, `PdfWorkerRole`) scoped to exact S3 prefixes (`uploads/*`, `invoices/*`, `exports/*`); HMAC secret stored in `AWS SSM Parameter Store` (`/<project>/signing-secret`). |
| **Observability** | Structured JSON logs and CloudWatch Embedded Metric Format (EMF) custom metrics (`InvoiceRenderDurationMs`, `InvoicesGenerated`, `InvoicesFailed`, `BatchRowCount`) graphed on `billforge-observability`. |

### Why Lambda instead of EC2?
Batch invoicing is sporadic: idle most of the time, followed by bursts of 15 to 500 documents. SQS + Lambda parallelizes workers automatically within the AWS Free Tier (`1M` requests/month) without paying for idle EC2 instances or OS maintenance. EC2 Auto Scaling workers would only be needed if single-document jobs exceeded Lambda's 15-minute limit or required heavy browser engines such as Chromium.

---

## Repository Layout

```text
AWSProject/
├── backend/
│   ├── src/
│   │   ├── common/          # Config + SSM loader, GST Decimal models, HMAC/SHA-256, SES mailer, EMF metrics, storage
│   │   ├── ingest/          # S3 ObjectCreated handler -> DynamoDB + SQS fan-out
│   │   ├── worker/          # SQS worker -> fpdf2 PDF/QR generator -> S3 + DDB + SES
│   │   └── api/             # HTTP API v2 router (upload-url, batches, ZIP/CSV export, mail dispatch, verify)
│   ├── local_server.py      # Local HTTP server + ThreadPoolExecutor SQS & outbox simulator
│   └── tests/               # pytest + moto tests (S3, SQS, DynamoDB, SSM, SES)
├── frontend/                # React 19 + TypeScript + Vite console (Overview, Create Batch, Monitor, History, Verify)
├── infra/template.yaml      # CloudFormation stack (24 AWS resources, 9 outputs)
├── scripts/                 # package_lambdas.py, deploy.py, destroy.py
└── sample_data/             # 15 GST invoice test rows (INTRA CGST+SGST & INTER IGST)
```

---

## Running Locally

The backend includes a local simulator (`BILLFORGE_MODE=local`) backed by `backend/.local_data/` (filesystem S3, JSON DynamoDB store, `.eml` outbox, and a 4-thread worker pool).

### 1. Start the Backend
```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements-dev.txt
python3 local_server.py
```
Runs on `http://127.0.0.1:8000`.

### 2. Start the Frontend
```bash
cd frontend
npm install
npm run dev
```
Open `http://localhost:5173`.

### 3. Run Tests and Build Check
```bash
backend/.venv/bin/pytest -v backend/tests/
cd frontend && npm run build
```

---

## Deploying to AWS

Configure your AWS credentials (`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`), then run:

```bash
python3 scripts/deploy.py \
  --region ap-south-1 \
  --alert-email you@example.com \
  --sender-email verified-sender@example.com
```

`deploy.py` packages Linux x86_64 Python 3.12 dependencies into `dist/lambda_bundle.zip`, deploys `infra/template.yaml` via CloudFormation (`CAPABILITY_NAMED_IAM`), builds the React bundle with `VITE_API_BASE_URL` set to the live API Gateway URL, uploads the static site to S3, and prints the portal, API, SNS, and CloudWatch URLs.

If `--sender-email` is omitted (or not yet verified in Amazon SES), PDF generation continues normally and email dispatches are logged as `SIMULATED` instead of failing workers.

### Teardown
Empties the storage, portal, and artifacts S3 buckets and deletes the CloudFormation stack:

```bash
python3 scripts/destroy.py --region ap-south-1
```

---

## Live Demo Walkthrough

1. **Preflight & Batch Creation**: Open `/batches/new`, load `sample_data/sample_invoices.csv` (or click **Generate 25-Row Demo**), inspect the client-side GST totals and row validation preview, optionally enable Amazon SES delivery + a mailing list, and click **Launch Batch Job**.
2. **Live Execution & CloudWatch**: Watch progress advance on `/batches/<batch_id>`. On AWS, open the CloudWatch Dashboard (`billforge-observability`) to inspect SQS queue depth, worker invocations, and `InvoiceRenderDurationMs`.
3. **Private Downloads & Batch Archives**: Click **Export ZIP** to download all PDFs plus `audit_manifest.csv` via a 300-second Pre-Signed URL, or open **Actions** to export the CSV manifest or dispatch emails.
4. **Two-Layer Verification**: Open **Verify** on any invoice to view the `/verify/<id>?sig=<hmac>` certificate from DynamoDB. Altering a character in `?sig=` triggers `TAMPERED`, and dropping a 1-byte modified PDF into the browser Web Crypto check catches binary tampering immediately.
5. **IAM, SSM, and DLQ/SNS**: In the AWS Console, inspect the three prefix-scoped IAM roles, `/billforge/signing-secret` in SSM Parameter Store, and the CloudWatch DLQ Alarm wired to SNS.
