import {
  applyD1Migrations,
  type D1Migration,
  env,
  SELF,
} from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import { createSession } from '../src/auth/session';
import type { Bindings, SessionUser } from '../src/types';

interface TestBindings extends Bindings {
  TEST_MIGRATIONS: D1Migration[];
}
const testEnv = env as unknown as TestBindings;

const user: SessionUser = {
  id: 1,
  googleSub: 'google-sub-logout',
  email: 'logout@test.dev',
  displayName: 'Logout User',
  role: 'player',
};

beforeAll(async () => {
  await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
  await testEnv.DB.prepare(
    'INSERT OR REPLACE INTO users (id, google_sub, email, display_name, role) VALUES (?1, ?2, ?3, ?4, ?5)',
  )
    .bind(user.id, user.googleSub, user.email, user.displayName, user.role)
    .run();
});

/** Creates a session and returns its id. */
async function sessionIdFor(): Promise<string> {
  return createSession(testEnv, user);
}

describe('POST /logout CSRF protection', () => {
  it('rejects a logout from a foreign Origin', async () => {
    const sessionId = await sessionIdFor();

    const res = await SELF.fetch('https://example.com/logout', {
      method: 'POST',
      headers: {
        cookie: `session_id=${sessionId}`,
        origin: 'https://evil.example',
      },
      redirect: 'manual',
    });

    expect(res.status).toBe(403);
    expect(await res.text()).toContain('Invalid origin');

    // The session must survive the rejected request.
    expect(await testEnv.SESSIONS.get(`session:${sessionId}`)).not.toBeNull();
  });

  it('rejects a logout with Origin: null and no same-origin metadata', async () => {
    const sessionId = await sessionIdFor();

    const res = await SELF.fetch('https://example.com/logout', {
      method: 'POST',
      headers: {
        cookie: `session_id=${sessionId}`,
        origin: 'null',
      },
      redirect: 'manual',
    });

    expect(res.status).toBe(403);
    expect(await testEnv.SESSIONS.get(`session:${sessionId}`)).not.toBeNull();
  });

  it('admits a logout from the canonical origin', async () => {
    const sessionId = await sessionIdFor();

    const res = await SELF.fetch('https://example.com/logout', {
      method: 'POST',
      headers: {
        cookie: `session_id=${sessionId}`,
        origin: 'https://kickabouts.amarrete.com',
      },
      redirect: 'manual',
    });

    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/');
    expect(await testEnv.SESSIONS.get(`session:${sessionId}`)).toBeNull();
  });

  it('admits a logout without an Origin header (non-browser clients)', async () => {
    const sessionId = await sessionIdFor();

    const res = await SELF.fetch('https://example.com/logout', {
      method: 'POST',
      headers: { cookie: `session_id=${sessionId}` },
      redirect: 'manual',
    });

    expect(res.status).toBe(302);
    expect(await testEnv.SESSIONS.get(`session:${sessionId}`)).toBeNull();
  });

  it('admits Origin: null beside Sec-Fetch-Site: same-origin', async () => {
    const sessionId = await sessionIdFor();

    const res = await SELF.fetch('https://example.com/logout', {
      method: 'POST',
      headers: {
        cookie: `session_id=${sessionId}`,
        origin: 'null',
        'sec-fetch-site': 'same-origin',
      },
      redirect: 'manual',
    });

    expect(res.status).toBe(302);
    expect(await testEnv.SESSIONS.get(`session:${sessionId}`)).toBeNull();
  });
});
