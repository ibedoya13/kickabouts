"""End-to-end smoke test against a running API.

Generates a synthetic screenshot, POSTs it to /api/v1/ocr and
/api/v1/extract, and checks that the expected text is recognized.

Usage:
    uv run python scripts/smoke_test.py [--base-url http://127.0.0.1:8000]
"""

import argparse
import sys
from pathlib import Path

import httpx
from PIL import Image, ImageDraw, ImageFont

EXPECTED = ["RESULTADOS", "Jugador1 2500", "Total: 42"]


def make_sample(path: Path) -> None:
    """Render a fake results-screen screenshot with a system font."""
    img = Image.new("RGB", (720, 320), "#1e1e2e")
    draw = ImageDraw.Draw(img)
    font = None
    for candidate in (
        "/System/Library/Fonts/Supplemental/Arial.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    ):
        if Path(candidate).exists():
            font = ImageFont.truetype(candidate, 32)
            break
    if font is None:
        font = ImageFont.load_default(size=32)

    draw.text((40, 30), "RESULTADOS", fill="#ffffff", font=font)
    draw.text((40, 100), "Jugador1  2500", fill="#a6e3a1", font=font)
    draw.text((40, 150), "Jugador2  1800", fill="#a6e3a1", font=font)
    draw.text((40, 220), "Total: 42", fill="#f9e2af", font=font)
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-url", default="http://127.0.0.1:8000")
    args = parser.parse_args()

    sample = Path(__file__).resolve().parent.parent / "output" / "smoke_sample.png"
    make_sample(sample)
    print(f"Sample image: {sample}")

    with httpx.Client(base_url=args.base_url, timeout=300) as client:
        health = client.get("/health")
        health.raise_for_status()
        print("GET /health ->", health.json())

        with sample.open("rb") as fh:
            files = {"file": (sample.name, fh, "image/png")}
            resp = client.post("/api/v1/ocr", files=files)
        resp.raise_for_status()
        ocr = resp.json()
        print(f"POST /api/v1/ocr -> {len(ocr['lines'])} lines in {ocr['elapsed_ms']} ms")
        for line in ocr["lines"]:
            print(f"  [{line['score']:.3f}] {line['text']}")

        with sample.open("rb") as fh:
            files = {"file": (sample.name, fh, "image/png")}
            resp = client.post("/api/v1/extract", files=files)
        resp.raise_for_status()
        players = resp.json()["players"]
        print(f"POST /api/v1/extract -> {len(players)} player(s)")
        for p in players:
            print(f"  {p['username']}: {p['total_points']} pts, stats={p['stats']}")

    # OCR may collapse repeated whitespace; compare on normalized text.
    recognized = " ".join(ocr["full_text"].split())
    missing = [t for t in EXPECTED if t not in recognized]
    if missing:
        print(f"FAIL: expected text not recognized: {missing}")
        return 1
    print("OK: all expected text recognized")
    return 0


if __name__ == "__main__":
    sys.exit(main())
