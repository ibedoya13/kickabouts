import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { AppEnv, Bindings, SessionUser } from '../types';

export const SESSION_COOKIE = 'session_id';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

/** Stores the user in KV and returns the new session id. */
export async function createSession(
  env: Bindings,
  user: SessionUser,
): Promise<string> {
  const sessionId = crypto.randomUUID();
  await env.SESSIONS.put(`session:${sessionId}`, JSON.stringify(user), {
    expirationTtl: SESSION_TTL_SECONDS,
  });
  return sessionId;
}

/** Loads a session by id, or null when missing or corrupted. */
export async function getSessionById(
  env: Bindings,
  sessionId: string,
): Promise<SessionUser | null> {
  const value = await env.SESSIONS.get(`session:${sessionId}`);
  if (value === null) {
    return null;
  }
  try {
    return JSON.parse(value) as SessionUser;
  } catch {
    return null;
  }
}

/** Reads the session cookie from the request and loads the user, or null. */
export async function readSessionUser(
  env: Bindings,
  c: Context<AppEnv>,
): Promise<SessionUser | null> {
  const sessionId = getCookie(c, SESSION_COOKIE);
  if (!sessionId) {
    return null;
  }
  return getSessionById(env, sessionId);
}

/** Deletes the KV entry and expires the session cookie. */
export async function destroySession(
  env: Bindings,
  c: Context<AppEnv>,
): Promise<void> {
  const sessionId = getCookie(c, SESSION_COOKIE);
  if (sessionId) {
    await env.SESSIONS.delete(`session:${sessionId}`);
  }
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
}

/** Sets the session cookie on the response. */
export function setSessionCookie(c: Context<AppEnv>, sessionId: string): void {
  setCookie(c, SESSION_COOKIE, sessionId, {
    httpOnly: true,
    secure: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
  });
}
