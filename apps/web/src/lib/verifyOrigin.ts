import type { MiddlewareHandler } from 'hono';
import type { AppEnv } from '../types';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'DELETE', 'PATCH']);

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/** Normalizes an origin to 'scheme://host[:port]', or null when invalid. */
function toOrigin(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return null;
    }
    return url.origin;
  } catch {
    return null;
  }
}

/**
 * Collects the origins allowed to mutate state:
 * - the canonical APP_ORIGIN (production domain, or the local dev server),
 * - and, only in local development, the origin of the request itself.
 *
 * The Host header is deliberately NOT trusted: an attacker who controls a
 * host (an extra deployment domain, a workers.dev subdomain, ...) would
 * otherwise be able to add that origin to the allowlist.
 */
function collectAllowedOrigins(c: {
  req: { url: string };
  env: { APP_ORIGIN?: string };
}): Set<string> {
  const origins = new Set<string>();

  let appOrigin: string | null = null;
  if (c.env.APP_ORIGIN) {
    appOrigin = toOrigin(c.env.APP_ORIGIN);
    if (appOrigin) {
      origins.add(appOrigin);
    }
  }

  // In local development APP_ORIGIN points at localhost, but the dev server
  // may run on another port; accept the origin of the request in that case.
  let appHostname: string | null = null;
  if (appOrigin) {
    try {
      appHostname = new URL(appOrigin).hostname.toLowerCase();
    } catch {
      appHostname = null;
    }
  }

  if (appHostname !== null && LOCAL_HOSTNAMES.has(appHostname)) {
    const requestOrigin = toOrigin(c.req.url);
    if (requestOrigin) {
      origins.add(requestOrigin);
    }
  }

  return origins;
}

/**
 * CSRF guard for state-changing requests.
 *
 * - No Origin header (non-browser clients): pass through.
 * - `Origin: null`: Chromium serializes the form origin as null when the
 *   page sets `Referrer-Policy: no-referrer` (Chrome 58+). Admit it only
 *   beside `Sec-Fetch-Site: same-origin`, which page JavaScript cannot
 *   forge; anything else with a null origin fails closed.
 * - Otherwise: the full Origin (scheme + host + port) must be one of the
 *   origins this deployment legitimately answers for.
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
    const originUrl = new URL(origin);
    // Compare the full origin (scheme + host + port): an http:// origin
    // must not pass a check meant for https://, and a different port is a
    // different origin too.
    sameOrigin = collectAllowedOrigins(c).has(originUrl.origin);
  } catch {
    // Malformed Origin (not a URL) is never trusted.
    sameOrigin = false;
  }

  if (!sameOrigin) {
    return c.text('Invalid origin', 403);
  }

  await next();
};
