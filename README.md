# BillForge: Event-Driven Cloud Batch Invoice Generator & QR Verification Engine on AWS

**BillForge** is a decoupled, event-driven serverless cloud application on AWS designed for small businesses, freelancers, and college event finance teams to automate bulk GST invoice PDF generation, batch ZIP archiving, automated Amazon SES email dispatch, least-privilege cloud security, and real-time public cryptographic authenticity verification.

---

## Architecture Overview

```mermaid
flowchart LR
    User["Organizer Browser (React SPA)"] -->|"1. POST /api/batches/upload-url"| APIGW["Amazon API Gateway (HTTP API v2)"]
    APIGW --> ApiLambda["BillForgeApi Lambda"]
    ApiLambda <-->|"Read Signing Secret"| SSM["AWS SSM Parameter Store"]
    ApiLambda -->|"2. Pre-Signed PUT URL"| User
    User -->|"3. Direct CSV PUT"| S3Raw["Private S3 Bucket (uploads/)"]
    S3Raw -->|"4. s3:ObjectCreated Event"| IngestLambda["BillForgeIngest Lambda"]
    IngestLambda -->|"5. Write Batch & QUEUED Invoices"| DDB["Amazon DynamoDB (BillForgeTable)"]
    IngestLambda -->|"6. Fan-out SendMessageBatch"| SQS["Amazon SQS (Invoice Queue)"]
    SQS -.->|"After 3 Retries"| DLQ["Amazon SQS (Dead-Letter Queue)"]
    DLQ -->|"Metric >= 1"| CWAlarm["CloudWatch Alarm -> SNS Email"]
    SQS -->|"7. Parallel Event Source Mapping"| WorkerLambda["BillForgeWorker Lambda (fpdf2 + qrcode)"]
    WorkerLambda -->|"8. PutObject (AES-256)"| S3Pdf["Private S3 Bucket (invoices/ & exports/)"]
    WorkerLambda -->|"9. Update COMPLETED + pdf_sha256"| DDB
    WorkerLambda -->|"10. Automated PDF & Digest Emails"| SES["Amazon SES"]
    WorkerLambda -->|"11. EMF Metrics & JSON Logs"| CW["Amazon CloudWatch Dashboard"]
    Auditor["Recipient / Auditor (QR Scan)"] -->|"12. GET /api/verify/{invoiceId}?sig=..."| APIGW
    ApiLambda <-->|"13. O(1) GetItem / Presigned GET"| DDB
```

---

## UCS531 (Cloud Computing) & AWS Academy Alignment

| Course / Syllabus Topic | BillForge Implementation |
| :--- | :--- |
| **Classification of Cloud Implementations & AWS Core** | Serverless FaaS (`AWS Lambda`), Managed Object Storage (`Amazon S3`), Queueing (`Amazon SQS` + `DLQ`), Email/Alerts (`Amazon SES` + `Amazon SNS`), NoSQL (`Amazon DynamoDB`). |
| **RESTful Web Services** | `Amazon API Gateway (HTTP API v2)` fronting `api_handler` Lambda (`/api/batches/upload-url`, `/api/batches`, `/api/batches/{id}/download-zip`, `/api/batches/{id}/audit-csv`, `/api/batches/{id}/dispatch-emails`, `/api/invoices/{id}/download`, `/api/verify/{id}`). |
| **Messaging in the Cloud & Fault Tolerance** | Asynchronous S3 Event Notifications + SQS `SendMessageBatch` fan-out + `ReportBatchItemFailures` partial batch retries + Dead-Letter Queue (`maxReceiveCount: 3`) + CloudWatch Alarm to SNS topic. |
| **AWS IAM, Secrets & Cloud Security** | 3 distinct least-privilege IAM roles (`ApiHandlerRole`, `BatchIngestRole`, `PdfWorkerRole`) scoped to exact S3 prefixes (`uploads/*`, `invoices/*`, `exports/*`); HMAC secret stored in **AWS SSM Parameter Store** (`/<project>/signing-secret`); private S3 buckets with `PublicAccessBlock` + 300s expiring Pre-Signed URLs; HMAC-SHA256 QR signatures & SHA-256 PDF binary hashing. |
| **NoSQL Databases** | Single-table `Amazon DynamoDB` design (`PK`, `SK`, and `GSI1`) storing batches, invoices, and email dispatch logs with `PAY_PER_REQUEST` capacity, atomic `ADD` progress counters, and `O(1)` verification lookups. |
| **Elasticity, Resource Scheduling & Cost Management** | SQS Event Source Mapping automatically scales parallel `BillForgeWorker` Lambda concurrency during batch spikes and scales to zero (`$0` idle compute) when idle; S3 lifecycle rules auto-expire raw CSVs (30d) and ZIP exports (7d). |

### Architectural Trade-off: FaaS (AWS Lambda) vs. IaaS (Amazon EC2)
- **Why Lambda was chosen**: Bulk invoice generation is bursty (idle 99% of the time, then 50–500 jobs arrive in seconds). Lambda + SQS scales horizontally on demand within AWS Free Tier (`1M` free requests/month) with zero idle server cost or OS patching.
- **When EC2 would be chosen**: If batches routinely ran >15 minutes per single file or required heavy native headless-browser rendering pools (`wkhtmltopdf`/Chromium), an Auto Scaling Group of EC2 spot workers polling SQS would be preferable.

---

## Project Structure

```text
AWSProject/
├── backend/
│   ├── src/
│   │   ├── common/          # Config + SSM resolver, Decimal GST models, HMAC/SHA256, SES mailer, EMF metrics, storage
│   │   ├── ingest/          # S3 ObjectCreated -> CSV validation -> DynamoDB -> SQS fan-out
│   │   ├── worker/          # SQS worker -> fpdf2 GST PDF + QR generator -> S3 + DynamoDB + SES
│   │   └── api/             # API Gateway HTTP API v2 REST router (incl. ZIP archive & email dispatch)
│   ├── local_server.py      # Local HTTP server + ThreadPoolExecutor SQS & Outbox simulator
│   └── tests/               # pytest + moto unit & end-to-end AWS pipeline tests
├── frontend/                # React 19 + TypeScript + Vite SPA (with Web Crypto PDF tamper check)
├── infra/template.yaml      # Complete AWS CloudFormation stack + SSM + SES + CloudWatch Dashboard + SNS DLQ Alarm
├── scripts/                 # package_lambdas.py, deploy.py, destroy.py
└── sample_data/             # 15 realistic Indian GST invoice rows (INTRA CGST+SGST & INTER IGST)
```

---

## Quick Start (Local Development Mode)

### 1. Start the Backend Local Server
```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements-dev.txt
python3 local_server.py
```
The local API + simulated S3 server listens on `http://127.0.0.1:8000` (and writes simulated `.eml` dispatches to `backend/.local_data/outbox/`).

### 2. Start the Frontend Portal
```bash
cd frontend
npm install
npm run dev
```
Open `http://localhost:5173`.

### 3. Run Automated Tests
```bash
backend/.venv/bin/pytest -v backend/tests/
cd frontend && npm run build
```

---

## Deploy to Personal AWS Free Tier Account

Ensure your AWS credentials (`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`) are configured, then run:

```bash
python3 scripts/deploy.py \
  --region ap-south-1 \
  --alert-email you@example.com \
  --sender-email verified-sender@example.com
```
*(Note: `--sender-email` must be a verified identity in **Amazon SES** in the target region to send live emails; if omitted, emails are logged safely as `SIMULATED` without blocking PDF generation.)*

### Clean Teardown
```bash
python3 scripts/destroy.py --region ap-south-1
```

---

## Live Viva Demonstration Script

1. **Direct S3 Pre-Signed Upload & Mailing-List Config**: Enable **"Auto-email invoice PDFs to buyers and send a completion digest to mailing list"**, enter a finance mailing list, and click **Run 25-Invoice Demo** (or upload `sample_data/sample_invoices.csv`). Show `POST /api/batches/upload-url` followed by direct `PUT` to S3.
2. **Elastic Parallel Workers & CloudWatch**: Watch progress reach `25 / 25 COMPLETED`. Open the AWS **CloudWatch Dashboard** (`billforge-observability`) to show the SQS queue spike, parallel Lambda worker invocations, and custom `InvoiceRenderDurationMs` EMF metrics.
3. **Batch ZIP Export & Automated Dispatch**: Click **Export Batch Archive (ZIP)** to download a single Pre-Signed ZIP containing all PDFs + `audit_manifest.csv`, inspect the **Email Dispatch Log**, or use **Dispatch Emails** to send/re-send a batch digest to any mailing list.
4. **Two-Layer Tamper Verification**:
   - Click **Verify** (or scan a PDF's QR code) to open `/verify/<invoice_id>?sig=<hmac>` and show **Cryptographic Proof Verified · 0 Discrepancies**.
   - Alter 1 character in `?sig=` to trigger **Tamper Warning · HMAC Signature Mismatch**.
   - Upload the genuine PDF vs. a 1-byte altered copy in **PDF Binary Integrity Check** (`crypto.subtle.digest`) to prove byte-level tamper detection.
5. **AWS Security & Fault Tolerance (Console Walkthrough)**:
   - **IAM & SSM**: Show the 3 scoped IAM roles and `/billforge/signing-secret` in AWS SSM Parameter Store.
   - **SQS DLQ + SNS**: Explain `maxReceiveCount: 3` + CloudWatch DLQ Alarm (`ApproximateNumberOfMessagesVisible >= 1`) → SNS email notification (demonstrable organically by sending 1 malformed JSON message from the AWS SQS Console).
