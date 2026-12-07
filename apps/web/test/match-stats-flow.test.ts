import {
  applyD1Migrations,
  type D1Migration,
  env,
  SELF,
} from 'cloudflare:test';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createSession } from '../src/auth/session';
import {
  createMatch,
  getMatch,
  updateParticipantStats,
} from '../src/db/matches';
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

/** A column as the browser extraction returns it. */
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
    // No participant has all six stats yet: no radar trigger anywhere.
    expect(body).not.toContain('data-dialog-target="radar-');
    // Browser-flow POC: the loading overlay exists, and the model tier is
    // fixed (no size selector in the form).
    expect(body).toContain('id="stats-ocr-overlay"');
    expect(body).toContain('/ocr-client.js');
    expect(body).not.toContain('stats-ocr-size');
    expect(body).toContain(`action="/matches/${matchId}/stats"`);
    expect(body).toContain(`action="/matches/${matchId}/stats/extract-json"`);
  });

  it('shows a radar dialog only for a player with all six stats', async () => {
    const matchId = await createMatchFixture();
    await updateParticipantStats(testEnv.DB, matchId, [
      {
        userId: creator.id,
        stats: {
          offensivePositioning: 125,
          shooting: 110,
          dueling: 450,
          defensivePositioning: 160,
          passing: 120,
          dribbling: 85,
        },
        score: 1050,
      },
    ]);

    const res = await SELF.fetch(`https://example.com/matches/${matchId}`, {
      headers: { cookie: await cookieFor(creator) },
    });
    expect(res.status).toBe(200);
    const body = await res.text();
    // Creator (all six stats): trigger button + dialog + hexagon chart.
    expect(body).toContain('data-dialog-target="radar-1"');
    expect(body).toContain('id="radar-1"');
    expect(body).toContain('<svg');
    expect(body).toContain('class="radar-data"');
    // North vertex at half scale (125/250): center 100,100, radius 68.
    expect(body).toContain('100,66');
    // Northeast vertex at half scale (110/220).
    expect(body).toContain('129.4,83');
    // Teammate has no stats stored: plain name, no trigger or dialog.
    expect(body).not.toContain('data-dialog-target="radar-2"');
    expect(body).not.toContain('id="radar-2"');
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
        body: new URLSearchParams([
          ['stat_1_dueling', 'muchos'],
          ['stat_1_passing', '-56'],
        ]).toString(),
        redirect: 'manual',
      },
    );

    expect(res.status).toBe(400);
    const body = await res.text();
    expect(body).toContain('números enteros');
    // Both the invalid value and the valid one typed alongside survive the
    // error re-render, ready to correct instead of retyping everything.
    expect(body).toMatch(/name="stat_1_dueling"[^>]*value="muchos"/);
    expect(body).toMatch(/name="stat_1_passing"[^>]*value="-56"/);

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

describe('POST /matches/:id/stats/extract-json (browser extraction)', () => {
  /** Posts a browser extraction exactly as src/client/browserOcr.ts does. */
  async function postBrowserExtraction(
    matchId: number,
    cookie: string,
    players: unknown,
  ): Promise<Response> {
    return SELF.fetch(
      `https://example.com/matches/${matchId}/stats/extract-json`,
      {
        method: 'POST',
        headers: {
          cookie,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ players }),
        redirect: 'manual',
      },
    );
  }

  it('stores the browser-extracted stats, matched by username', async () => {
    const matchId = await createMatchFixture();

    const res = await postBrowserExtraction(matchId, await cookieFor(creator), [
      ocrPlayer('PlayerThree', 1725),
      ocrPlayer('CreatorUser', 783, { dueling: 505 }),
      ocrPlayer('SomeOnlineRival', 1200),
    ]);

    expect(res.status).toBe(200);
    const body = await res.json<{ updated: number; unmatched: string[] }>();
    expect(body.updated).toBe(2);
    expect(body.unmatched).toEqual(['SomeOnlineRival']);

    const detail = await getMatch(testEnv.DB, matchId);
    const alpha = detail?.teamA.find((p) => p.userId === creator.id);
    expect(alpha?.score).toBe(783);
    expect(alpha?.stats?.dueling).toBe(505);
    expect(alpha?.stats?.passing).toBe(-56);
  });

  it('rejects a malformed payload', async () => {
    const matchId = await createMatchFixture();

    const res = await SELF.fetch(
      `https://example.com/matches/${matchId}/stats/extract-json`,
      {
        method: 'POST',
        headers: {
          cookie: await cookieFor(creator),
          'content-type': 'application/json',
        },
        body: 'not json',
        redirect: 'manual',
      },
    );

    expect(res.status).toBe(400);
    expect(await res.text()).toContain('no es válida');
  });

  it('rejects an empty extraction', async () => {
    const matchId = await createMatchFixture();

    const res = await postBrowserExtraction(
      matchId,
      await cookieFor(creator),
      [],
    );

    expect(res.status).toBe(400);
    expect(await res.text()).toContain('columnas de jugadores legibles');
  });

  it('denies users who cannot edit the match', async () => {
    const matchId = await createMatchFixture();

    const res = await postBrowserExtraction(matchId, await cookieFor(other), [
      ocrPlayer('CreatorUser', 783),
    ]);

    expect(res.status).toBe(403);
  });

  it('redirects anonymous requests to login', async () => {
    const matchId = await createMatchFixture();

    const res = await SELF.fetch(
      `https://example.com/matches/${matchId}/stats/extract-json`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ players: [ocrPlayer('CreatorUser', 783)] }),
        redirect: 'manual',
      },
    );

    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toContain('/login');
  });
});
