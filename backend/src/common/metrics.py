"""Structured JSON logging and CloudWatch Embedded Metric Format (EMF) emitter."""

from __future__ import annotations

import json
import os
import sys
import time
from typing import Any


def log_json(level: str, event: str, **fields: Any) -> None:
    """Emit a single-line structured JSON log record to stdout."""
    record = {
        "timestamp": int(time.time() * 1000),
        "level": level.upper(),
        "event": event,
        **fields,
    }
    print(json.dumps(record, default=str), file=sys.stdout, flush=True)


def emit_emf_metric(
    metrics: dict[str, tuple[float, str]],
    dimensions: dict[str, str],
    namespace: str = "BillForge",
) -> None:
    """Emit CloudWatch EMF JSON so CloudWatch automatically extracts custom metrics."""
    metric_defs = [
        {"Name": name, "Unit": unit} for name, (_, unit) in metrics.items()
    ]
    payload: dict[str, Any] = {
        "_aws": {
            "Timestamp": int(time.time() * 1000),
            "CloudWatchMetrics": [
                {
                    "Namespace": namespace,
                    "Dimensions": [list(dimensions.keys())] if dimensions else [[]],
                    "Metrics": metric_defs,
                }
            ],
        },
        **dimensions,
    }
    for name, (value, _) in metrics.items():
        payload[name] = value

    if os.environ.get("BILLFORGE_MODE", "local").lower() == "aws":
        print(json.dumps(payload, default=str), file=sys.stdout, flush=True)
    else:
        log_json("METRIC", "emf_metric", namespace=namespace, dimensions=dimensions, metrics=metrics)
