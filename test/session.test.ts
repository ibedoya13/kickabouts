import { applyD1Migrations, type D1Migration, env } from 'cloudflare:test';
import { Hono } from 'hono';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  createSession,
  destroySession,
  getSessionById,
  readSessionUser,
  setSessionCookie,
} from '../src/auth/session';
import type { AppEnv, Bindings, SessionUser } from '../src/types';

// The test env only carries the wrangler-declared bindings; the Google
// secrets are runtime-only, so cast to the full application bindings.
interface TestBindings extends Bindings {
  TEST_MIGRATIONS: D1Migration[];
}
const testEnv = env as unknown as TestBindings;

const sampleUser = (): SessionUser => ({
  id: 1,
  googleSub: 'google-sub-1',
  email: 'player@example.com',
  displayName: 'Player One',
  role: 'player',
});

/**
 * Inserts the users row for a session user.
 *
 * Sessions are revalidated against the `users` table on every request, so a
 * session without a matching row is treated as anonymous.
 */
async function seedUserRow(user: SessionUser): Promise<void> {
  await testEnv.DB.prepare(
    'INSERT OR REPLACE INTO users (id, google_sub, email, display_name, role) VALUES (?1, ?2, ?3, ?4, ?5)',
  )
    .bind(user.id, user.googleSub, user.email, user.displayName, user.role)
    .run();
}

beforeAll(async () => {
  await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
  await seedUserRow(sampleUser());
});

describe('createSession / getSessionById', () => {
  it('roundtrips a user through KV', async () => {
    const sessionId = await createSession(testEnv, sampleUser());
    expect(sessionId).toMatch(/[0-9a-f-]{36}/);

    const loaded = await getSessionById(testEnv, sessionId);
    expect(loaded).toEqual(sampleUser());
  });

  it('returns null for an unknown session id', async () => {
    const loaded = await getSessionById(testEnv, 'does-not-exist');
    expect(loaded).toBeNull();
  });

  it('returns null when the KV value is corrupted', async () => {
    await testEnv.SESSIONS.put('session:test-id', 'not-json');
    const loaded = await getSessionById(testEnv, 'test-id');
    expect(loaded).toBeNull();
  });

  it('generates unique session ids', async () => {
    const ids = new Set<string>();
    for (let i = 0; i < 5; i += 1) {
      ids.add(await createSession(testEnv, sampleUser()));
    }
    expect(ids.size).toBe(5);
  });
});

describe('session cookie helpers', () => {
  // Build a real Hono Context through app.request to exercise the helpers.
  const app = new Hono<AppEnv>();

  app.post('/login', (c) => {
    setSessionCookie(c, 'test-id');
    return c.body(null, 204);
  });

  app.get('/me', async (c) => {
    const user = await readSessionUser(testEnv, c);
    return c.json(user ?? null);
  });

  app.post('/logout', async (c) => {
    await destroySession(testEnv, c);
    return c.body(null, 204);
  });

  it('setSessionCookie sets an httpOnly, secure, lax cookie with 7-day max-age', async () => {
    const res = await app.request('https://example.com/login', {
      method: 'POST',
    });
    expect(res.status).toBe(204);

    const cookie = res.headers.get('set-cookie') ?? '';
    expect(cookie).toContain('session_id=test-id');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain('Max-Age=604800');
  });

  it('readSessionUser loads the user for a valid cookie and null otherwise', async () => {
    await testEnv.SESSIONS.put('session:test-id', JSON.stringify(sampleUser()));

    const ok = await app.request('https://example.com/me', {
      headers: { cookie: 'session_id=test-id' },
    });
    expect(await ok.json()).toEqual(sampleUser());

    const missing = await app.request('https://example.com/me');
    expect(await missing.json()).toBeNull();
  });

  it('destroySession deletes the KV entry and expires the cookie', async () => {
    await testEnv.SESSIONS.put('session:test-id', JSON.stringify(sampleUser()));

    const res = await app.request('https://example.com/logout', {
      method: 'POST',
      headers: { cookie: 'session_id=test-id' },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get('set-cookie') ?? '').toContain('session_id=;');
    expect(await testEnv.SESSIONS.get('session:test-id')).toBeNull();
  });
});

describe('session revalidation against the users table', () => {
  const app = new Hono<AppEnv>();
  app.get('/me', async (c) => {
    const user = await readSessionUser(testEnv, c);
    return c.json(user ?? null);
  });

  const admin: SessionUser = {
    id: 100,
    googleSub: 'google-sub-100',
    email: 'revalidate@test.dev',
    displayName: 'Revalidate Admin',
    role: 'admin',
  };

  /** Creates the session in KV and returns the cookie header value. */
  async function sessionCookieFor(user: SessionUser): Promise<string> {
    const sessionId = await createSession(testEnv, user);
    return `session_id=${sessionId}`;
  }

  it('returns null when the user no longer exists in D1', async () => {
    // A session for a user that was deleted must not authenticate.
    const ghost: SessionUser = {
      id: 999,
      googleSub: 'google-sub-999',
      email: 'ghost@test.dev',
      displayName: 'Ghost',
      role: 'player',
    };
    const cookie = await sessionCookieFor(ghost);

    const res = await app.request('https://example.com/me', {
      headers: { cookie },
    });
    expect(await res.json()).toBeNull();
  });

  it('drops the KV entry when the user was deleted', async () => {
    const ghost: SessionUser = {
      id: 998,
      googleSub: 'google-sub-998',
      email: 'ghost2@test.dev',
      displayName: 'Ghost Two',
      role: 'player',
    };
    const sessionId = await createSession(testEnv, ghost);

    const res = await app.request('https://example.com/me', {
      headers: { cookie: `session_id=${sessionId}` },
    });
    expect(await res.json()).toBeNull();

    // The session cannot be replayed: its KV entry is gone.
    expect(await testEnv.SESSIONS.get(`session:${sessionId}`)).toBeNull();
  });

  it('applies a role change from D1 immediately', async () => {
    await seedUserRow(admin);
    const cookie = await sessionCookieFor(admin);

    // The session snapshot says admin, and so does the database.
    const before = await app.request('https://example.com/me', {
      headers: { cookie },
    });
    expect((await before.json()) as SessionUser).toMatchObject({
      role: 'admin',
    });

    // Demote the user in the database; the next request must reflect it.
    await testEnv.DB.prepare("UPDATE users SET role = 'player' WHERE id = ?1")
      .bind(admin.id)
      .run();

    const after = await app.request('https://example.com/me', {
      headers: { cookie },
    });
    expect((await after.json()) as SessionUser).toMatchObject({
      role: 'player',
    });
  });

  it('picks up a display name change from D1', async () => {
    await seedUserRow(admin);
    const cookie = await sessionCookieFor(admin);

    await testEnv.DB.prepare('UPDATE users SET display_name = ?1 WHERE id = ?2')
      .bind('Renamed Admin', admin.id)
      .run();

    const res = await app.request('https://example.com/me', {
      headers: { cookie },
    });
    expect((await res.json()) as SessionUser).toMatchObject({
      displayName: 'Renamed Admin',
    });
  });

  it('returns null for a session that was never stored', async () => {
    const res = await app.request('https://example.com/me', {
      headers: { cookie: 'session_id=does-not-exist' },
    });
    expect(await res.json()).toBeNull();
  });
});
