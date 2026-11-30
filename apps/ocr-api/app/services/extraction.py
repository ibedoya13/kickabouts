"""Structured extraction of per-player results from eFootball "Team Evaluation" screenshots.

Supports the English and Spanish UI ("Evaluación del equipo").

Layout assumptions (1920x1080 or 1600x1000 captures, 2-3 player columns):
- Each column has a profile block (platform label and/or username, optional
  team name below), a "Total Points" / "Puntos totales" label with a large
  numeric value below it, and six stat rows (label left, numeric value right).
- Everything below the stat rows (the "Details" / "Detalles" breakdown, often
  cut off, and the navigation buttons) is ignored.

Columns are detected by clustering the six stat labels by x position, so the
logic works for 2- and 3-player screens without hardcoded bounds.

Usernames are post-processed against a known-user list (confusable characters
like 0/O and edit-distance-1 typos), and team-name aliases resolve columns
where the game hides the gamertag (e.g. an Xbox user seen from Steam shows
"Multiplataforma" + team name instead of the username).
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass

from app.config import get_settings
from app.schemas import OCRLine, OCRResponse, PlayerResult, PlayerStats

# Canonical stat label (normalized, accents stripped) -> PlayerStats field.
STAT_LABELS = {
    # English
    "offensive positioning": "offensive_positioning",
    "shooting": "shooting",
    "dueling": "dueling",
    "defensive positioning": "defensive_positioning",
    "passing": "passing",
    "dribbling": "dribbling",
    # Spanish
    "colocacion ofensiva": "offensive_positioning",
    "tiros": "shooting",
    "duelo": "dueling",
    "colocacion defensiva": "defensive_positioning",
    "pases": "passing",
    "drible": "dribbling",
}

TOTAL_LABELS = {"total points", "puntos totales"}

# Platform labels shown above the username. Console accounts may show only an
# icon (no text), in which case the username is the top line. From Steam, an
# Xbox/PlayStation user shows "Multiplataforma" + team name (no gamertag).
PLATFORM_LABELS = {
    "cross network",
    "multiplataforma",
    "playstation",
    "xbox",
    "steam",
    "epic games",
    "nintendo switch",
}

RADAR_ABBREVIATIONS = {"ofp", "sho", "due", "def", "pas", "dri", "cof", "tir"}
SCREEN_TITLES = {"team evaluation", "evaluacion del equipo"}

_NUMBER = re.compile(r"^-?\d+$")
_MIN_SCORE = 0.5
_CLUSTER_TOLERANCE_PX = 80  # same-column labels share x_min within a few px
_VALUE_MAX_GAP_PX = 450  # max horizontal gap between a stat label and its value


@dataclass
class Box:
    """Axis-aligned extents of an OCR line polygon."""

    line: OCRLine
    x_min: float
    x_max: float
    y_min: float
    y_max: float

    @classmethod
    def from_line(cls, line: OCRLine) -> "Box":
        xs = [p[0] for p in line.bbox]
        ys = [p[1] for p in line.bbox]
        return cls(line, min(xs), max(xs), min(ys), max(ys))

    @property
    def cx(self) -> float:
        return (self.x_min + self.x_max) / 2

    @property
    def cy(self) -> float:
        return (self.y_min + self.y_max) / 2

    @property
    def height(self) -> float:
        return self.y_max - self.y_min


def _norm(text: str) -> str:
    """Lowercase, collapse whitespace, strip accents (Colocación -> colocacion)."""
    text = " ".join(text.lower().split())
    return "".join(c for c in unicodedata.normalize("NFD", text) if not unicodedata.combining(c))


def _is_number(box: Box) -> bool:
    return bool(_NUMBER.match(box.line.text.strip()))


@dataclass
class _Column:
    labels: dict[str, Box]  # stat field -> label box
    values: dict[str, int | None]
    x_min: float
    x_max: float


def _find_columns(boxes: list[Box]) -> list[_Column]:
    """Cluster stat-label lines into player columns by x position."""
    label_boxes = [
        (STAT_LABELS[_norm(b.line.text)], b)
        for b in boxes
        if _norm(b.line.text) in STAT_LABELS and b.line.score >= _MIN_SCORE
    ]
    label_boxes.sort(key=lambda pair: pair[1].x_min)

    clusters: list[list[tuple[str, Box]]] = []
    for key, box in label_boxes:
        if clusters and box.x_min - clusters[-1][0][1].x_min <= _CLUSTER_TOLERANCE_PX:
            clusters[-1].append((key, box))
        else:
            clusters.append([(key, box)])

    columns: list[_Column] = []
    for cluster in clusters:
        labels: dict[str, Box] = {}
        for key, box in cluster:
            # Keep the highest-confidence reading if a label appears twice.
            if key not in labels or box.line.score > labels[key].line.score:
                labels[key] = box
        if len(labels) < 3:  # not a real player column
            continue
        columns.append(
            _Column(
                labels=labels,
                values={},
                x_min=min(b.x_min for b in labels.values()),
                x_max=max(b.x_max for b in labels.values()),
            )
        )
    return columns


def _assign_values(columns: list[_Column], numbers: list[Box]) -> None:
    """For each stat label, take the nearest numeric line to its right on the same row."""
    for col in columns:
        for key, label in col.labels.items():
            candidates = [
                n
                for n in numbers
                if label.y_min - 15 <= n.cy <= label.y_max + 15
                and n.x_min >= label.x_max - 5
                and n.x_min - label.x_max <= _VALUE_MAX_GAP_PX
            ]
            if candidates:
                best = min(candidates, key=lambda n: n.x_min)
                col.values[key] = int(best.line.text.strip())
                col.x_max = max(col.x_max, best.x_max)
            else:
                col.values[key] = None


def _find_total_points(columns: list[_Column], boxes: list[Box], numbers: list[Box]) -> dict[int, int | None]:
    """Match each total-points label to the large number below it and to a column."""
    totals: dict[int, int | None] = {}
    tp_labels = [b for b in boxes if _norm(b.line.text) in TOTAL_LABELS]
    for tp in tp_labels:
        candidates = [
            n
            for n in numbers
            if tp.y_max - 10 <= n.y_min <= tp.y_max + 130
            and tp.x_min - 100 <= n.cx <= tp.x_max + 100
        ]
        value = None
        if candidates:
            # The total is rendered in a much larger font than anything nearby.
            best = max(candidates, key=lambda n: n.height)
            value = int(best.line.text.strip())
        for i, col in enumerate(columns):
            if col.x_min - 120 <= tp.cx <= col.x_max + 120:
                totals[i] = value
                break
    return totals


def _team_alias(name: str, aliases: dict[str, str]) -> str | None:
    """Resolve a displayed team name to a known username, if aliased."""
    if name in aliases:
        return aliases[name]
    normed = _norm(name)
    for team, user in aliases.items():
        if _norm(team) == normed:
            return user
    return None


@dataclass
class _Profile:
    """Profile block of a player column: its name lines, top to bottom."""

    username: str | None  # heuristic reading: the top name line
    platform: str | None
    team_name: str | None
    lines: list[str]  # every name line, the platform label excluded


def _profile(
    col: _Column, boxes: list[Box], top_limit: float, aliases: dict[str, str]
) -> _Profile:
    """Read the profile block above the stats of a column."""
    profile = [
        b
        for b in boxes
        if b.line.score >= _MIN_SCORE
        and b.y_max < top_limit
        and b.y_min > 150  # below the screen header
        and col.x_min - 60 <= b.cx <= col.x_max + 60
        and not _is_number(b)
        and _norm(b.line.text) not in RADAR_ABBREVIATIONS
        and _norm(b.line.text) not in SCREEN_TITLES
    ]
    profile.sort(key=lambda b: b.y_min)
    if not profile:
        return _Profile(None, None, None, [])

    # Group into visual rows: OCR may emit icon fragments (e.g. a gamepad
    # read as "A") on the same row as the real label. Keep the best-scored
    # text per row.
    rows: list[list[Box]] = []
    for b in profile:
        if rows and b.y_min < max(x.y_max for x in rows[-1]) - 5:
            rows[-1].append(b)
        else:
            rows.append([b])
    texts = [max(row, key=lambda b: (b.line.score, b.x_max - b.x_min)).line.text.strip() for row in rows]

    first = texts[0]
    second = texts[1] if len(texts) > 1 else None
    if _norm(first) in PLATFORM_LABELS:
        names = texts[1:]
        if not names:
            return _Profile(None, first, None, [])
        # The line under the platform is the username, except when the game
        # hides the gamertag and shows a known team name instead.
        alias = _team_alias(names[0], aliases)
        if alias:
            return _Profile(alias, first, names[0], names)
        return _Profile(names[0], first, None, names)
    # No platform text (icon only, e.g. own Xbox view): the top line is the
    # platform account name, and the line below it the name the game uses.
    return _Profile(first, None, second, texts)


def _confusable_norm(text: str) -> str:
    """Fold characters OCR confuses: o/O/0, l/I/1 (case-insensitive)."""
    return text.casefold().translate(str.maketrans({"o": "0", "l": "1", "i": "1"}))


def _levenshtein(a: str, b: str) -> int:
    if len(a) < len(b):
        a, b = b, a
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


def _canonical_username(name: str | None, known: list[str]) -> str | None:
    """Snap an OCR-read username to the known-user list (users are limited)."""
    if not name or name in known:
        return name
    normed = _confusable_norm(name)
    matches = [k for k in known if _confusable_norm(k) == normed]
    if len(matches) == 1:
        return matches[0]
    close = [k for k in known if _levenshtein(normed, _confusable_norm(k)) <= 1]
    if len(close) == 1:
        return close[0]
    return name  # unknown user: keep the raw OCR reading


def _resolve_username(profile: _Profile, known: list[str]) -> str | None:
    """Pick the registered player among the profile lines.

    The capture shows names the app does not use: the platform account name
    (an Xbox gamertag such as "ibedoya13") and, when the game hides the
    gamertag, the team name. The registered usernames are the source of truth,
    so the first profile line that is a participant of the match wins and the
    rest is ignored; when no line matches, the heuristic reading is kept so the
    caller can report the column as unmatched.
    """
    for text in profile.lines:
        canonical = _canonical_username(text, known)
        if canonical in known:
            return canonical
    return _canonical_username(profile.username, known)


def _resolve_roster(
    roster: list[str] | None,
) -> tuple[list[str], dict[str, str]]:
    """Resolve the usernames to snap to and the team-name aliases.

    When the caller sends a roster (the app sends the registered players of
    the match), it is the single source of truth: the OCR readings are snapped
    to those exact spellings, so the caller can match the result against its
    own users without guessing.

    Without a roster the configured lists are used, as before.
    """
    settings = get_settings()
    known = roster if roster else settings.known_usernames

    # Alias resolution: a team name shown instead of the gamertag must map to
    # a roster username. The team name wins when it is itself a roster entry
    # (the caller registers players by that name); otherwise the configured
    # alias target is used, when it is in the roster.
    known_by_lower = {name.lower(): name for name in known}
    aliases: dict[str, str] = {}
    for team, user in settings.team_aliases.items():
        if team.lower() in known_by_lower:
            aliases[team] = known_by_lower[team.lower()]
        elif user.lower() in known_by_lower:
            aliases[team] = known_by_lower[user.lower()]
    return known, aliases


def parse_players(
    ocr: OCRResponse, roster: list[str] | None = None
) -> list[PlayerResult]:
    """Extract one PlayerResult per column, ordered left to right.

    The roster, when given, is the list of usernames the readings are snapped
    to (see _resolve_roster).
    """
    known, aliases = _resolve_roster(roster)
    boxes = [Box.from_line(line) for line in ocr.lines if line.bbox]
    numbers = [b for b in boxes if _is_number(b) and b.line.score >= _MIN_SCORE]

    columns = _find_columns(boxes)
    _assign_values(columns, numbers)
    totals = _find_total_points(columns, boxes, numbers)

    players: list[PlayerResult] = []
    for i, col in enumerate(columns):
        # Profile sits above the stat rows (and above the total-points label).
        top_limit = min(b.y_min for b in col.labels.values())
        profile = _profile(col, boxes, top_limit, aliases)
        players.append(
            PlayerResult(
                username=_resolve_username(profile, known),
                platform=profile.platform,
                team_name=profile.team_name,
                total_points=totals.get(i),
                stats=PlayerStats(**{key: col.values.get(key) for key in PlayerStats.model_fields}),
            )
        )
    return players
