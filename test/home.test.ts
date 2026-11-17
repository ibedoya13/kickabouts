import { SELF, env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { createSession } from '../src/auth/session';
import type { Bindings, SessionUser } from '../src/types';

const testEnv = env as unknown as Bindings;

const user: SessionUser = {
  id: 42,
  googleSub: 'google-sub-42',
  email: 'home@test.dev',
  displayName: 'Home User',
  role: 'player',
};

describe('GET /', () => {
  it('offers the Google login CTA to anonymous visitors', async () => {
    const res = await SELF.fetch('https://example.com/');
    expect(res.status).toBe(200);

    const body = await res.text();
    expect(body).toContain('Iniciar sesión con Google');
    expect(body).toContain('href="/login"');
    // No session, no user bar (the CSS selector alone doesn't count).
    expect(body).not.toContain('class="user-bar"');
  });

  it('greets the signed-in user and links to the match list', async () => {
    const sessionId = await createSession(testEnv, user);

    const res = await SELF.fetch('https://example.com/', {
      headers: { cookie: `session_id=${sessionId}` },
    });
    expect(res.status).toBe(200);

    const body = await res.text();
    expect(body).toContain('user-bar');
    expect(body).toContain('Home User');
    expect(body).toContain('Ir a partidos');
    expect(body).toContain('href="/matches"');
    expect(body).not.toContain('Iniciar sesión con Google');
  });
});
