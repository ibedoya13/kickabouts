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

/** Inserts a user row with the given email, google_sub and game username. */
async function seedUser(
  email: string,
  googleSub: string | null,
  username: string,
): Promise<void> {
  await testEnv.DB.prepare(
    'INSERT INTO users (google_sub, email, username, role) VALUES (?1, ?2, ?3, ?4)',
  )
    .bind(googleSub, email, username, 'player')
    .run();
}

/**
 * Writes a single-use oauth:state key the way GET /login does, together with
 * the pre-auth cookie the browser would carry.
 */
async function seedOauthState(
  state: string,
  verifier: string,
  nonce = 'nonce-for-testing',
): Promise<string> {
  await testEnv.SESSIONS.put(
    `oauth:state:${state}`,
    JSON.stringify({ verifier, nonce }),
    { expirationTtl: 600 },
  );
  return nonce;
}

/** Builds the Cookie header carrying the pre-auth nonce. */
function preAuthCookie(nonce: string): string {
  return `oauth_preauth=${nonce}`;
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

  it('issues an HttpOnly pre-auth cookie bound to the state', async () => {
    const res = await SELF.fetch('https://example.com/login', {
      redirect: 'manual',
    });
    expect(res.status).toBe(302);

    const setCookie = res.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('oauth_preauth=');
    expect(setCookie).toContain('HttpOnly');
    // Lax is required: the callback is a top-level GET navigation from Google.
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).toContain('Path=/auth/callback');
    expect(setCookie).toContain('Max-Age=600');

    // The nonce in the cookie is the one stored with the state.
    const nonce = setCookie.match(/oauth_preauth=([^;]+)/)?.[1];
    expect(nonce).toBeTruthy();

    const state = new URL(res.headers.get('location') ?? '').searchParams.get(
      'state',
    );
    const stored = await testEnv.SESSIONS.get(`oauth:state:${state}`);
    expect(JSON.parse(stored ?? '{}')).toMatchObject({ nonce });
  });
});

describe('GET /auth/callback', () => {
  it('signs in a registered user, links google_sub and sets the session cookie', async () => {
    await seedUser('player@test.dev', null, 'testPlayer');

    const state = 'state-happy-path';
    const nonce = await seedOauthState(state, 'pkce-verifier-happy');

    mockTokenEndpoint(
      makeIdToken({
        sub: 'google-sub-123',
        email: 'player@test.dev',
        email_verified: true,
      }),
    );

    // First login lands on the landing page.
    const res = await SELF.fetch(
      `https://example.com/auth/callback?state=${state}&code=auth-code-123`,
      { redirect: 'manual', headers: { cookie: preAuthCookie(nonce) } },
    );
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/');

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
    const nonce = await seedOauthState(state, 'pkce-verifier-unknown');

    mockTokenEndpoint(
      makeIdToken({
        sub: 'google-sub-999',
        email: 'stranger@test.dev',
        email_verified: true,
      }),
    );

    const res = await SELF.fetch(
      `https://example.com/auth/callback?state=${state}&code=auth-code-999`,
      { headers: { cookie: preAuthCookie(nonce) } },
    );
    expect(res.status).toBe(200);

    const body = await res.text();
    expect(body).toContain('stranger@test.dev');
    expect(body).toContain('no está registrada');

    // No session may be created for unregistered users. The response only
    // carries the Set-Cookie that expires the pre-auth cookie.
    const setCookie = res.headers.get('set-cookie') ?? '';
    expect(setCookie).not.toContain('session_id=');
    expect(setCookie).toContain('oauth_preauth=;');
  });

  it('rejects a callback without the pre-auth cookie (login CSRF)', async () => {
    // The attacker completed a login with their own Google account and
    // hands the callback URL to the victim. The victim's browser has no
    // pre-auth cookie, so the callback must not create a session.
    await seedUser('victim@test.dev', null, 'victimPlayer');

    const state = 'state-login-csrf';
    await seedOauthState(state, 'pkce-verifier-csrf');

    mockTokenEndpoint(
      makeIdToken({
        sub: 'google-sub-attacker',
        email: 'victim@test.dev',
        email_verified: true,
      }),
    );

    const res = await SELF.fetch(
      `https://example.com/auth/callback?state=${state}&code=attacker-code`,
      { redirect: 'manual' },
    );
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('no se inició en este navegador');

    // No session cookie may be issued.
    expect(res.headers.get('set-cookie') ?? '').not.toContain('session_id=');
  });

  it('rejects a callback whose nonce does not match the state', async () => {
    await seedUser('victim2@test.dev', null, 'victimTwoPlayer');

    const state = 'state-wrong-nonce';
    const nonce = await seedOauthState(state, 'pkce-verifier-wrong-nonce');

    mockTokenEndpoint(
      makeIdToken({
        sub: 'google-sub-attacker-2',
        email: 'victim2@test.dev',
        email_verified: true,
      }),
    );

    // The browser presents a nonce that is not the one issued for this state.
    const res = await SELF.fetch(
      `https://example.com/auth/callback?state=${state}&code=attacker-code-2`,
      {
        redirect: 'manual',
        headers: { cookie: preAuthCookie(`${nonce}-tampered`) },
      },
    );
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('no se inició en este navegador');
    expect(res.headers.get('set-cookie') ?? '').not.toContain('session_id=');
  });

  it('consumes the state even when the nonce does not match', async () => {
    const state = 'state-consumed-on-failure';
    const nonce = await seedOauthState(state, 'pkce-verifier-consumed');

    const res = await SELF.fetch(
      `https://example.com/auth/callback?state=${state}&code=whatever`,
      {
        redirect: 'manual',
        headers: { cookie: preAuthCookie(`${nonce}-tampered`) },
      },
    );
    expect(res.status).toBe(400);

    // The state is single use: it cannot be replayed even after a rejection.
    expect(await testEnv.SESSIONS.get(`oauth:state:${state}`)).toBeNull();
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
      username: 'TestUser',
      role: 'player',
    };
    // Sessions are revalidated against the `users` table, so the row must
    // exist for the session to authenticate.
    await testEnv.DB.prepare(
      'INSERT OR REPLACE INTO users (id, google_sub, email, username, role) VALUES (?1, ?2, ?3, ?4, ?5)',
    )
      .bind(user.id, user.googleSub, user.email, user.username, user.role)
      .run();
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
      username: 'LogoutUser',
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
