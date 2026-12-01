/**
 * Google service account tokens for calling a private Cloud Run service.
 *
 * The OCR API is not reachable from the internet: Cloud Run checks IAM, and
 * only the service account in this module may invoke it. The Worker proves
 * its identity with a short-lived access token, minted here from the
 * service account key.
 *
 * The flow is the standard OAuth 2.0 "assertion" flow:
 *   1. sign a JWT whose audience is the token endpoint and whose subject is
 *      the service account (RS256, with the key in the secret);
 *   2. exchange that assertion for an access token with the run.invoker
 *      scope;
 *   3. send the access token as a Bearer credential.
 *
 * The token is cached in the isolate until shortly before it expires: minting
 * one costs a network round trip to Google, and an extraction happens at most
 * a few times per hour.
 */

/** The service account key, as the JSON file `gcloud` produces. */
interface ServiceAccountKey {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

/** The token endpoint and the scope needed to invoke a Cloud Run service. */
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';

const TOKEN_LIFETIME_SECONDS = 3600;
/** Renew this many seconds before the token actually expires. */
const RENEW_MARGIN_SECONDS = 300;

interface CachedToken {
  accessToken: string;
  expiresAtMs: number;
}

let cachedToken: CachedToken | null = null;
/** The audience of the cached token, so a change of service invalidates it. */
let cachedAudience = '';

/** Base64url without padding, as the JWT spec requires. */
function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/** Base64url for the UTF-8 text of a JSON segment. */
function encodeSegment(value: object): string {
  return base64UrlEncode(new TextEncoder().encode(JSON.stringify(value)));
}

/** Imports the PEM private key as a signing key. */
async function importSigningKey(pem: string): Promise<CryptoKey> {
  const body = pem
    .replace(/-----BEGIN PRIVATE KEY-----/, '')
    .replace(/-----END PRIVATE KEY-----/, '')
    .replace(/\s+/g, '');
  const binary = atob(body);
  const keyBytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    keyBytes[index] = binary.charCodeAt(index);
  }

  return crypto.subtle.importKey(
    'pkcs8',
    keyBytes,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
}

/** Builds and signs the JWT assertion that the token endpoint expects. */
async function buildAssertion(
  key: ServiceAccountKey,
  audience: string,
): Promise<string> {
  const issuedAt = Math.floor(Date.now() / 1000);
  const header = encodeSegment({ alg: 'RS256', typ: 'JWT' });
  const claims = encodeSegment({
    iss: key.client_email,
    // Cloud Run checks that the token was minted for this service, so the
    // audience is the service URL.
    target_audience: audience,
    aud: key.token_uri ?? TOKEN_ENDPOINT,
    iat: issuedAt,
    exp: issuedAt + TOKEN_LIFETIME_SECONDS,
  });
  const signingInput = `${header}.${claims}`;

  const signingKey = await importSigningKey(key.private_key);
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    signingKey,
    new TextEncoder().encode(signingInput),
  );

  return `${signingInput}.${base64UrlEncode(new Uint8Array(signature))}`;
}

/**
 * Returns a bearer token for the given service URL.
 *
 * The token is cached until shortly before it expires, so a burst of
 * requests costs one token exchange, not one per request.
 */
export async function getRunInvokerToken(
  serviceAccountJson: string,
  audience: string,
): Promise<string> {
  const now = Date.now();
  if (
    cachedToken !== null &&
    cachedAudience === audience &&
    cachedToken.expiresAtMs - now > RENEW_MARGIN_SECONDS * 1000
  ) {
    return cachedToken.accessToken;
  }

  const key = JSON.parse(serviceAccountJson) as ServiceAccountKey;
  if (!key.client_email || !key.private_key) {
    throw new Error(
      'The OCR service account secret is malformed: client_email and private_key are required.',
    );
  }

  const assertion = await buildAssertion(key, audience);
  const response = await fetch(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    console.error(
      `Google token exchange failed (${response.status}): ${detail.slice(0, 300).trim()}`,
    );
    throw new Error('Could not authenticate against the OCR service.');
  }

  const payload = (await response.json()) as {
    id_token?: string;
    access_token?: string;
    expires_in?: number;
  };
  // With a target audience the endpoint answers with an ID token; without
  // one, with an access token. Cloud Run accepts both.
  const token = payload.id_token ?? payload.access_token;
  if (!token) {
    throw new Error('Google returned no token.');
  }

  const lifetime = payload.expires_in ?? TOKEN_LIFETIME_SECONDS;
  cachedToken = { accessToken: token, expiresAtMs: now + lifetime * 1000 };
  cachedAudience = audience;

  return token;
}

/** Drops the cached token: used by the tests and after a credential change. */
export function resetTokenCache(): void {
  cachedToken = null;
  cachedAudience = '';
}
