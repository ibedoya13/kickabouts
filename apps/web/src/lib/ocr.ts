/**
 * Client for the screenshot OCR API (the FastAPI service in apps/ocr-api,
 * deployed on Cloud Run).
 *
 * The Worker is the only caller: the browser never talks to the OCR API
 * directly, so the API can stay private and no credential reaches the client.
 *
 * The API answers with one entry per player column, in the order of the
 * screenshot. The columns are matched to the app's participants by username,
 * never by position: the own team can appear in the middle of the capture.
 */

/** The six stats, as the OCR API names them (snake_case). */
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

/** The response of POST /api/v1/extract. */
export interface OcrExtractResponse {
  players: OcrPlayer[];
}

/**
 * Deadline for one extraction request. The model runs on CPU inside Cloud Run:
 * a warm capture takes ~25 s, a cold start adds the engine load on top. The
 * value matches the service's own request timeout.
 */
const OCR_REQUEST_TIMEOUT_MS = 120_000;

/** Configuration for the OCR API client. */
export interface OcrApiConfig {
  /** Base URL of the OCR API, e.g. http://127.0.0.1:8000 in local dev. */
  baseUrl: string;
  /** Shared secret sent as X-API-Key; empty when the service is private. */
  apiKey?: string;
}

/** Thrown when the OCR API is unreachable or answers with an error. */
export class OcrApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'OcrApiError';
  }
}

/**
 * Sends a screenshot to the OCR API and returns the extracted players.
 *
 * The image is sent as multipart/form-data with the field name 'file', the
 * same contract the API expects. The roster (the usernames the caller
 * registered) travels in the 'roster' field: the API snaps the OCR readings
 * to those exact spellings, so the caller can match the result against its
 * own users without guessing.
 */
export async function extractPlayers(
  config: OcrApiConfig,
  image: File | Blob,
  filename = 'screenshot.png',
  roster?: string[],
): Promise<OcrPlayer[]> {
  const url = `${config.baseUrl.replace(/\/$/, '')}/api/v1/extract`;

  const form = new FormData();
  form.append('file', image, filename);
  if (roster && roster.length > 0) {
    form.append('roster', JSON.stringify(roster));
  }

  const headers: Record<string, string> = {};
  if (config.apiKey) {
    headers['X-API-Key'] = config.apiKey;
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers,
      body: form,
      // Cloud Run runs the model on CPU: a capture takes ~25 s warm and longer
      // on a cold start. Without a deadline a stalled request would hang the
      // form forever; 120 s matches the service's own request timeout.
      signal: AbortSignal.timeout(OCR_REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    throw new OcrApiError(
      `No se pudo contactar la API de OCR: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new OcrApiError(
      `La API de OCR (${url}) respondió con estado ${response.status}. ${detail
        .slice(0, 300)
        .trim()}`,
      response.status,
    );
  }
  const payload = (await response.json()) as Partial<OcrExtractResponse>;
  const players = Array.isArray(payload.players) ? payload.players : [];

  return players.map((player) => ({
    username: player.username ?? null,
    platform: player.platform ?? null,
    team_name: player.team_name ?? null,
    total_points: player.total_points ?? null,
    stats: {
      offensive_positioning: player.stats?.offensive_positioning ?? null,
      shooting: player.stats?.shooting ?? null,
      dueling: player.stats?.dueling ?? null,
      defensive_positioning: player.stats?.defensive_positioning ?? null,
      passing: player.stats?.passing ?? null,
      dribbling: player.stats?.dribbling ?? null,
    },
  }));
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
