"""Authentication and RBAC helpers (Amazon Cognito + local HMAC JWT fallback)."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
from dataclasses import dataclass
from typing import Any, Optional

from common.config import Settings, resolve_signing_secret

DEMO_USERS: dict[str, dict[str, Any]] = {
    "admin@billforge.dev": {
        "password": "Admin@123",
        "role": "Admin",
        "groups": ["Admin"],
    },
    "auditor@billforge.dev": {
        "password": "Auditor@123",
        "role": "Auditor",
        "groups": ["Auditor"],
    },
}


@dataclass(frozen=True)
class AuthUser:
    """Authenticated console identity and Cognito/local role."""

    email: str
    role: str
    groups: list[str]

    def is_admin(self) -> bool:
        return self.role == "Admin"

    def to_dict(self) -> dict[str, Any]:
        return {
            "email": self.email,
            "role": self.role,
            "groups": list(self.groups),
        }


def _b64url_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64url_decode(segment: str) -> bytes:
    padding = "=" * (-len(segment) % 4)
    return base64.urlsafe_b64decode(segment + padding)


def parse_groups(raw_groups: Any) -> list[str]:
    """Normalize Cognito `cognito:groups` claim across list and string forms."""
    if not raw_groups:
        return []
    if isinstance(raw_groups, list):
        return [str(item).strip() for item in raw_groups if str(item).strip()]
    text = str(raw_groups).strip()
    if text.startswith("[") and text.endswith("]"):
        inner = text[1:-1].strip()
        if not inner:
            return []
        return [
            part.strip().strip('"').strip("'")
            for part in inner.replace(",", " ").split()
            if part.strip().strip('"').strip("'")
        ]
    return [
        part.strip()
        for part in text.replace(",", " ").split()
        if part.strip()
    ]


def decode_jwt_payload_unverified(token: str) -> dict[str, Any]:
    """Decode the JSON payload of a compact JWT (signature checked by caller or APIGW)."""
    parts = token.split(".")
    if len(parts) != 3:
        raise ValueError("Invalid JWT structure")
    payload_raw = _b64url_decode(parts[1])
    data = json.loads(payload_raw.decode("utf-8"))
    if not isinstance(data, dict):
        raise ValueError("Invalid JWT payload")
    return data


def issue_local_token(
    user: AuthUser,
    secret: str,
    ttl_seconds: int = 86400,
) -> str:
    """Issue an HMAC-SHA256 signed session JWT for local mode and unit tests."""
    header = _b64url_encode(
        json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode("utf-8")
    )
    now = int(time.time())
    payload = _b64url_encode(
        json.dumps(
            {
                "sub": user.email,
                "email": user.email,
                "cognito:groups": user.groups,
                "iat": now,
                "exp": now + ttl_seconds,
            },
            separators=(",", ":"),
        ).encode("utf-8")
    )
    signing_input = f"{header}.{payload}".encode("ascii")
    sig = _b64url_encode(
        hmac.new(secret.encode("utf-8"), signing_input, hashlib.sha256).digest()
    )
    return f"{header}.{payload}.{sig}"


def verify_local_token(token: str, secret: str) -> Optional[AuthUser]:
    """Verify an HMAC-SHA256 local session JWT and return the AuthUser."""
    parts = token.split(".")
    if len(parts) != 3:
        return None
    header_b64, payload_b64, sig_b64 = parts
    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    expected_sig = _b64url_encode(
        hmac.new(secret.encode("utf-8"), signing_input, hashlib.sha256).digest()
    )
    if not hmac.compare_digest(sig_b64, expected_sig):
        return None
    try:
        claims = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
    except Exception:
        return None
    if int(claims.get("exp", 0)) < int(time.time()):
        return None
    email = str(claims.get("email") or claims.get("sub") or "").strip()
    if not email:
        return None
    groups = parse_groups(claims.get("cognito:groups"))
    role = "Admin" if "Admin" in groups else "Auditor"
    return AuthUser(email=email, role=role, groups=groups or [role])


def login_user(cfg: Settings, email: str, password: str) -> dict[str, Any]:
    """Authenticate against Amazon Cognito (AWS mode) or demo credentials (local mode)."""
    clean_email = email.strip().lower()
    if not clean_email or not password:
        raise ValueError("Email and password are required")

    if cfg.mode == "aws" and cfg.cognito_client_id:
        import boto3
        from botocore.exceptions import ClientError

        cognito = boto3.client("cognito-idp")
        try:
            resp = cognito.initiate_auth(
                AuthFlow="USER_PASSWORD_AUTH",
                ClientId=cfg.cognito_client_id,
                AuthParameters={"USERNAME": clean_email, "PASSWORD": password},
            )
        except ClientError as exc:
            code = exc.response.get("Error", {}).get("Code", "")
            msg = exc.response.get("Error", {}).get("Message", "Authentication failed")
            if code in ("NotAuthorizedException", "UserNotFoundException"):
                raise ValueError("Invalid email or password") from exc
            raise ValueError(msg) from exc

        auth_res = resp.get("AuthenticationResult") or {}
        id_token = str(auth_res.get("IdToken") or "")
        if not id_token:
            raise ValueError("Cognito sign-in did not issue an IdToken")

        claims = decode_jwt_payload_unverified(id_token)
        groups = parse_groups(claims.get("cognito:groups"))
        role = "Admin" if "Admin" in groups else "Auditor"
        resolved_email = str(claims.get("email") or clean_email)
        user = AuthUser(email=resolved_email, role=role, groups=groups or [role])
        return {
            "token": id_token,
            "user": user.to_dict(),
            "auth_provider": "cognito",
        }

    demo = DEMO_USERS.get(clean_email)
    if not demo or not hmac.compare_digest(demo["password"], password):
        raise ValueError("Invalid email or password")

    user = AuthUser(
        email=clean_email,
        role=str(demo["role"]),
        groups=list(demo["groups"]),
    )
    token = issue_local_token(user, resolve_signing_secret(cfg))
    return {
        "token": token,
        "user": user.to_dict(),
        "auth_provider": "local",
    }


def extract_auth_user(event: dict[str, Any], cfg: Settings) -> Optional[AuthUser]:
    """Resolve authenticated identity from API Gateway JWT claims or Bearer token."""
    claims = (
        event.get("requestContext", {})
        .get("authorizer", {})
        .get("jwt", {})
        .get("claims")
    )
    if isinstance(claims, dict) and (claims.get("email") or claims.get("sub")):
        email = str(
            claims.get("email") or claims.get("cognito:username") or claims.get("sub")
        ).strip()
        groups = parse_groups(claims.get("cognito:groups"))
        role = "Admin" if "Admin" in groups else "Auditor"
        return AuthUser(email=email, role=role, groups=groups or [role])

    headers = event.get("headers") or {}
    auth_header = ""
    for k, v in headers.items():
        if str(k).lower() == "authorization":
            auth_header = str(v)
            break
    if not auth_header.lower().startswith("bearer "):
        return None
    token = auth_header[7:].strip()
    if not token:
        return None
    return verify_local_token(token, resolve_signing_secret(cfg))
