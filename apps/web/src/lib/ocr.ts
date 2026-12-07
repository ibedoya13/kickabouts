/**
 * Shared types and helpers for screenshot extraction results.
 *
 * The extraction runs in the browser (src/client/browserOcr.ts +
 * src/lib/ocrExtraction.ts); this module owns the OcrPlayer shape both
 * sides share, the validation of the JSON payload the browser posts, and
 * the matching of extracted columns against a match's participants by
 * username — never by position: the own team can appear in the middle of
 * the capture.
 */

/** The six stats, as the extraction names them (snake_case). */
export interface OcrPlayerStats {
  offensive_positioning: number | null;
  shooting: number | null;
  dueling: number | null;
  defensive_positioning: number | null;
  passing: number | null;
  dribbling: number | null;
}

/** One player column extracted from a screenshot. */
export interface OcrPlayer {
  username: string | null;
  platform: string | null;
  team_name: string | null;
  total_points: number | null;
  stats: OcrPlayerStats;
}

/**
 * A capture holds at most three player columns; anything past this is not a
 * Team Evaluation screen, so the extra entries are dropped rather than
 * rendered.
 */
const OCR_MAX_PLAYERS = 8;

const STAT_FIELDS_OCR: (keyof OcrPlayerStats)[] = [
  'offensive_positioning',
  'shooting',
  'dueling',
  'defensive_positioning',
  'passing',
  'dribbling',
];

/** A nullable integer stat in an untrusted payload; null when absent or invalid. */
function nullableStat(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.trunc(value)
    : null;
}

/** A nullable string in an untrusted payload; null when absent or invalid. */
function nullableString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/**
 * Validates the players a browser-side extraction posts to the match route.
 *
 * The browser runs the OCR and the extraction (see lib/ocrExtraction.ts), so
 * the payload is untrusted input in the same way an uploaded file is: it is
 * capped to OCR_MAX_PLAYERS entries and every field is normalized to its
 * declared type, with anything unexpected becoming null. Returns null when
 * the body is not a `{ players: [...] }` object at all.
 */
export function parseExtractedPlayersJson(body: unknown): OcrPlayer[] | null {
  if (typeof body !== 'object' || body === null || !('players' in body)) {
    return null;
  }
  const raw = (body as { players: unknown }).players;
  if (!Array.isArray(raw)) {
    return null;
  }
  return raw.slice(0, OCR_MAX_PLAYERS).map((entry) => {
    const player =
      typeof entry === 'object' && entry !== null
        ? (entry as Record<string, unknown>)
        : {};
    const rawStats =
      typeof player.stats === 'object' && player.stats !== null
        ? (player.stats as Record<string, unknown>)
        : {};
    const stats = Object.fromEntries(
      STAT_FIELDS_OCR.map((field) => [field, nullableStat(rawStats[field])]),
    ) as unknown as OcrPlayerStats;
    return {
      username: nullableString(player.username),
      platform: nullableString(player.platform),
      team_name: nullableString(player.team_name),
      total_points: nullableStat(player.total_points),
      stats,
    };
  });
}

/**
 * Matches the extracted columns against the participants of a match, by
 * username (case-insensitive).
 *
 * Returns the matched pairs and the columns that could not be assigned: a
 * column for a player that is not registered in the match (an online rival)
 * is reported instead of being silently dropped.
 */
export function matchPlayersByUsername<
  T extends { userId: number; username: string },
>(
  participants: T[],
  players: OcrPlayer[],
): {
  matched: { participant: T; player: OcrPlayer }[];
  unmatched: OcrPlayer[];
} {
  const byUsername = new Map(
    participants.map((participant) => [
      participant.username.toLowerCase(),
      participant,
    ]),
  );

  const matched: { participant: T; player: OcrPlayer }[] = [];
  const unmatched: OcrPlayer[] = [];
  const used = new Set<number>();

  for (const player of players) {
    const key = player.username?.toLowerCase();
    const participant = key ? byUsername.get(key) : undefined;
    if (!participant || used.has(participant.userId)) {
      unmatched.push(player);
      continue;
    }
    used.add(participant.userId);
    matched.push({ participant, player });
  }

  return { matched, unmatched };
}
