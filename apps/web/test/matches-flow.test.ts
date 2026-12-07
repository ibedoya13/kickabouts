import {
  applyD1Migrations,
  type D1Migration,
  env,
  SELF,
} from 'cloudflare:test';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createSession } from '../src/auth/session';
import app from '../src/index';
import { colors } from '../src/lib/colors';
import { matchesRoutes } from '../src/routes/matches';
import type { Bindings, SessionUser } from '../src/types';

// The test env carries the wrangler-declared bindings plus the auxiliary
// TEST_MIGRATIONS binding configured in vitest.config.ts.
interface TestBindings extends Bindings {
  TEST_MIGRATIONS: D1Migration[];
}
const testEnv = env as unknown as TestBindings;

// Session users matching the rows seeded in D1. Match routes only require a
// signed-in user (no admin), so a plain player is enough here.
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
  // The new vitest plugin persists D1 across tests of the same file, so the
  // insert must tolerate rows seeded by earlier tests (and reruns).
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

/** Counts match rows in D1, to assert rejected posts create nothing. */
async function countMatches(): Promise<number> {
  const row = await testEnv.DB.prepare(
    'SELECT COUNT(*) AS total FROM matches',
  ).first<{ total: number }>();
  return row?.total ?? 0;
}

/** Posts form-encoded match fields with the given session and optional Origin. */
function postMatchForm(
  fields: string[][],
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
  return SELF.fetch('https://example.com/matches', {
    method: 'POST',
    headers,
    body: new URLSearchParams(fields).toString(),
    redirect: 'manual',
  });
}

/** Builds the 2v2 field list for the given team ids and optional penalties. */
function twoVsTwoFields(
  teamA: number[],
  teamB: number[],
  scoreA = '2',
  scoreB = '1',
  penaltiesA?: string,
  penaltiesB?: string,
): string[][] {
  const fields: string[][] = [
    ['modality', '2v2'],
    ...teamA.map((id) => ['team_a', String(id)]),
    ...teamB.map((id) => ['team_b', String(id)]),
    ['score_team_a', scoreA],
    ['score_team_b', scoreB],
  ];
  if (penaltiesA !== undefined && penaltiesB !== undefined) {
    fields.push(
      ['penalties_team_a', penaltiesA],
      ['penalties_team_b', penaltiesB],
    );
  }
  fields.push(['played_at', '2026-03-01']);
  return fields;
}

beforeAll(async () => {
  // Bring the test D1 database up to date with migrations/0001_init.sql.
  await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
  await seedSessionUser(creator);
  await seedSessionUser(teammate);

  // The production app wires this router on src/index.tsx; attach it to the
  // app under test so SELF can reach it (same pattern as test/users.test.ts).
  app.route('/', matchesRoutes);
});

beforeEach(async () => {
  // The plugin persists D1 across tests of the same file; clear match data so
  // "saves nothing" and "empty state" assertions hold regardless of order.
  await testEnv.DB.prepare('DELETE FROM match_participants').run();
  await testEnv.DB.prepare('DELETE FROM matches').run();
});

describe('GET /matches', () => {
  it('redirects anonymous visitors to the login route', async () => {
    const res = await SELF.fetch('https://example.com/matches', {
      redirect: 'manual',
    });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/login');
  });

  it('shows the Spanish empty state when no matches exist', async () => {
    const res = await SELF.fetch('https://example.com/matches', {
      headers: { cookie: await cookieFor(creator) },
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Todavía no hay partidos registrados');
  });

  it('links each match card to its detail page', async () => {
    const player3 = await seedPlayer('p3@test.dev', 'PlayerThree');
    const player4 = await seedPlayer('p4@test.dev', 'PlayerFour');
    const res = await postMatchForm(
      twoVsTwoFields([creator.id, teammate.id], [player3, player4]),
      await cookieFor(creator),
    );
    const matchId = Number(res.headers.get('location')?.split('/')[2]);

    const list = await SELF.fetch('https://example.com/matches', {
      headers: { cookie: await cookieFor(creator) },
    });
    expect(list.status).toBe(200);
    const body = await list.text();
    expect(body).toContain('Ver detalle');
    expect(body).toContain(`href="/matches/${matchId}"`);
  });
});

describe('POST /matches', () => {
  it('seeds 2 extra players, records a valid 2v2 and redirects to its detail', async () => {
    const player3 = await seedPlayer('p3@test.dev', 'PlayerThree');
    const player4 = await seedPlayer('p4@test.dev', 'PlayerFour');

    const res = await postMatchForm(
      twoVsTwoFields([creator.id, teammate.id], [player3, player4]),
      await cookieFor(creator),
    );
    expect(res.status).toBe(302);
    const location = res.headers.get('location');
    expect(location).toMatch(/^\/matches\/\d+$/);
    const matchId = Number(location?.split('/')[2]);
    expect(matchId).toBeGreaterThan(0);

    const match = await testEnv.DB.prepare(
      'SELECT modality, score_team_a, score_team_b, played_at, created_by FROM matches WHERE id = ?1',
    )
      .bind(matchId)
      .first<{
        modality: string;
        score_team_a: number;
        score_team_b: number;
        played_at: string;
        created_by: number;
      }>();
    expect(match).toEqual({
      modality: '2v2',
      score_team_a: 2,
      score_team_b: 1,
      played_at: '2026-03-01',
      created_by: creator.id,
    });

    const { results: participants } = await testEnv.DB.prepare(
      'SELECT user_id, team FROM match_participants WHERE match_id = ?1 ORDER BY user_id',
    )
      .bind(matchId)
      .all<{ user_id: number; team: string }>();
    expect(participants).toEqual([
      { user_id: creator.id, team: 'a' },
      { user_id: teammate.id, team: 'a' },
      { user_id: player3, team: 'b' },
      { user_id: player4, team: 'b' },
    ]);
  });

  it('persists per-player scores from the form and renders them in Spanish', async () => {
    const player3 = await seedPlayer('p3@test.dev', 'PlayerThree');
    const player4 = await seedPlayer('p4@test.dev', 'PlayerFour');

    const fields: string[][] = [
      ...twoVsTwoFields([creator.id, teammate.id], [player3, player4]),
      [`score_${creator.id}`, '1850'],
      [`score_${teammate.id}`, '940'],
      [`score_${player3}`, '2000'],
    ];

    const res = await postMatchForm(fields, await cookieFor(creator));
    expect(res.status).toBe(302);
    const matchId = Number(res.headers.get('location')?.split('/')[2]);
    expect(matchId).toBeGreaterThan(0);

    const { results: participants } = await testEnv.DB.prepare(
      'SELECT user_id, score FROM match_participants WHERE match_id = ?1 ORDER BY user_id',
    )
      .bind(matchId)
      .all<{ user_id: number; score: number | null }>();
    expect(participants).toEqual([
      { user_id: creator.id, score: 1850 },
      { user_id: teammate.id, score: 940 },
      { user_id: player3, score: 2000 },
      { user_id: player4, score: null },
    ]);

    const detail = await SELF.fetch(`https://example.com/matches/${matchId}`, {
      headers: { cookie: await cookieFor(creator) },
    });
    expect(detail.status).toBe(200);
    const body = await detail.text();
    // The scoreboard formats the score with Number.toLocaleString('es-ES');
    // assert via the same API so the test does not depend on the runtime's
    // ICU locale data (workerd resolves es-ES without thousand grouping).
    expect(body).toContain(
      `CreatorUser (${(1850).toLocaleString('es-ES')} pts)`,
    );
    expect(body).toContain(
      `TeammateUser (${(940).toLocaleString('es-ES')} pts)`,
    );
    expect(body).toContain(
      `PlayerThree (${(2000).toLocaleString('es-ES')} pts)`,
    );
    // A player without a score shows only the display name.
    expect(body).toContain('PlayerFour');
  });

  it('responds 400 in Spanish when a participant score is negative', async () => {
    const player3 = await seedPlayer('p3@test.dev', 'PlayerThree');
    const player4 = await seedPlayer('p4@test.dev', 'PlayerFour');

    const fields: string[][] = [
      ...twoVsTwoFields([creator.id, teammate.id], [player3, player4]),
      [`score_${creator.id}`, '-5'],
    ];

    const res = await postMatchForm(fields, await cookieFor(creator));
    expect(res.status).toBe(400);
    expect(await res.text()).toMatch(/puntuaci/i);
    expect(await countMatches()).toBe(0);
  });

  it('responds 400 in Spanish when a draw has no penalties and saves nothing', async () => {
    const player3 = await seedPlayer('p3@test.dev', 'PlayerThree');
    const player4 = await seedPlayer('p4@test.dev', 'PlayerFour');

    const res = await postMatchForm(
      twoVsTwoFields([creator.id, teammate.id], [player3, player4], '1', '1'),
      await cookieFor(creator),
    );
    expect(res.status).toBe(400);
    const body = await res.text();
    expect(body).toContain('penales');
    // The form re-renders with everything submitted intact, so the user can
    // just add the penalties instead of starting over.
    expect(body).toMatch(/<option value="2v2" selected/);
    expect(body).toMatch(/name="team_a" value="1" checked/);
    expect(body).toMatch(/name="score_team_a"[^>]*value="1"/);
    expect(body).toContain('id="penalties-hint"');
    expect(await countMatches()).toBe(0);
  });

  it('responds 403 for a foreign Origin header and creates nothing', async () => {
    const player3 = await seedPlayer('p3@test.dev', 'PlayerThree');
    const player4 = await seedPlayer('p4@test.dev', 'PlayerFour');

    const res = await postMatchForm(
      twoVsTwoFields([creator.id, teammate.id], [player3, player4]),
      await cookieFor(creator),
      'https://evil.example',
    );
    expect(res.status).toBe(403);
    expect(await res.text()).toContain('Invalid origin');
    expect(await countMatches()).toBe(0);
  });
});

describe('GET /matches listing after a creation', () => {
  it('lists the recorded match with modality, players, palette colors and penalties', async () => {
    const player3 = await seedPlayer('p3@test.dev', 'PlayerThree');
    const player4 = await seedPlayer('p4@test.dev', 'PlayerFour');

    // A decided draw (1-1 with penalties) exercises the '(x - y pen)' display.
    const created = await postMatchForm(
      twoVsTwoFields(
        [creator.id, teammate.id],
        [player3, player4],
        '1',
        '1',
        '4',
        '3',
      ),
      await cookieFor(creator),
    );
    expect(created.status).toBe(302);

    const res = await SELF.fetch('https://example.com/matches', {
      headers: { cookie: await cookieFor(creator) },
    });
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('2v2');
    expect(body).toContain('CreatorUser');
    expect(body).toContain('TeammateUser');
    expect(body).toContain('PlayerThree');
    expect(body).toContain('PlayerFour');
    expect(body).toContain('(4 - 3 pen)');
    // The scoreboard must use the palette colors for the two teams.
    expect(body).toContain(colors.sportBlue);
    expect(body).toContain(colors.competitionRed);
  });
});

describe('GET /matches/:id', () => {
  it('responds 404 with a simple Spanish message for an unknown match', async () => {
    const res = await SELF.fetch('https://example.com/matches/999999', {
      headers: { cookie: await cookieFor(creator) },
      redirect: 'manual',
    });
    expect(res.status).toBe(404);
    expect(await res.text()).toContain('Partido no encontrado');
  });
});

describe('matches against online rivals', () => {
  it('renders the rivals radio group with the team B hint on the form', async () => {
    const res = await SELF.fetch('https://example.com/matches/new', {
      headers: { cookie: await cookieFor(creator) },
    });
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('Jugadores registrados');
    expect(body).toContain('Rivales en línea');
    expect(body).toContain(
      'Solo para rivales registrados — ignora este equipo si eliges rivales en línea',
    );
    expect(body).toContain('name="vs_online"');
  });

  it('records a 2v2 online match with only team a players and shows Rivales en línea', async () => {
    const player3 = await seedPlayer('p3@test.dev', 'PlayerThree');

    const fields: string[][] = [
      ['modality', '2v2'],
      ['vs_online', '1'],
      ['team_a', String(creator.id)],
      ['team_a', String(teammate.id)],
      // Stale team_b checkbox: the form hides it in online mode, so the route
      // must ignore it even if the browser still submits it.
      ['team_b', String(player3)],
      ['score_team_a', '3'],
      ['score_team_b', '1'],
      ['played_at', '2026-03-02'],
    ];

    const res = await postMatchForm(fields, await cookieFor(creator));
    expect(res.status).toBe(302);
    const matchId = Number(res.headers.get('location')?.split('/')[2]);
    expect(matchId).toBeGreaterThan(0);

    const match = await testEnv.DB.prepare(
      'SELECT vs_online, modality, score_team_a, score_team_b, played_at, created_by FROM matches WHERE id = ?1',
    )
      .bind(matchId)
      .first<{
        vs_online: number;
        modality: string;
        score_team_a: number;
        score_team_b: number;
        played_at: string;
        created_by: number;
      }>();
    expect(match).toEqual({
      vs_online: 1,
      modality: '2v2',
      score_team_a: 3,
      score_team_b: 1,
      played_at: '2026-03-02',
      created_by: creator.id,
    });

    const { results: participants } = await testEnv.DB.prepare(
      'SELECT user_id, team FROM match_participants WHERE match_id = ?1 ORDER BY user_id',
    )
      .bind(matchId)
      .all<{ user_id: number; team: string }>();
    expect(participants).toEqual([
      { user_id: creator.id, team: 'a' },
      { user_id: teammate.id, team: 'a' },
    ]);

    const detail = await SELF.fetch(`https://example.com/matches/${matchId}`, {
      headers: { cookie: await cookieFor(creator) },
    });
    expect(detail.status).toBe(200);
    const body = await detail.text();
    expect(body).toContain('Rivales en línea');
    expect(body).toContain('online-badge');
  });

  it('records an online draw with penalties and persists them', async () => {
    const player3 = await seedPlayer('p3@test.dev', 'PlayerThree');

    const fields: string[][] = [
      ['modality', '2v3'],
      ['vs_online', '1'],
      ['team_a', String(creator.id)],
      ['team_a', String(teammate.id)],
      ['team_a', String(player3)],
      ['score_team_a', '1'],
      ['score_team_b', '1'],
      ['penalties_team_a', '4'],
      ['penalties_team_b', '3'],
      ['played_at', '2026-03-03'],
    ];

    const res = await postMatchForm(fields, await cookieFor(creator));
    expect(res.status).toBe(302);
    const matchId = Number(res.headers.get('location')?.split('/')[2]);
    expect(matchId).toBeGreaterThan(0);

    const match = await testEnv.DB.prepare(
      'SELECT vs_online, penalties_team_a, penalties_team_b FROM matches WHERE id = ?1',
    )
      .bind(matchId)
      .first<{
        vs_online: number;
        penalties_team_a: number;
        penalties_team_b: number;
      }>();
    expect(match).toEqual({
      vs_online: 1,
      penalties_team_a: 4,
      penalties_team_b: 3,
    });

    const { results: participants } = await testEnv.DB.prepare(
      'SELECT user_id, team FROM match_participants WHERE match_id = ?1 ORDER BY user_id',
    )
      .bind(matchId)
      .all<{ user_id: number; team: string }>();
    expect(participants).toEqual([
      { user_id: creator.id, team: 'a' },
      { user_id: teammate.id, team: 'a' },
      { user_id: player3, team: 'a' },
    ]);

    const detail = await SELF.fetch(`https://example.com/matches/${matchId}`, {
      headers: { cookie: await cookieFor(creator) },
    });
    expect(detail.status).toBe(200);
    const body = await detail.text();
    expect(body).toContain('Rivales en línea');
    expect(body).toContain('(4 - 3 pen)');
  });

  it('responds 400 in Spanish when a 1v1 is recorded against online rivals', async () => {
    const fields: string[][] = [
      ['modality', '1v1'],
      ['vs_online', '1'],
      ['team_a', String(creator.id)],
      ['score_team_a', '2'],
      ['score_team_b', '1'],
      ['played_at', '2026-03-04'],
    ];

    const res = await postMatchForm(fields, await cookieFor(creator));
    expect(res.status).toBe(400);
    expect(await res.text()).toContain(
      'El modo 1v1 no admite rivales en línea.',
    );
    expect(await countMatches()).toBe(0);
  });
});
