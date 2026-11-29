import {
  applyD1Migrations,
  type D1Migration,
  env,
  SELF,
} from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import { createSession } from '../src/auth/session';
import { listPlayerOptions, listUsers } from '../src/db/users';
import type { Bindings, SessionUser } from '../src/types';

interface TestBindings extends Bindings {
  TEST_MIGRATIONS: D1Migration[];
}
const testEnv = env as unknown as TestBindings;

const player: SessionUser = {
  id: 1,
  googleSub: 'google-sub-player',
  email: 'player@test.dev',
  displayName: 'Visible Player',
  role: 'player',
};

const admin: SessionUser = {
  id: 2,
  googleSub: 'google-sub-admin',
  email: 'admin@test.dev',
  displayName: 'Admin Player',
  role: 'admin',
};

beforeAll(async () => {
  await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
  await testEnv.DB.prepare(
    'INSERT OR REPLACE INTO users (id, google_sub, email, display_name, role) VALUES (?1, ?2, ?3, ?4, ?5)',
  )
    .bind(
      player.id,
      player.googleSub,
      player.email,
      player.displayName,
      player.role,
    )
    .run();
  await testEnv.DB.prepare(
    'INSERT OR REPLACE INTO users (id, google_sub, email, display_name, role) VALUES (?1, ?2, ?3, ?4, ?5)',
  )
    .bind(admin.id, admin.googleSub, admin.email, admin.displayName, admin.role)
    .run();
});

/** Creates a session cookie for the given user. */
async function cookieFor(user: SessionUser): Promise<string> {
  const sessionId = await createSession(testEnv, user);
  return `session_id=${sessionId}`;
}

describe('listPlayerOptions', () => {
  it('never returns the email address', async () => {
    const options = await listPlayerOptions(testEnv.DB);

    expect(options.length).toBeGreaterThan(0);
    for (const option of options) {
      expect(Object.keys(option).sort()).toEqual(['displayName', 'id']);
      expect(JSON.stringify(option)).not.toContain('@');
    }
  });

  it('still returns the id and the display name', async () => {
    const options = await listPlayerOptions(testEnv.DB);
    expect(options).toContainEqual({
      id: player.id,
      displayName: player.displayName,
    });
  });
});

describe('listUsers (admin view)', () => {
  it('still includes the email address', async () => {
    const users = await listUsers(testEnv.DB);
    const found = users.find((user) => user.id === player.id);
    expect(found?.email).toBe(player.email);
  });
});

describe('email exposure to non-admin users', () => {
  it('does not leak emails on the match form', async () => {
    const res = await SELF.fetch('https://example.com/matches/new', {
      headers: { cookie: await cookieFor(player) },
    });
    expect(res.status).toBe(200);

    const body = await res.text();
    // The player pickers show the display names, never the addresses.
    expect(body).toContain(player.displayName);
    expect(body).not.toContain(player.email);
    expect(body).not.toContain(admin.email);
  });

  it('does not leak emails on the draw form', async () => {
    const res = await SELF.fetch('https://example.com/draws/new', {
      headers: { cookie: await cookieFor(player) },
    });
    expect(res.status).toBe(200);

    const body = await res.text();
    expect(body).toContain(player.displayName);
    expect(body).not.toContain(player.email);
    expect(body).not.toContain(admin.email);
  });

  it('does not leak emails on the match list', async () => {
    const res = await SELF.fetch('https://example.com/matches', {
      headers: { cookie: await cookieFor(player) },
    });
    expect(res.status).toBe(200);

    const body = await res.text();
    expect(body).not.toContain(player.email);
    expect(body).not.toContain(admin.email);
  });

  it('does not leak emails on the draw list', async () => {
    const res = await SELF.fetch('https://example.com/draws', {
      headers: { cookie: await cookieFor(player) },
    });
    expect(res.status).toBe(200);

    const body = await res.text();
    expect(body).not.toContain(player.email);
    expect(body).not.toContain(admin.email);
  });

  it('does not leak the creator email on the match detail page', async () => {
    // A match recorded by the admin, so the detail page names its creator.
    const matchId = await testEnv.DB.prepare(
      "INSERT INTO matches (modality, score_team_a, score_team_b, played_at, created_by) VALUES ('1v1', 1, 0, '2026-01-01', ?1)",
    )
      .bind(admin.id)
      .run()
      .then((result) => result.meta.last_row_id);

    const res = await SELF.fetch(`https://example.com/matches/${matchId}`, {
      headers: { cookie: await cookieFor(player) },
    });
    expect(res.status).toBe(200);

    const body = await res.text();
    // The creator is named, but not by email.
    expect(body).toContain(admin.displayName);
    expect(body).toContain('Registrado por');
    expect(body).not.toContain(admin.email);
    expect(body).not.toContain(player.email);
  });

  it('keeps the emails visible in the admin user management view', async () => {
    const res = await SELF.fetch('https://example.com/users', {
      headers: { cookie: await cookieFor(admin) },
    });
    expect(res.status).toBe(200);

    const body = await res.text();
    expect(body).toContain(player.email);
    expect(body).toContain(admin.email);
  });
});
