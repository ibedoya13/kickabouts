import type { Context } from 'hono';
import { Hono } from 'hono';
import { requireUser } from '../auth/middleware';
import { updateUsername, ValidationError } from '../db/users';
import { verifyOrigin } from '../lib/verifyOrigin';
import type { AppEnv, SessionUser } from '../types';
import { ProfileView } from '../views/ProfileView';

/** Renders the profile page, optionally with an error message and status. */
async function renderProfilePage(
  c: Context<AppEnv>,
  user: SessionUser,
  error?: string,
  status: 200 | 400 = 200,
  attemptedUsername?: string,
): Promise<Response> {
  c.status(status);
  return c.render(
    <ProfileView
      user={user}
      error={error}
      attemptedUsername={attemptedUsername}
    />,
  );
}

export const profileRoutes = new Hono<AppEnv>();

profileRoutes.get('/perfil', requireUser, async (c) => {
  const user = c.get('user');
  if (!user) {
    return c.redirect('/login');
  }
  return renderProfilePage(c, user);
});

// Lets a player change their own game username.
profileRoutes.post('/perfil/username', verifyOrigin, requireUser, async (c) => {
  const user = c.get('user');
  if (!user) {
    return c.redirect('/login');
  }

  const body = await c.req.parseBody();
  const username =
    typeof body.username === 'string' ? body.username.trim() : '';

  try {
    await updateUsername(c.env.DB, user.id, username);
  } catch (error) {
    if (!(error instanceof ValidationError)) {
      throw error;
    }
    const message =
      error.message === 'username already registered'
        ? 'El nombre de usuario ya está en uso.'
        : 'El nombre de usuario debe tener entre 3 y 16 caracteres, solo letras, números, guiones y guiones bajos.';
    return renderProfilePage(c, user, message, 400, username);
  }

  return c.redirect('/perfil');
});
