import { SELF } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';

/** Collects everything written to console.log while running a function. */
async function captureLogs(run: () => Promise<unknown>): Promise<string[]> {
  const lines: string[] = [];
  const spy = vi
    .spyOn(console, 'log')
    .mockImplementation((...args: unknown[]) => {
      lines.push(args.map((arg) => String(arg)).join(' '));
    });
  try {
    await run();
  } finally {
    spy.mockRestore();
  }
  return lines;
}

describe('requestLogger', () => {
  it('logs the method and the path but never the query string', async () => {
    const lines = await captureLogs(() =>
      SELF.fetch(
        'https://example.com/auth/callback?code=4/0ASECRET&state=abc123',
      ),
    );

    const output = lines.join('\n');
    expect(output).toContain('/auth/callback');
    expect(output).not.toContain('4/0ASECRET');
    expect(output).not.toContain('code=');
    expect(output).not.toContain('state=abc123');
  });

  it('does not leak credentials passed as query parameters on any route', async () => {
    const lines = await captureLogs(() =>
      SELF.fetch('https://example.com/api/health?token=supersecret&x=1'),
    );

    const output = lines.join('\n');
    expect(output).not.toContain('supersecret');
    expect(output).not.toContain('token=');
  });

  it('logs the request and the response status', async () => {
    const lines = await captureLogs(() =>
      SELF.fetch('https://example.com/api/health'),
    );

    const output = lines.join('\n');
    expect(output).toContain('<-- GET /api/health');
    expect(output).toContain('--> GET /api/health 200');
  });
});

describe('the logger middleware is wired into the app', () => {
  it('logs through the app without printing the query string', async () => {
    const lines = await captureLogs(() =>
      SELF.fetch('https://example.com/?secret=donotlog'),
    );

    const output = lines.join('\n');
    expect(output).toContain('<-- GET /');
    expect(output).not.toContain('donotlog');
  });
});
