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
  username: 'HomeUser',
  role: 'player',
};

beforeAll(async () => {
  await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
  // Sessions are revalidated against the `users` table, so the row must
  // exist for the session to authenticate.
  await testEnv.DB.prepare(
    'INSERT OR REPLACE INTO users (id, google_sub, email, username, role) VALUES (?1, ?2, ?3, ?4, ?5)',
  )
    .bind(user.id, user.googleSub, user.email, user.username, user.role)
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
    // The per-player radar section is signed-in only.
    expect(body).not.toContain('Ver mi radar');
    expect(body).not.toContain('data-dialog-target="home-radar-');
    expect(body).not.toContain('id="home-radar-');
  });

  it('greets the signed-in user and links to the match list', async () => {
    const other: SessionUser = {
      id: 43,
      googleSub: 'google-sub-43',
      email: 'other@test.dev',
      username: 'OtherUser',
      role: 'player',
    };
    await testEnv.DB.prepare(
      'INSERT OR REPLACE INTO users (id, google_sub, email, username, role) VALUES (?1, ?2, ?3, ?4, ?5)',
    )
      .bind(other.id, other.googleSub, other.email, other.username, other.role)
      .run();
    const sessionId = await createSession(testEnv, user);

    const res = await SELF.fetch('https://example.com/', {
      headers: { cookie: `session_id=${sessionId}` },
    });
    expect(res.status).toBe(200);

    const body = await res.text();
    expect(body).toContain('user-bar');
    expect(body).toContain('HomeUser');
    expect(body).toContain('Ir a partidos');
    expect(body).toContain('href="/matches"');
    expect(body).not.toContain('Iniciar sesión con Google');
    // Signed in: the history section offers only the user's OWN radar
    // (button + dialog); HomeUser has no recorded stats, so the dialog
    // carries the empty-state message, and no other player's data appears.
    expect(body).toContain('Ver mi radar');
    expect(body).toContain('data-dialog-target="home-radar-42"');
    expect(body).toContain('id="home-radar-42"');
    expect(body).not.toContain('home-radar-43');
    expect(body).toContain(
      'Todavía no se han registrado estadísticas para este jugador.',
    );
  });
});
