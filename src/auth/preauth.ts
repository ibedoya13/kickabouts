import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { AppEnv, Bindings } from '../types';

export const PREAUTH_COOKIE = 'oauth_preauth';
export const OAUTH_STATE_PREFIX = 'oauth:state:';
export const OAUTH_STATE_TTL_SECONDS = 600;

/**
 * Path of the pre-auth cookie. Narrowed to the callback so the nonce is
 * only ever sent to the route that consumes it.
 */
const PREAUTH_COOKIE_PATH = '/auth/callback';

export interface PreAuthState {
  /** PKCE verifier used to exchange the authorization code. */
  verifier: string;
  /**
   * Random nonce binding this login attempt to the browser that started it.
   * The callback is only honoured when the browser presents the same nonce.
   */
  nonce: string;
}

/** Stores the pre-auth state (verifier + nonce) in KV, keyed by the state. */
export async function storePreAuthState(
  env: Bindings,
  state: string,
  value: PreAuthState,
): Promise<void> {
  await env.SESSIONS.put(
    `${OAUTH_STATE_PREFIX}${state}`,
    JSON.stringify(value),
    { expirationTtl: OAUTH_STATE_TTL_SECONDS },
  );
}

/**
 * Reads and consumes the pre-auth state for a given OAuth state.
 *
 * The entry is single use: it is deleted before it is validated, so a state
 * can never be replayed. Returns null when the state is unknown, expired or
 * malformed (a malformed entry fails closed).
 */
export async function consumePreAuthState(
  env: Bindings,
  state: string,
): Promise<PreAuthState | null> {
  const key = `${OAUTH_STATE_PREFIX}${state}`;
  const raw = await env.SESSIONS.get(key);
  await env.SESSIONS.delete(key);
  if (raw === null) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<PreAuthState>;
    if (
      typeof parsed.verifier !== 'string' ||
      typeof parsed.nonce !== 'string'
    ) {
      return null;
    }
    return { verifier: parsed.verifier, nonce: parsed.nonce };
  } catch {
    return null;
  }
}

/**
 * Sets the cookie that ties the login attempt to this browser.
 *
 * SameSite=Lax is required: the callback is a top-level GET navigation
 * coming from Google, and Lax cookies are sent on those.
 */
export function setPreAuthCookie(c: Context<AppEnv>, nonce: string): void {
  setCookie(c, PREAUTH_COOKIE, nonce, {
    httpOnly: true,
    secure: true,
    sameSite: 'Lax',
    path: PREAUTH_COOKIE_PATH,
    maxAge: OAUTH_STATE_TTL_SECONDS,
  });
}

/** Reads the nonce presented by the browser, or undefined when absent. */
export function getPreAuthNonce(c: Context<AppEnv>): string | undefined {
  return getCookie(c, PREAUTH_COOKIE);
}

/** Clears the pre-auth cookie (login attempt finished or rejected). */
export function clearPreAuthCookie(c: Context<AppEnv>): void {
  deleteCookie(c, PREAUTH_COOKIE, { path: PREAUTH_COOKIE_PATH });
}
