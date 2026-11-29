import type { Context } from 'hono';
import { Hono } from 'hono';
import { requireAdmin, requireUser } from '../auth/middleware';
import { isForeignKeyError } from '../db/errors';
import {
  createUser,
  deleteUser,
  listUsers,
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
): Promise<Response> {
  const users = await listUsers(c.env.DB);
  c.status(status);
  return c.render(<UsersView users={users} error={error} user={user} />);
}

function isRole(value: string): value is 'admin' | 'player' {
  return value === 'admin' || value === 'player';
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
    const displayName =
      typeof body.display_name === 'string' ? body.display_name.trim() : '';
    const role = typeof body.role === 'string' ? body.role : '';

    if (!EMAIL_PATTERN.test(email)) {
      return renderUsersPage(
        c,
        user,
        'Introduce un correo electrónico válido.',
        400,
      );
    }
    if (displayName.length === 0) {
      return renderUsersPage(c, user, 'El nombre no puede estar vacío.', 400);
    }
    if (!isRole(role)) {
      return renderUsersPage(c, user, 'El rol seleccionado no es válido.', 400);
    }

    try {
      await createUser(c.env.DB, { email, displayName, role });
    } catch (error) {
      if (!(error instanceof ValidationError)) {
        throw error;
      }
      return renderUsersPage(
        c,
        user,
        'El correo electrónico ya está registrado.',
        400,
      );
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
      return c.text('No puedes eliminar tu propio usuario', 400);
    }

    try {
      await deleteUser(c.env.DB, id);
    } catch (error) {
      if (!isForeignKeyError(error)) {
        throw error;
      }
      // The user has history (matches, draws, participations): the rows
      // reference it, so it cannot be removed. Report it instead of
      // failing with a 500.
      return renderUsersPage(
        c,
        user,
        'No se puede eliminar el usuario porque tiene partidos o sorteos registrados.',
        400,
      );
    }

    return c.redirect('/users');
  },
);
