import {
  applyD1Migrations,
  type D1Migration,
  env,
  SELF,
} from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import { createSession } from '../src/auth/session';
import type { Bindings, SessionUser } from '../src/types';

interface TestBindings extends Bindings {
  TEST_MIGRATIONS: D1Migration[];
}
const testEnv = env as unknown as TestBindings;

const player: SessionUser = {
  id: 1,
  googleSub: 'google-sub-csp',
  email: 'csp@test.dev',
  username: 'CSPPlayer',
  role: 'player',
};

beforeAll(async () => {
  await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
  await testEnv.DB.prepare(
    'INSERT INTO users (id, google_sub, email, username, role) VALUES (?1, ?2, ?3, ?4, ?5)',
  )
    .bind(
      player.id,
      player.googleSub,
      player.email,
      player.username,
      player.role,
    )
    .run();
});

/** Creates a session cookie for the seeded player. */
async function cookieFor(): Promise<string> {
  const sessionId = await createSession(testEnv, player);
  return `session_id=${sessionId}`;
}

/** Extracts the nonce from a CSP header value. */
function nonceFromCsp(header: string): string | null {
  return header.match(/'nonce-([^']+)'/)?.[1] ?? null;
}

/** Extracts the nonce attributes used in the rendered markup. */
function noncesFromHtml(html: string): string[] {
  return [...html.matchAll(/nonce="([^"]+)"/g)].map((match) => match[1]);
}

describe('Content-Security-Policy', () => {
  it('sends a CSP header on every page', async () => {
    const res = await SELF.fetch('https://example.com/');
    expect(res.status).toBe(200);

    const csp = res.headers.get('content-security-policy');
    expect(csp).toBeTruthy();
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("base-uri 'self'");
  });

  it('does not allow inline scripts or styles without a nonce', async () => {
    const res = await SELF.fetch('https://example.com/');
    const csp = res.headers.get('content-security-policy') ?? '';

    // No bare 'unsafe-inline' anywhere in the policy, and no bare
    // 'unsafe-eval': the only eval allowance is 'wasm-unsafe-eval' (compile
    // the ONNX .wasm binary), which still forbids evaluating JS text.
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).toContain("'wasm-unsafe-eval'");
  });

  it('allows the browser OCR hosts: HF weights and the jsDelivr ORT glue', async () => {
    const res = await SELF.fetch('https://example.com/');
    const csp = res.headers.get('content-security-policy') ?? '';

    expect(csp).toContain('https://huggingface.co');
    expect(csp).toContain('https://*.hf.co');
    expect(csp).toContain('https://cdn.jsdelivr.net');
    expect(csp).toContain('worker-src');
    expect(csp).toContain('blob:');
  });

  it('carries a nonce in the policy and in the inline style tags', async () => {
    const res = await SELF.fetch('https://example.com/');
    const csp = res.headers.get('content-security-policy') ?? '';
    const html = await res.text();

    const headerNonce = nonceFromCsp(csp);
    expect(headerNonce).toBeTruthy();

    // The inline <style> tags carry the same nonce as the header.
    const markupNonces = noncesFromHtml(html);
    expect(markupNonces.length).toBeGreaterThan(0);
    for (const nonce of markupNonces) {
      expect(nonce).toBe(headerNonce);
    }
  });

  it('uses a different nonce on every request', async () => {
    const first = await SELF.fetch('https://example.com/');
    const second = await SELF.fetch('https://example.com/');

    const firstNonce = nonceFromCsp(
      first.headers.get('content-security-policy') ?? '',
    );
    const secondNonce = nonceFromCsp(
      second.headers.get('content-security-policy') ?? '',
    );

    expect(firstNonce).toBeTruthy();
    expect(secondNonce).toBeTruthy();
    expect(firstNonce).not.toBe(secondNonce);
  });

  it('nonces the inline script of the match form', async () => {
    const res = await SELF.fetch('https://example.com/matches/new', {
      headers: { cookie: await cookieFor() },
    });
    expect(res.status).toBe(200);

    const csp = res.headers.get('content-security-policy') ?? '';
    const html = await res.text();
    const headerNonce = nonceFromCsp(csp);

    // The match form carries an inline script; it must be nonced.
    expect(html).toContain('<script');
    const scriptNonce = html.match(/<script[^>]*nonce="([^"]+)"/)?.[1];
    expect(scriptNonce).toBe(headerNonce);
  });
});
