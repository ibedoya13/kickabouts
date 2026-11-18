import {
  applyD1Migrations,
  type D1Migration,
  env,
  SELF,
} from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import { createSession } from '../src/auth/session';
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
  displayName: 'Admin User',
  role: 'admin',
};
const player: SessionUser = {
  id: 2,
  googleSub: 'google-sub-player',
  email: 'player@test.dev',
  displayName: 'Player User',
  role: 'player',
};

/** Inserts a users row matching the given session user. */
async function seedUser(user: SessionUser): Promise<void> {
  await testEnv.DB.prepare(
    'INSERT INTO users (id, google_sub, email, display_name, role) VALUES (?1, ?2, ?3, ?4, ?5)',
  )
    .bind(user.id, user.googleSub, user.email, user.displayName, user.role)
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
});

describe('POST /users', () => {
  it('creates a user with google_sub NULL and redirects to /users', async () => {
    const res = await postForm(
      '/users',
      {
        email: 'new@test.dev',
        display_name: 'New User',
        role: 'player',
      },
      await cookieFor(admin),
    );
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/users');

    const row = await testEnv.DB.prepare(
      'SELECT google_sub, display_name, role FROM users WHERE email = ?1',
    )
      .bind('new@test.dev')
      .first<{
        google_sub: string | null;
        display_name: string;
        role: string;
      }>();
    expect(row).not.toBeNull();
    expect(row?.google_sub).toBeNull();
    expect(row?.display_name).toBe('New User');
    expect(row?.role).toBe('player');
  });

  it('responds 400 and keeps the listing when the email is duplicated', async () => {
    // Each test runs with isolated storage, so seed the existing row here.
    await testEnv.DB.prepare(
      'INSERT INTO users (google_sub, email, display_name, role) VALUES (NULL, ?1, ?2, ?3)',
    )
      .bind('duplicate@test.dev', 'Existing User', 'player')
      .run();

    const res = await postForm(
      '/users',
      {
        email: 'duplicate@test.dev',
        display_name: 'Duplicate User',
        role: 'player',
      },
      await cookieFor(admin),
    );
    expect(res.status).toBe(400);
    const body = await res.text();
    expect(body).toContain('duplicate@test.dev');
    expect(await countUsersByEmail('duplicate@test.dev')).toBe(1);
  });

  it('responds 403 for a foreign Origin header and creates nothing', async () => {
    const res = await postForm(
      '/users',
      {
        email: 'hacker@test.dev',
        display_name: 'Hacker',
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

describe('POST /users/:id/delete', () => {
  it('blocks deleting the own user with 400', async () => {
    const res = await postForm(
      `/users/${admin.id}/delete`,
      {},
      await cookieFor(admin),
    );
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('No puedes eliminar tu propio usuario');
    expect(await countUsersByEmail(admin.email)).toBe(1);
  });

  it('deletes another user and removes the row from D1', async () => {
    const res = await postForm(
      `/users/${player.id}/delete`,
      {},
      await cookieFor(admin),
    );
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/users');
    expect(await countUsersByEmail(player.email)).toBe(0);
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
        display_name: 'Null Origin User',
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
        display_name: 'Opaque Attacker',
        role: 'admin',
      }).toString(),
      redirect: 'manual',
    });
    expect(res.status).toBe(403);
    expect(await res.text()).toContain('Invalid origin');
    expect(await countUsersByEmail('opaque-attacker@test.dev')).toBe(0);
  });
});
