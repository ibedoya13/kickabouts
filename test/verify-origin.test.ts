import { describe, expect, it } from 'vitest';
import { verifyOrigin } from '../src/lib/verifyOrigin';

const PRODUCTION_APP_ORIGIN = 'https://kickabouts.amarrete.com';

/**
 * Minimal stand-in for the Hono context that verifyOrigin reads:
 * method, the Origin / Sec-Fetch-Site headers, the request URL and the env.
 */
function fakeContext(options: {
  method?: string;
  url?: string;
  origin?: string;
  secFetchSite?: string;
  appOrigin?: string;
}) {
  const headers: Record<string, string> = {};
  if (options.origin !== undefined) {
    headers.Origin = options.origin;
  }
  if (options.secFetchSite !== undefined) {
    headers['Sec-Fetch-Site'] = options.secFetchSite;
  }

  const c = {
    req: {
      method: options.method ?? 'POST',
      url: options.url ?? 'https://kickabouts.amarrete.com/api/health',
      header: (name: string) => headers[name],
    },
    env: {
      APP_ORIGIN:
        options.appOrigin === undefined
          ? PRODUCTION_APP_ORIGIN
          : options.appOrigin,
    },
    text: (body: string, status: number) => new Response(body, { status }),
  };

  return c as unknown as Parameters<typeof verifyOrigin>[0];
}

/** Runs the guard and reports whether it admitted the request. */
async function admitted(options: Parameters<typeof fakeContext>[0]) {
  const c = fakeContext(options);
  let called = false;
  const response = await verifyOrigin(c, async () => {
    called = true;
  });
  return { admitted: called, response };
}

describe('verifyOrigin', () => {
  it('admits a request from the canonical production origin', async () => {
    const { admitted: ok } = await admitted({
      origin: PRODUCTION_APP_ORIGIN,
    });
    expect(ok).toBe(true);
  });

  it('rejects an origin that only matches the host but not the scheme', async () => {
    // http:// on the same host is a different origin than https://.
    const { admitted: ok } = await admitted({
      origin: 'http://kickabouts.amarrete.com',
    });
    expect(ok).toBe(false);
  });

  it('rejects an origin on a different port of the same host', async () => {
    const { admitted: ok } = await admitted({
      origin: 'https://kickabouts.amarrete.com:8443',
    });
    expect(ok).toBe(false);
  });

  it('rejects a foreign origin', async () => {
    const { admitted: ok } = await admitted({
      origin: 'https://evil.example',
    });
    expect(ok).toBe(false);
  });

  it('does not derive the allowed origin from the request URL in production', async () => {
    // The request arrives at another host: that host must not become an
    // allowed origin, otherwise any extra deployment domain is trusted.
    const { admitted: ok } = await admitted({
      url: 'https://kickabouts.amarrete.workers.dev/api/health',
      origin: 'https://kickabouts.amarrete.workers.dev',
    });
    expect(ok).toBe(false);
  });

  it('does not trust an origin that merely matches the Host header', async () => {
    // The Host header is attacker-controlled: an origin equal to it must
    // not be admitted unless it is the canonical APP_ORIGIN.
    const { admitted: ok } = await admitted({
      url: 'https://kickabouts.amarrete.com/api/health',
      origin: 'https://evil.example',
    });
    expect(ok).toBe(false);
  });

  it('lets requests without an Origin header through (non-browser clients)', async () => {
    const { admitted: ok } = await admitted({});
    expect(ok).toBe(true);
  });

  it('admits Origin: null only beside Sec-Fetch-Site: same-origin', async () => {
    const allowed = await admitted({
      origin: 'null',
      secFetchSite: 'same-origin',
    });
    expect(allowed.admitted).toBe(true);

    const rejected = await admitted({ origin: 'null' });
    expect(rejected.admitted).toBe(false);
  });

  it('ignores safe methods', async () => {
    const { admitted: ok } = await admitted({
      method: 'GET',
      origin: 'https://evil.example',
    });
    expect(ok).toBe(true);
  });

  it('accepts the request origin in local development', async () => {
    // APP_ORIGIN points at localhost, so the dev server may run on any port.
    const { admitted: ok } = await admitted({
      url: 'http://localhost:8799/api/health',
      origin: 'http://localhost:8799',
      appOrigin: 'http://localhost:8787',
    });
    expect(ok).toBe(true);
  });

  it('rejects a foreign origin in local development', async () => {
    const { admitted: ok } = await admitted({
      url: 'http://localhost:8799/api/health',
      origin: 'https://evil.example',
      appOrigin: 'http://localhost:8787',
    });
    expect(ok).toBe(false);
  });
});
