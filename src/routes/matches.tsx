import type { Context } from 'hono';
import { Hono } from 'hono';
import { requireUser } from '../auth/middleware';
import { Layout } from '../components/Layout';
import {
  createMatch,
  getMatch,
  listMatches,
  type Modality,
  ValidationError,
} from '../db/matches';
import { listUsers } from '../db/users';
import { verifyOrigin } from '../lib/verifyOrigin';
import type { AppEnv } from '../types';
import type { SessionUser } from '../types';
import { MatchDetailView } from '../views/MatchDetailView';
import { MatchFormView } from '../views/MatchFormView';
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
): Promise<Response> {
  const users = await listUsers(c.env.DB);
  c.status(status);
  return c.render(<MatchFormView users={users} error={error} user={user} />);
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
  return renderMatchForm(c, c.get('user'));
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

  const participants = [
    ...parseParticipantIds(formData.getAll('team_a')).map((userId) => ({
      userId,
      team: 'a' as const,
    })),
    ...parseParticipantIds(formData.getAll('team_b')).map((userId) => ({
      userId,
      team: 'b' as const,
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
  const id = Number.parseInt(c.req.param('id'), 10);
  const match = Number.isInteger(id) ? await getMatch(c.env.DB, id) : null;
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

  const users = await listUsers(c.env.DB);
  const creator =
    users.find((candidate) => candidate.id === match.createdBy) ?? null;
  return c.render(
    <MatchDetailView match={match} creator={creator} user={c.get('user')} />,
  );
});
