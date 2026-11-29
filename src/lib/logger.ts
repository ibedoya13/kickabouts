import type { MiddlewareHandler } from 'hono';
import type { AppEnv } from '../types';

/**
 * Request logger that records only the method and the path.
 *
 * Hono's built-in `logger()` prints the full URL including the query
 * string, which puts the OAuth authorization code (`/auth/callback?code=...`)
 * into the Workers logs. The code is single use but valid for a short
 * window, so it must never be persisted in logs.
 *
 * `c.req.path` never includes the query string, so nothing sensitive can
 * reach the logs through this middleware.
 */
export const requestLogger: MiddlewareHandler<AppEnv> = async (c, next) => {
  const start = Date.now();
  const method = c.req.method;
  const path = c.req.path;

  console.log(`<-- ${method} ${path}`);

  await next();

  const elapsed = Date.now() - start;
  console.log(`--> ${method} ${path} ${c.res.status} ${elapsed}ms`);
};
