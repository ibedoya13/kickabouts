import type { Context } from 'hono';
import { Hono } from 'hono';
import {
  buildGoogleAuthUrl,
  decodeIdToken,
  exchangeCodeForTokens,
  generatePkcePair,
} from '../auth/oauth';
import {
  clearPreAuthCookie,
  consumePreAuthState,
  getPreAuthNonce,
  setPreAuthCookie,
  storePreAuthState,
} from '../auth/preauth';
import {
  createSession,
  destroySession,
  readSessionUser,
  setSessionCookie,
} from '../auth/session';
import { verifyOrigin } from '../lib/verifyOrigin';
import type { AppEnv, SessionUser } from '../types';
import { NotAuthorizedView } from '../views/NotAuthorizedView';

const CALLBACK_PATH = '/auth/callback';

const USER_COLUMNS = 'id, google_sub, email, display_name, role';

interface UserRow {
  id: number;
  google_sub: string | null;
  email: string;
  display_name: string;
  role: 'admin' | 'player';
}

/**
 * Builds the OAuth callback URL from the configured APP_ORIGIN, so the
 * redirect_uri always matches a URI registered in Google Cloud. Deriving it
 * from the request URL breaks under `wrangler dev`, which rewrites the URL
 * to the configured custom domain.
 */
function buildCallbackUrl(c: Context<AppEnv>): string {
  return `${c.env.APP_ORIGIN}${CALLBACK_PATH}`;
}

/** Minimal Spanish HTML error page for the OAuth flow. */
function simpleErrorPage(title: string, message: string): string {
  return `<html lang="es"><head><meta charset="utf-8"><title>${title}</title></head><body><h1>${title}</h1><p>${message}</p></body></html>`;
}

export const authRoutes = new Hono<AppEnv>();

// Step 1 of the OAuth flow: persist a single-use state -> (PKCE verifier,
// browser nonce) pair in KV and send the user to Google's authorization
// endpoint. The nonce is also stored in an HttpOnly cookie so the callback
// can prove the login came from the browser that started it (login CSRF).
authRoutes.get('/login', async (c) => {
  const state = crypto.randomUUID();
  const nonce = crypto.randomUUID();
  const { verifier, challenge } = await generatePkcePair();

  await storePreAuthState(c.env, state, { verifier, nonce });
  setPreAuthCookie(c, nonce);

  const authUrl = buildGoogleAuthUrl({
    clientId: c.env.GOOGLE_CLIENT_ID,
    redirectUri: buildCallbackUrl(c),
    state,
    challenge,
  });
  return c.redirect(authUrl);
});

// Step 2 of the OAuth flow: validate the state, exchange the code for
// tokens and sign the user in when their email is registered.
authRoutes.get('/auth/callback', async (c) => {
  const { state, code, error } = c.req.query();

  if (error) {
    return c.html(
      simpleErrorPage(
        'Error de autenticación',
        'Google devolvió un error y no se pudo completar el inicio de sesión.',
      ),
      400,
    );
  }

  if (!state || !code) {
    return c.html(
      simpleErrorPage(
        'Solicitud inválida',
        'Faltan los parámetros obligatorios del flujo de autenticación.',
      ),
      400,
    );
  }

  const preAuth = await consumePreAuthState(c.env, state);
  if (!preAuth) {
    return c.html(
      simpleErrorPage(
        'Solicitud inválida',
        'El estado de autenticación no es válido o ha expirado. Vuelve a iniciar sesión.',
      ),
      400,
    );
  }

  // Login CSRF guard: the browser that started the login must present the
  // nonce issued with this state. Without it, an attacker could complete a
  // login with their own Google account and hand the callback URL to a
  // victim, who would end up signed in as the attacker.
  const presentedNonce = getPreAuthNonce(c);
  clearPreAuthCookie(c);
  if (!presentedNonce || presentedNonce !== preAuth.nonce) {
    return c.html(
      simpleErrorPage(
        'Solicitud inválida',
        'El inicio de sesión no se inició en este navegador. Vuelve a iniciar sesión.',
      ),
      400,
    );
  }

  const { idToken } = await exchangeCodeForTokens({
    code,
    verifier: preAuth.verifier,
    clientId: c.env.GOOGLE_CLIENT_ID,
    clientSecret: c.env.GOOGLE_CLIENT_SECRET,
    redirectUri: buildCallbackUrl(c),
  });
  const claims = decodeIdToken(idToken);

  // Existing Google-linked account first, then fall back to the email.
  // Deactivated accounts are excluded: they can no longer sign in.
  let row = await c.env.DB.prepare(
    `SELECT ${USER_COLUMNS} FROM users WHERE google_sub = ?1 AND active = 1`,
  )
    .bind(claims.sub)
    .first<UserRow>();
  if (!row) {
    row = await c.env.DB.prepare(
      `SELECT ${USER_COLUMNS} FROM users WHERE email = ?1 AND active = 1`,
    )
      .bind(claims.email)
      .first<UserRow>();
  }

  if (!row) {
    // Registered-users-only: no session is created.
    return c.render(<NotAuthorizedView email={claims.email} />);
  }

  // Link the Google identity on first login.
  if (row.google_sub === null) {
    await c.env.DB.prepare('UPDATE users SET google_sub = ?1 WHERE id = ?2')
      .bind(claims.sub, row.id)
      .run();
  }
  row.google_sub = claims.sub;

  const user: SessionUser = {
    id: row.id,
    googleSub: row.google_sub,
    email: row.email,
    displayName: row.display_name,
    role: row.role,
  };
  const sessionId = await createSession(c.env, user);
  setSessionCookie(c, sessionId);
  return c.redirect('/');
});

// verifyOrigin guards against a cross-site logout: an external page could
// otherwise POST to /logout and end the user's session.
authRoutes.post('/logout', verifyOrigin, async (c) => {
  await destroySession(c.env, c);
  return c.redirect('/');
});

authRoutes.get('/api/me', async (c) => {
  const user = await readSessionUser(c.env, c);
  if (!user) {
    return c.json({ error: 'Unauthorized' }, 401);
  }
  return c.json(user);
});
