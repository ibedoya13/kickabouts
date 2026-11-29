import type { Context } from 'hono';
import { NONCE } from 'hono/secure-headers';
import type { AppEnv } from '../types';

/**
 * Returns the raw nonce for the current request, generating it on first use.
 *
 * Hono's NONCE helper caches the nonce in the context under
 * `secureHeadersNonce` and returns it already quoted for the CSP header
 * (`'nonce-<base64>'`). The HTML `nonce` attribute needs the bare value, so
 * it is read back from the context.
 */
export function cspNonce(c: Context<AppEnv>): string {
  // Ensure the nonce exists (and is cached) before reading it.
  NONCE(c, 'script-src');
  const nonce = c.get('secureHeadersNonce');
  return typeof nonce === 'string' ? nonce : '';
}

/**
 * Content-Security-Policy for the app.
 *
 * The app is fully self-hosted: no third-party scripts, fonts, images or
 * connections. Only inline styles and one inline script are used, both
 * carrying the per-request nonce.
 */
export const contentSecurityPolicy = {
  defaultSrc: ["'self'"],
  baseUri: ["'self'"],
  objectSrc: ["'none'"],
  frameAncestors: ["'none'"],
  formAction: ["'self'"],
  // NONCE is a CSP option handler: it returns the value already quoted,
  // ready for the header.
  scriptSrc: ["'self'", NONCE],
  styleSrc: ["'self'", NONCE],
  imgSrc: ["'self'", 'data:'],
  connectSrc: ["'self'"],
  fontSrc: ["'self'"],
};
