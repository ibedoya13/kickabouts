import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildGoogleAuthUrl,
  decodeIdToken,
  exchangeCodeForTokens,
  generatePkcePair,
} from '../src/auth/oauth';

/** Encodes bytes as unpadded base64url (same scheme the module uses). */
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

/** Recomputes the S256 PKCE challenge for a verifier, independently. */
async function computeChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(verifier),
  );
  return toBase64Url(new Uint8Array(digest));
}

/** Builds a JWT-shaped string (header.payload.signature) around a payload. */
function makeIdToken(payload: Record<string, unknown>): string {
  const header = toBase64Url(
    new TextEncoder().encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })),
  );
  const body = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  return `${header}.${body}.signature`;
}

describe('buildGoogleAuthUrl', () => {
  it('includes every param correctly urlencoded', () => {
    const url = buildGoogleAuthUrl({
      clientId: 'client-123',
      redirectUri: 'https://app.example.com/callback',
      state: 'st/ate+1',
      challenge: 'ch4ll3ng3-_1',
    });

    expect(
      url.startsWith('https://accounts.google.com/o/oauth2/v2/auth?'),
    ).toBe(true);
    expect(url).toContain('state=st%2Fate%2B1');

    const params = new URL(url).searchParams;
    expect(params.get('response_type')).toBe('code');
    expect(params.get('scope')).toBe('openid email profile');
    expect(params.get('code_challenge')).toBe('ch4ll3ng3-_1');
    expect(params.get('code_challenge_method')).toBe('S256');
    expect(params.get('state')).toBe('st/ate+1');
    expect(params.get('client_id')).toBe('client-123');
    expect(params.get('redirect_uri')).toBe('https://app.example.com/callback');
  });
});

describe('generatePkcePair', () => {
  it('builds a challenge that matches base64url(sha256(verifier))', async () => {
    const { verifier, challenge } = await generatePkcePair();
    expect(verifier).not.toMatch(/[+/=]/); // unpadded base64url
    expect(challenge).not.toMatch(/[+/=]/);
    expect(challenge).toBe(await computeChallenge(verifier));
  });

  it('returns a different pair on every call', async () => {
    const first = await generatePkcePair();
    const second = await generatePkcePair();
    expect(first.verifier).not.toBe(second.verifier);
    expect(first.challenge).not.toBe(second.challenge);
  });
});

describe('decodeIdToken', () => {
  it('decodes sub, email and name, mapping email_verified to emailVerified', () => {
    const idToken = makeIdToken({
      sub: 'google-sub-123',
      email: 'ada@example.com',
      name: 'Ada Lovelace',
      email_verified: true,
    });

    expect(decodeIdToken(idToken)).toEqual({
      sub: 'google-sub-123',
      email: 'ada@example.com',
      name: 'Ada Lovelace',
      emailVerified: true,
    });
  });

  it('omits optional claims and tolerates padded segments', () => {
    const idToken = makeIdToken({
      sub: 'google-sub-456',
      email: 'grace@example.com',
    });
    const [header, body, signature] = idToken.split('.');
    const padded = `${header}.${body}==.${signature}`;

    expect(decodeIdToken(padded)).toEqual({
      sub: 'google-sub-456',
      email: 'grace@example.com',
    });
  });

  it('rejects tokens without a payload segment', () => {
    expect(() => decodeIdToken('not-a-jwt')).toThrow();
  });
});

describe('exchangeCodeForTokens', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('posts code, verifier, client id, redirect uri and grant type to the token endpoint', async () => {
    const idToken = makeIdToken({
      sub: 'google-sub-789',
      email: 'alan@example.com',
      email_verified: true,
    });

    // The fetchMock export was removed from cloudflare:test; stub the global
    // fetch instead (the worker shares this isolate, so module code sees it).
    const fetchMock = vi.fn(
      async (
        _input: RequestInfo | URL,
        _init?: RequestInit,
      ): Promise<Response> =>
        new Response(
          JSON.stringify({
            access_token: 'at-123',
            id_token: idToken,
            token_type: 'Bearer',
            expires_in: 3599,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const { idToken: returnedIdToken } = await exchangeCodeForTokens({
      code: 'auth-code-123',
      verifier: 'pkce-verifier-123',
      clientId: 'client-123',
      clientSecret: 'client-secret-123',
      redirectUri: 'https://app.example.com/callback',
    });

    expect(returnedIdToken).toBe(idToken);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://oauth2.googleapis.com/token');
    expect(init?.method).toBe('POST');

    const sent = new URLSearchParams(init?.body as string);
    expect(sent.get('code')).toBe('auth-code-123');
    expect(sent.get('code_verifier')).toBe('pkce-verifier-123');
    expect(sent.get('client_id')).toBe('client-123');
    expect(sent.get('client_secret')).toBe('client-secret-123');
    expect(sent.get('redirect_uri')).toBe('https://app.example.com/callback');
    expect(sent.get('grant_type')).toBe('authorization_code');
  });
});
