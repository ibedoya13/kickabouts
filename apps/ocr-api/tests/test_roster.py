"""Tests for the roster support: the caller's usernames are the source of truth."""

import json
from pathlib import Path

import pytest

from app.schemas import OCRResponse
from app.services.extraction import parse_players

ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT / "output" / "ocr_raw"

# A capture where the own column shows the team name instead of the gamertag.
TEAM_NAME_STEM = "WhatsApp Image 2026-11-29 at 11.24.00 PM"


def _load(stem: str) -> OCRResponse:
    return OCRResponse.model_validate_json(
        (RAW_DIR / f"{stem}.json").read_text()
    )


@pytest.fixture(autouse=True)
def _reset_settings(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("OCR_KNOWN_USERNAMES", "[]")
    monkeypatch.setenv("OCR_TEAM_ALIASES", "{}")
    from app.config import get_settings

    get_settings.cache_clear()


@pytest.mark.skipif(
    not (RAW_DIR / f"{TEAM_NAME_STEM}.json").exists(),
    reason="missing OCR dump; run scripts/ocr_dump.py",
)
def test_roster_snaps_the_readings_to_the_registered_spellings() -> None:
    """The app registers 'GreenJOkerXD'; the OCR reads 'GreenJ0kerXD'."""
    ocr = _load(TEAM_NAME_STEM)

    # Without a roster the reading stays as the OCR produced it.
    plain = parse_players(ocr)
    assert plain[1].username == "GreenJ0kerXD"

    # With the app's roster, the reading is snapped to the registered name.
    roster = ["Amarrete", "GreenJOkerXD"]
    snapped = parse_players(ocr, roster)
    assert snapped[1].username == "GreenJOkerXD"


@pytest.mark.skipif(
    not (RAW_DIR / f"{TEAM_NAME_STEM}.json").exists(),
    reason="missing OCR dump; run scripts/ocr_dump.py",
)
def test_roster_resolves_the_team_name_alias() -> None:
    """The own column shows 'Amarrete'; the roster says who that is."""
    ocr = _load(TEAM_NAME_STEM)

    # The roster entry is the team name itself, so it resolves to it.
    players = parse_players(ocr, ["Amarrete", "GreenJOkerXD"])
    assert players[0].username == "Amarrete"


@pytest.mark.skipif(
    not (RAW_DIR / f"{TEAM_NAME_STEM}.json").exists(),
    reason="missing OCR dump; run scripts/ocr_dump.py",
)
def test_configured_alias_target_is_used_when_it_is_in_the_roster(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """With a different roster, the configured alias points to the right user."""
    monkeypatch.setenv("OCR_TEAM_ALIASES", json.dumps({"Amarrete": "ibedoya13"}))
    from app.config import get_settings

    get_settings.cache_clear()

    ocr = _load(TEAM_NAME_STEM)
    players = parse_players(ocr, ["ibedoya13", "GreenJ0kerXD"])
    assert players[0].username == "ibedoya13"
    assert players[1].username == "GreenJ0kerXD"


@pytest.mark.skipif(
    not (RAW_DIR / f"{TEAM_NAME_STEM}.json").exists(),
    reason="missing OCR dump; run scripts/ocr_dump.py",
)
def test_unknown_columns_keep_the_raw_reading() -> None:
    """A player that is not registered is not forced onto another name."""
    ocr = _load(TEAM_NAME_STEM)
    players = parse_players(ocr, ["AlguienQueNoJuega"])
    assert players[1].username == "GreenJ0kerXD"
