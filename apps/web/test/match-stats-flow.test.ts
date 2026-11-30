import {
  applyD1Migrations,
  type D1Migration,
  env,
  SELF,
} from 'cloudflare:test';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { createSession } from '../src/auth/session';
import { createMatch, getMatch } from '../src/db/matches';
import app from '../src/index';
import { matchesRoutes } from '../src/routes/matches';
import type { Bindings, SessionUser } from '../src/types';

interface TestBindings extends Bindings {
  TEST_MIGRATIONS: D1Migration[];
}
const testEnv = env as unknown as TestBindings;

const creator: SessionUser = {
  id: 1,
  googleSub: 'google-sub-creator',
  email: 'creator@test.dev',
  username: 'CreatorUser',
  role: 'player',
};
const teammate: SessionUser = {
  id: 2,
  googleSub: 'google-sub-teammate',
  email: 'teammate@test.dev',
  username: 'TeammateUser',
  role: 'player',
};
const other: SessionUser = {
  id: 3,
  googleSub: 'google-sub-other',
  email: 'other@test.dev',
  username: 'OtherUser',
  role: 'player',
};

async function seedSessionUser(user: SessionUser): Promise<void> {
  await testEnv.DB.prepare(
    'INSERT INTO users (id, google_sub, email, username, role) VALUES (?1, ?2, ?3, ?4, ?5)',
  )
    .bind(user.id, user.googleSub, user.email, user.username, user.role)
    .run();
}

async function cookieFor(user: SessionUser): Promise<string> {
  const sessionId = await createSession(testEnv, user);
  return `session_id=${sessionId}`;
}

/** Creates a 2v2 match between the creator, the teammate and two players. */
async function createMatchFixture(): Promise<number> {
  await testEnv.DB.prepare(
    "INSERT OR IGNORE INTO users (google_sub, email, username, role) VALUES (NULL, 'p3@test.dev', 'PlayerThree', 'player')",
  ).run();
  await testEnv.DB.prepare(
    "INSERT OR IGNORE INTO users (google_sub, email, username, role) VALUES (NULL, 'p4@test.dev', 'PlayerFour', 'player')",
  ).run();

  const playerThree = await testEnv.DB.prepare(
    "SELECT id FROM users WHERE username = 'PlayerThree'",
  ).first<{ id: number }>();
  const playerFour = await testEnv.DB.prepare(
    "SELECT id FROM users WHERE username = 'PlayerFour'",
  ).first<{ id: number }>();

  return createMatch(testEnv.DB, {
    modality: '2v2',
    scoreTeamA: 3,
    scoreTeamB: 1,
    playedAt: '2026-06-01T10:00:00Z',
    createdBy: creator.id,
    participants: [
      { userId: creator.id, team: 'a' },
      { userId: teammate.id, team: 'a' },
      { userId: playerThree?.id as number, team: 'b' },
      { userId: playerFour?.id as number, team: 'b' },
    ],
  });
}

/**
 * Stubs the global fetch so the OCR API answers with the given players.
 *
 * The route under test calls fetch() to reach the API; the pool runs the test
 * and the app in the same isolate, so replacing the global is enough.
 */
function stubOcrApi(
  handler: (url: string, init: RequestInit) => Response | Promise<Response>,
): void {
  vi.stubGlobal('fetch', (input: unknown, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : String(input);
    if (!url.startsWith('http://ocr-api.test')) {
      throw new Error(`Unexpected outbound request in the test: ${url}`);
    }
    return handler(url, init ?? {});
  });
}

/** A 200 answer with the given player columns. */
function ocrResponse(players: unknown[]): Response {
  return new Response(JSON.stringify({ players }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

/** A column as the OCR API returns it. */
function ocrPlayer(
  username: string | null,
  totalPoints: number | null,
  overrides: Record<string, number | null> = {},
) {
  return {
    username,
    platform: null,
    team_name: null,
    total_points: totalPoints,
    stats: {
      offensive_positioning: 79,
      shooting: 71,
      dueling: 505,
      defensive_positioning: 253,
      passing: -56,
      dribbling: -69,
      ...overrides,
    },
  };
}

beforeAll(async () => {
  await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
  await seedSessionUser(creator);
  await seedSessionUser(teammate);
  await seedSessionUser(other);
  app.route('/', matchesRoutes);
});

beforeEach(async () => {
  await testEnv.DB.prepare('DELETE FROM match_participants').run();
  await testEnv.DB.prepare('DELETE FROM matches').run();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GET /matches/:id', () => {
  it('shows the stats table and the edit forms to the match creator', async () => {
    const matchId = await createMatchFixture();

    const res = await SELF.fetch(`https://example.com/matches/${matchId}`, {
      headers: { cookie: await cookieFor(creator) },
    });
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('Estadísticas por jugador');
    expect(body).toContain('Colocación ofensiva');
    expect(body).toContain('Drible');
    // The creator can edit, and each form posts to its own route: without an
    // explicit action the browser posts to /matches/:id and gets a 404.
    expect(body).toContain('Guardar estadísticas');
    expect(body).toContain('Extraer estadísticas');
    expect(body).toContain(`action="/matches/${matchId}/stats"`);
    expect(body).toContain(`action="/matches/${matchId}/stats/extract"`);
  });

  it('hides the edit forms from a player that is not the creator', async () => {
    const matchId = await createMatchFixture();

    const res = await SELF.fetch(`https://example.com/matches/${matchId}`, {
      headers: { cookie: await cookieFor(other) },
    });
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('Estadísticas por jugador');
    expect(body).not.toContain('Guardar estadísticas');
    expect(body).not.toContain('Extraer estadísticas');
  });
});

describe('POST /matches/:id/stats', () => {
  it('stores the manual stats of a participant', async () => {
    const matchId = await createMatchFixture();

    const res = await SELF.fetch(
      `https://example.com/matches/${matchId}/stats`,
      {
        method: 'POST',
        headers: {
          cookie: await cookieFor(creator),
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams([
          ['stat_1_offensivePositioning', '79'],
          ['stat_1_shooting', '71'],
          ['stat_1_dueling', '505'],
          ['stat_1_defensivePositioning', '253'],
          ['stat_1_passing', '-56'],
          ['stat_1_dribbling', '-69'],
          ['score_1', '783'],
        ]).toString(),
        redirect: 'manual',
      },
    );

    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Se actualizaron las estadísticas');

    const detail = await getMatch(testEnv.DB, matchId);
    const alpha = detail?.teamA.find((p) => p.userId === creator.id);
    expect(alpha?.score).toBe(783);
    expect(alpha?.stats?.passing).toBe(-56);
  });

  it('rejects a non-integer stat without saving anything', async () => {
    const matchId = await createMatchFixture();

    const res = await SELF.fetch(
      `https://example.com/matches/${matchId}/stats`,
      {
        method: 'POST',
        headers: {
          cookie: await cookieFor(creator),
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams([['stat_1_dueling', 'muchos']]).toString(),
        redirect: 'manual',
      },
    );

    expect(res.status).toBe(400);
    expect(await res.text()).toContain('números enteros');

    const detail = await getMatch(testEnv.DB, matchId);
    expect(
      detail?.teamA.find((p) => p.userId === creator.id)?.stats,
    ).toBeNull();
  });

  it('asks for at least one stat when the form is empty', async () => {
    const matchId = await createMatchFixture();

    const res = await SELF.fetch(
      `https://example.com/matches/${matchId}/stats`,
      {
        method: 'POST',
        headers: {
          cookie: await cookieFor(creator),
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: '',
        redirect: 'manual',
      },
    );

    expect(res.status).toBe(400);
    expect(await res.text()).toContain('al menos una estadística');
  });

  it('refuses a player that is not the creator', async () => {
    const matchId = await createMatchFixture();

    const res = await SELF.fetch(
      `https://example.com/matches/${matchId}/stats`,
      {
        method: 'POST',
        headers: {
          cookie: await cookieFor(other),
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams([['stat_1_dueling', '100']]).toString(),
        redirect: 'manual',
      },
    );

    expect(res.status).toBe(403);

    const detail = await getMatch(testEnv.DB, matchId);
    expect(
      detail?.teamA.find((p) => p.userId === creator.id)?.stats,
    ).toBeNull();
  });

  it('rejects a foreign Origin header', async () => {
    const matchId = await createMatchFixture();

    const res = await SELF.fetch(
      `https://example.com/matches/${matchId}/stats`,
      {
        method: 'POST',
        headers: {
          cookie: await cookieFor(creator),
          origin: 'https://evil.example',
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams([['stat_1_dueling', '100']]).toString(),
        redirect: 'manual',
      },
    );

    expect(res.status).toBe(403);
  });
});

describe('POST /matches/:id/stats/extract', () => {
  it('stores the stats extracted from the screenshot, matched by username', async () => {
    const matchId = await createMatchFixture();

    // The own team appears in the middle of the capture: the matching must
    // not rely on the column order.
    stubOcrApi(() =>
      ocrResponse([
        ocrPlayer('PlayerThree', 1725),
        ocrPlayer('CreatorUser', 783, { dueling: 505 }),
        ocrPlayer('PlayerFour', 1534),
      ]),
    );

    const form = new FormData();
    form.append(
      'file',
      new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
      'shot.png',
    );

    const res = await SELF.fetch(
      `https://example.com/matches/${matchId}/stats/extract`,
      {
        method: 'POST',
        headers: { cookie: await cookieFor(creator) },
        body: form,
        redirect: 'manual',
      },
    );

    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('Se actualizaron las estadísticas de 3 jugadores');

    const detail = await getMatch(testEnv.DB, matchId);
    const alpha = detail?.teamA.find((p) => p.userId === creator.id);
    expect(alpha?.score).toBe(783);
    expect(alpha?.stats?.dueling).toBe(505);
    expect(alpha?.stats?.passing).toBe(-56);
  });

  it('ignores the columns that are not players of the match', async () => {
    const matchId = await createMatchFixture();

    stubOcrApi(() =>
      ocrResponse([
        ocrPlayer('CreatorUser', 783),
        ocrPlayer('SomeOnlineRival', 1200),
      ]),
    );

    const form = new FormData();
    form.append(
      'file',
      new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
      'shot.png',
    );

    const res = await SELF.fetch(
      `https://example.com/matches/${matchId}/stats/extract`,
      {
        method: 'POST',
        headers: { cookie: await cookieFor(creator) },
        body: form,
        redirect: 'manual',
      },
    );

    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('Se ignoraron 1 columna');
    // The notice names the column, so an unmatched player is diagnosable.
    expect(body).toContain('(SomeOnlineRival)');

    const detail = await getMatch(testEnv.DB, matchId);
    expect(detail?.teamA.find((p) => p.userId === creator.id)?.score).toBe(783);
  });

  it('explains when no column matches a player of the match', async () => {
    const matchId = await createMatchFixture();

    stubOcrApi(() => ocrResponse([ocrPlayer('UnknownPlayer', 1000)]));

    const form = new FormData();
    form.append(
      'file',
      new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
      'shot.png',
    );

    const res = await SELF.fetch(
      `https://example.com/matches/${matchId}/stats/extract`,
      {
        method: 'POST',
        headers: { cookie: await cookieFor(creator) },
        body: form,
        redirect: 'manual',
      },
    );

    expect(res.status).toBe(400);
    expect(await res.text()).toContain('No se encontró ningún jugador');
  });

  it('reports the error when the OCR API is down', async () => {
    const matchId = await createMatchFixture();

    stubOcrApi(() => new Response('boom', { status: 500 }));

    const form = new FormData();
    form.append(
      'file',
      new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
      'shot.png',
    );

    const res = await SELF.fetch(
      `https://example.com/matches/${matchId}/stats/extract`,
      {
        method: 'POST',
        headers: { cookie: await cookieFor(creator) },
        body: form,
        redirect: 'manual',
      },
    );

    expect(res.status).toBe(400);
    expect(await res.text()).toContain('estado 500');
  });

  it('asks for a file when none is uploaded', async () => {
    const matchId = await createMatchFixture();

    const res = await SELF.fetch(
      `https://example.com/matches/${matchId}/stats/extract`,
      {
        method: 'POST',
        headers: { cookie: await cookieFor(creator) },
        body: new FormData(),
        redirect: 'manual',
      },
    );

    expect(res.status).toBe(400);
    expect(await res.text()).toContain('Subí una captura');
  });
});
