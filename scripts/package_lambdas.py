"""Package BillForge Python Lambda code and Linux-x86_64 dependencies into dist/lambda_bundle.zip."""

from __future__ import annotations

import shutil
import subprocess
import sys
import zipfile
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = ROOT / "backend"
SRC_DIR = BACKEND_DIR / "src"
DIST_DIR = ROOT / "dist"
BUILD_DIR = ROOT / ".build" / "lambda"
ZIP_PATH = DIST_DIR / "lambda_bundle.zip"


def build_bundle() -> Path:
    if BUILD_DIR.exists():
        shutil.rmtree(BUILD_DIR)
    BUILD_DIR.mkdir(parents=True, exist_ok=True)
    DIST_DIR.mkdir(parents=True, exist_ok=True)

    # Install runtime dependencies excluding boto3/botocore (provided by AWS Lambda runtime)
    deps = ["fpdf2>=2.8.0", "qrcode>=8.0", "Pillow>=10.4.0"]
    cmd = [
        sys.executable,
        "-m",
        "pip",
        "install",
        "--platform",
        "manylinux2014_x86_64",
        "--implementation",
        "cp",
        "--python-version",
        "3.12",
        "--only-binary=:all:",
        "--upgrade",
        "--target",
        str(BUILD_DIR),
        *deps,
    ]
    print("Installing Linux x86_64 Python 3.12 Lambda dependencies...")
    subprocess.run(cmd, check=True)

    # Copy backend/src/* into BUILD_DIR root
    for item in SRC_DIR.iterdir():
        dest = BUILD_DIR / item.name
        if item.is_dir():
            shutil.copytree(
                item,
                dest,
                ignore=shutil.ignore_patterns("__pycache__", "*.pyc"),
            )
        else:
            shutil.copy2(item, dest)

    if ZIP_PATH.exists():
        ZIP_PATH.unlink()

    with zipfile.ZipFile(ZIP_PATH, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for file_path in sorted(BUILD_DIR.rglob("*")):
            if file_path.is_file() and "__pycache__" not in file_path.parts:
                zf.write(file_path, file_path.relative_to(BUILD_DIR))

    size_mb = ZIP_PATH.stat().st_size / (1024 * 1024)
    print(f"Created Lambda bundle: {ZIP_PATH} ({size_mb:.2f} MB)")
    return ZIP_PATH


if __name__ == "__main__":
    build_bundle()
