import {
  applyD1Migrations,
  type D1Migration,
  env,
  SELF,
} from 'cloudflare:test';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createSession } from '../src/auth/session';
import app from '../src/index';
import { drawsRoutes } from '../src/routes/draws';
import { matchesRoutes } from '../src/routes/matches';
import type { Bindings, SessionUser } from '../src/types';

// The test env carries the wrangler-declared bindings plus the auxiliary
// TEST_MIGRATIONS binding configured in vitest.config.ts.
interface TestBindings extends Bindings {
  TEST_MIGRATIONS: D1Migration[];
}
const testEnv = env as unknown as TestBindings;

// Session user matching the row seeded in D1. Draw routes only require a
// signed-in user (no admin), so a plain player is enough here.
const creator: SessionUser = {
  id: 1,
  googleSub: 'google-sub-creator',
  email: 'creator@test.dev',
  username: 'CreatorUser',
  role: 'player',
};

// Extra players seeded idempotently: 5 + the creator cover a full 3v3.
const EXTRA_PLAYERS = [
  ['p2@test.dev', 'PlayerTwo'],
  ['p3@test.dev', 'PlayerThree'],
  ['p4@test.dev', 'PlayerFour'],
  ['p5@test.dev', 'PlayerFive'],
  ['p6@test.dev', 'PlayerSix'],
] as const;

/** Inserts a users row matching the given session user. */
async function seedSessionUser(user: SessionUser): Promise<void> {
  await testEnv.DB.prepare(
    'INSERT INTO users (id, google_sub, email, username, role) VALUES (?1, ?2, ?3, ?4, ?5)',
  )
    .bind(user.id, user.googleSub, user.email, user.username, user.role)
    .run();
}

/** Inserts an extra player row (idempotently), returning its id. */
async function seedPlayer(email: string, username: string): Promise<number> {
  await testEnv.DB.prepare(
    "INSERT OR IGNORE INTO users (google_sub, email, username, role) VALUES (NULL, ?1, ?2, 'player')",
  )
    .bind(email, username)
    .run();
  const row = await testEnv.DB.prepare('SELECT id FROM users WHERE email = ?1')
    .bind(email)
    .first<{ id: number }>();
  return row?.id as number;
}

/** Creates a KV session for the user and returns the Cookie header value. */
async function cookieFor(user: SessionUser): Promise<string> {
  const sessionId = await createSession(testEnv, user);
  return `session_id=${sessionId}`;
}

/** Counts draw rows in D1, to assert rejected posts create nothing. */
async function countDraws(): Promise<number> {
  const row = await testEnv.DB.prepare(
    'SELECT COUNT(*) AS total FROM draws',
  ).first<{ total: number }>();
  return row?.total ?? 0;
}

/** Posts a draw form for the given modality and player ids. */
function postDrawForm(
  modality: string,
  players: number[],
  cookie: string,
  origin?: string,
): Promise<Response> {
  const headers: Record<string, string> = {
    cookie,
    'content-type': 'application/x-www-form-urlencoded',
  };
  if (origin !== undefined) {
    headers.origin = origin;
  }
  return SELF.fetch('https://example.com/draws', {
    method: 'POST',
    headers,
    body: new URLSearchParams([
      ['modality', modality],
      ...players.map((id) => ['players', String(id)] as [string, string]),
    ]).toString(),
    redirect: 'manual',
  });
}

/** Creates a 2v2 draw through the route and returns its new id. */
async function createTwoVsTwoDraw(playerIds: number[]): Promise<number> {
  const res = await postDrawForm('2v2', playerIds, await cookieFor(creator));
  expect(res.status).toBe(302);
  const location = res.headers.get('location');
  expect(location).toMatch(/^\/draws\/\d+$/);
  return Number(location?.split('/')[2]);
}

beforeAll(async () => {
  // Bring the test D1 database up to date with migrations/0001_init.sql.
  await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
  await seedSessionUser(creator);
  for (const [email, username] of EXTRA_PLAYERS) {
    await seedPlayer(email, username);
  }

  // The production app wires these routers on src/index.tsx; attach them to
  // the app under test so SELF can reach them (same pattern as the other
  // flow tests). matchesRoutes is mounted for the ?draw= preload test.
  app.route('/', matchesRoutes);
  app.route('/', drawsRoutes);
});

beforeEach(async () => {
  // The plugin persists D1 across tests of the same file; clear draw data so
  // signature and listing assertions hold regardless of test order.
  await testEnv.DB.prepare('DELETE FROM draw_teams').run();
  await testEnv.DB.prepare('DELETE FROM draws').run();
});

describe('GET /draws', () => {
  it('redirects anonymous visitors to the login route', async () => {
    const res = await SELF.fetch('https://example.com/draws', {
      redirect: 'manual',
    });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/login');
  });

  it('lists the recorded draws with modality, date, players and new-draw link', async () => {
    const player2 = await seedPlayer('p2@test.dev', 'PlayerTwo');
    const player3 = await seedPlayer('p3@test.dev', 'PlayerThree');
    const player4 = await seedPlayer('p4@test.dev', 'PlayerFour');
    const drawId = await createTwoVsTwoDraw([
      creator.id,
      player2,
      player3,
      player4,
    ]);

    const res = await SELF.fetch('https://example.com/draws', {
      headers: { cookie: await cookieFor(creator) },
    });
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('Historial de sorteos');
    expect(body).toContain('2v2');
    expect(body).toContain('CreatorUser');
    expect(body).toContain('PlayerTwo');
    expect(body).toContain('PlayerThree');
    expect(body).toContain('PlayerFour');
    expect(body).toContain(`/draws/${drawId}`);
    expect(body).toContain('/draws/new');
  });

  it('shows the Spanish empty state when no draws exist', async () => {
    const res = await SELF.fetch('https://example.com/draws', {
      headers: { cookie: await cookieFor(creator) },
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Todavía no hay sorteos registrados');
  });
});

describe('POST /draws', () => {
  it('records a valid 2v2 with 4 players and redirects to its detail', async () => {
    const player2 = await seedPlayer('p2@test.dev', 'PlayerTwo');
    const player3 = await seedPlayer('p3@test.dev', 'PlayerThree');
    const player4 = await seedPlayer('p4@test.dev', 'PlayerFour');

    const res = await postDrawForm(
      '2v2',
      [creator.id, player2, player3, player4],
      await cookieFor(creator),
    );
    expect(res.status).toBe(302);
    const location = res.headers.get('location');
    expect(location).toMatch(/^\/draws\/\d+$/);
    const drawId = Number(location?.split('/')[2]);

    const draw = await testEnv.DB.prepare(
      'SELECT modality, players_signature, distribution_signature, created_by FROM draws WHERE id = ?1',
    )
      .bind(drawId)
      .first<{
        modality: string;
        players_signature: string;
        distribution_signature: string;
        created_by: number;
      }>();
    const expectedSignature = [creator.id, player2, player3, player4]
      .sort((a, b) => a - b)
      .join(',');
    expect(draw).toEqual({
      modality: '2v2',
      players_signature: expectedSignature,
      distribution_signature: expect.any(String),
      created_by: creator.id,
    });
    expect(draw?.distribution_signature).toMatch(/^\d+(,\d+)*\|\d+(,\d+)*$/);

    const { results: teams } = await testEnv.DB.prepare(
      'SELECT user_id, team FROM draw_teams WHERE draw_id = ?1 ORDER BY user_id',
    )
      .bind(drawId)
      .all<{ user_id: number; team: string }>();
    expect(teams).toHaveLength(4);
    const teamA = teams.filter((t) => t.team === 'a');
    const teamB = teams.filter((t) => t.team === 'b');
    expect(teamA).toHaveLength(2);
    expect(teamB).toHaveLength(2);
  });

  it('responds 400 in Spanish when the modality needs more players and saves nothing', async () => {
    const player2 = await seedPlayer('p2@test.dev', 'PlayerTwo');
    const player3 = await seedPlayer('p3@test.dev', 'PlayerThree');

    const res = await postDrawForm(
      '2v2',
      [creator.id, player2, player3],
      await cookieFor(creator),
    );
    expect(res.status).toBe(400);
    const body = await res.text();
    expect(body).toContain('requiere 4 jugadores');
    // The modality and the checked players survive the error re-render.
    expect(body).toMatch(/<option value="2v2" selected/);
    expect(body).toMatch(
      new RegExp(`name="players" value="${creator.id}" checked`),
    );
    expect(await countDraws()).toBe(0);
  });

  it('responds 400 in Spanish for an invalid modality', async () => {
    const player2 = await seedPlayer('p2@test.dev', 'PlayerTwo');
    const player3 = await seedPlayer('p3@test.dev', 'PlayerThree');
    const player4 = await seedPlayer('p4@test.dev', 'PlayerFour');

    const res = await postDrawForm(
      '4v4',
      [creator.id, player2, player3, player4],
      await cookieFor(creator),
    );
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('no es válida');
    expect(await countDraws()).toBe(0);
  });

  it('responds 403 for a foreign Origin header and creates nothing', async () => {
    const player2 = await seedPlayer('p2@test.dev', 'PlayerTwo');
    const player3 = await seedPlayer('p3@test.dev', 'PlayerThree');
    const player4 = await seedPlayer('p4@test.dev', 'PlayerFour');

    const res = await postDrawForm(
      '2v2',
      [creator.id, player2, player3, player4],
      await cookieFor(creator),
      'https://evil.example',
    );
    expect(res.status).toBe(403);
    expect(await res.text()).toContain('Invalid origin');
    expect(await countDraws()).toBe(0);
  });
});

describe('GET /draws/:id', () => {
  it('shows both teams with the player names and the palette colors', async () => {
    const player2 = await seedPlayer('p2@test.dev', 'PlayerTwo');
    const player3 = await seedPlayer('p3@test.dev', 'PlayerThree');
    const player4 = await seedPlayer('p4@test.dev', 'PlayerFour');
    const drawId = await createTwoVsTwoDraw([
      creator.id,
      player2,
      player3,
      player4,
    ]);

    const res = await SELF.fetch(`https://example.com/draws/${drawId}`, {
      headers: { cookie: await cookieFor(creator) },
    });
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('CreatorUser');
    expect(body).toContain('PlayerTwo');
    expect(body).toContain('PlayerThree');
    expect(body).toContain('PlayerFour');
    expect(body).toContain('Equipo A');
    expect(body).toContain('Equipo B');
    expect(body).toContain('var(--kb-sport-blue)');
    expect(body).toContain('var(--kb-competition-red)');
    expect(body).toContain(`/matches/new?draw=${drawId}`);
    expect(body).toContain('Volver a sortear');
    expect(body).toContain(`/draws/${drawId}/redraw`);
    expect(body).toContain('/draws');
  });

  it('responds 404 with a simple Spanish message for an unknown draw', async () => {
    const res = await SELF.fetch('https://example.com/draws/999999', {
      headers: { cookie: await cookieFor(creator) },
      redirect: 'manual',
    });
    expect(res.status).toBe(404);
    expect(await res.text()).toContain('Sorteo no encontrado');
  });
});

describe('POST /draws/:id/redraw', () => {
  it('creates a NEW draw with a different distribution and redirects to it', async () => {
    const player2 = await seedPlayer('p2@test.dev', 'PlayerTwo');
    const player3 = await seedPlayer('p3@test.dev', 'PlayerThree');
    const player4 = await seedPlayer('p4@test.dev', 'PlayerFour');
    const originalId = await createTwoVsTwoDraw([
      creator.id,
      player2,
      player3,
      player4,
    ]);

    const res = await SELF.fetch(
      `https://example.com/draws/${originalId}/redraw`,
      {
        method: 'POST',
        headers: { cookie: await cookieFor(creator) },
        redirect: 'manual',
      },
    );
    expect(res.status).toBe(302);
    const location = res.headers.get('location');
    expect(location).toMatch(/^\/draws\/\d+$/);
    const newId = Number(location?.split('/')[2]);
    expect(newId).not.toBe(originalId);

    const signatures = await testEnv.DB.prepare(
      'SELECT id, distribution_signature AS sig FROM draws WHERE id IN (?1, ?2)',
    )
      .bind(originalId, newId)
      .all<{ id: number; sig: string }>();
    expect(signatures.results).toHaveLength(2);
    const original = signatures.results.find((r) => r.id === originalId);
    const created = signatures.results.find((r) => r.id === newId);
    expect(created?.sig).not.toBe(original?.sig);

    const { results: teams } = await testEnv.DB.prepare(
      'SELECT user_id, team FROM draw_teams WHERE draw_id = ?1',
    )
      .bind(newId)
      .all<{ user_id: number; team: string }>();
    expect(teams).toHaveLength(4);
  });

  it('responds 404 with a simple Spanish message for an unknown draw', async () => {
    const res = await SELF.fetch('https://example.com/draws/999999/redraw', {
      method: 'POST',
      headers: { cookie: await cookieFor(creator) },
      redirect: 'manual',
    });
    expect(res.status).toBe(404);
    expect(await res.text()).toContain('Sorteo no encontrado');
  });
});

describe('GET /matches/new?draw=<id>', () => {
  it('preselects the modality, checks the drawn players and shows the preset note', async () => {
    const player2 = await seedPlayer('p2@test.dev', 'PlayerTwo');
    const player3 = await seedPlayer('p3@test.dev', 'PlayerThree');
    const player4 = await seedPlayer('p4@test.dev', 'PlayerFour');
    const drawId = await createTwoVsTwoDraw([
      creator.id,
      player2,
      player3,
      player4,
    ]);

    const res = await SELF.fetch(
      `https://example.com/matches/new?draw=${drawId}`,
      { headers: { cookie: await cookieFor(creator) } },
    );
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toMatch(/<option value="2v2"[^>]*selected/);
    expect(body).toContain(`Equipos precargados del sorteo #${drawId}`);
    // Exactly the 4 drawn players come pre-checked.
    expect((body.match(/\bchecked\b/g) ?? []).length).toBe(4);
  });

  it('renders the plain form when the draw does not exist', async () => {
    const res = await SELF.fetch(
      'https://example.com/matches/new?draw=999999',
      {
        headers: { cookie: await cookieFor(creator) },
      },
    );
    expect(res.status).toBe(200);
    expect(await res.text()).not.toContain('Equipos precargados');
  });
});
