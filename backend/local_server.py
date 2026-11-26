"""Local development HTTP server & ThreadPoolExecutor SQS simulator for BillForge."""

from __future__ import annotations

import os
import sys
import urllib.parse
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

# Ensure backend/src is importable identically to AWS Lambda packaging
SRC_DIR = Path(__file__).resolve().parent / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

os.environ.setdefault("BILLFORGE_MODE", "local")

from api.handler import lambda_handler as api_lambda_handler
from common.config import Settings
from common.metrics import log_json
from common.storage import get_storage, set_local_enqueue_hook
from ingest.handler import process_s3_csv
from worker.handler import process_invoice_job


_SETTINGS = Settings.from_env()
_EXECUTOR = ThreadPoolExecutor(max_workers=4, thread_name_prefix="billforge-worker")


def _dispatch_jobs_async(jobs: list[dict[str, Any]]) -> None:
    """Simulate SQS parallel Lambda worker fan-out using a thread pool."""
    for job in jobs:
        _EXECUTOR.submit(_run_single_job, job)


def _run_single_job(job: dict[str, Any]) -> None:
    storage = get_storage(_SETTINGS)
    try:
        process_invoice_job(job=job, storage=storage, settings=_SETTINGS)
    except Exception as exc:
        log_json("ERROR", "local_worker_failed", error=str(exc))
        try:
            storage.mark_invoice_failed(
                batch_id=job["batch_id"],
                invoice_id=job["invoice"]["invoice_id"],
                error_message=str(exc),
            )
        except Exception:
            pass


set_local_enqueue_hook(_dispatch_jobs_async)


class LocalBillForgeHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: Any) -> None:
        # Suppress noisy default stderr logs; structured logs handle observability
        return

    def _send_cors_headers(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET,POST,PUT,OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type,Authorization")

    def _read_body(self) -> bytes:
        length = int(self.headers.get("Content-Length", "0"))
        return self.rfile.read(length) if length > 0 else b""

    def _forward_to_api_lambda(self, method: str) -> None:
        parsed = urllib.parse.urlparse(self.path)
        qs_dict = {
            k: v[0]
            for k, v in urllib.parse.parse_qs(parsed.query, keep_blank_values=True).items()
        }
        body_bytes = self._read_body()
        event = {
            "rawPath": parsed.path,
            "requestContext": {"http": {"method": method}},
            "queryStringParameters": qs_dict,
            "headers": {k.lower(): v for k, v in self.headers.items()},
            "body": body_bytes.decode("utf-8", errors="replace") if body_bytes else "",
            "isBase64Encoded": False,
        }
        resp = api_lambda_handler(event)
        status = int(resp.get("statusCode", 200))
        resp_headers = resp.get("headers", {})
        resp_body = (resp.get("body") or "").encode("utf-8")

        self.send_response(status)
        for hk, hv in resp_headers.items():
            self.send_header(hk, hv)
        self.send_header("Content-Length", str(len(resp_body)))
        self.end_headers()
        if resp_body:
            self.wfile.write(resp_body)

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self._send_cors_headers()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path.startswith("/_local_s3/"):
            key = urllib.parse.unquote(parsed.path[len("/_local_s3/") :])
            qs = urllib.parse.parse_qs(parsed.query)
            filename = qs.get("filename", ["invoice.pdf"])[0].replace('"', "")
            content_type = qs.get("content_type", [""])[0]
            if not content_type:
                if key.lower().endswith(".zip"):
                    content_type = "application/zip"
                elif key.lower().endswith(".csv"):
                    content_type = "text/csv"
                else:
                    content_type = "application/pdf"
            storage = get_storage(_SETTINGS)
            try:
                data = storage.get_object_bytes(key)
            except FileNotFoundError:
                msg = b'{"error":"Object not found"}'
                self.send_response(404)
                self._send_cors_headers()
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(msg)))
                self.end_headers()
                self.wfile.write(msg)
                return

            disposition = (
                "inline"
                if qs.get("inline", ["0"])[0].lower() in ("1", "true")
                else "attachment"
            )
            self.send_response(200)
            self._send_cors_headers()
            self.send_header("Content-Type", content_type)
            self.send_header(
                "Content-Disposition", f'{disposition}; filename="{filename}"'
            )
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return

        self._forward_to_api_lambda("GET")

    def do_POST(self) -> None:
        self._forward_to_api_lambda("POST")

    def do_PUT(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path.startswith("/_local_s3/"):
            key = urllib.parse.unquote(parsed.path[len("/_local_s3/") :])
            body_bytes = self._read_body()
            storage = get_storage(_SETTINGS)
            storage.put_object_bytes(key, body_bytes, content_type="text/csv")

            # Simulate async S3 -> Ingest Lambda trigger
            _EXECUTOR.submit(
                process_s3_csv,
                _SETTINGS.s3_bucket,
                key,
                get_storage(_SETTINGS),
                _SETTINGS,
            )

            self.send_response(200)
            self._send_cors_headers()
            self.send_header("Content-Length", "0")
            self.end_headers()
            return

        self._forward_to_api_lambda("PUT")


class ReusableThreadingHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True


def main() -> None:
    port = int(os.environ.get("PORT", "8000"))
    server = ReusableThreadingHTTPServer(("127.0.0.1", port), LocalBillForgeHandler)
    log_json(
        "INFO",
        "local_server_started",
        url=f"http://127.0.0.1:{port}",
        data_dir=_SETTINGS.local_data_dir,
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        _EXECUTOR.shutdown(wait=False)


if __name__ == "__main__":
    main()
