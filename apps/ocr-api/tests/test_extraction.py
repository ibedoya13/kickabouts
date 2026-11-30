"""Regression tests for the extraction rules against saved raw OCR dumps.

The dumps in output/ocr_raw are produced by scripts/ocr_dump.py (tier small).
Expected values were read independently from the screenshots.
"""

import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.schemas import OCRResponse  # noqa: E402
from app.services.extraction import parse_players  # noqa: E402

EXPECTED = json.loads((ROOT / "tests" / "expected_players.json").read_text())
RAW_DIR = ROOT / "output" / "ocr_raw"


@pytest.mark.parametrize("stem", sorted(EXPECTED))
def test_extraction_matches_expected(stem: str) -> None:
    raw_path = RAW_DIR / f"{stem}.json"
    if not raw_path.exists():
        pytest.skip(f"missing OCR dump {raw_path.name}; run scripts/ocr_dump.py")
    ocr = OCRResponse.model_validate_json(raw_path.read_text())
    players = [p.model_dump() for p in parse_players(ocr)]
    assert players == EXPECTED[stem], f"mismatch for {stem}"


@pytest.mark.parametrize("stem", sorted(EXPECTED))
def test_stats_sum_to_total(stem: str) -> None:
    """Sanity check: the six stats compose the Total Points value."""
    for player in EXPECTED[stem]:
        assert sum(player["stats"].values()) == player["total_points"]
