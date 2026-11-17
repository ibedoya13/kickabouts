import {
  applyD1Migrations,
  type D1Migration,
  env,
  SELF,
} from 'cloudflare:test';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createSession } from '../src/auth/session';
import type { Bindings, SessionUser } from '../src/types';

// The test env carries the wrangler-declared bindings plus the auxiliary
// bindings configured in vitest.config.ts (TEST_MIGRATIONS and the fake
// Google OAuth secrets), so cast through the full test bindings.
interface TestBindings extends Bindings {
  TEST_MIGRATIONS: D1Migration[];
}
const testEnv = env as unknown as TestBindings;

/** Builds a JWT-shaped string (header.payload.signature) around a payload. */
function makeIdToken(payload: Record<string, unknown>): string {
  const header = toBase64Url(
    new TextEncoder().encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })),
  );
  const body = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  return `${header}.${body}.signature`;
}

/** Encodes bytes as unpadded base64url (same scheme oauth.ts uses). */
function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/**
 * Stubs the global fetch so the Google token endpoint returns idToken. The
 * worker under test shares this isolate, so module code sees the stub (the
 * fetchMock export was removed from cloudflare:test).
 */
function mockTokenEndpoint(idToken: string): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async (): Promise<Response> =>
        new Response(
          JSON.stringify({
            access_token: 'at-123',
            id_token: idToken,
            token_type: 'Bearer',
            expires_in: 3599,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    ),
  );
}

/** Inserts a user row with the given email and google_sub. */
async function seedUser(
  email: string,
  googleSub: string | null,
): Promise<void> {
  await testEnv.DB.prepare(
    "INSERT INTO users (google_sub, email, display_name, role) VALUES (?1, ?2, 'Test Player', 'player')",
  )
    .bind(googleSub, email)
    .run();
}

/** Writes a single-use oauth:state key the way GET /login does. */
async function seedOauthState(state: string, verifier: string): Promise<void> {
  await testEnv.SESSIONS.put(`oauth:state:${state}`, verifier, {
    expirationTtl: 600,
  });
}

beforeAll(async () => {
  // Bring the test D1 database up to date with migrations/0001_init.sql.
  await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GET /login', () => {
  it('redirects to Google with PKCE params and stores the verifier in KV', async () => {
    const res = await SELF.fetch('https://example.com/login', {
      redirect: 'manual',
    });
    expect(res.status).toBe(302);

    const location = res.headers.get('location') ?? '';
    expect(
      location.startsWith('https://accounts.google.com/o/oauth2/v2/auth?'),
    ).toBe(true);

    const params = new URL(location).searchParams;
    expect(params.get('client_id')).toBe(
      'test-client-id.apps.googleusercontent.com',
    );
    expect(params.get('redirect_uri')).toBe(
      `${(testEnv as Bindings).APP_ORIGIN}/auth/callback`,
    );
    expect(params.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(params.get('code_challenge_method')).toBe('S256');

    const state = params.get('state');
    expect(state).toBeTruthy();
    const verifier = await testEnv.SESSIONS.get(`oauth:state:${state}`);
    expect(verifier).toEqual(expect.any(String));
  });
});

describe('GET /auth/callback', () => {
  it('signs in a registered user, links google_sub and sets the session cookie', async () => {
    await seedUser('player@test.dev', null);

    const state = 'state-happy-path';
    await seedOauthState(state, 'pkce-verifier-happy');

    mockTokenEndpoint(
      makeIdToken({
        sub: 'google-sub-123',
        email: 'player@test.dev',
        email_verified: true,
      }),
    );

    // First login lands on the match list, the app's main view.
    const res = await SELF.fetch(
      `https://example.com/auth/callback?state=${state}&code=auth-code-123`,
      { redirect: 'manual' },
    );
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/matches');

    const cookie = res.headers.get('set-cookie') ?? '';
    expect(cookie).toContain('session_id=');
    expect(cookie).toContain('HttpOnly');

    // The state is single use: the KV entry must be gone.
    expect(await testEnv.SESSIONS.get(`oauth:state:${state}`)).toBeNull();

    // First login links the Google identity to the seeded row.
    const row = await testEnv.DB.prepare(
      'SELECT google_sub FROM users WHERE email = ?1',
    )
      .bind('player@test.dev')
      .first<{ google_sub: string }>();
    expect(row?.google_sub).toBe('google-sub-123');
  });

  it('renders the not-authorized view without a session for unregistered emails', async () => {
    const state = 'state-unknown-email';
    await seedOauthState(state, 'pkce-verifier-unknown');

    mockTokenEndpoint(
      makeIdToken({
        sub: 'google-sub-999',
        email: 'stranger@test.dev',
        email_verified: true,
      }),
    );

    const res = await SELF.fetch(
      `https://example.com/auth/callback?state=${state}&code=auth-code-999`,
    );
    expect(res.status).toBe(200);

    const body = await res.text();
    expect(body).toContain('stranger@test.dev');
    expect(body).toContain('no está registrada');

    // No session may be created for unregistered users.
    expect(res.headers.get('set-cookie')).toBeNull();
  });
});

describe('GET /api/me', () => {
  it('responds 401 without a session cookie', async () => {
    const res = await SELF.fetch('https://example.com/api/me');
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'Unauthorized' });
  });

  it('responds 200 with the user JSON for a valid session', async () => {
    const user: SessionUser = {
      id: 7,
      googleSub: 'google-sub-7',
      email: 'me@test.dev',
      displayName: 'Test User',
      role: 'player',
    };
    const sessionId = await createSession(testEnv, user);

    const res = await SELF.fetch('https://example.com/api/me', {
      headers: { cookie: `session_id=${sessionId}` },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(user);
  });
});

describe('POST /logout', () => {
  it('deletes the session from KV and redirects home', async () => {
    const user: SessionUser = {
      id: 8,
      googleSub: 'google-sub-8',
      email: 'logout@test.dev',
      displayName: 'Logout User',
      role: 'player',
    };
    const sessionId = await createSession(testEnv, user);

    const res = await SELF.fetch('https://example.com/logout', {
      method: 'POST',
      headers: { cookie: `session_id=${sessionId}` },
      redirect: 'manual',
    });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/');

    expect(await testEnv.SESSIONS.get(`session:${sessionId}`)).toBeNull();
  });
});
