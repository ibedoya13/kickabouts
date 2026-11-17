import type { MiddlewareHandler } from 'hono';
import type { AppEnv } from '../types';
import { readSessionUser } from './session';

/**
 * Loads the session user and stores it in the context, or redirects
 * anonymous visitors to the login route.
 */
export const requireUser: MiddlewareHandler<AppEnv> = async (c, next) => {
  const user = await readSessionUser(c.env, c);
  if (user) {
    c.set('user', user);
    await next();
    return;
  }
  return c.redirect('/login');
};

/**
 * Runs after `requireUser` and rejects non-admin users with a 403 page.
 */
export const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
  const user = c.get('user');
  if (user?.role !== 'admin') {
    return c.html(
      '<html lang="es"><head><meta charset="utf-8"><title>Acceso denegado</title></head><body><h1>Acceso denegado</h1><p>No tienes permisos de administrador para acceder a este recurso.</p></body></html>',
      403,
    );
  }
  await next();
};
