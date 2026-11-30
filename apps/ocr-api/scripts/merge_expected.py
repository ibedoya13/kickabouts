"""One-off: merge the newly verified captures into tests/expected_players.json.

Values were read independently from the screenshots (not from the OCR output),
then asserted equal to what the extractor produces. Run with:
    uv run python scripts/merge_expected.py
"""

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.schemas import OCRResponse  # noqa: E402
from app.services.extraction import parse_players  # noqa: E402

# stem -> list of (username, platform, team_name, total, ofp, sho, due, dfn, pas, dri)
VERIFIED = {
    "WhatsApp Image 2026-11-26 at 1.13.03 PM": [
        ("GreenJ0kerXD", "Steam", None, 1725, 202, 15, 854, 269, 230, 155),
        ("ibedoya13", "Multiplataforma", "Amarrete", 1243, 238, 141, 523, 274, -11, 78),
        ("crak_kio", "Steam", None, 1534, 454, 51, 560, 282, 40, 147),
    ],
    "WhatsApp Image 2026-11-27 at 12.56.22 PM": [
        ("GreenJ0kerXD", "Steam", None, 1187, 141, 0, 822, 155, -13, 82),
        ("ibedoya13", "Multiplataforma", "Amarrete", 1299, 162, 140, 520, 305, 13, 159),
        ("crak_kio", "Steam", None, 1251, 272, 6, 553, 273, 38, 109),
    ],
    "WhatsApp Image 2026-11-27 at 5.48.51 PM": [
        ("ibedoya13", "Multiplataforma", "Amarrete", 1034, 28, 30, 745, 224, -48, 55),
        ("crak_kio", "Steam", None, 362, 115, 29, 513, 134, -481, 52),
        ("GreenJ0kerXD", "Steam", None, 1079, 104, 27, 642, 269, -25, 62),
    ],
    "WhatsApp Image 2026-11-29 at 11.24.00 PM": [
        ("ibedoya13", "Multiplataforma", "Amarrete", 783, 79, 71, 505, 253, -56, -69),
        ("GreenJ0kerXD", "Steam", None, 859, 87, 0, 549, 262, -50, 11),
    ],
    "WhatsApp Image 2026-11-29 at 11.48.12 PM": [
        ("ibedoya13", "Multiplataforma", "Amarrete", 1406, 99, 276, 540, 276, 113, 102),
        ("GreenJ0kerXD", "Steam", None, 1134, 107, 188, 429, 253, 66, 91),
    ],
    "WhatsApp Image 2026-11-30 at 12.30.34 AM": [
        ("GreenJ0kerXD", "Steam", None, 1437, 121, 209, 597, 311, 69, 130),
        ("ibedoya13", "Multiplataforma", "Amarrete", 1311, 108, 77, 566, 288, 147, 125),
    ],
    "eFootball™-2026_11_30-05-30-29": [
        ("GreenJ0kerXD", "Cross Network", None, 1437, 121, 209, 597, 311, 69, 130),
        ("ibedoya13", None, "Amarrete", 1311, 108, 77, 566, 288, 147, 125),
    ],
    "eFootball™-2026_11_30-05-52-26": [
        ("ibedoya13", None, "Amarrete", 984, 162, 86, 497, 253, -77, 63),
        ("GreenJ0kerXD", "Cross Network", None, 706, 84, 0, 376, 164, -26, 108),
    ],
}


def to_rows(rows: list[tuple]) -> list[dict]:
    return [
        {
            "platform": platform,
            "team_name": team,
            "total_points": total,
            "username": username,
            "stats": {
                "offensive_positioning": ofp,
                "shooting": sho,
                "dueling": due,
                "defensive_positioning": dfn,
                "passing": pas,
                "dribbling": dri,
            },
        }
        for username, platform, team, total, ofp, sho, due, dfn, pas, dri in rows
    ]


def main() -> int:
    expected_path = ROOT / "tests/expected_players.json"
    expected = json.loads(expected_path.read_text())

    mismatches = []
    for stem, rows in VERIFIED.items():
        raw_path = ROOT / "output/ocr_raw" / f"{stem}.json"
        if not raw_path.exists():
            print(f"skip {stem}: falta el volcado OCR")
            continue
        ocr = OCRResponse.model_validate_json(raw_path.read_text())
        got = [p.model_dump() for p in parse_players(ocr)]
        want = to_rows(rows)
        if got != want:
            mismatches.append(stem)
            print(f"MISMATCH {stem}\n  got={got}\n want={want}")
        expected[stem] = want

    merged = {key: expected[key] for key in sorted(expected)}
    expected_path.write_text(json.dumps(merged, ensure_ascii=False, separators=(",", ":")))
    print(f"capturas: {len(merged)} | jugadores: {sum(len(v) for v in merged.values())}")
    print(f"mismatches: {mismatches or 'ninguno'}")
    return 1 if mismatches else 0


if __name__ == "__main__":
    sys.exit(main())
