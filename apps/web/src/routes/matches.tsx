import type { Context } from 'hono';
import { Hono } from 'hono';
import { requireUser } from '../auth/middleware';
import { Layout } from '../components/Layout';
import { getDraw } from '../db/draws';
import {
  createMatch,
  getMatch,
  listMatches,
  type Modality,
  ValidationError,
} from '../db/matches';
import { listPlayerOptions } from '../db/users';
import { parseId } from '../lib/parseId';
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

// '/matches/new' must be registered before the ':id' param route.
matchesRoutes.get('/matches/:id', requireUser, async (c) => {
  const id = parseId(c.req.param('id'));
  const match = id === null ? null : await getMatch(c.env.DB, id);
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
  return c.render(
    <MatchDetailView match={match} creator={creator} user={c.get('user')} />,
  );
});
