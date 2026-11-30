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
  googleSub: 'google-sub-player',
  email: 'player@test.dev',
  username: 'NavPlayer',
  role: 'player',
};

const admin: SessionUser = {
  id: 2,
  googleSub: 'google-sub-admin',
  email: 'admin@test.dev',
  username: 'NavAdmin',
  role: 'admin',
};

/** Inserts a users row matching the given session user. */
async function seedUser(user: SessionUser): Promise<void> {
  await testEnv.DB.prepare(
    'INSERT OR REPLACE INTO users (id, google_sub, email, username, role) VALUES (?1, ?2, ?3, ?4, ?5)',
  )
    .bind(user.id, user.googleSub, user.email, user.username, user.role)
    .run();
}

/** Creates a session cookie for the given user. */
async function cookieFor(user: SessionUser): Promise<string> {
  const sessionId = await createSession(testEnv, user);
  return `session_id=${sessionId}`;
}

beforeAll(async () => {
  await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
  await seedUser(player);
  await seedUser(admin);
});

describe('site navigation', () => {
  it('offers the main sections to a signed-in player', async () => {
    const res = await SELF.fetch('https://example.com/', {
      headers: { cookie: await cookieFor(player) },
    });
    expect(res.status).toBe(200);

    const body = await res.text();
    expect(body).toContain('class="site-nav"');
    expect(body).toContain('href="/matches"');
    expect(body).toContain('href="/matches/new"');
    expect(body).toContain('href="/draws"');
    expect(body).toContain('href="/draws/new"');
  });

  it('does not expose the admin section to a player', async () => {
    const res = await SELF.fetch('https://example.com/', {
      headers: { cookie: await cookieFor(player) },
    });

    const body = await res.text();
    expect(body).not.toContain('href="/users"');
  });

  it('exposes the admin section to an admin', async () => {
    const res = await SELF.fetch('https://example.com/', {
      headers: { cookie: await cookieFor(admin) },
    });

    const body = await res.text();
    expect(body).toContain('href="/users"');
  });

  it('keeps the profile link and the logout form in the navigation area', async () => {
    const res = await SELF.fetch('https://example.com/', {
      headers: { cookie: await cookieFor(player) },
    });

    const body = await res.text();
    expect(body).toContain('href="/perfil"');
    expect(body).toContain('action="/logout"');
    expect(body).toContain('Salir');
  });

  it('links to the login route for anonymous visitors', async () => {
    const res = await SELF.fetch('https://example.com/');
    expect(res.status).toBe(200);

    const body = await res.text();
    expect(body).toContain('href="/login"');
    // Anonymous visitors have no session: no profile link, no logout form.
    expect(body).not.toContain('href="/perfil"');
    expect(body).not.toContain('action="/logout"');
  });

  it('shows the navigation on the match list too', async () => {
    const res = await SELF.fetch('https://example.com/matches', {
      headers: { cookie: await cookieFor(player) },
    });
    expect(res.status).toBe(200);

    const body = await res.text();
    expect(body).toContain('class="site-nav"');
    expect(body).toContain('href="/draws/new"');
  });
});
