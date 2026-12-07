import type { Context } from 'hono';
import { Hono } from 'hono';
import { requireAdmin, requireUser } from '../auth/middleware';
import {
  createUser,
  deactivateUser,
  isValidUsername,
  listUserStatsAggregates,
  listUsers,
  updateUsername,
  ValidationError,
} from '../db/users';
import { parseId } from '../lib/parseId';
import { verifyOrigin } from '../lib/verifyOrigin';
import type { AppEnv, SessionUser } from '../types';
import { UsersView } from '../views/UsersView';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Renders the user listing, optionally with an error message and status. */
async function renderUsersPage(
  c: Context<AppEnv>,
  user: SessionUser | undefined,
  error?: string,
  status: 200 | 400 = 200,
  formValues?: { email: string; username: string; role: string },
  usernameAttempts?: Record<number, string>,
): Promise<Response> {
  const users = await listUsers(c.env.DB);
  const statsByUser = await listUserStatsAggregates(c.env.DB);
  c.status(status);
  return c.render(
    <UsersView
      users={users}
      error={error}
      user={user}
      formValues={formValues}
      usernameAttempts={usernameAttempts}
      statsByUser={statsByUser}
    />,
  );
}

function isRole(value: string): value is 'admin' | 'player' {
  return value === 'admin' || value === 'player';
}

/**
 * Translates a ValidationError from the user store into a Spanish message.
 */
function toSpanishMessage(error: ValidationError): string {
  switch (error.message) {
    case 'email already registered':
      return 'El correo electrónico ya está registrado.';
    case 'username already registered':
      return 'El nombre de usuario ya está en uso.';
    case 'invalid username':
      return 'El nombre de usuario debe tener entre 3 y 16 caracteres, solo letras, números, guiones y guiones bajos.';
    default:
      return 'No se pudo guardar el usuario.';
  }
}

export const usersRoutes = new Hono<AppEnv>();

usersRoutes.get('/users', requireUser, requireAdmin, async (c) => {
  return renderUsersPage(c, c.get('user'));
});

usersRoutes.post(
  '/users',
  verifyOrigin,
  requireUser,
  requireAdmin,
  async (c) => {
    const user = c.get('user');
    const body = await c.req.parseBody();
    const email = typeof body.email === 'string' ? body.email.trim() : '';
    const username =
      typeof body.username === 'string' ? body.username.trim() : '';
    const role = typeof body.role === 'string' ? body.role : '';
    const formValues = { email, username, role };

    if (!EMAIL_PATTERN.test(email)) {
      return renderUsersPage(
        c,
        user,
        'Introduce un correo electrónico válido.',
        400,
        formValues,
      );
    }
    if (!isValidUsername(username)) {
      return renderUsersPage(
        c,
        user,
        'El nombre de usuario debe tener entre 3 y 16 caracteres, solo letras, números, guiones y guiones bajos.',
        400,
        formValues,
      );
    }
    if (!isRole(role)) {
      return renderUsersPage(
        c,
        user,
        'El rol seleccionado no es válido.',
        400,
        formValues,
      );
    }

    try {
      await createUser(c.env.DB, { email, username, role });
    } catch (error) {
      if (!(error instanceof ValidationError)) {
        throw error;
      }
      return renderUsersPage(c, user, toSpanishMessage(error), 400, formValues);
    }
    return c.redirect('/users');
  },
);

// Lets an admin change the game username of any user.
usersRoutes.post(
  '/users/:id/username',
  verifyOrigin,
  requireUser,
  requireAdmin,
  async (c) => {
    const user = c.get('user');
    const id = parseId(c.req.param('id'));
    if (id === null) {
      return renderUsersPage(
        c,
        user,
        'El identificador de usuario no es válido.',
        400,
      );
    }

    const body = await c.req.parseBody();
    const username =
      typeof body.username === 'string' ? body.username.trim() : '';

    try {
      const changed = await updateUsername(c.env.DB, id, username);
      if (!changed) {
        return renderUsersPage(
          c,
          user,
          'El usuario no existe.',
          400,
          undefined,
          {
            [id]: username,
          },
        );
      }
    } catch (error) {
      if (!(error instanceof ValidationError)) {
        throw error;
      }
      return renderUsersPage(c, user, toSpanishMessage(error), 400, undefined, {
        [id]: username,
      });
    }

    return c.redirect('/users');
  },
);

usersRoutes.post(
  '/users/:id/delete',
  verifyOrigin,
  requireUser,
  requireAdmin,
  async (c) => {
    const user = c.get('user');
    // Strict parsing: '1abc' must not be read as user 1.
    const id = parseId(c.req.param('id'));

    if (id === null) {
      return renderUsersPage(
        c,
        user,
        'El identificador de usuario no es válido.',
        400,
      );
    }

    if (user && id === user.id) {
      return renderUsersPage(
        c,
        user,
        'No puedes eliminar tu propio usuario.',
        400,
      );
    }

    // The user is deactivated, not deleted: their match history must
    // survive, and the access is revoked by the session revalidation.
    const changed = await deactivateUser(c.env.DB, id);
    if (!changed) {
      return renderUsersPage(
        c,
        user,
        'El usuario no existe o ya estaba dado de baja.',
        400,
      );
    }

    return c.redirect('/users');
  },
);
