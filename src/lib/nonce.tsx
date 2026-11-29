import { createContext, useContext } from 'hono/jsx';

/**
 * Context carrying the per-request CSP nonce.
 *
 * The nonce is created by the secureHeaders middleware and shared with the
 * markup through this context, so every inline <style> and <script> carries
 * the same value that the Content-Security-Policy header declares.
 */
export const NonceContext = createContext<string>('');

/** Reads the current CSP nonce (empty string when there is none). */
export function useNonce(): string {
  return useContext(NonceContext);
}
