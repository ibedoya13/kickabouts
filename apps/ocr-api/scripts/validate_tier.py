"""Validate one OCR tier against the golden file, with and without a roster.

The roster is what the app sends: the usernames it has registered for the
match. With it, the readings are snapped to those spellings (the model
confuses 0/O and l/I), so a confusable username no longer costs a field.

Usage:
    uv run python scripts/validate_tier.py --tier tiny
    uv run python scripts/validate_tier.py --tier tiny --no-roster

One tier per process: the OCR engine is a process-wide singleton, so the tier
has to be set before it is loaded.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.schemas import OCRResponse  # noqa: E402
from app.services.extraction import parse_players  # noqa: E402
from app.services.ocr_engine import run_ocr  # noqa: E402

FIELDS = ("username", "platform", "team_name", "total_points")
STAT_FIELDS = (
    "offensive_positioning",
    "shooting",
    "dueling",
    "defensive_positioning",
    "passing",
    "dribbling",
)


def flatten(player: dict) -> dict:
    """One player as a flat dict of comparable fields."""
    flat = {field: player.get(field) for field in FIELDS}
    for field in STAT_FIELDS:
        flat[f"stats.{field}"] = player.get("stats", {}).get(field)
    return flat


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--tier", required=True, choices=("tiny", "small", "medium"))
    parser.add_argument(
        "--no-roster",
        action="store_true",
        help="validate without the roster (the OCR readings are used as they come)",
    )
    args = parser.parse_args()

    os.environ["OCR_MODEL_TIER"] = args.tier
    os.environ["PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK"] = "True"

    expected = json.loads((ROOT / "tests" / "expected_players.json").read_text())
    samples = sorted(
        path
        for path in (ROOT / "samples").iterdir()
        if path.suffix.lower() in {".png", ".jpg", ".jpeg"}
    )

    total_fields = 0
    matched_fields = 0
    exact_images = 0
    failures: list[str] = []

    for path in samples:
        stem = path.stem
        if stem not in expected:
            print(f"skip {stem}: no golden entry")
            continue

        result = run_ocr(path, path.name)

        if args.no_roster:
            roster = None
        else:
            # The app knows which players are registered for the match: the
            # golden file lists them, in the order of the capture.
            roster = [player["username"] for player in expected[stem]]

        players = [player.model_dump() for player in parse_players(result, roster)]
        want = expected[stem]

        got_flat = [flatten(player) for player in players]
        want_flat = [flatten(player) for player in want]

        for index, (got, expected_player) in enumerate(zip(got_flat, want_flat)):
            for field, expected_value in expected_player.items():
                total_fields += 1
                if got.get(field) == expected_value:
                    matched_fields += 1
                else:
                    failures.append(
                        f"{stem} [jugador {index}] {field}: "
                        f"esperado {expected_value!r}, obtenido {got.get(field)!r}"
                    )

        if len(players) != len(want):
            failures.append(
                f"{stem}: {len(want)} columnas esperadas, {len(players)} obtenidas"
            )
        elif got_flat == want_flat:
            exact_images += 1

    images = sum(1 for path in samples if path.stem in expected)
    accuracy = matched_fields / total_fields * 100 if total_fields else 0.0

    print(f"\ntier={args.tier} roster={not args.no_roster}")
    print(f"  capturas exactas: {exact_images}/{images}")
    print(
        f"  campos: {matched_fields}/{total_fields} "
        f"({accuracy:.1f}%)"
    )
    if failures:
        print("  discrepancias:")
        for failure in failures:
            print(f"    - {failure}")
    return 0 if not failures else 1


if __name__ == "__main__":
    sys.exit(main())
