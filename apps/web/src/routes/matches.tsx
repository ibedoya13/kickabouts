import type { Context } from 'hono';
import { Hono } from 'hono';
import { requireUser } from '../auth/middleware';
import { Layout } from '../components/Layout';
import { getDraw } from '../db/draws';
import {
  createMatch,
  emptyStats,
  getMatch,
  listMatches,
  type Modality,
  type ParticipantStatsInput,
  type ParticipantUser,
  type PlayerStats,
  STAT_FIELDS,
  updateParticipantStats,
  ValidationError,
} from '../db/matches';
import { listPlayerOptions } from '../db/users';
import {
  extractPlayers,
  isLocalOcrUrl,
  matchPlayersByUsername,
  OcrApiError,
  type OcrPlayer,
} from '../lib/ocr';
import { getRunInvokerToken } from '../lib/gcpToken';
import { parseId } from '../lib/parseId';
import { consumeRateLimit } from '../lib/rateLimit';
import { verifyOrigin } from '../lib/verifyOrigin';
import type { AppEnv, SessionUser } from '../types';
import { MatchDetailView } from '../views/MatchDetailView';
import { type MatchFormPresets, MatchFormView } from '../views/MatchFormView';
import { MatchListView } from '../views/MatchListView';

function isModality(value: string): value is Modality {
  return (
    value === '1v1' || value === '2v2' || value === '2v3' || value === '3v3'
  );
}

/**
 * Caps for the OCR extraction, the only metered operation in the app.
 *
 * The budget is sized for real use: a squad of six playing a few matches in an
 * evening. They are a first line of defence in front of the hard limit, which
 * is Cloud Run's `--max-instances 1`: however many requests slip through, only
 * one instance can ever be running.
 */
const OCR_RATE_LIMIT = 8; // extractions per user...
const OCR_RATE_WINDOW_SECONDS = 600; // ...every 10 minutes
const OCR_DAILY_LIMIT = 100; // extractions for the whole app per day

/** Human-readable wait for a rate-limited user. */
function formatWait(seconds: number): string {
  if (seconds <= 60) {
    return `${seconds} s`;
  }
  return `${Math.ceil(seconds / 60)} min`;
}

/** Translates a createMatch ValidationError into a Spanish message. */
function toSpanishMessage(error: ValidationError): string {
  if (/duplicate/i.test(error.message)) {
    return 'Un jugador no puede estar en los dos equipos.';
  }
  if (/online rivals are not supported/i.test(error.message)) {
    return 'El modo 1v1 no admite rivales en línea.';
  }
  if (/only accept participants in team a/i.test(error.message)) {
    return 'Para un partido contra rivales en línea solo se registran los jugadores del Equipo A.';
  }
  if (/composition.*online rivals/i.test(error.message)) {
    return 'La cantidad de jugadores de la cuadrilla no coincide con la modalidad seleccionada para rivales en línea.';
  }
  if (/composition/i.test(error.message)) {
    return 'La cantidad de jugadores por equipo no coincide con la modalidad seleccionada.';
  }
  if (/draw requires penalty/i.test(error.message)) {
    return 'Un empate requiere penales para ambos equipos.';
  }
  if (/must differ/i.test(error.message)) {
    return 'Los penales deben ser distintos para decidir un empate.';
  }
  if (/only allowed/i.test(error.message)) {
    return 'Los penales solo se permiten cuando el partido termina empatado.';
  }
  if (/participant score/i.test(error.message)) {
    return 'La puntuación de cada jugador debe ser un número entero no negativo (habitual entre 800 y 2000).';
  }
  if (/non-negative/i.test(error.message)) {
    return 'Los goles y los penales deben ser números enteros no negativos.';
  }
  if (/FOREIGN KEY/i.test(error.message)) {
    return 'Alguno de los jugadores o el creador del partido no existe.';
  }
  return 'No se pudo registrar el partido. Revisá los datos e intentá de nuevo.';
}

/** Renders the match form, optionally with an error message and status. */
async function renderMatchForm(
  c: Context<AppEnv>,
  user: SessionUser | undefined,
  error?: string,
  status: 200 | 400 = 200,
  presets?: MatchFormPresets,
): Promise<Response> {
  const users = await listPlayerOptions(c.env.DB);
  c.status(status);
  return c.render(
    <MatchFormView users={users} error={error} user={user} presets={presets} />,
  );
}

/** Parses an integer from a form field; null when absent or malformed. */
function parseInteger(value: string | File | null): number | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (trimmed === '') {
    return null;
  }
  const parsed = Number(trimmed);
  return Number.isInteger(parsed) ? parsed : null;
}

/** Parses checkbox ids, dropping empty or malformed values. */
function parseParticipantIds(values: (string | File)[]): number[] {
  const ids: number[] = [];
  for (const value of values) {
    if (typeof value !== 'string' || value.trim() === '') {
      continue;
    }
    const id = Number(value);
    if (Number.isInteger(id) && !ids.includes(id)) {
      ids.push(id);
    }
  }
  return ids;
}

/**
 * Parses the manual stats form: one group of six inputs per participant.
 *
 * The field names are `stat_<userId>_<statField>`. A blank input leaves that
 * stat untouched (null), and a malformed value is reported as an error
 * instead of being silently ignored.
 */
function parseStatsForm(
  formData: FormData,
  participants: ParticipantUser[],
): { inputs: ParticipantStatsInput[]; error?: string } {
  const inputs: ParticipantStatsInput[] = [];

  for (const participant of participants) {
    const stats: PlayerStats = emptyStats();
    let filled = false;

    for (const field of STAT_FIELDS) {
      const raw = formData.get(`stat_${participant.userId}_${field}`);
      if (raw === null) {
        continue;
      }
      if (typeof raw !== 'string') {
        return { inputs: [], error: 'No se pudieron leer las estadísticas.' };
      }
      const trimmed = raw.trim();
      if (trimmed === '') {
        continue;
      }
      const parsed = Number(trimmed);
      if (!Number.isInteger(parsed)) {
        return {
          inputs: [],
          error: `Las estadísticas de ${participant.username} deben ser números enteros.`,
        };
      }
      stats[field] = parsed;
      filled = true;
    }

    if (!filled) {
      continue;
    }

    const score = parseInteger(formData.get(`score_${participant.userId}`));
    inputs.push({ userId: participant.userId, stats, score });
  }

  return { inputs };
}

/** Renders the match detail page with an optional message. */
async function renderMatchDetail(
  c: Context<AppEnv>,
  matchId: number,
  options: {
    error?: string;
    notice?: string;
    status?: 200 | 400 | 404 | 500;
  } = {},
): Promise<Response> {
  const match = await getMatch(c.env.DB, matchId);
  if (!match) {
    c.status(404);
    return c.render(
      <Layout user={c.get('user')}>
        <div class="card">
          <h2>Partido no encontrado</h2>
          <p>El partido que buscás no existe o fue eliminado.</p>
          <a href="/matches">Volver al historial</a>
        </div>
      </Layout>,
    );
  }

  const users = await listPlayerOptions(c.env.DB);
  const creator =
    users.find((candidate) => candidate.id === match.createdBy) ?? null;
  const user = c.get('user');
  const canEdit =
    user !== undefined &&
    (user.role === 'admin' || user.id === match.createdBy);

  c.status(options.status ?? 200);
  return c.render(
    <MatchDetailView
      match={match}
      creator={creator}
      user={user}
      canEdit={canEdit}
      error={options.error}
      notice={options.notice}
    />,
  );
}

export const matchesRoutes = new Hono<AppEnv>();

matchesRoutes.get('/matches', requireUser, async (c) => {
  const matches = await listMatches(c.env.DB);
  return c.render(<MatchListView matches={matches} user={c.get('user')} />);
});

matchesRoutes.get('/matches/new', requireUser, async (c) => {
  // Optional preload of teams drawn by a coop draw (?draw=<id>); an unknown
  // or malformed id silently renders the plain form.
  const drawId = parseId(c.req.query('draw'));
  const draw = drawId === null ? null : await getDraw(c.env.DB, drawId);
  const presets = draw
    ? {
        modality: draw.modality,
        teamA: draw.teams
          .filter((participant) => participant.team === 'a')
          .map((participant) => participant.userId),
        teamB: draw.teams
          .filter((participant) => participant.team === 'b')
          .map((participant) => participant.userId),
        drawId: draw.id,
      }
    : undefined;
  return renderMatchForm(c, c.get('user'), undefined, 200, presets);
});

matchesRoutes.post('/matches', verifyOrigin, requireUser, async (c) => {
  const user = c.get('user');
  if (!user) {
    return c.redirect('/login');
  }

  const formData = await c.req.raw.formData();

  const modality = formData.get('modality');
  if (typeof modality !== 'string' || !isModality(modality)) {
    return renderMatchForm(
      c,
      user,
      'La modalidad seleccionada no es válida.',
      400,
    );
  }

  const scoreTeamA = parseInteger(formData.get('score_team_a'));
  const scoreTeamB = parseInteger(formData.get('score_team_b'));
  if (scoreTeamA === null || scoreTeamB === null) {
    return renderMatchForm(c, user, 'Ingresá los goles de ambos equipos.', 400);
  }

  const penaltiesTeamA = parseInteger(formData.get('penalties_team_a'));
  const penaltiesTeamB = parseInteger(formData.get('penalties_team_b'));

  const playedAtRaw = formData.get('played_at');
  const playedAt =
    typeof playedAtRaw === 'string' && playedAtRaw.trim() !== ''
      ? playedAtRaw.trim()
      : new Date().toISOString();

  // Online rivals: team B is anonymous, so only team_a checkboxes (and their
  // scores) are parsed; any stale team_b value from the browser is ignored.
  const vsOnline = formData.get('vs_online') === '1';
  const teamAIds = parseParticipantIds(formData.getAll('team_a'));
  const participants = vsOnline
    ? teamAIds.map((userId) => ({
        userId,
        team: 'a' as const,
        score: parseInteger(formData.get(`score_${userId}`)),
      }))
    : [
        ...teamAIds.map((userId) => ({
          userId,
          team: 'a' as const,
          score: parseInteger(formData.get(`score_${userId}`)),
        })),
        ...parseParticipantIds(formData.getAll('team_b')).map((userId) => ({
          userId,
          team: 'b' as const,
          score: parseInteger(formData.get(`score_${userId}`)),
        })),
      ];

  try {
    const matchId = await createMatch(c.env.DB, {
      modality,
      scoreTeamA,
      scoreTeamB,
      penaltiesTeamA,
      penaltiesTeamB,
      playedAt,
      createdBy: user.id,
      participants,
      vsOnline,
    });
    return c.redirect(`/matches/${matchId}`);
  } catch (error) {
    if (!(error instanceof ValidationError)) {
      throw error;
    }
    return renderMatchForm(c, user, toSpanishMessage(error), 400);
  }
});

/**
 * Manual stats update: the six statistics (and optionally the total points)
 * of the participants of a match.
 */
matchesRoutes.post(
  '/matches/:id/stats',
  verifyOrigin,
  requireUser,
  async (c) => {
    const user = c.get('user');
    if (!user) {
      return c.redirect('/login');
    }

    const id = parseId(c.req.param('id'));
    if (id === null) {
      return c.text('Partido no encontrado', 404);
    }
    const match = await getMatch(c.env.DB, id);
    if (!match) {
      return c.text('Partido no encontrado', 404);
    }
    if (user.role !== 'admin' && user.id !== match.createdBy) {
      return c.text('Acceso denegado', 403);
    }

    const participants = [...match.teamA, ...match.teamB];
    const formData = await c.req.raw.formData();
    const { inputs, error } = parseStatsForm(formData, participants);
    if (error) {
      return renderMatchDetail(c, id, { error, status: 400 });
    }
    if (inputs.length === 0) {
      return renderMatchDetail(c, id, {
        error: 'Ingresá al menos una estadística para guardar.',
        status: 400,
      });
    }

    const result = await updateParticipantStats(c.env.DB, id, inputs);
    const updated = result.updated.length;
    if (updated === 0) {
      return renderMatchDetail(c, id, {
        error: 'No se pudo actualizar ninguna estadística.',
        status: 400,
      });
    }
    return renderMatchDetail(c, id, {
      notice: `Se actualizaron las estadísticas de ${updated} jugador${
        updated === 1 ? '' : 'es'
      }.`,
    });
  },
);

/**
 * Stats update through the OCR API: the admin uploads a screenshot of the
 * Team Evaluation screen and the extracted values are stored.
 *
 * The columns are matched to the participants by username, never by position:
 * the own team can appear in the middle of the capture.
 *
 * This is the only route in the app that spends money per request (Cloud Run
 * CPU time), so it is also the only one with a per-user and a global cap.
 */
matchesRoutes.post(
  '/matches/:id/stats/extract',
  verifyOrigin,
  requireUser,
  async (c) => {
    const user = c.get('user');
    if (!user) {
      return c.redirect('/login');
    }

    const id = parseId(c.req.param('id'));
    if (id === null) {
      return c.text('Partido no encontrado', 404);
    }
    const match = await getMatch(c.env.DB, id);
    if (!match) {
      return c.text('Partido no encontrado', 404);
    }
    if (user.role !== 'admin' && user.id !== match.createdBy) {
      return c.text('Acceso denegado', 403);
    }

    const baseUrl = c.env.OCR_API_URL;
    const apiKey = c.env.OCR_API_KEY;
    // Fail closed: a remote API called without its key would be rejected
    // anyway, and a deployment that reaches that point is misconfigured.
    // Local development is the exception (the API runs without a key there).
    if (!baseUrl || (!apiKey && !isLocalOcrUrl(baseUrl))) {
      console.error(
        'OCR API is not configured: OCR_API_URL and OCR_API_KEY are required',
      );
      return renderMatchDetail(c, id, {
        error:
          'La extracción desde captura no está configurada en este entorno.',
        status: 500,
      });
    }

    // A private Cloud Run service is protected by IAM: the Worker proves its
    // identity with a short-lived token instead of being reachable by anyone
    // who learns the shared secret.
    let bearerToken: string | undefined;
    if (c.env.OCR_GCP_SERVICE_ACCOUNT) {
      try {
        // The audience is the service URL: Cloud Run only accepts a token
        // minted for that exact audience.
        bearerToken = await getRunInvokerToken(
          c.env.OCR_GCP_SERVICE_ACCOUNT,
          baseUrl.replace(/\/$/, ''),
        );
      } catch (error) {
        console.error(
          `Could not authenticate against the OCR service: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        return renderMatchDetail(c, id, {
          error:
            'No se pudo autenticar contra la API de OCR. Intentá de nuevo en unos minutos.',
          status: 500,
        });
      }
    }

    // Counted before the body is read: an upload that is not going to be
    // processed must not cost the Worker a parse either.
    const daily = await consumeRateLimit(
      c.env.SESSIONS,
      'ocr-day',
      'all',
      OCR_DAILY_LIMIT,
      86_400,
    );
    if (!daily.allowed) {
      return renderMatchDetail(c, id, {
        error: 'Se alcanzó el límite de extracciones por hoy. Probá mañana.',
        status: 400,
      });
    }
    const userWindow = await consumeRateLimit(
      c.env.SESSIONS,
      'ocr-rate',
      String(user.id),
      OCR_RATE_LIMIT,
      OCR_RATE_WINDOW_SECONDS,
    );
    if (!userWindow.allowed) {
      return renderMatchDetail(c, id, {
        error: `Hiciste demasiadas extracciones seguidas. Probá de nuevo en ${formatWait(
          userWindow.retryAfterSeconds,
        )}.`,
        status: 400,
      });
    }

    const formData = await c.req.raw.formData();
    const file = formData.get('file');
    if (!(file instanceof File) || file.size === 0) {
      return renderMatchDetail(c, id, {
        error: 'Subí una captura de pantalla para extraer las estadísticas.',
        status: 400,
      });
    }

    const participants = [...match.teamA, ...match.teamB];

    let players: OcrPlayer[];
    try {
      players = await extractPlayers(
        { baseUrl, apiKey, bearerToken },
        file,
        file.name,
        // The registered usernames are the source of truth: the API snaps
        // the OCR readings to these spellings.
        participants.map((participant) => participant.username),
      );
    } catch (error) {
      if (error instanceof OcrApiError) {
        return renderMatchDetail(c, id, {
          error: error.message,
          status: 400,
        });
      }
      throw error;
    }

    if (players.length === 0) {
      return renderMatchDetail(c, id, {
        error: 'La captura no contiene columnas de jugadores legibles.',
        status: 400,
      });
    }

    const { matched, unmatched } = matchPlayersByUsername(
      participants,
      players,
    );
    if (matched.length === 0) {
      const names = players
        .map((player) => player.username ?? player.team_name ?? 'desconocido')
        .join(', ');
      return renderMatchDetail(c, id, {
        error: `No se encontró ningún jugador del partido en la captura (${names}).`,
        status: 400,
      });
    }

    const inputs: ParticipantStatsInput[] = matched.map(
      ({ participant, player }) => ({
        userId: participant.userId,
        stats: {
          offensivePositioning: player.stats.offensive_positioning,
          shooting: player.stats.shooting,
          dueling: player.stats.dueling,
          defensivePositioning: player.stats.defensive_positioning,
          passing: player.stats.passing,
          dribbling: player.stats.dribbling,
        },
        score: player.total_points,
      }),
    );

    await updateParticipantStats(c.env.DB, id, inputs);

    const parts = [
      `Se actualizaron las estadísticas de ${matched.length} jugador${
        matched.length === 1 ? '' : 'es'
      }.`,
    ];
    if (unmatched.length > 0) {
      const names = unmatched
        .map((player) => player.username ?? player.team_name ?? 'desconocido')
        .join(', ');
      parts.push(
        `Se ignoraron ${unmatched.length} columna${
          unmatched.length === 1 ? '' : 's'
        } que no corresponden a jugadores del partido (${names}).`,
      );
    }
    return renderMatchDetail(c, id, { notice: parts.join(' ') });
  },
);

// '/matches/new' must be registered before the ':id' param route.
matchesRoutes.get('/matches/:id', requireUser, async (c) => {
  const id = parseId(c.req.param('id'));
  if (id === null) {
    return renderMatchDetail(c, 0, { status: 404 });
  }
  return renderMatchDetail(c, id);
});
