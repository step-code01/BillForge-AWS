"""End-to-end AWS pipeline test using moto (S3, SQS, DynamoDB, SSM, SES)."""

from __future__ import annotations

import io
import json
import urllib.parse
import zipfile
from pathlib import Path

import boto3
from moto import mock_aws

from api.handler import lambda_handler as api_handler
from common.config import clear_ssm_cache
from ingest.handler import lambda_handler as ingest_handler
from worker.handler import lambda_handler as worker_handler


@mock_aws
def test_full_event_driven_aws_pipeline(monkeypatch) -> None:
    clear_ssm_cache()
    region = "us-east-1"
    bucket_name = "billforge-test-bucket"
    table_name = "BillForgeTestTable"
    ssm_param_name = "/billforge/signing-secret"
    secret = "test-hmac-secret-from-ssm-123"
    sender_email = "billing@billforge.test"

    monkeypatch.setenv("AWS_DEFAULT_REGION", region)
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "testing")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "testing")
    monkeypatch.setenv("BILLFORGE_MODE", "aws")
    monkeypatch.setenv("S3_BUCKET", bucket_name)
    monkeypatch.setenv("DDB_TABLE", table_name)
    monkeypatch.setenv("SIGNING_SECRET", "fallback-should-not-be-used")
    monkeypatch.setenv("SIGNING_SECRET_PARAM", ssm_param_name)
    monkeypatch.setenv("SES_SENDER_EMAIL", sender_email)
    monkeypatch.setenv("FRONTEND_BASE_URL", "https://portal.billforge.test")

    # Provision mocked AWS resources (S3, SQS, DDB, SSM, SES)
    ssm = boto3.client("ssm", region_name=region)
    ssm.put_parameter(Name=ssm_param_name, Value=secret, Type="String")

    ses = boto3.client("ses", region_name=region)
    ses.verify_email_identity(EmailAddress=sender_email)

    s3 = boto3.client("s3", region_name=region)
    s3.create_bucket(Bucket=bucket_name)

    sqs = boto3.client("sqs", region_name=region)
    queue_url = sqs.create_queue(QueueName="billforge-test-queue")["QueueUrl"]
    monkeypatch.setenv("SQS_QUEUE_URL", queue_url)

    ddb = boto3.client("dynamodb", region_name=region)
    ddb.create_table(
        TableName=table_name,
        BillingMode="PAY_PER_REQUEST",
        AttributeDefinitions=[
            {"AttributeName": "PK", "AttributeType": "S"},
            {"AttributeName": "SK", "AttributeType": "S"},
            {"AttributeName": "GSI1PK", "AttributeType": "S"},
            {"AttributeName": "GSI1SK", "AttributeType": "S"},
        ],
        KeySchema=[
            {"AttributeName": "PK", "KeyType": "HASH"},
            {"AttributeName": "SK", "KeyType": "RANGE"},
        ],
        GlobalSecondaryIndexes=[
            {
                "IndexName": "GSI1",
                "KeySchema": [
                    {"AttributeName": "GSI1PK", "KeyType": "HASH"},
                    {"AttributeName": "GSI1SK", "KeyType": "RANGE"},
                ],
                "Projection": {"ProjectionType": "ALL"},
            }
        ],
    )

    # 0. Verify unauthenticated workspace route returns 401 and RBAC login works
    unauth_resp = api_handler(
        {
            "rawPath": "/api/batches",
            "requestContext": {"http": {"method": "GET"}},
        }
    )
    assert unauth_resp["statusCode"] == 401

    auditor_login = api_handler(
        {
            "rawPath": "/api/auth/login",
            "requestContext": {"http": {"method": "POST"}},
            "body": json.dumps(
                {"email": "auditor@billforge.dev", "password": "Auditor@123"}
            ),
            "isBase64Encoded": False,
        }
    )
    assert auditor_login["statusCode"] == 200
    auditor_payload = json.loads(auditor_login["body"])
    assert auditor_payload["user"]["role"] == "Auditor"
    auditor_headers = {"Authorization": f"Bearer {auditor_payload['token']}"}

    auditor_upload_denied = api_handler(
        {
            "rawPath": "/api/batches/upload-url",
            "requestContext": {"http": {"method": "POST"}},
            "headers": auditor_headers,
            "body": json.dumps({"filename": "denied.csv"}),
            "isBase64Encoded": False,
        }
    )
    assert auditor_upload_denied["statusCode"] == 403

    admin_login = api_handler(
        {
            "rawPath": "/api/auth/login",
            "requestContext": {"http": {"method": "POST"}},
            "body": json.dumps({"email": "admin@billforge.dev", "password": "Admin@123"}),
            "isBase64Encoded": False,
        }
    )
    assert admin_login["statusCode"] == 200
    admin_payload = json.loads(admin_login["body"])
    assert admin_payload["user"]["role"] == "Admin"
    admin_headers = {"Authorization": f"Bearer {admin_payload['token']}"}

    # 1. Request Pre-Signed PUT URL with auto_email & mailing_list enabled (Admin)
    upload_req = {
        "rawPath": "/api/batches/upload-url",
        "requestContext": {"http": {"method": "POST"}},
        "headers": admin_headers,
        "body": json.dumps(
            {
                "filename": "sample_invoices.csv",
                "auto_email": True,
                "mailing_list": "treasurer@club.edu, audit@club.edu",
            }
        ),
        "isBase64Encoded": False,
    }
    resp = api_handler(upload_req)
    assert resp["statusCode"] == 200
    upload_data = json.loads(resp["body"])
    batch_id = upload_data["batch_id"]
    s3_key = upload_data["s3_key"]
    assert s3_key.startswith(f"uploads/{batch_id}/")
    assert upload_data["auto_email"] is True
    assert upload_data["mailing_list"] == ["treasurer@club.edu", "audit@club.edu"]

    # 2. Simulate browser uploading sample CSV to S3
    sample_csv = Path(__file__).resolve().parents[2] / "sample_data" / "sample_invoices.csv"
    s3.put_object(
        Bucket=bucket_name,
        Key=s3_key,
        Body=sample_csv.read_bytes(),
        ContentType="text/csv",
    )

    # 3. Trigger Ingest Lambda from S3 ObjectCreated event
    s3_event = {
        "Records": [
            {
                "s3": {
                    "bucket": {"name": bucket_name},
                    "object": {"key": urllib.parse.quote_plus(s3_key)},
                }
            }
        ]
    }
    ingest_res = ingest_handler(s3_event)
    assert ingest_res["processed_batches"] == [batch_id]

    # 4. Pull SQS messages and invoke Worker Lambda in batches of 5
    processed_msgs = 0
    while True:
        polled = sqs.receive_message(QueueUrl=queue_url, MaxNumberOfMessages=5)
        messages = polled.get("Messages", [])
        if not messages:
            break
        sqs_event = {
            "Records": [
                {"messageId": m["MessageId"], "body": m["Body"]} for m in messages
            ]
        }
        worker_res = worker_handler(sqs_event)
        assert worker_res["batchItemFailures"] == []
        for m in messages:
            sqs.delete_message(QueueUrl=queue_url, ReceiptHandle=m["ReceiptHandle"])
        processed_msgs += len(messages)

    assert processed_msgs == 15

    # 5. Query batch status, invoices, and SES email logs via API Lambda (Auditor read allowed)
    batch_resp = api_handler(
        {
            "rawPath": f"/api/batches/{batch_id}",
            "requestContext": {"http": {"method": "GET"}},
            "headers": auditor_headers,
        }
    )
    assert batch_resp["statusCode"] == 200
    batch_payload = json.loads(batch_resp["body"])
    assert batch_payload["batch"]["status"] == "COMPLETED"
    assert batch_payload["batch"]["completed_count"] == 15
    assert len(batch_payload["invoices"]) == 15
    # 15 individual buyer PDFs + 2 mailing-list digests
    assert len(batch_payload["email_logs"]) == 17
    assert all(log["status"] == "SENT" for log in batch_payload["email_logs"])

    first_inv = batch_payload["invoices"][0]
    inv_id = first_inv["invoice_id"]
    assert first_inv["status"] == "COMPLETED"
    assert len(first_inv["pdf_sha256"]) == 64

    # 6. Verify Batch ZIP Archive export contains all 15 PDFs + audit_manifest.csv
    zip_resp = api_handler(
        {
            "rawPath": f"/api/batches/{batch_id}/download-zip",
            "requestContext": {"http": {"method": "GET"}},
            "headers": admin_headers,
        }
    )
    assert zip_resp["statusCode"] == 200
    zip_data = json.loads(zip_resp["body"])
    assert zip_data["invoice_count"] == 15
    zip_obj = s3.get_object(
        Bucket=bucket_name, Key=f"exports/{batch_id}/BillForge_{batch_id}.zip"
    )
    with zipfile.ZipFile(io.BytesIO(zip_obj["Body"].read())) as zf:
        names = zf.namelist()
        assert "audit_manifest.csv" in names
        assert len([n for n in names if n.endswith(".pdf")]) == 15

    # 7. Verify Audit CSV export (Auditor allowed)
    audit_resp = api_handler(
        {
            "rawPath": f"/api/batches/{batch_id}/audit-csv",
            "requestContext": {"http": {"method": "GET"}},
            "headers": auditor_headers,
        }
    )
    assert audit_resp["statusCode"] == 200
    assert json.loads(audit_resp["body"])["invoice_count"] == 15

    # 8. Verify on-demand mailing-list dispatch endpoint (Auditor denied, Admin allowed)
    dispatch_denied = api_handler(
        {
            "rawPath": f"/api/batches/{batch_id}/dispatch-emails",
            "requestContext": {"http": {"method": "POST"}},
            "headers": auditor_headers,
            "body": json.dumps({"mailing_list": "cfo@club.edu", "send_to_buyers": False}),
            "isBase64Encoded": False,
        }
    )
    assert dispatch_denied["statusCode"] == 403

    dispatch_resp = api_handler(
        {
            "rawPath": f"/api/batches/{batch_id}/dispatch-emails",
            "requestContext": {"http": {"method": "POST"}},
            "headers": admin_headers,
            "body": json.dumps(
                {"mailing_list": "cfo@club.edu", "send_to_buyers": False}
            ),
            "isBase64Encoded": False,
        }
    )
    assert dispatch_resp["statusCode"] == 200
    dispatch_data = json.loads(dispatch_resp["body"])
    assert dispatch_data["dispatched_count"] == 1
    assert dispatch_data["logs"][0]["kind"] == "BATCH_DIGEST"
    assert dispatch_data["logs"][0]["recipient"] == "cfo@club.edu"

    # 9. Verify Pre-Signed PDF Download URL works & points to valid PDF in S3
    dl_resp = api_handler(
        {
            "rawPath": f"/api/invoices/{inv_id}/download",
            "requestContext": {"http": {"method": "GET"}},
            "headers": auditor_headers,
        }
    )
    assert dl_resp["statusCode"] == 200
    dl_data = json.loads(dl_resp["body"])
    assert "Signature=" in dl_data["download_url"] or "X-Amz-Signature=" in dl_data["download_url"]
    assert "attachment" in dl_data["download_url"]

    dl_inline_resp = api_handler(
        {
            "rawPath": f"/api/invoices/{inv_id}/download",
            "requestContext": {"http": {"method": "GET"}},
            "headers": auditor_headers,
            "queryStringParameters": {"inline": "1"},
        }
    )
    assert dl_inline_resp["statusCode"] == 200
    dl_inline_data = json.loads(dl_inline_resp["body"])
    assert "inline" in dl_inline_data["download_url"]

    pdf_obj = s3.get_object(Bucket=bucket_name, Key=first_inv["s3_key"])
    assert pdf_obj["Body"].read().startswith(b"%PDF-")

    # 10. Verify QR endpoint (valid signature resolved via SSM, tampered signature, missing invoice)
    verify_ok = api_handler(
        {
            "rawPath": f"/api/verify/{inv_id}",
            "requestContext": {"http": {"method": "GET"}},
            "queryStringParameters": {"sig": first_inv["verification_sig"]},
        }
    )
    assert verify_ok["statusCode"] == 200
    ok_body = json.loads(verify_ok["body"])
    assert ok_body["status"] == "VERIFIED"
    assert ok_body["verified"] is True
    assert ok_body["invoice"]["pdf_sha256"] == first_inv["pdf_sha256"]

    verify_tampered = api_handler(
        {
            "rawPath": f"/api/verify/{inv_id}",
            "requestContext": {"http": {"method": "GET"}},
            "queryStringParameters": {"sig": "00000000000000000000000000000000"},
        }
    )
    assert verify_tampered["statusCode"] == 200
    assert json.loads(verify_tampered["body"])["status"] == "TAMPERED"

    verify_missing = api_handler(
        {
            "rawPath": "/api/verify/INV-DOESNOTEXIST",
            "requestContext": {"http": {"method": "GET"}},
            "queryStringParameters": {"sig": "abc"},
        }
    )
    assert verify_missing["statusCode"] == 404
    assert json.loads(verify_missing["body"])["status"] == "NOT_FOUND"

    # 11. Verify API Gateway Cognito JWT claims + Revoke RBAC (Auditor 403, Admin 200)
    apigw_auditor_me = api_handler(
        {
            "rawPath": "/api/auth/me",
            "requestContext": {
                "http": {"method": "GET"},
                "authorizer": {
                    "jwt": {
                        "claims": {
                            "email": "aws-auditor@billforge.dev",
                            "cognito:groups": "[Auditor]",
                        }
                    }
                },
            },
        }
    )
    assert apigw_auditor_me["statusCode"] == 200
    assert json.loads(apigw_auditor_me["body"])["user"]["role"] == "Auditor"

    revoke_denied = api_handler(
        {
            "rawPath": f"/api/invoices/{inv_id}/revoke",
            "requestContext": {"http": {"method": "POST"}},
            "headers": auditor_headers,
            "body": json.dumps({"reason": "Should fail"}),
            "isBase64Encoded": False,
        }
    )
    assert revoke_denied["statusCode"] == 403

    revoke_resp = api_handler(
        {
            "rawPath": f"/api/invoices/{inv_id}/revoke",
            "requestContext": {"http": {"method": "POST"}},
            "headers": admin_headers,
            "body": json.dumps({"reason": "Cancelled order"}),
            "isBase64Encoded": False,
        }
    )
    assert revoke_resp["statusCode"] == 200
    revoke_data = json.loads(revoke_resp["body"])
    assert revoke_data["status"] == "REVOKED"
    assert revoke_data["revoke_reason"] == "Cancelled order"

    verify_revoked = api_handler(
        {
            "rawPath": f"/api/verify/{inv_id}",
            "requestContext": {"http": {"method": "GET"}},
            "queryStringParameters": {"sig": first_inv["verification_sig"]},
        }
    )
    assert verify_revoked["statusCode"] == 200
    rev_body = json.loads(verify_revoked["body"])
    assert rev_body["status"] == "REVOKED"
    assert rev_body["verified"] is False
    assert rev_body["invoice"]["revoke_reason"] == "Cancelled order"
    clear_ssm_cache()
