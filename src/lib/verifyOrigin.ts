import type { MiddlewareHandler } from 'hono';
import type { AppEnv } from '../types';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'DELETE', 'PATCH']);

/**
 * CSRF guard for state-changing requests: when a browser sends an Origin
 * header, it must match the host of the request URL. Requests without an
 * Origin header (non-browser clients) are passed through.
 */
export const verifyOrigin: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!MUTATING_METHODS.has(c.req.method)) {
    await next();
    return;
  }

  const origin = c.req.header('Origin');
  if (!origin) {
    await next();
    return;
  }

  let sameOrigin = false;
  try {
    sameOrigin = new URL(origin).host === new URL(c.req.url).host;
  } catch {
    // Malformed Origin (e.g. the string "null") is never trusted.
    sameOrigin = false;
  }

  if (!sameOrigin) {
    return c.text('Invalid origin', 403);
  }

  await next();
};
