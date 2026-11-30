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

/**
 * Reads the session cookie from the request and loads the user, or null.
 *
 * The role stored in the session is only a snapshot: it is revalidated
 * against the `users` table on every request, so a role change or a user
 * deletion takes effect immediately instead of after the 7-day TTL.
 */
export async function readSessionUser(
  env: Bindings,
  c: Context<AppEnv>,
): Promise<SessionUser | null> {
  const sessionId = getCookie(c, SESSION_COOKIE);
  if (!sessionId) {
    return null;
  }
  const session = await getSessionById(env, sessionId);
  if (!session) {
    return null;
  }
  return await revalidateSession(env, sessionId, session);
}

/**
 * Revalidates a session against the `users` table.
 *
 * - The user must still exist: a deleted user loses access at once.
 * - The role and the username come from the database, so a demotion or a
 *   username change applies to the very next request.
 * - When the account was deleted, the KV entry is dropped too, so the
 *   session cannot be replayed.
 */
async function revalidateSession(
  env: Bindings,
  sessionId: string,
  session: SessionUser,
): Promise<SessionUser | null> {
  const row = await env.DB.prepare(
    'SELECT id, google_sub, email, username, role, active FROM users WHERE id = ?1',
  )
    .bind(session.id)
    .first<{
      id: number;
      google_sub: string | null;
      email: string;
      username: string;
      role: 'admin' | 'player';
      active: number;
    }>();

  if (!row) {
    await env.SESSIONS.delete(`session:${sessionId}`);
    return null;
  }

  // A deactivated user loses the access at once.
  if (row.active !== 1) {
    await env.SESSIONS.delete(`session:${sessionId}`);
    return null;
  }

  return {
    id: row.id,
    googleSub: row.google_sub ?? session.googleSub,
    email: row.email,
    username: row.username,
    role: row.role,
  };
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
