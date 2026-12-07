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
 * The app is self-hosted, with one exception: the browser OCR flow
 * (src/client/browserOcr.ts, POC) loads the PP-OCRv6 weights from Hugging
 * Face and the ONNX Runtime WASM glue from jsDelivr (paths hardcoded by
 * runonweb/ocr). The allowances below are exactly what that flow needs,
 * verified against a real browser run:
 *
 * - script-src https://cdn.jsdelivr.net: the ORT WASM glue module is
 *   imported from the CDN; 'wasm-unsafe-eval' permits compiling the .wasm
 *   binary (it does NOT permit eval() of JavaScript text).
 * - connect-src huggingface.co / *.huggingface.co / *.hf.co: the weights
 *   download, including HF's redirect to the regional CDN (us.aws.cdn.hf.co
 *   and siblings), plus the ORT .wasm fetch from jsDelivr.
 * - worker-src blob: ONNX Runtime may spawn a worker from a blob URL.
 *
 * Everything else stays 'self' with per-request nonces for inline blocks.
 */
export const contentSecurityPolicy = {
  defaultSrc: ["'self'"],
  baseUri: ["'self'"],
  objectSrc: ["'none'"],
  frameAncestors: ["'none'"],
  formAction: ["'self'"],
  // NONCE is a CSP option handler: it returns the value already quoted,
  // ready for the header.
  scriptSrc: [
    "'self'",
    NONCE,
    "'wasm-unsafe-eval'",
    'https://cdn.jsdelivr.net',
  ],
  styleSrc: ["'self'", NONCE],
  imgSrc: ["'self'", 'data:'],
  connectSrc: [
    "'self'",
    'https://huggingface.co',
    'https://*.huggingface.co',
    'https://*.hf.co',
    'https://cdn.jsdelivr.net',
  ],
  workerSrc: ["'self'", 'blob:'],
  fontSrc: ["'self'"],
};
