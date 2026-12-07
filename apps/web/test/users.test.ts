import {
  applyD1Migrations,
  type D1Migration,
  env,
  SELF,
} from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import { createSession } from '../src/auth/session';
import { createMatch, updateParticipantStats } from '../src/db/matches';
import app from '../src/index';
import { usersRoutes } from '../src/routes/users';
import type { Bindings, SessionUser } from '../src/types';

// The test env carries the wrangler-declared bindings plus the auxiliary
// TEST_MIGRATIONS binding configured in vitest.config.ts.
interface TestBindings extends Bindings {
  TEST_MIGRATIONS: D1Migration[];
}
const testEnv = env as unknown as TestBindings;

// Session users matching the rows seeded in D1.
const admin: SessionUser = {
  id: 1,
  googleSub: 'google-sub-admin',
  email: 'admin@test.dev',
  username: 'AdminUser',
  role: 'admin',
};
const player: SessionUser = {
  id: 2,
  googleSub: 'google-sub-player',
  email: 'player@test.dev',
  username: 'PlayerUser',
  role: 'player',
};

/** Inserts a users row matching the given session user. */
async function seedUser(user: SessionUser): Promise<void> {
  await testEnv.DB.prepare(
    'INSERT INTO users (id, google_sub, email, username, role) VALUES (?1, ?2, ?3, ?4, ?5)',
  )
    .bind(user.id, user.googleSub, user.email, user.username, user.role)
    .run();
}

/** Creates a KV session for the user and returns the Cookie header value. */
async function cookieFor(user: SessionUser): Promise<string> {
  const sessionId = await createSession(testEnv, user);
  return `session_id=${sessionId}`;
}

/** Counts users matching an email in D1. */
async function countUsersByEmail(email: string): Promise<number> {
  const row = await testEnv.DB.prepare(
    'SELECT COUNT(*) AS n FROM users WHERE email = ?1',
  )
    .bind(email)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** Posts form-encoded fields with the admin session and an optional Origin. */
function postForm(
  path: string,
  fields: Record<string, string>,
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
  return SELF.fetch(`https://example.com${path}`, {
    method: 'POST',
    headers,
    body: new URLSearchParams(fields).toString(),
    redirect: 'manual',
  });
}

beforeAll(async () => {
  // Bring the test D1 database up to date with migrations/0001_init.sql.
  await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
  await seedUser(admin);
  await seedUser(player);

  // The production app wires this router (the parent mounts it on src/index.tsx);
  // attach it to the app under test so SELF can reach it.
  app.route('/', usersRoutes);
});

describe('GET /users', () => {
  it('redirects anonymous visitors to the login route', async () => {
    const res = await SELF.fetch('https://example.com/users', {
      redirect: 'manual',
    });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/login');
  });

  it('responds 403 for a signed-in player', async () => {
    const res = await SELF.fetch('https://example.com/users', {
      headers: { cookie: await cookieFor(player) },
    });
    expect(res.status).toBe(403);
  });

  it('responds 200 with the user listing for an admin', async () => {
    const res = await SELF.fetch('https://example.com/users', {
      headers: { cookie: await cookieFor(admin) },
    });
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('admin@test.dev');
    expect(body).toContain('player@test.dev');
  });

  it('keeps the standard page width instead of widening the layout', async () => {
    // The admin page must align with the rest of the site, so no wide
    // container and no horizontally scrolling table.
    const res = await SELF.fetch('https://example.com/users', {
      headers: { cookie: await cookieFor(admin) },
    });
    const body = await res.text();
    expect(body).toContain('class="container"');
    expect(body).not.toContain('container-wide');
    expect(body).not.toContain('<table');
  });

  it('lists every user with a button that opens their details', async () => {
    const res = await SELF.fetch('https://example.com/users', {
      headers: { cookie: await cookieFor(admin) },
    });
    const body = await res.text();

    expect(body).toContain('AdminUser');
    expect(body).toContain('PlayerUser');
    expect(body).toContain(`data-dialog-target="user-${admin.id}"`);
    expect(body).toContain(`data-dialog-target="user-${player.id}"`);
    expect(body.match(/>Gestionar</g)).toHaveLength(2);
  });

  it('shows the history-averaged radar and the empty state per player', async () => {
    const third: SessionUser = {
      id: 3,
      googleSub: 'google-sub-p3',
      email: 'p3@test.dev',
      username: 'PlayerThree',
      role: 'player',
    };
    const fourth: SessionUser = {
      id: 4,
      googleSub: 'google-sub-p4',
      email: 'p4@test.dev',
      username: 'PlayerFour',
      role: 'player',
    };
    await seedUser(third);
    await seedUser(fourth);

    const recordMatch = async (
      stats: Parameters<typeof updateParticipantStats>[2][number]['stats'],
      score: number,
    ): Promise<void> => {
      const matchId = await createMatch(testEnv.DB, {
        modality: '2v2',
        scoreTeamA: 2,
        scoreTeamB: 0,
        playedAt: '2026-06-01',
        createdBy: admin.id,
        participants: [
          { userId: player.id, team: 'a' },
          { userId: third.id, team: 'a' },
          { userId: fourth.id, team: 'b' },
          { userId: admin.id, team: 'b' },
        ],
      });
      await updateParticipantStats(testEnv.DB, matchId, [
        { userId: player.id, stats, score },
      ]);
    };
    await recordMatch(
      {
        offensivePositioning: 100,
        shooting: 0,
        dueling: 400,
        defensivePositioning: 100,
        passing: 50,
        dribbling: 0,
      },
      650,
    );
    await recordMatch(
      {
        offensivePositioning: 200,
        shooting: 100,
        dueling: 600,
        defensivePositioning: 300,
        passing: 150,
        dribbling: 100,
      },
      1450,
    );

    const res = await SELF.fetch('https://example.com/users', {
      headers: { cookie: await cookieFor(admin) },
    });
    expect(res.status).toBe(200);
    const body = await res.text();
    // Player: averaged over the two matches (offensive positioning 150/250).
    expect(body).toContain('data-dialog-target="user-radar-2"');
    expect(body).toContain('id="user-radar-2"');
    expect(body).toContain('Promedio de 2 partidos');
    expect(body).toContain('100,59.2');
    // Admin has no recorded stats anywhere: empty-state message instead.
    expect(body).toContain(
      'Todavía no se han registrado estadísticas para este jugador.',
    );
  });

  it('hides the user details inside a dialog per user', async () => {
    const res = await SELF.fetch('https://example.com/users', {
      headers: { cookie: await cookieFor(admin) },
    });
    const body = await res.text();

    expect(body).toContain(`<dialog class="user-dialog" id="user-${admin.id}"`);
    expect(body).toContain('admin@test.dev');
    expect(body).toContain('Correo');
    expect(body).toContain('Ha iniciado sesión');
    expect(body).toContain('Estado');
  });

  it('offers the rename and deactivation actions inside the dialog', async () => {
    const res = await SELF.fetch('https://example.com/users', {
      headers: { cookie: await cookieFor(admin) },
    });
    const body = await res.text();

    expect(body).toContain(`action="/users/${player.id}/username"`);
    expect(body).toContain(`action="/users/${player.id}/delete"`);
    // An admin cannot deactivate their own account, so that form is absent.
    expect(body).not.toContain(`action="/users/${admin.id}/delete"`);
  });

  it('wires the dialogs with a nonce-tagged script', async () => {
    const res = await SELF.fetch('https://example.com/users', {
      headers: { cookie: await cookieFor(admin) },
    });
    const body = await res.text();
    expect(body).toMatch(/<script nonce="[^"]+">[\s\S]*showModal/);
  });
});

describe('POST /users', () => {
  it('creates a user with google_sub NULL and redirects to /users', async () => {
    const res = await postForm(
      '/users',
      {
        email: 'new@test.dev',
        username: 'NewUser',
        role: 'player',
      },
      await cookieFor(admin),
    );
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/users');

    const row = await testEnv.DB.prepare(
      'SELECT google_sub, username, role FROM users WHERE email = ?1',
    )
      .bind('new@test.dev')
      .first<{
        google_sub: string | null;
        username: string;
        role: string;
      }>();
    expect(row).not.toBeNull();
    expect(row?.google_sub).toBeNull();
    expect(row?.username).toBe('NewUser');
    expect(row?.role).toBe('player');
  });

  it('responds 400 and keeps the listing when the email is duplicated', async () => {
    // Each test runs with isolated storage, so seed the existing row here.
    await testEnv.DB.prepare(
      'INSERT INTO users (google_sub, email, username, role) VALUES (NULL, ?1, ?2, ?3)',
    )
      .bind('duplicate@test.dev', 'Existing User', 'player')
      .run();

    const res = await postForm(
      '/users',
      {
        email: 'duplicate@test.dev',
        username: 'DuplicateUser',
        role: 'player',
      },
      await cookieFor(admin),
    );
    expect(res.status).toBe(400);
    const body = await res.text();
    expect(body).toContain('duplicate@test.dev');
    // The create form keeps what was typed instead of blanking out.
    expect(body).toMatch(/name="email"[^>]*value="duplicate@test\.dev"/);
    expect(body).toMatch(/name="username"[^>]*value="DuplicateUser"/);
    expect(await countUsersByEmail('duplicate@test.dev')).toBe(1);
  });

  it('responds 403 for a foreign Origin header and creates nothing', async () => {
    const res = await postForm(
      '/users',
      {
        email: 'hacker@test.dev',
        username: 'Hacker',
        role: 'admin',
      },
      await cookieFor(admin),
      'https://evil.example',
    );
    expect(res.status).toBe(403);
    expect(await res.text()).toContain('Invalid origin');
    expect(await countUsersByEmail('hacker@test.dev')).toBe(0);
  });
});

describe('POST /users/:id/username', () => {
  it('lets an admin rename another user', async () => {
    const res = await postForm(
      `/users/${player.id}/username`,
      { username: 'nuevoAlias' },
      await cookieFor(admin),
    );
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/users');

    const row = await testEnv.DB.prepare(
      'SELECT username FROM users WHERE id = ?1',
    )
      .bind(player.id)
      .first<{ username: string }>();
    expect(row?.username).toBe('nuevoAlias');
  });

  it('rejects a username already taken by another user', async () => {
    const res = await postForm(
      `/users/${player.id}/username`,
      { username: admin.username },
      await cookieFor(admin),
    );
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('ya está en uso');

    const row = await testEnv.DB.prepare(
      'SELECT username FROM users WHERE id = ?1',
    )
      .bind(player.id)
      .first<{ username: string }>();
    expect(row?.username).toBe('nuevoAlias');
  });

  it('rejects an invalid username', async () => {
    const res = await postForm(
      `/users/${player.id}/username`,
      { username: 'no valido!' },
      await cookieFor(admin),
    );
    expect(res.status).toBe(400);
    // The attempted value stays in the rename input for correction.
    expect(await res.text()).toMatch(/value="no valido!"/);
  });

  it('responds 403 for a signed-in player', async () => {
    const res = await postForm(
      `/users/${admin.id}/username`,
      { username: 'intruso' },
      await cookieFor(player),
    );
    expect(res.status).toBe(403);
  });
});

describe('POST /users/:id/delete', () => {
  it('blocks deleting the own user with 400', async () => {
    const res = await postForm(
      `/users/${admin.id}/delete`,
      {},
      await cookieFor(admin),
    );
    expect(res.status).toBe(400);
    const body = await res.text();
    expect(body).toContain('No puedes eliminar tu propio usuario.');
    // Rendered as a normal page, not a bare text response.
    expect(body).toContain('Kickabouts');
    expect(await countUsersByEmail(admin.email)).toBe(1);
  });

  it('deactivates another user and keeps the row in D1', async () => {
    const res = await postForm(
      `/users/${player.id}/delete`,
      {},
      await cookieFor(admin),
    );
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/users');

    // The row survives (the history references it) but is flagged inactive.
    expect(await countUsersByEmail(player.email)).toBe(1);
    const row = await testEnv.DB.prepare(
      'SELECT active FROM users WHERE email = ?1',
    )
      .bind(player.email)
      .first<{ active: number }>();
    expect(row?.active).toBe(0);
  });

  it('rejects a malformed id instead of deleting the referenced user', async () => {
    // '1abc' must not be read as user 1: Number.parseInt('1abc', 10) === 1.
    const res = await postForm(
      `/users/${admin.id}abc/delete`,
      {},
      await cookieFor(admin),
    );
    expect(res.status).toBe(400);
    expect(await res.text()).toContain(
      'El identificador de usuario no es válido.',
    );
    expect(await countUsersByEmail(admin.email)).toBe(1);
  });

  it('rejects a malformed id for another user and leaves the row intact', async () => {
    // Seed a dedicated user: the shared `player` row is deleted by the
    // previous test.
    await testEnv.DB.prepare(
      "INSERT INTO users (google_sub, email, username, role) VALUES (NULL, 'keepme@test.dev', 'KeepMe', 'player')",
    ).run();
    const keep = await testEnv.DB.prepare(
      'SELECT id FROM users WHERE email = ?1',
    )
      .bind('keepme@test.dev')
      .first<{ id: number }>();

    const res = await postForm(
      `/users/${keep?.id}abc/delete`,
      {},
      await cookieFor(admin),
    );
    expect(res.status).toBe(400);
    expect(await countUsersByEmail('keepme@test.dev')).toBe(1);
  });

  it('deactivates a user with match history without failing', async () => {
    // A participant of an existing match cannot be hard-deleted: the rows
    // reference the user, so the FK constraint fails. The route deactivates
    // instead, keeping the history intact.
    await testEnv.DB.prepare(
      "INSERT INTO users (google_sub, email, username, role) VALUES (NULL, 'busy@test.dev', 'BusyUser', 'player')",
    ).run();
    const busy = await testEnv.DB.prepare(
      'SELECT id FROM users WHERE email = ?1',
    )
      .bind('busy@test.dev')
      .first<{ id: number }>();
    const busyId = busy?.id as number;

    await testEnv.DB.prepare(
      'INSERT INTO matches (modality, score_team_a, score_team_b, played_at, created_by) VALUES (?1, ?2, ?3, ?4, ?5)',
    )
      .bind('1v1', 3, 1, '2026-01-01', admin.id)
      .run();
    const match = await testEnv.DB.prepare(
      'SELECT id FROM matches ORDER BY id DESC LIMIT 1',
    ).first<{ id: number }>();
    await testEnv.DB.prepare(
      'INSERT INTO match_participants (match_id, user_id, team) VALUES (?1, ?2, ?3)',
    )
      .bind(match?.id, busyId, 'b')
      .run();

    const res = await postForm(
      `/users/${busyId}/delete`,
      {},
      await cookieFor(admin),
    );
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/users');

    // The row and its history survive; the user is flagged inactive.
    expect(await countUsersByEmail('busy@test.dev')).toBe(1);
    const row = await testEnv.DB.prepare(
      'SELECT active FROM users WHERE email = ?1',
    )
      .bind('busy@test.dev')
      .first<{ active: number }>();
    expect(row?.active).toBe(0);

    const participations = await testEnv.DB.prepare(
      'SELECT COUNT(*) AS n FROM match_participants WHERE user_id = ?1',
    )
      .bind(busyId)
      .first<{ n: number }>();
    expect(participations?.n).toBe(1);
  });
});

describe('Origin: null form submissions (Chromium + no-referrer quirk)', () => {
  it('admits Origin: null beside Sec-Fetch-Site: same-origin', async () => {
    const res = await SELF.fetch('https://example.com/users', {
      method: 'POST',
      headers: {
        cookie: await cookieFor(admin),
        'content-type': 'application/x-www-form-urlencoded',
        origin: 'null',
        'sec-fetch-site': 'same-origin',
      },
      body: new URLSearchParams({
        email: 'null-origin@test.dev',
        username: 'NullOriginUser',
        role: 'player',
      }).toString(),
      redirect: 'manual',
    });
    expect(res.status).toBe(302);
    expect(await countUsersByEmail('null-origin@test.dev')).toBe(1);
  });

  it('rejects Origin: null without same-origin fetch metadata', async () => {
    const res = await SELF.fetch('https://example.com/users', {
      method: 'POST',
      headers: {
        cookie: await cookieFor(admin),
        'content-type': 'application/x-www-form-urlencoded',
        origin: 'null',
      },
      body: new URLSearchParams({
        email: 'opaque-attacker@test.dev',
        username: 'OpaqueAttacker',
        role: 'admin',
      }).toString(),
      redirect: 'manual',
    });
    expect(res.status).toBe(403);
    expect(await res.text()).toContain('Invalid origin');
    expect(await countUsersByEmail('opaque-attacker@test.dev')).toBe(0);
  });
});
