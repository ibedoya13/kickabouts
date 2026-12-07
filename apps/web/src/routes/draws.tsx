import type { Context } from 'hono';
import { Hono } from 'hono';
import { requireUser } from '../auth/middleware';
import { Layout } from '../components/Layout';
import {
  type CreateDrawArgs,
  createDraw,
  type DrawModality,
  getDraw,
  getLatestDrawSignature,
  listDraws,
  ValidationError,
} from '../db/draws';
import { listPlayerOptions } from '../db/users';
import { drawTeams } from '../draw/algorithm';
import { distributionSignature, playersSignature } from '../draw/signatures';
import { parseId } from '../lib/parseId';
import { verifyOrigin } from '../lib/verifyOrigin';
import type { AppEnv, SessionUser } from '../types';
import { DrawFormView } from '../views/DrawFormView';
import { DrawListView } from '../views/DrawListView';
import { DrawResultView } from '../views/DrawResultView';

/** Players and team-A size required by each coop modality. */
const MODALITY_RULES: Record<
  DrawModality,
  { players: number; teamASize: number }
> = {
  '2v2': { players: 4, teamASize: 2 },
  '2v3': { players: 5, teamASize: 2 },
  '3v3': { players: 6, teamASize: 3 },
};

function isDrawModality(value: string): value is DrawModality {
  return value === '2v2' || value === '2v3' || value === '3v3';
}

/** Renders the draw form, optionally with an error message and status. */
async function renderDrawForm(
  c: Context<AppEnv>,
  user: SessionUser | undefined,
  error?: string,
  status: 200 | 400 = 200,
  submitted?: { modality: string; players: number[] },
): Promise<Response> {
  const users = await listPlayerOptions(c.env.DB);
  c.status(status);
  return c.render(
    <DrawFormView
      users={users}
      error={error}
      user={user}
      submitted={submitted}
    />,
  );
}

/** Renders a simple Spanish 404 page for an unknown draw. */
async function renderDrawNotFound(c: Context<AppEnv>): Promise<Response> {
  c.status(404);
  return c.render(
    <Layout user={c.get('user')}>
      <div class="card">
        <h2>Sorteo no encontrado</h2>
        <p>El sorteo que buscas no existe o fue eliminado.</p>
        <a href="/draws">Volver al historial</a>
      </div>
    </Layout>,
  );
}

/** Parses checkbox ids, deduplicating and dropping malformed values. */
function parsePlayerIds(values: (string | File)[]): number[] {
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

/** Maps a DrawResult to the createDraw team input (team A first, then B). */
function toTeamInputs(
  teamA: number[],
  teamB: number[],
): CreateDrawArgs['teams'] {
  return [
    ...teamA.map((userId) => ({ userId, team: 'a' as const })),
    ...teamB.map((userId) => ({ userId, team: 'b' as const })),
  ];
}

export const drawsRoutes = new Hono<AppEnv>();

drawsRoutes.get('/draws', requireUser, async (c) => {
  const draws = await listDraws(c.env.DB);
  return c.render(<DrawListView draws={draws} user={c.get('user')} />);
});

drawsRoutes.get('/draws/new', requireUser, async (c) => {
  return renderDrawForm(c, c.get('user'));
});

drawsRoutes.post('/draws', verifyOrigin, requireUser, async (c) => {
  const user = c.get('user');
  if (!user) {
    return c.redirect('/login');
  }

  const formData = await c.req.raw.formData();

  const modality = formData.get('modality');
  const players = parsePlayerIds(formData.getAll('players'));
  const submitted = {
    modality: typeof modality === 'string' ? modality : '',
    players,
  };
  if (typeof modality !== 'string' || !isDrawModality(modality)) {
    return renderDrawForm(
      c,
      user,
      'La modalidad seleccionada no es válida.',
      400,
      submitted,
    );
  }

  const rules = MODALITY_RULES[modality];
  if (players.length !== rules.players) {
    return renderDrawForm(
      c,
      user,
      `La modalidad ${modality} requiere ${rules.players} jugadores seleccionados.`,
      400,
      submitted,
    );
  }

  try {
    const signature = playersSignature(players);
    // Anti-repetition only against the latest distribution of this same group.
    const previous = await getLatestDrawSignature(
      c.env.DB,
      signature,
      modality,
    );
    const result = drawTeams(players, rules.teamASize, previous);
    const drawId = await createDraw(c.env.DB, {
      modality,
      playersSignature: signature,
      distributionSignature: distributionSignature(result.teamA, result.teamB),
      createdBy: user.id,
      teams: toTeamInputs(result.teamA, result.teamB),
    });
    return c.redirect(`/draws/${drawId}`);
  } catch (error) {
    if (!(error instanceof ValidationError)) {
      throw error;
    }
    return renderDrawForm(
      c,
      user,
      'Alguno de los jugadores o el creador del sorteo no existe.',
      400,
      submitted,
    );
  }
});

// '/draws/new' must be registered before the ':id' param route.
drawsRoutes.get('/draws/:id', requireUser, async (c) => {
  const id = parseId(c.req.param('id'));
  const draw = id === null ? null : await getDraw(c.env.DB, id);
  if (!draw) {
    return renderDrawNotFound(c);
  }
  return c.render(<DrawResultView draw={draw} user={c.get('user')} />);
});

drawsRoutes.post('/draws/:id/redraw', verifyOrigin, requireUser, async (c) => {
  const user = c.get('user');
  if (!user) {
    return c.redirect('/login');
  }

  const id = parseId(c.req.param('id'));
  const previousDraw = id === null ? null : await getDraw(c.env.DB, id);
  if (!previousDraw) {
    return renderDrawNotFound(c);
  }

  // Anti-repetition runs against the latest distribution of this same group,
  // which may be this very draw or a later one.
  const previous = await getLatestDrawSignature(
    c.env.DB,
    previousDraw.playersSignature,
    previousDraw.modality,
  );
  const rules = MODALITY_RULES[previousDraw.modality];
  const result = drawTeams(
    previousDraw.teams.map((participant) => participant.userId),
    rules.teamASize,
    previous,
  );
  const drawId = await createDraw(c.env.DB, {
    modality: previousDraw.modality,
    playersSignature: previousDraw.playersSignature,
    distributionSignature: distributionSignature(result.teamA, result.teamB),
    createdBy: user.id,
    teams: toTeamInputs(result.teamA, result.teamB),
  });
  return c.redirect(`/draws/${drawId}`);
});
