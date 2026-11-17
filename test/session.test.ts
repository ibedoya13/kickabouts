import { env } from 'cloudflare:test';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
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
const testEnv = env as unknown as Bindings;

const sampleUser = (): SessionUser => ({
  id: 1,
  googleSub: 'google-sub-1',
  email: 'player@example.com',
  displayName: 'Player One',
  role: 'player',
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
