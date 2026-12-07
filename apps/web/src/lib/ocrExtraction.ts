/**
 * Structured extraction of per-player results from eFootball "Team Evaluation"
 * screenshots, from OCR lines read in the browser.
 *
 * This is a TypeScript port of the Python service's extraction rules
 * (apps/ocr-api/app/services/extraction.py), so the browser flow returns the
 * same OcrPlayer shape the OCR API returns and the match route can persist
 * either source without changes. Keep the two in sync: the Python dumps in
 * apps/ocr-api/output/ocr_raw are the shared regression fixture (see
 * test/ocr-extraction.test.ts).
 *
 * Layout assumptions (1920x1080 or 1600x1000 captures, 2-3 player columns):
 * - Each column has a profile block (platform label and/or username, optional
 *   team name below), a "Total Points" / "Puntos totales" label with a large
 *   numeric value below it, and six stat rows (label left, numeric value right).
 * - Everything below the stat rows (the "Details" / "Detalles" breakdown, often
 *   cut off, and the navigation buttons) is ignored.
 *
 * Columns are detected by clustering the six stat labels by x position, so the
 * logic works for 2- and 3-player screens without hardcoded bounds.
 *
 * Usernames are snapped to the roster the caller sends (the match's registered
 * players): OCR confuses characters like 0/O and l/1/I, and the roster is the
 * source of truth for how each player is spelled. Team-name aliases (an Xbox
 * user seen from Steam shows "Multiplataforma" + team name instead of the
 * username) are an optional caller-supplied map; the browser POC passes none,
 * because that list is deployment data that stays out of the repository.
 */

import type { OcrPlayer, OcrPlayerStats } from './ocr';

/** One OCR line in image pixels, polygon form (the Python API's shape). */
export interface ExtractionLine {
  text: string;
  score: number;
  bbox: readonly (readonly [number, number])[];
}

type StatField = keyof OcrPlayerStats;

/** Canonical stat label (normalized, accents stripped) -> PlayerStats field. */
const STAT_LABELS: Record<string, StatField> = {
  // English
  'offensive positioning': 'offensive_positioning',
  shooting: 'shooting',
  dueling: 'dueling',
  'defensive positioning': 'defensive_positioning',
  passing: 'passing',
  dribbling: 'dribbling',
  // Spanish
  'colocacion ofensiva': 'offensive_positioning',
  tiros: 'shooting',
  duelo: 'dueling',
  'colocacion defensiva': 'defensive_positioning',
  pases: 'passing',
  drible: 'dribbling',
};

const TOTAL_LABELS = new Set(['total points', 'puntos totales']);

// Platform labels shown above the username. Console accounts may show only an
// icon (no text), in which case the username is the top line. From Steam, an
// Xbox/PlayStation user shows "Multiplataforma" + team name (no gamertag).
const PLATFORM_LABELS = new Set([
  'cross network',
  'multiplataforma',
  'playstation',
  'xbox',
  'steam',
  'epic games',
  'nintendo switch',
]);

const RADAR_ABBREVIATIONS = new Set([
  'ofp',
  'sho',
  'due',
  'def',
  'pas',
  'dri',
  'cof',
  'tir',
]);
const SCREEN_TITLES = new Set(['team evaluation', 'evaluacion del equipo']);

const NUMBER_RE = /^-?\d+$/;
const MIN_SCORE = 0.5;
const CLUSTER_TOLERANCE_PX = 80; // same-column labels share x_min within a few px
const VALUE_MAX_GAP_PX = 450; // max horizontal gap between a stat label and its value

/** Axis-aligned extents of an OCR line polygon. */
interface Box {
  line: ExtractionLine;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  cx: number;
  cy: number;
  height: number;
}

function toBox(line: ExtractionLine): Box {
  let xMin = Infinity;
  let xMax = -Infinity;
  let yMin = Infinity;
  let yMax = -Infinity;
  for (const [x, y] of line.bbox) {
    xMin = Math.min(xMin, x);
    xMax = Math.max(xMax, x);
    yMin = Math.min(yMin, y);
    yMax = Math.max(yMax, y);
  }
  return {
    line,
    xMin,
    xMax,
    yMin,
    yMax,
    cx: (xMin + xMax) / 2,
    cy: (yMin + yMax) / 2,
    height: yMax - yMin,
  };
}

/** Lowercase, collapse whitespace, strip accents (Colocación -> colocacion). */
function norm(text: string): string {
  const collapsed = text.toLowerCase().trim().split(/\s+/).join(' ');
  return collapsed.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function isNumber(box: Box): boolean {
  return NUMBER_RE.test(box.line.text.trim());
}

interface Column {
  labels: Map<StatField, Box>; // stat field -> label box
  values: Partial<Record<StatField, number | null>>;
  xMin: number;
  xMax: number;
}

/** Cluster stat-label lines into player columns by x position. */
function findColumns(boxes: Box[]): Column[] {
  const labelBoxes: { field: StatField; box: Box }[] = [];
  for (const box of boxes) {
    const field = STAT_LABELS[norm(box.line.text)];
    if (field && box.line.score >= MIN_SCORE) {
      labelBoxes.push({ field, box });
    }
  }
  labelBoxes.sort((a, b) => a.box.xMin - b.box.xMin);

  const clusters: { field: StatField; box: Box }[][] = [];
  for (const entry of labelBoxes) {
    const last = clusters.at(-1);
    if (last && entry.box.xMin - last[0].box.xMin <= CLUSTER_TOLERANCE_PX) {
      last.push(entry);
    } else {
      clusters.push([entry]);
    }
  }

  const columns: Column[] = [];
  for (const cluster of clusters) {
    const labels = new Map<StatField, Box>();
    for (const { field, box } of cluster) {
      // Keep the highest-confidence reading if a label appears twice.
      const kept = labels.get(field);
      if (!kept || box.line.score > kept.line.score) {
        labels.set(field, box);
      }
    }
    if (labels.size < 3) {
      continue; // not a real player column
    }
    columns.push({
      labels,
      values: {},
      xMin: Math.min(...[...labels.values()].map((b) => b.xMin)),
      xMax: Math.max(...[...labels.values()].map((b) => b.xMax)),
    });
  }
  return columns;
}

/** For each stat label, take the nearest numeric line to its right on the same row. */
function assignValues(columns: Column[], numbers: Box[]): void {
  for (const col of columns) {
    for (const [field, label] of col.labels) {
      const candidates = numbers.filter(
        (n) =>
          label.yMin - 15 <= n.cy &&
          n.cy <= label.yMax + 15 &&
          n.xMin >= label.xMax - 5 &&
          n.xMin - label.xMax <= VALUE_MAX_GAP_PX,
      );
      if (candidates.length > 0) {
        const best = candidates.reduce((a, b) => (b.xMin < a.xMin ? b : a));
        col.values[field] = Number.parseInt(best.line.text.trim(), 10);
        col.xMax = Math.max(col.xMax, best.xMax);
      } else {
        col.values[field] = null;
      }
    }
  }
}

/** Match each total-points label to the large number below it and to a column. */
function findTotalPoints(
  columns: Column[],
  boxes: Box[],
  numbers: Box[],
): Map<number, number | null> {
  const totals = new Map<number, number | null>();
  const tpLabels = boxes.filter((b) => TOTAL_LABELS.has(norm(b.line.text)));
  for (const tp of tpLabels) {
    const candidates = numbers.filter(
      (n) =>
        tp.yMax - 10 <= n.yMin &&
        n.yMin <= tp.yMax + 130 &&
        tp.xMin - 100 <= n.cx &&
        n.cx <= tp.xMax + 100,
    );
    let value: number | null = null;
    if (candidates.length > 0) {
      // The total is rendered in a much larger font than anything nearby.
      const best = candidates.reduce((a, b) => (b.height > a.height ? b : a));
      value = Number.parseInt(best.line.text.trim(), 10);
    }
    for (const [i, col] of columns.entries()) {
      if (col.xMin - 120 <= tp.cx && tp.cx <= col.xMax + 120) {
        totals.set(i, value);
        break;
      }
    }
  }
  return totals;
}

/** Resolve a displayed team name to a known username, if aliased. */
function teamAlias(
  name: string,
  aliases: Record<string, string>,
): string | null {
  if (Object.hasOwn(aliases, name)) {
    return aliases[name];
  }
  const normed = norm(name);
  for (const [team, user] of Object.entries(aliases)) {
    if (norm(team) === normed) {
      return user;
    }
  }
  return null;
}

/** Profile block of a player column: its name lines, top to bottom. */
interface Profile {
  /** Heuristic reading: the top name line. */
  username: string | null;
  platform: string | null;
  teamName: string | null;
  /** Every name line, the platform label excluded. */
  lines: string[];
}

/** Read the profile block above the stats of a column. */
function profileBlock(
  col: Column,
  boxes: Box[],
  topLimit: number,
  aliases: Record<string, string>,
): Profile {
  const profile = boxes.filter(
    (b) =>
      b.line.score >= MIN_SCORE &&
      b.yMax < topLimit &&
      b.yMin > 150 && // below the screen header
      col.xMin - 60 <= b.cx &&
      b.cx <= col.xMax + 60 &&
      !isNumber(b) &&
      !RADAR_ABBREVIATIONS.has(norm(b.line.text)) &&
      !SCREEN_TITLES.has(norm(b.line.text)),
  );
  profile.sort((a, b) => a.yMin - b.yMin);
  if (profile.length === 0) {
    return { username: null, platform: null, teamName: null, lines: [] };
  }

  // Group into visual rows: OCR may emit icon fragments (e.g. a gamepad
  // read as "A") on the same row as the real label. Keep the best-scored
  // text per row.
  const rows: Box[][] = [];
  for (const b of profile) {
    const last = rows.at(-1);
    if (last && b.yMin < Math.max(...last.map((x) => x.yMax)) - 5) {
      last.push(b);
    } else {
      rows.push([b]);
    }
  }
  const texts = rows.map((row) =>
    row
      .reduce((a, b) =>
        b.line.score > a.line.score ||
        (b.line.score === a.line.score && b.xMax - b.xMin > a.xMax - a.xMin)
          ? b
          : a,
      )
      .line.text.trim(),
  );

  const first = texts[0];
  const second = texts.length > 1 ? texts[1] : null;
  if (PLATFORM_LABELS.has(norm(first))) {
    const names = texts.slice(1);
    if (names.length === 0) {
      return { username: null, platform: first, teamName: null, lines: [] };
    }
    // The line under the platform is the username, except when the game
    // hides the gamertag and shows a known team name instead.
    const alias = teamAlias(names[0], aliases);
    if (alias) {
      return {
        username: alias,
        platform: first,
        teamName: names[0],
        lines: names,
      };
    }
    return {
      username: names[0],
      platform: first,
      teamName: null,
      lines: names,
    };
  }
  // No platform text (icon only, e.g. own Xbox view): the top line is the
  // platform account name, and the line below it the name the game uses.
  return { username: first, platform: null, teamName: second, lines: texts };
}

/** Fold characters OCR confuses: o/O/0, l/I/1 (case-insensitive). */
function confusableNorm(text: string): string {
  return text
    .toLowerCase()
    .replaceAll('o', '0')
    .replaceAll('l', '1')
    .replaceAll('i', '1');
}

function levenshtein(a: string, b: string): number {
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  let prev = Array.from({ length: short.length + 1 }, (_, i) => i);
  for (let i = 1; i <= long.length; i++) {
    const cur = [i];
    for (let j = 1; j <= short.length; j++) {
      cur.push(
        Math.min(
          prev[j] + 1,
          cur[j - 1] + 1,
          prev[j - 1] + (long[i - 1] !== short[j - 1] ? 1 : 0),
        ),
      );
    }
    prev = cur;
  }
  return prev[short.length];
}

/** Snap an OCR-read username to the known-user list (users are limited). */
function canonicalUsername(
  name: string | null,
  known: string[],
): string | null {
  if (!name || known.includes(name)) {
    return name;
  }
  const normed = confusableNorm(name);
  const matches = known.filter((k) => confusableNorm(k) === normed);
  if (matches.length === 1) {
    return matches[0];
  }
  const close = known.filter(
    (k) => levenshtein(normed, confusableNorm(k)) <= 1,
  );
  if (close.length === 1) {
    return close[0];
  }
  return name; // unknown user: keep the raw OCR reading
}

/**
 * Pick the registered player among the profile lines.
 *
 * The capture shows names the app does not use: the platform account name
 * (an Xbox gamertag such as "ibedoya13") and, when the game hides the
 * gamertag, the team name. The registered usernames are the source of truth,
 * so the first profile line that is a participant of the match wins and the
 * rest is ignored; when no line matches, the heuristic reading is kept so the
 * caller can report the column as unmatched.
 */
function resolveUsername(profile: Profile, known: string[]): string | null {
  for (const text of profile.lines) {
    const canonical = canonicalUsername(text, known);
    if (canonical !== null && known.includes(canonical)) {
      return canonical;
    }
  }
  return canonicalUsername(profile.username, known);
}

/**
 * Resolve the usernames to snap to and the team-name aliases.
 *
 * The caller sends a roster (the app sends the registered players of the
 * match): the readings are snapped to those exact spellings, so the result
 * can be matched against the app's own users without guessing. Team aliases
 * are kept only when they resolve to a roster entry (the team name wins when
 * it is itself a roster entry; otherwise the alias target must be one).
 */
function resolveRoster(
  roster: string[],
  teamAliases: Record<string, string>,
): { known: string[]; aliases: Record<string, string> } {
  const known = roster;
  const knownByLower = new Map(known.map((name) => [name.toLowerCase(), name]));
  const aliases: Record<string, string> = {};
  for (const [team, user] of Object.entries(teamAliases)) {
    const byTeam = knownByLower.get(team.toLowerCase());
    const byUser = knownByLower.get(user.toLowerCase());
    const target = byTeam ?? byUser;
    if (target) {
      aliases[team] = target;
    }
  }
  return { known, aliases };
}

const EMPTY_STATS: OcrPlayerStats = {
  offensive_positioning: null,
  shooting: null,
  dueling: null,
  defensive_positioning: null,
  passing: null,
  dribbling: null,
};

/**
 * Extract one player per column, ordered left to right.
 *
 * The roster, when given, is the list of usernames the readings are snapped
 * to (see resolveRoster). Without one, the heuristic readings are returned
 * as-is, which cannot match the app's participants reliably.
 */
export function parsePlayers(
  lines: ExtractionLine[],
  roster: string[] = [],
  teamAliases: Record<string, string> = {},
): OcrPlayer[] {
  const { known, aliases } = resolveRoster(roster, teamAliases);
  const boxes = lines.filter((line) => line.bbox.length > 0).map(toBox);
  const numbers = boxes.filter((b) => isNumber(b) && b.line.score >= MIN_SCORE);

  const columns = findColumns(boxes);
  assignValues(columns, numbers);
  const totals = findTotalPoints(columns, boxes, numbers);

  return columns.map((col, i) => {
    // Profile sits above the stat rows (and above the total-points label).
    const topLimit = Math.min(...[...col.labels.values()].map((b) => b.yMin));
    const profile = profileBlock(col, boxes, topLimit, aliases);
    return {
      username: resolveUsername(profile, known),
      platform: profile.platform,
      team_name: profile.teamName,
      total_points: totals.get(i) ?? null,
      stats: { ...EMPTY_STATS, ...col.values },
    };
  });
}
