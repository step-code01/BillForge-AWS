"""Centralized environment-driven configuration and SSM secret resolution for BillForge."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path


_DEFAULT_LOCAL_DATA = str(Path(__file__).resolve().parents[2] / ".local_data")
_SSM_CACHE: dict[str, str] = {}


@dataclass(frozen=True)
class Settings:
    """Runtime settings shared by API, Ingest, Worker Lambdas and Local Server."""

    mode: str
    s3_bucket: str
    sqs_queue_url: str
    ddb_table: str
    signing_secret: str
    signing_secret_param: str
    ses_sender_email: str
    cognito_user_pool_id: str
    cognito_client_id: str
    frontend_base_url: str
    presigned_expiry_seconds: int
    local_data_dir: str
    local_api_base_url: str

    @classmethod
    def from_env(cls) -> "Settings":
        return cls(
            mode=os.environ.get("BILLFORGE_MODE", "local").strip().lower(),
            s3_bucket=os.environ.get("S3_BUCKET", "billforge-local-bucket").strip(),
            sqs_queue_url=os.environ.get("SQS_QUEUE_URL", "local-queue").strip(),
            ddb_table=os.environ.get("DDB_TABLE", "BillForgeTable").strip(),
            signing_secret=os.environ.get(
                "SIGNING_SECRET", "billforge-dev-secret-change-in-prod"
            ),
            signing_secret_param=os.environ.get("SIGNING_SECRET_PARAM", "").strip(),
            ses_sender_email=os.environ.get("SES_SENDER_EMAIL", "").strip(),
            cognito_user_pool_id=os.environ.get("COGNITO_USER_POOL_ID", "").strip(),
            cognito_client_id=os.environ.get("COGNITO_CLIENT_ID", "").strip(),
            frontend_base_url=os.environ.get(
                "FRONTEND_BASE_URL", "http://localhost:5173"
            ).rstrip("/"),
            presigned_expiry_seconds=int(
                os.environ.get("PRESIGNED_EXPIRY_SECONDS", "300")
            ),
            local_data_dir=os.environ.get("LOCAL_DATA_DIR", _DEFAULT_LOCAL_DATA),
            local_api_base_url=os.environ.get(
                "LOCAL_API_BASE_URL", "http://localhost:8000"
            ).rstrip("/"),
        )


def clear_ssm_cache() -> None:
    """Clear cached SSM secrets (used in tests)."""
    _SSM_CACHE.clear()


def resolve_signing_secret(settings: Settings) -> str:
    """Resolve HMAC signing secret from AWS SSM Parameter Store (cached) or env fallback."""
    if settings.mode == "aws" and settings.signing_secret_param:
        cached = _SSM_CACHE.get(settings.signing_secret_param)
        if cached is not None:
            return cached
        import boto3

        ssm = boto3.client("ssm")
        resp = ssm.get_parameter(
            Name=settings.signing_secret_param, WithDecryption=True
        )
        value = resp["Parameter"]["Value"]
        _SSM_CACHE[settings.signing_secret_param] = value
        return value
    return settings.signing_secret
