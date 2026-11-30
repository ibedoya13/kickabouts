"""Tests for the roster support: the caller's usernames are the source of truth."""

import json
from pathlib import Path

import pytest

from app.schemas import OCRLine, OCRResponse
from app.services.extraction import parse_players

ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT / "output" / "ocr_raw"

# A capture where the own column shows the team name instead of the gamertag.
TEAM_NAME_STEM = "WhatsApp Image 2026-11-29 at 11.24.00 PM"

STAT_ROWS = [
    ("Offensive Positioning", 28),
    ("Shooting", 30),
    ("Dueling", 745),
    ("Defensive Positioning", 224),
    ("Passing", -48),
    ("Dribbling", 55),
]


def _line(text: str, x: float, y: float, width: float = 170) -> OCRLine:
    return OCRLine(
        text=text,
        score=0.99,
        bbox=[[x, y], [x + width, y], [x + width, y + 30], [x, y + 30]],
    )


def _column(
    lines: list[OCRLine], x_label: float, x_value: float, stats: list[tuple[str, int]]
) -> None:
    """Append one player column: six stat labels with their values on the right."""
    for offset, (label, value) in enumerate(stats):
        y = 500 + offset * 50
        lines.append(_line(label, x_label, y))
        lines.append(_line(str(value), x_value, y, width=60))


def _capture_with_gamertag_and_team_name() -> OCRResponse:
    """The own column shows the gamertag 'ibedoya13' and, below it, 'Amarrete'.

    This is the case that broke the first real capture: the app registers the
    player as 'Amarrete', so the gamertag alone matches nobody.
    """
    lines = [
        _line("ibedoya13", 210, 300, width=110),
        _line("Amarrete", 210, 360, width=100),
        _line("Cross Network", 810, 300, width=150),
        _line("GreenJOkerXD", 810, 360, width=150),
    ]
    _column(lines, 200, 420, STAT_ROWS)
    _column(
        lines,
        800,
        1020,
        [
            ("Offensive Positioning", 104),
            ("Shooting", 27),
            ("Dueling", 642),
            ("Defensive Positioning", 269),
            ("Passing", -25),
            ("Dribbling", 62),
        ],
    )
    return OCRResponse(
        filename="synthetic.png",
        model="synthetic",
        lines=lines,
        full_text="\n".join(line.text for line in lines),
        elapsed_ms=0.0,
    )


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


def test_platform_account_name_is_ignored() -> None:
    """The own column shows the Xbox gamertag over the eFootball name.

    The app registers the player as 'Amarrete' (the name the game uses), so the
    account name 'ibedoya13' must not decide the column.
    """
    ocr = _capture_with_gamertag_and_team_name()

    players = parse_players(ocr, ["Amarrete", "GreenJOkerXD"])

    assert players[0].username == "Amarrete"
    assert players[0].stats.dueling == 745
    assert players[1].username == "GreenJOkerXD"


def test_a_registered_account_name_is_used_too() -> None:
    """The roster decides: a participant registered by the account name matches."""
    ocr = _capture_with_gamertag_and_team_name()

    players = parse_players(ocr, ["ibedoya13", "Amarrete"])

    assert players[0].username == "ibedoya13"


def test_unknown_names_keep_the_raw_reading() -> None:
    """No line of the profile is registered: the column stays as the OCR read it."""
    ocr = _capture_with_gamertag_and_team_name()

    players = parse_players(ocr, ["AlguienQueNoJuega", "GreenJOkerXD"])

    assert players[0].username == "ibedoya13"
