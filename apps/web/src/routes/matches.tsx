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
  matchPlayersByUsername,
  type OcrPlayer,
  parseExtractedPlayersJson,
} from '../lib/ocr';
import { parseId } from '../lib/parseId';
import { verifyOrigin } from '../lib/verifyOrigin';
import type { AppEnv, SessionUser } from '../types';
import { MatchDetailView } from '../views/MatchDetailView';
import {
  type MatchFormPresets,
  type MatchFormValues,
  MatchFormView,
} from '../views/MatchFormView';
import { MatchListView } from '../views/MatchListView';

function isModality(value: string): value is Modality {
  return (
    value === '1v1' || value === '2v2' || value === '2v3' || value === '3v3'
  );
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
  return 'No se pudo registrar el partido. Revisa los datos e inténtalo de nuevo.';
}

/** Renders the match form, optionally with an error message and status. */
async function renderMatchForm(
  c: Context<AppEnv>,
  user: SessionUser | undefined,
  error?: string,
  status: 200 | 400 = 200,
  presets?: MatchFormPresets,
  submitted?: MatchFormValues,
): Promise<Response> {
  const users = await listPlayerOptions(c.env.DB);
  c.status(status);
  return c.render(
    <MatchFormView
      users={users}
      error={error}
      user={user}
      presets={presets}
      submitted={submitted}
    />,
  );
}

/**
 * Echoes a failed match submission back into the form values, so a
 * validation error re-renders everything the user typed instead of a
 * blank form. Player scores share the `score_<userId>` name across both
 * teams; the first occurrence wins, mirroring how the handler reads them.
 */
function submittedMatchFormValues(
  formData: FormData,
  vsOnline: boolean,
  teamA: number[],
  teamB: number[],
): MatchFormValues {
  const playerScores: Record<number, string> = {};
  for (const [name, value] of formData.entries()) {
    const match = /^score_(\d+)$/.exec(name);
    if (match && typeof value === 'string') {
      const userId = Number(match[1]);
      if (!(userId in playerScores)) {
        playerScores[userId] = value;
      }
    }
  }
  const text = (name: string): string => {
    const value = formData.get(name);
    return typeof value === 'string' ? value : '';
  };
  return {
    vsOnline,
    modality: text('modality'),
    teamA,
    teamB,
    playerScores,
    scoreTeamA: text('score_team_a'),
    scoreTeamB: text('score_team_b'),
    penaltiesTeamA: text('penalties_team_a'),
    penaltiesTeamB: text('penalties_team_b'),
    playedAt: text('played_at'),
  };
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
    status?: 200 | 400 | 403 | 404 | 500;
    /** Raw manual-stats values from a failed submission, echoed into the form. */
    statsSubmitted?: Record<number, Record<string, string>>;
  } = {},
): Promise<Response> {
  const match = await getMatch(c.env.DB, matchId);
  if (!match) {
    c.status(404);
    return c.render(
      <Layout user={c.get('user')}>
        <div class="card">
          <h2>Partido no encontrado</h2>
          <p>El partido que buscas no existe o fue eliminado.</p>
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
      statsSubmitted={options.statsSubmitted}
    />,
  );
}

/**
 * Echoes the raw manual-stats submission back into the form values, so a
 * parse error does not discard everything the user typed. Values stay raw
 * strings (even the invalid one) so it can be corrected in place.
 */
function submittedStatsValues(
  formData: FormData,
  participants: ParticipantUser[],
): Record<number, Record<string, string>> {
  const submitted: Record<number, Record<string, string>> = {};
  for (const participant of participants) {
    const values: Record<string, string> = {};
    for (const field of STAT_FIELDS) {
      const value = formData.get(`stat_${participant.userId}_${field}`);
      if (typeof value === 'string' && value.trim() !== '') {
        values[field] = value;
      }
    }
    const score = formData.get(`score_${participant.userId}`);
    if (typeof score === 'string' && score.trim() !== '') {
      values.score = score;
    }
    submitted[participant.userId] = values;
  }
  return submitted;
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

  // Parsed up front so every error render below can echo the submission
  // back into the form instead of presenting a blank one.
  const vsOnline = formData.get('vs_online') === '1';
  const teamAIds = parseParticipantIds(formData.getAll('team_a'));
  const teamBIds = parseParticipantIds(formData.getAll('team_b'));
  const submitted = submittedMatchFormValues(
    formData,
    vsOnline,
    teamAIds,
    teamBIds,
  );

  const modality = formData.get('modality');
  if (typeof modality !== 'string' || !isModality(modality)) {
    return renderMatchForm(
      c,
      user,
      'La modalidad seleccionada no es válida.',
      400,
      undefined,
      submitted,
    );
  }

  const scoreTeamA = parseInteger(formData.get('score_team_a'));
  const scoreTeamB = parseInteger(formData.get('score_team_b'));
  if (scoreTeamA === null || scoreTeamB === null) {
    return renderMatchForm(
      c,
      user,
      'Ingresa los goles de ambos equipos.',
      400,
      undefined,
      submitted,
    );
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
        ...teamBIds.map((userId) => ({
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
    return renderMatchForm(
      c,
      user,
      toSpanishMessage(error),
      400,
      undefined,
      submitted,
    );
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
      return renderMatchDetail(c, 0, { status: 404 });
    }
    const match = await getMatch(c.env.DB, id);
    if (!match) {
      return renderMatchDetail(c, id, { status: 404 });
    }
    if (user.role !== 'admin' && user.id !== match.createdBy) {
      return renderMatchDetail(c, id, {
        error: 'Acceso denegado',
        status: 403,
      });
    }

    const participants = [...match.teamA, ...match.teamB];
    const formData = await c.req.raw.formData();
    const { inputs, error } = parseStatsForm(formData, participants);
    if (error) {
      return renderMatchDetail(c, id, {
        error,
        status: 400,
        statsSubmitted: submittedStatsValues(formData, participants),
      });
    }
    if (inputs.length === 0) {
      return renderMatchDetail(c, id, {
        error: 'Ingresa al menos una estadística para guardar.',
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

/** Display name of an extracted column that matched no participant. */
function unmatchedName(player: OcrPlayer): string {
  return player.username ?? player.team_name ?? 'desconocido';
}

/**
 * Persists extracted players against the match participants, matched by
 * username (never by position: the own team can appear in the middle of a
 * capture).
 *
 * Returns how many participants were updated and the columns that matched
 * nobody (online rivals, or a name the roster did not recognize).
 */
async function applyExtractedPlayers(
  c: Context<AppEnv>,
  matchId: number,
  participants: ParticipantUser[],
  players: OcrPlayer[],
): Promise<{ updated: number; unmatched: OcrPlayer[] }> {
  const { matched, unmatched } = matchPlayersByUsername(participants, players);
  if (matched.length === 0) {
    return { updated: 0, unmatched };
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
  await updateParticipantStats(c.env.DB, matchId, inputs);
  return { updated: matched.length, unmatched };
}

/**
 * Stats update from a browser-side extraction: the client ran the OCR
 * and the extraction locally (runonweb/ocr + lib/ocrExtraction.ts) and posts
 * the resulting players as JSON; this route only validates and persists them.
 * Authentication and edit permission match the manual stats route.
 */
matchesRoutes.post(
  '/matches/:id/stats/extract-json',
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

    const body: unknown = await c.req.json().catch(() => null);
    const players = parseExtractedPlayersJson(body);
    if (players === null) {
      return c.text(
        'La extracción enviada por el navegador no es válida.',
        400,
      );
    }
    if (players.length === 0) {
      return c.text(
        'La captura no contiene columnas de jugadores legibles.',
        400,
      );
    }

    const participants = [...match.teamA, ...match.teamB];
    const { updated, unmatched } = await applyExtractedPlayers(
      c,
      id,
      participants,
      players,
    );
    if (updated === 0) {
      const names = players.map(unmatchedName).join(', ');
      return c.text(
        `No se encontró ningún jugador del partido en la captura (${names}).`,
        400,
      );
    }

    return c.json({
      updated,
      unmatched: unmatched.map(unmatchedName),
    });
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
