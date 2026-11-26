# BillForge

BillForge is an event-driven GST batch invoicing and verification platform built on AWS. Admins upload a billing CSV in the web console, trigger parallel Lambda workers over SQS to render signed PDF invoices with QR codes, store them in private S3, record SHA-256 checksums in DynamoDB, and optionally email buyers via Amazon SES.

---

## Project Proposal

### Problem Statement
Issuing GST invoices in batches from spreadsheets inside a synchronous web server often leads to request timeouts, whole-batch failures when one row has invalid data, manual email follow-ups, and no reliable way to detect whether an invoice PDF was edited or revoked after issue.

### Objectives
- **Serverless Batch Processing**: Upload CSVs directly to private S3 using Pre-Signed PUT URLs, then process rows asynchronously with SQS and Lambda so bad rows fail independently without blocking valid invoices.
- **Cryptographic Verification & Revocation**: Sign every invoice with HMAC-SHA256 (key stored in SSM Parameter Store), save each PDF's SHA-256 digest in DynamoDB, embed a verification QR code in the PDF, and allow organizers to revoke issued invoices.
- **Role-Based Access & IAM Isolation**: Separate user permissions with Amazon Cognito (`Admin` vs `Auditor`) and isolate backend Lambdas with three prefix-scoped IAM roles, while keeping QR verification public (`/verify`).
- **Observability & IaC**: Track queue depth, worker errors, and render latency in CloudWatch, alert on Dead-Letter Queue messages via SNS, and provision the full stack in CloudFormation.

---

## System Architecture

![BillForge Serverless AWS Architecture](docs/architecture.png)

### Flow Summary
1. **Auth & Upload URL**: Users sign in through Amazon Cognito (`Admin` or `Auditor`). An `Admin` runs client-side CSV preflight checks in the Create Batch modal and gets a 300-second Pre-Signed PUT URL from `BillForgeApi`.
2. **S3 Event Ingestion**: Uploading the CSV to `uploads/*.csv` triggers `BillForgeIngest`, which validates rows with `Decimal` GST math (`CGST+SGST` or `IGST`), computes the HMAC signature, writes `BATCH#` and `INV#` rows to DynamoDB, and pushes jobs to SQS.
3. **Worker Rendering & SES**: `BillForgeWorker` pulls up to 5 SQS messages at a time, generates the A4 PDF (`fpdf2`) and QR code (`qrcode`), saves the PDF (`AES256`) to `invoices/`, updates DynamoDB counters and `pdf_sha256`, and optionally emails buyers via SES. Failed jobs go to the DLQ after 3 retries and trigger a CloudWatch + SNS alert.
4. **Inspection & Verification**: Authorized users preview PDFs inline inside the Invoice Inspector modal (`?inline=1`) or export ZIP/Audit CSV bundles. Anyone scanning a QR code can verify the HMAC signature and check the file's SHA-256 hash on `/verify` without logging in.

### AWS Services Used

| Service | Purpose |
| :--- | :--- |
| **Amazon S3** | Static frontend hosting + private encrypted storage (`uploads/`, `invoices/`, `exports/`). |
| **Amazon Cognito & API Gateway** | HTTP API v2 with a JWT authorizer enforcing `Admin` and `Auditor` group roles. |
| **AWS Lambda & IAM** | `api`, `ingest`, and `worker` functions with separate least-privilege IAM execution roles. |
| **Amazon SQS & SNS** | Async invoice queue with `maxReceiveCount: 3` DLQ redrive and SNS failure alerts. |
| **Amazon DynamoDB & SSM** | Single-table ledger (`PK`, `SK`, `GSI1`) and `/<project>/signing-secret` parameter. |
| **Amazon SES & CloudWatch** | Buyer PDF emails, batch digests, EMF custom metrics, and DLQ alarm dashboard. |

---

## Cloud Deployment & Demonstration

### Deploying to AWS
Configure AWS credentials (`~/.aws/credentials` or `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`) and run:

```bash
backend/.venv/bin/python scripts/deploy.py \
  --region ap-south-1 \
  --alert-email ops@example.com \
  --sender-email verified-sender@example.com
```

`deploy.py` bundles Lambda dependencies, deploys `infra/template.yaml` via CloudFormation (`CAPABILITY_NAMED_IAM`), creates Cognito demo accounts (`admin@billforge.dev` / `Admin@123` for `Admin` and `auditor@billforge.dev` / `Auditor@123` for `Auditor`), builds the React app with the live API endpoint, and uploads `frontend/dist` to S3. If `--sender-email` is omitted, PDFs still generate normally and emails log as `SIMULATED`.

### Working Screenshots

#### 1. Create Batch Overlay (CSV Preflight)
![Create Batch Overlay](docs/screenshots/create-batch-overlay.png)
Modal dialog for uploading or loading a sample GST CSV, checking client-side GST totals, and choosing S3 archival or SES delivery.

#### 2. Batch Execution Monitor
![Batch Execution Monitor](docs/screenshots/batch-dashboard.png)
Live batch dashboard showing processed PDF counts, worker render time, total GST billed, ZIP/Audit CSV actions, and streamlined `Inspect` + `PDF` row buttons.

#### 3. Invoice Inspector Overlay & Inline PDF Preview
![Invoice Inspector Overlay](docs/screenshots/invoice-inspector.png)
Clicking an invoice opens its actions (`Download PDF`, `Open Verify Page`, `Copy Verify URL`, `Revoke Invoice`), SHA-256 metadata, and an inline PDF preview.

---

## Running Locally, Tests & Teardown

### Local Development
Run the local AWS simulator (`backend/.local_data/`) and Vite frontend in two terminals:

```bash
# Terminal 1: Local API, S3, DynamoDB, SES outbox & 4-thread worker simulator (http://127.0.0.1:8000)
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements-dev.txt
python3 local_server.py

# Terminal 2: React Console (http://localhost:5173)
cd frontend
npm install
npm run dev
```

Local sign-in uses the same demo accounts: `admin@billforge.dev` (`Admin@123`) and `auditor@billforge.dev` (`Auditor@123`).

### Tests & Build Verification

```bash
backend/.venv/bin/pytest -v backend/tests/
cd frontend && npm run build
```

### Teardown

```bash
backend/.venv/bin/python scripts/destroy.py --region ap-south-1
```

---

## Project Directory Structure

```text
AWSProject/
├── backend/
│   ├── src/
│   │   ├── api/             # HTTP API v2 router, RBAC checks, Pre-Signed URLs, ZIP/CSV export, verify
│   │   ├── common/          # Auth/JWT helpers, SSM config, GST Decimal models, mailer, PDF & QR generator, storage
│   │   ├── ingest/          # S3 ObjectCreated CSV parser, HMAC signing, SQS fan-out
│   │   └── worker/          # SQS consumer, PDF/QR rendering, S3 upload, DynamoDB updates, SES email
│   ├── tests/               # pytest + moto integration and unit tests
│   ├── local_server.py      # Local HTTP server + ThreadPoolExecutor worker simulator
│   ├── pytest.ini
│   ├── requirements.txt     # Lambda runtime dependencies
│   └── requirements-dev.txt # Runtime + pytest/moto test dependencies
├── docs/
│   ├── screenshots/         # Live application screenshots for documentation
│   ├── architecture.png     # AWS architecture diagram (raster)
│   └── architecture.svg     # AWS architecture diagram (vector)
├── frontend/
│   ├── src/
│   │   ├── api/             # Typed API client & auth token handling
│   │   ├── components/      # BillForge SVG mark & shared UI assets
│   │   ├── context/         # AuthContext, CreateBatchModalContext, SidebarContext
│   │   ├── pages/           # Overview, Batches, CreateBatch, Dashboard, Verify, Login
│   │   ├── styles/          # Light & dark theme design tokens and responsive layout CSS
│   │   └── utils/           # Client-side CSV preflight parser & sample dataset generators
│   ├── index.html
│   ├── package.json
│   └── vite.config.ts
├── infra/
│   └── template.yaml        # CloudFormation stack (S3, Cognito, API Gateway, Lambda, IAM, SQS/DLQ, DDB, SSM, CloudWatch, SNS)
├── sample_data/
│   └── sample_invoices.csv  # 15-row sample GST dataset (INTRA & INTER)
├── scripts/
│   ├── deploy.py            # CloudFormation deployer, Cognito demo user seeder, and frontend S3 sync
│   ├── destroy.py           # Bucket cleanup and CloudFormation stack teardown
│   └── package_lambdas.py   # Linux x86_64 Python 3.12 Lambda bundle builder
└── README.md
```
