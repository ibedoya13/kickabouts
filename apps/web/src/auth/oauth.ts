// Google OAuth helpers for the authorization code flow with PKCE (S256).
// Uses only Web Crypto and btoa/atob, so it works inside the Workers runtime.

export interface GoogleIdTokenPayload {
  sub: string;
  email: string;
  name?: string;
  emailVerified?: boolean;
}

export interface PkcePair {
  verifier: string;
  challenge: string;
}

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';

/** Encodes bytes as unpadded base64url. */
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

/** Decodes base64url, tolerating padding, whitespace and standard base64 chars. */
function fromBase64Url(value: string): Uint8Array {
  const normalized = value
    .replace(/\s+/g, '')
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .replace(/=+$/, '');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/** Generates a PKCE pair: a random verifier and its S256 challenge (base64url). */
export async function generatePkcePair(): Promise<PkcePair> {
  const verifierBytes = crypto.getRandomValues(new Uint8Array(32));
  const verifier = toBase64Url(verifierBytes);
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(verifier),
  );
  const challenge = toBase64Url(new Uint8Array(digest));
  return { verifier, challenge };
}

/** Builds the Google authorization endpoint URL with PKCE parameters. */
export function buildGoogleAuthUrl(args: {
  clientId: string;
  redirectUri: string;
  state: string;
  challenge: string;
}): string {
  const url = new URL(GOOGLE_AUTH_ENDPOINT);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('code_challenge', args.challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('state', args.state);
  url.searchParams.set('client_id', args.clientId);
  url.searchParams.set('redirect_uri', args.redirectUri);
  return url.toString();
}

/**
 * Decodes the payload claims of a Google ID token.
 * The signature is not verified here: the token is received directly from the
 * token endpoint over TLS, not through the browser redirect.
 */
export function decodeIdToken(idToken: string): GoogleIdTokenPayload {
  const segments = idToken.split('.');
  if (segments.length !== 3) {
    throw new Error('Invalid ID token: expected header.payload.signature');
  }
  let claims: Record<string, unknown>;
  try {
    claims = JSON.parse(
      new TextDecoder().decode(fromBase64Url(segments[1])),
    ) as Record<string, unknown>;
  } catch {
    throw new Error('Invalid ID token: payload is not valid JSON');
  }
  const { sub, email } = claims;
  if (typeof sub !== 'string' || typeof email !== 'string') {
    throw new Error('Invalid ID token payload: missing sub or email');
  }
  const payload: GoogleIdTokenPayload = { sub, email };
  if (typeof claims.name === 'string') {
    payload.name = claims.name;
  }
  if (typeof claims.email_verified === 'boolean') {
    payload.emailVerified = claims.email_verified;
  }
  return payload;
}

/** Exchanges an authorization code for tokens using the PKCE verifier. */
export async function exchangeCodeForTokens(args: {
  code: string;
  verifier: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}): Promise<{ idToken: string }> {
  const body = new URLSearchParams({
    code: args.code,
    code_verifier: args.verifier,
    client_id: args.clientId,
    client_secret: args.clientSecret,
    redirect_uri: args.redirectUri,
    grant_type: 'authorization_code',
  });
  const response = await fetch(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(
      `Google token exchange failed with status ${response.status}: ${text}`,
    );
  }
  const tokens = (await response.json()) as { id_token?: unknown };
  if (typeof tokens.id_token !== 'string') {
    throw new Error('Google token exchange response is missing id_token');
  }
  return { idToken: tokens.id_token };
}
