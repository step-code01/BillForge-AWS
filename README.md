# BillForge

BillForge is an event-driven GST batch invoicing, delivery, and cryptographic verification system built on serverless AWS services. Teams upload a billing CSV through the web console, trigger parallel Lambda workers over SQS to generate signed A4 PDF invoices with QR verification codes, archive documents in a private S3 bucket, log SHA-256 checksums in DynamoDB, and optionally dispatch invoices via Amazon SES.

---

## Project Proposal

### Problem Statement
Organizations, event committees, and small SaaS teams frequently issue dozens or hundreds of GST invoices at once from spreadsheet exports. Generating PDFs manually or inside a synchronous web server creates slow request timeouts, brittle error handling when a single row is malformed, duplicate manual emailing, and no reliable way for recipients or auditors to confirm later whether an invoice PDF was forged, altered, or cancelled after issue.

### Objectives
1. **Asynchronous Batch Processing**: Accept CSV billing uploads directly into private Amazon S3 via short-lived Pre-Signed PUT URLs, then fan out per-invoice PDF rendering across Amazon SQS and AWS Lambda so single bad rows are isolated without blocking a batch.
2. **Cryptographic Integrity & Revocation**: Sign every invoice record with an HMAC-SHA256 signature backed by AWS SSM Parameter Store, store each generated PDF's binary SHA-256 digest in Amazon DynamoDB, embed a verification QR code in every PDF, and support explicit post-issue revocation (`COMPLETED` -> `REVOKED`).
3. **Role-Based Access & Least-Privilege Security**: Enforce service-to-service isolation using three prefix-scoped IAM execution roles (one per Lambda) and end-user RBAC (`Admin` vs `Auditor`) using Amazon Cognito User Pools and an API Gateway JWT Authorizer, while keeping `/verify/<invoice_id>` public for QR scans.
4. **Operational Observability & Automated Provisioning**: Emit structured JSON and CloudWatch Embedded Metric Format (EMF) logs, monitor failed jobs with an SQS Dead-Letter Queue alarm connected to Amazon SNS, and package the entire stack as repeatable Infrastructure as Code (`infra/template.yaml`).

---

## System Architecture

![BillForge Serverless AWS Architecture](docs/architecture.png)

### How the Pipeline Works
1. **Sign-In & Preflight**: Organizers (`Admin`) and read-only reviewers (`Auditor`) sign in via Amazon Cognito (`USER_PASSWORD_AUTH`) and receive a JWT IdToken verified by API Gateway HTTP API v2. Admins open the Create Batch modal, run client-side CSV validation and GST estimation in the browser, and request a 300-second Pre-Signed PUT URL from `POST /api/batches/upload-url`.
2. **Direct S3 Upload & Event Ingestion**: The browser uploads the CSV straight to private S3 (`uploads/<batch_id>/<file>.csv`), keeping raw CSV payloads out of API Gateway. An `s3:ObjectCreated` notification triggers `BillForgeIngest`, which validates rows with fixed-point `Decimal` GST arithmetic (`CGST+SGST` for intra-state, `IGST` for inter-state), reads the HMAC key from SSM Parameter Store, writes `BATCH#` and `INV#` records to DynamoDB, and enqueues work via `sqs:SendMessageBatch`.
3. **Parallel Worker Rendering & Email Delivery**: Amazon SQS invokes `BillForgeWorker` (`BatchSize: 5`, `ReportBatchItemFailures` enabled). Each worker renders an A4 PDF (`fpdf2`) with an embedded verification QR code (`qrcode`), records the PDF's SHA-256 digest, uploads the object to `invoices/<batch_id>/<invoice_id>.pdf` (`AES256`), atomically updates DynamoDB batch counters, and optionally mails buyer PDFs plus a completion digest through Amazon SES (`SendRawEmail`). Failed jobs retry up to 3 times before moving to the DLQ and triggering a CloudWatch Alarm + SNS notification.
4. **Inspection, Export & Public Verification**: Authorized console users inspect any invoice inside a modal viewer (`GET /api/invoices/{id}/download?inline=1`), download single PDFs or batch ZIP/Audit CSV bundles via 300-second Pre-Signed GET URLs, and (for Admins) revoke invoices or dispatch email digests. Recipients scan the invoice QR code to open `/verify/<invoice_id>?sig=<hmac>` (no sign-in required) and can drop the PDF file into the browser to verify its Web Crypto SHA-256 hash against DynamoDB.

### Service Mapping & Security Separation

| Layer | AWS Service | Purpose |
| :--- | :--- | :--- |
| **Frontend Hosting** | Amazon S3 (Static Website) | Hosts the React 19 + TypeScript + Vite console bundle. |
| **User Authentication & RBAC** | Amazon Cognito + API Gateway JWT Authorizer | Separates `Admin` (full create/mail/revoke access) from `Auditor` (read-only inspection, PDF preview, Audit CSV export; `403` on mutations). |
| **Compute & IAM Isolation** | AWS Lambda (`api`, `ingest`, `worker`) | Three scoped IAM roles: `BatchIngestRole` reads `uploads/*`, `PdfWorkerRole` writes only `invoices/*`, `ApiHandlerRole` issues Pre-Signed URLs and exports. |
| **Storage & Lifecycle** | Private Amazon S3 (`AES256`) | `PublicAccessBlock` enabled on all objects; lifecycle rules expire raw `uploads/` after 30 days and `exports/` after 7 days. |
| **Queueing & Fault Tolerance** | Amazon SQS + DLQ + SNS | Decouples burst batches from worker concurrency; redrives failed messages after 3 attempts to `billforge-invoice-dlq` with CloudWatch Alarm alerting. |
| **Ledger & Secrets** | Amazon DynamoDB + SSM Parameter Store | Single-table design (`PK`, `SK`, `GSI1`) with atomic counters; `/<project>/signing-secret` stored as an SSM parameter. |
| **Observability** | Amazon CloudWatch | `billforge-observability` dashboard tracking SQS queue/DLQ depth, Lambda errors, `InvoiceRenderDurationMs`, and throughput metrics. |

---

## Cloud Deployment & Demonstration

### 1. Deploying to AWS
Configure AWS credentials (`~/.aws/credentials` or `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`) and run the deployer from the repository root:

```bash
backend/.venv/bin/python scripts/deploy.py \
  --region ap-south-1 \
  --alert-email ops@example.com \
  --sender-email verified-sender@example.com
```

`scripts/deploy.py` bundles Linux x86_64 Lambda dependencies into `dist/lambda_bundle.zip`, deploys `infra/template.yaml` via CloudFormation (`CAPABILITY_NAMED_IAM`), seeds Cognito demo users (`admin@billforge.dev` / `Admin@123` in `Admin`, `auditor@billforge.dev` / `Auditor@123` in `Auditor`), builds the Vite app with `VITE_API_BASE_URL` pointing to API Gateway, syncs `frontend/dist` to S3, and prints the live portal, API, Cognito, SNS, and CloudWatch URLs.

If `--sender-email` is omitted (or unverified in SES), PDF generation completes normally and SES dispatches are recorded as `SIMULATED` in the batch Email Log.

### 2. Working Demonstration Screenshots

#### 1) Create Batch Overlay with CSV Preflight Validation
![Create Batch Overlay Modal](docs/screenshots/create-batch-overlay.png)
Clicking **+ Create Batch** opens a modal dialog where organizers drop a billing CSV or load the built-in 15-row GST dataset, inspect client-side GST totals and row validation errors before upload, and choose S3 archival or Amazon SES auto-delivery.

#### 2) Batch Execution Monitor & Ledger Table
![Batch Execution Monitor](docs/screenshots/batch-dashboard.png)
Once ingested via S3 and SQS workers, the batch dashboard displays processed PDF counts, worker render latency, total GST billed, batch-level ZIP/Audit CSV/SES actions, and per-invoice `Inspect` + `PDF` controls.

#### 3) Invoice Inspector Overlay with Actions & Inline PDF Preview
![Invoice Inspector Overlay](docs/screenshots/invoice-inspector.png)
Clicking any row (or **Inspect**) opens an overlay combining invoice actions (**Download PDF**, **Open Verify Page**, **Copy Verify URL**, **Revoke Invoice**), key tax/SHA-256 metadata, and an inline Pre-Signed PDF viewer rendered directly inside the modal.

---

## Running Locally, Tests & Teardown

### Local Development Mode
The backend ships with a local AWS simulator (`BILLFORGE_MODE=local` stored in `backend/.local_data/`) emulating S3 folders, DynamoDB records, a 4-thread SQS worker pool, `.eml` mail outbox files, and local HMAC-signed JWT authentication.

```bash
# Terminal 1: API & Local Worker Simulator (http://127.0.0.1:8000)
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements-dev.txt
python3 local_server.py

# Terminal 2: React + Vite Console (http://localhost:5173)
cd frontend
npm install
npm run dev
```

Demo sign-in credentials work identically in both Local mode and Cognito on AWS:
- **Admin**: `admin@billforge.dev` / `Admin@123`
- **Auditor**: `auditor@billforge.dev` / `Auditor@123`

### Verification Suite
Run the end-to-end `pytest` + `moto` AWS integration suite (S3, SQS, DynamoDB, SSM, SES, RBAC `401`/`403`/`200`, inline PDF links, and revocation) and the frontend production build:

```bash
backend/.venv/bin/pytest -v backend/tests/
cd frontend && npm run build
```

### Stack Teardown
Empty the storage, portal, and artifacts S3 buckets and delete the CloudFormation stack cleanly:

```bash
backend/.venv/bin/python scripts/destroy.py --region ap-south-1
```
