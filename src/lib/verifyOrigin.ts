import type { MiddlewareHandler } from 'hono';
import type { AppEnv } from '../types';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'DELETE', 'PATCH']);

/**
 * Hosts a browser Origin may match:
 * - the request URL host (authoritative in production),
 * - the Host header (wrangler dev may preserve the browser's host while
 *   rewriting c.req.url to the configured custom domain),
 * - the canonical APP_ORIGIN (points at localhost in local dev via
 *   .dev.vars, at the production domain in production).
 */
function collectAllowedHosts(c: {
  req: { url: string; header: (name: string) => string | undefined };
  env: { APP_ORIGIN?: string };
}): Set<string> {
  const hosts = new Set<string>();
  try {
    hosts.add(new URL(c.req.url).host);
  } catch {
    // Ignore an unparseable request URL; the other candidates still apply.
  }
  const headerHost = c.req.header('Host');
  if (headerHost) {
    hosts.add(headerHost);
  }
  if (c.env.APP_ORIGIN) {
    try {
      hosts.add(new URL(c.env.APP_ORIGIN).host);
    } catch {
      // Ignore a malformed APP_ORIGIN rather than crashing the guard.
    }
  }
  return hosts;
}

/**
 * CSRF guard for state-changing requests.
 *
 * - No Origin header (non-browser clients): pass through.
 * - `Origin: null`: Chromium serializes the form origin as null when the
 *   page sets `Referrer-Policy: no-referrer` (Chrome 58+). Admit it only
 *   beside `Sec-Fetch-Site: same-origin`, which page JavaScript cannot
 *   forge; anything else with a null origin fails closed.
 * - Otherwise: the Origin host must be one of the hosts this deployment
 *   legitimately answers for.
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

  if (origin === 'null') {
    if (c.req.header('Sec-Fetch-Site') === 'same-origin') {
      await next();
      return;
    }
    return c.text('Invalid origin', 403);
  }

  let sameOrigin = false;
  try {
    const originHost = new URL(origin).host;
    sameOrigin = collectAllowedHosts(c).has(originHost);
  } catch {
    // Malformed Origin (not a URL) is never trusted.
    sameOrigin = false;
  }

  if (!sameOrigin) {
    return c.text('Invalid origin', 403);
  }

  await next();
};
