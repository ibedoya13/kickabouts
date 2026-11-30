"""Dump raw OCR lines (text, score, bbox) for every sample image.

Dev helper for designing/inspecting extraction rules.

Usage:
    OCR_MODEL_TIER=small uv run python scripts/ocr_dump.py
"""

import json
import os
import sys
from pathlib import Path

os.environ.setdefault("OCR_MODEL_TIER", "tiny")

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.services.ocr_engine import run_ocr  # noqa: E402


def main() -> None:
    out_dir = ROOT / "output" / "ocr_raw"
    out_dir.mkdir(parents=True, exist_ok=True)
    samples = sorted(p for p in (ROOT / "samples").iterdir() if p.suffix.lower() in {".png", ".jpg", ".jpeg"})
    for path in samples:
        result = run_ocr(path, path.name)
        dest = out_dir / f"{path.stem}.json"
        dest.write_text(result.model_dump_json(indent=2))
        print(f"{path.name}: {len(result.lines)} lines, {result.elapsed_ms} ms -> {dest.name}")


if __name__ == "__main__":
    main()
