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
 * a warm capture takes ~15 s, a cold start adds the engine load on top. The
 * value matches the service's own request timeout.
 */
const OCR_REQUEST_TIMEOUT_MS = 120_000;

/**
 * Upper bound for the image forwarded to the API.
 *
 * A Team Evaluation capture is ~600 KB; the cap exists so an oversized upload
 * is rejected before the Worker spends CPU and bandwidth forwarding it, and
 * before Cloud Run starts an instance for a request that would fail anyway.
 * It stays under the API's own limit, so the app never trips the 413 there.
 */
const OCR_MAX_UPLOAD_BYTES = 8 * 1024 * 1024;

/** Image types the API accepts, mirrored from its suffix allowlist. */
const OCR_ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/bmp',
  'image/tiff',
]);

/**
 * A capture holds at most three player columns; anything past this is not a
 * Team Evaluation screen, so the extra entries are dropped rather than
 * rendered.
 */
const OCR_MAX_PLAYERS = 8;

/** Configuration for the OCR API client. */
export interface OcrApiConfig {
  /** Base URL of the OCR API, e.g. http://127.0.0.1:8000 in local dev. */
  baseUrl: string;
  /** Shared secret sent as X-API-Key; empty when the service is private. */
  apiKey?: string;
  /**
   * Bearer token for a private service (Cloud Run behind IAM). When present
   * it is sent as the Authorization header; the shared secret is then a
   * second, independent check rather than the only one.
   */
  bearerToken?: string;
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
 * Whether the OCR base URL points at a local dev server.
 *
 * Local development runs the API without a shared secret, so the Worker must
 * not demand one there; every other host must come with its key.
 */
export function isLocalOcrUrl(baseUrl: string): boolean {
  try {
    const host = new URL(baseUrl).hostname.toLowerCase();
    return (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '[::1]'
    );
  } catch {
    return false;
  }
}

/** Validates an upload locally, so an oversized or wrong file never costs a request. */
function assertAcceptedImage(image: File | Blob): void {
  if (image.size > OCR_MAX_UPLOAD_BYTES) {
    throw new OcrApiError(
      'La captura supera el límite de 8 MB. Comprímela o recórtala.',
      413,
    );
  }
  // Blob.type can be empty (some drag-and-drop sources); the API still checks
  // the suffix, so an empty type is forwarded rather than rejected here.
  const mimeType = image.type.toLowerCase();
  if (mimeType !== '' && !OCR_ALLOWED_MIME_TYPES.has(mimeType)) {
    throw new OcrApiError(
      'El archivo no es una imagen soportada (PNG, JPG, WebP, BMP o TIFF).',
      415,
    );
  }
}

/**
 * Translates the API's status into a message for the player.
 *
 * The API answers with operator details (limits, the service URL); those go to
 * the Worker logs, never to the page.
 */
function describeOcrFailure(status: number): string {
  if (status === 401 || status === 403) {
    return 'La API de OCR rechazó la credencial del servicio. Avisa a un administrador.';
  }
  if (status === 413) {
    return 'La captura es demasiado grande para procesarla.';
  }
  if (status === 415) {
    return 'El archivo no es una imagen soportada.';
  }
  if (status === 429) {
    return 'Se hicieron demasiadas extracciones seguidas. Espera unos minutos.';
  }
  if (status >= 500) {
    return 'La API de OCR falló al procesar la captura. Inténtalo de nuevo en unos minutos.';
  }
  return 'La API de OCR no pudo procesar la captura.';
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
  assertAcceptedImage(image);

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
  if (config.bearerToken) {
    headers['Authorization'] = `Bearer ${config.bearerToken}`;
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers,
      body: form,
      // Cloud Run runs the model on CPU: a capture takes ~15 s warm and longer
      // on a cold start. Without a deadline a stalled request would hang the
      // form forever; 120 s matches the service's own request timeout.
      signal: AbortSignal.timeout(OCR_REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    const timedOut =
      error instanceof DOMException && error.name === 'TimeoutError';
    console.error(
      `OCR request failed (${timedOut ? 'timeout' : 'transport'}): ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    throw new OcrApiError(
      timedOut
        ? 'La extracción tardó más de lo permitido. Inténtalo de nuevo.'
        : 'No se pudo contactar la API de OCR. Inténtalo de nuevo en unos minutos.',
    );
  }

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    console.error(
      `OCR API responded ${response.status}: ${detail.slice(0, 300).trim()}`,
    );
    throw new OcrApiError(describeOcrFailure(response.status), response.status);
  }
  const payload = (await response.json()) as Partial<OcrExtractResponse>;
  const players = Array.isArray(payload.players) ? payload.players : [];

  return players.slice(0, OCR_MAX_PLAYERS).map((player) => ({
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
