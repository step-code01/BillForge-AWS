"""One-command boto3 deployer for BillForge AWS infrastructure and React frontend."""

from __future__ import annotations

import argparse
import hashlib
import mimetypes
import os
import secrets
import subprocess
import sys
import time
from pathlib import Path

import boto3
from botocore.exceptions import ClientError

ROOT = Path(__file__).resolve().parents[1]
TEMPLATE_PATH = ROOT / "infra" / "template.yaml"
FRONTEND_DIR = ROOT / "frontend"

sys.path.insert(0, str(ROOT / "scripts"))
sys.path.insert(0, str(ROOT / "backend" / "src"))
from common.auth import DEMO_USERS  # noqa: E402
from package_lambdas import build_bundle  # noqa: E402


def _ensure_demo_cognito_users(cognito, user_pool_id: str) -> None:
    """Idempotently provision Admin and Auditor demo users in Cognito."""
    for email, spec in DEMO_USERS.items():
        try:
            cognito.admin_create_user(
                UserPoolId=user_pool_id,
                Username=email,
                UserAttributes=[
                    {"Name": "email", "Value": email},
                    {"Name": "email_verified", "Value": "true"},
                ],
                MessageAction="SUPPRESS",
            )
            print(f"Created Cognito user: {email}")
        except cognito.exceptions.UsernameExistsException:
            pass

        cognito.admin_set_user_password(
            UserPoolId=user_pool_id,
            Username=email,
            Password=spec["password"],
            Permanent=True,
        )
        for group_name in spec["groups"]:
            cognito.admin_add_user_to_group(
                UserPoolId=user_pool_id,
                Username=email,
                GroupName=group_name,
            )


def _ensure_artifacts_bucket(s3, bucket_name: str, region: str) -> None:
    try:
        s3.head_bucket(Bucket=bucket_name)
    except ClientError:
        kwargs = {"Bucket": bucket_name}
        if region != "us-east-1":
            kwargs["CreateBucketConfiguration"] = {"LocationConstraint": region}
        s3.create_bucket(**kwargs)
        print(f"Created artifacts S3 bucket: {bucket_name}")


def _wait_for_stack(cfn, stack_name: str, action: str) -> dict[str, str]:
    waiter_name = "stack_create_complete" if action == "create" else "stack_update_complete"
    print(f"Waiting for CloudFormation stack '{stack_name}' ({action})...")
    waiter = cfn.get_waiter(waiter_name)
    waiter.wait(StackName=stack_name, WaiterConfig={"Delay": 5, "MaxAttempts": 120})
    resp = cfn.describe_stacks(StackName=stack_name)
    outputs = {
        o["OutputKey"]: o["OutputValue"]
        for o in resp["Stacks"][0].get("Outputs", [])
    }
    return outputs


def _sync_frontend_to_s3(s3, dist_dir: Path, bucket_name: str) -> None:
    print(f"Uploading frontend build ({dist_dir}) to s3://{bucket_name}/ ...")
    for file_path in sorted(dist_dir.rglob("*")):
        if not file_path.is_file():
            continue
        rel_key = file_path.relative_to(dist_dir).as_posix()
        content_type, _ = mimetypes.guess_type(str(file_path))
        if not content_type:
            content_type = "application/octet-stream"
        cache_control = (
            "no-cache, no-store, must-revalidate"
            if rel_key == "index.html"
            else "public, max-age=31536000, immutable"
        )
        s3.upload_file(
            str(file_path),
            bucket_name,
            rel_key,
            ExtraArgs={"ContentType": content_type, "CacheControl": cache_control},
        )


def main() -> None:
    parser = argparse.ArgumentParser(description="Deploy BillForge to AWS")
    parser.add_argument("--stack-name", default="billforge-prod")
    parser.add_argument("--project-name", default="billforge")
    parser.add_argument("--region", default=os.environ.get("AWS_REGION") or os.environ.get("AWS_DEFAULT_REGION") or "ap-south-1")
    parser.add_argument("--alert-email", default="")
    parser.add_argument("--sender-email", default="")
    parser.add_argument("--signing-secret", default=os.environ.get("BILLFORGE_SIGNING_SECRET", ""))
    args = parser.parse_args()

    session = boto3.Session(region_name=args.region)
    sts = session.client("sts")
    account_id = sts.get_caller_identity()["Account"]
    s3 = session.client("s3")
    cfn = session.client("cloudformation")

    artifacts_bucket = f"{args.project_name}-artifacts-{account_id}-{args.region}"
    _ensure_artifacts_bucket(s3, artifacts_bucket, args.region)

    zip_path = build_bundle()
    zip_hash = hashlib.sha256(zip_path.read_bytes()).hexdigest()[:12]
    zip_key = f"releases/lambda_bundle_{zip_hash}_{int(time.time())}.zip"
    print(f"Uploading Lambda bundle to s3://{artifacts_bucket}/{zip_key}...")
    s3.upload_file(str(zip_path), artifacts_bucket, zip_key)

    signing_secret = args.signing_secret or secrets.token_hex(24)
    template_body = TEMPLATE_PATH.read_text(encoding="utf-8")

    params = [
        {"ParameterKey": "ProjectName", "ParameterValue": args.project_name},
        {"ParameterKey": "ArtifactsBucket", "ParameterValue": artifacts_bucket},
        {"ParameterKey": "LambdaZipKey", "ParameterValue": zip_key},
        {"ParameterKey": "SigningSecret", "ParameterValue": signing_secret},
        {"ParameterKey": "AlertEmail", "ParameterValue": args.alert_email},
        {"ParameterKey": "SenderEmail", "ParameterValue": args.sender_email},
    ]

    try:
        cfn.describe_stacks(StackName=args.stack_name)
        exists = True
    except ClientError:
        exists = False

    if not exists:
        cfn.create_stack(
            StackName=args.stack_name,
            TemplateBody=template_body,
            Parameters=params,
            Capabilities=["CAPABILITY_NAMED_IAM"],
        )
        outputs = _wait_for_stack(cfn, args.stack_name, "create")
    else:
        try:
            cfn.update_stack(
                StackName=args.stack_name,
                TemplateBody=template_body,
                Parameters=params,
                Capabilities=["CAPABILITY_NAMED_IAM"],
            )
            outputs = _wait_for_stack(cfn, args.stack_name, "update")
        except ClientError as exc:
            if "No updates are to be performed" in str(exc):
                resp = cfn.describe_stacks(StackName=args.stack_name)
                outputs = {
                    o["OutputKey"]: o["OutputValue"]
                    for o in resp["Stacks"][0].get("Outputs", [])
                }
            else:
                raise

    api_endpoint = outputs["ApiEndpoint"]
    frontend_bucket = outputs["FrontendBucketName"]
    frontend_url = outputs["FrontendWebsiteUrl"]
    user_pool_id = outputs.get("CognitoUserPoolId", "")

    if user_pool_id:
        cognito = session.client("cognito-idp")
        _ensure_demo_cognito_users(cognito, user_pool_id)

    print(f"Building frontend with VITE_API_BASE_URL={api_endpoint}...")
    env = dict(os.environ)
    env["VITE_API_BASE_URL"] = api_endpoint
    subprocess.run(["npm", "install"], cwd=FRONTEND_DIR, env=env, check=True)
    subprocess.run(["npm", "run", "build"], cwd=FRONTEND_DIR, env=env, check=True)

    _sync_frontend_to_s3(s3, FRONTEND_DIR / "dist", frontend_bucket)

    print("\n=== BillForge Deployment Complete ===")
    print(f"Portal URL:        {frontend_url}")
    print(f"API Endpoint:      {api_endpoint}")
    print(f"Storage Bucket:    {outputs['StorageBucketName']}")
    print(f"Cognito User Pool: {user_pool_id}")
    print(f"Cognito Client ID: {outputs.get('CognitoClientId', '')}")
    print("Demo Admin Login:   admin@billforge.dev / Admin@123")
    print("Demo Auditor Login: auditor@billforge.dev / Auditor@123")
    print(f"CloudWatch:        {outputs['DashboardUrl']}")
    print(f"SNS Alerts ARN:    {outputs['AlertsTopicArn']}")
    if args.alert_email:
        print(f"Note: Confirm the SNS subscription email sent to {args.alert_email}.")


if __name__ == "__main__":
    main()
