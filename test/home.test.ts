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

const user: SessionUser = {
  id: 42,
  googleSub: 'google-sub-42',
  email: 'home@test.dev',
  displayName: 'Home User',
  role: 'player',
};

beforeAll(async () => {
  await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
  // Sessions are revalidated against the `users` table, so the row must
  // exist for the session to authenticate.
  await testEnv.DB.prepare(
    'INSERT OR REPLACE INTO users (id, google_sub, email, display_name, role) VALUES (?1, ?2, ?3, ?4, ?5)',
  )
    .bind(user.id, user.googleSub, user.email, user.displayName, user.role)
    .run();
});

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
