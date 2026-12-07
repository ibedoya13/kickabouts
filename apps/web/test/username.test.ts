import {
  applyD1Migrations,
  type D1Migration,
  env,
  SELF,
} from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import { createSession } from '../src/auth/session';
import {
  createUser,
  listPlayerOptions,
  updateUsername,
  ValidationError,
} from '../src/db/users';
import type { Bindings, SessionUser } from '../src/types';

interface TestBindings extends Bindings {
  TEST_MIGRATIONS: D1Migration[];
}
const testEnv = env as unknown as TestBindings;

const player: SessionUser = {
  id: 1,
  googleSub: 'google-sub-player',
  email: 'player@test.dev',
  username: 'jugadorUno',
  role: 'player',
};

const other: SessionUser = {
  id: 2,
  googleSub: 'google-sub-other',
  email: 'other@test.dev',
  username: 'jugadorDos',
  role: 'player',
};

/** Inserts a users row matching the given session user. */
async function seedUser(user: SessionUser): Promise<void> {
  await testEnv.DB.prepare(
    'INSERT INTO users (id, google_sub, email, username, role) VALUES (?1, ?2, ?3, ?4, ?5)',
  )
    .bind(user.id, user.googleSub, user.email, user.username, user.role)
    .run();
}

/** Creates a KV session for the user and returns the Cookie header value. */
async function cookieFor(user: SessionUser): Promise<string> {
  const sessionId = await createSession(testEnv, user);
  return `session_id=${sessionId}`;
}

beforeAll(async () => {
  await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
  await seedUser(player);
  await seedUser(other);
});

describe('createUser', () => {
  it('stores the game username as the identifier', async () => {
    const created = await createUser(testEnv.DB, {
      email: 'new@test.dev',
      username: 'nuevoJugador',
      role: 'player',
    });

    expect(created.username).toBe('nuevoJugador');

    const row = await testEnv.DB.prepare(
      'SELECT username FROM users WHERE email = ?1',
    )
      .bind('new@test.dev')
      .first<{ username: string }>();
    expect(row?.username).toBe('nuevoJugador');
  });

  it('rejects a username already taken, ignoring case', async () => {
    await expect(
      createUser(testEnv.DB, {
        email: 'duplicate-username@test.dev',
        username: 'JUGADORUNO',
        role: 'player',
      }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('rejects a username with invalid characters', async () => {
    await expect(
      createUser(testEnv.DB, {
        email: 'invalid-username@test.dev',
        username: 'jugador con espacios',
        role: 'player',
      }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('rejects a username shorter than 3 characters', async () => {
    await expect(
      createUser(testEnv.DB, {
        email: 'short-username@test.dev',
        username: 'ab',
        role: 'player',
      }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('rejects a username longer than 16 characters', async () => {
    await expect(
      createUser(testEnv.DB, {
        email: 'long-username@test.dev',
        username: 'abcdefghijklmnopq',
        role: 'player',
      }),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});

describe('updateUsername', () => {
  it('changes the username of a user', async () => {
    const changed = await updateUsername(testEnv.DB, other.id, 'nuevoAlias');
    expect(changed).toBe(true);

    const row = await testEnv.DB.prepare(
      'SELECT username FROM users WHERE id = ?1',
    )
      .bind(other.id)
      .first<{ username: string }>();
    expect(row?.username).toBe('nuevoAlias');
  });

  it('refuses a username taken by another user', async () => {
    await expect(
      updateUsername(testEnv.DB, other.id, 'jugadorUno'),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('refuses an invalid username', async () => {
    await expect(
      updateUsername(testEnv.DB, other.id, 'no válido!'),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('keeps the own username when it is already taken by the user', async () => {
    const changed = await updateUsername(testEnv.DB, other.id, 'nuevoAlias');
    expect(changed).toBe(true);
  });
});

describe('player pickers', () => {
  it('expose the username and never the email', async () => {
    const options = await listPlayerOptions(testEnv.DB);

    expect(options).toContainEqual({
      id: player.id,
      username: player.username,
    });
    for (const option of options) {
      expect(Object.keys(option).sort()).toEqual(['id', 'username']);
      expect(JSON.stringify(option)).not.toContain('@');
    }
  });
});

describe('POST /perfil/username', () => {
  it('lets a player change their own username', async () => {
    const res = await SELF.fetch('https://example.com/perfil/username', {
      method: 'POST',
      headers: {
        cookie: await cookieFor(player),
        'content-type': 'application/x-www-form-urlencoded',
        origin: 'https://kickabouts.amarrete.com',
      },
      body: new URLSearchParams({ username: 'miAlias' }).toString(),
      redirect: 'manual',
    });

    expect(res.status).toBe(302);

    const row = await testEnv.DB.prepare(
      'SELECT username FROM users WHERE id = ?1',
    )
      .bind(player.id)
      .first<{ username: string }>();
    expect(row?.username).toBe('miAlias');
  });

  it('rejects a username taken by another user', async () => {
    const res = await SELF.fetch('https://example.com/perfil/username', {
      method: 'POST',
      headers: {
        cookie: await cookieFor(player),
        'content-type': 'application/x-www-form-urlencoded',
        origin: 'https://kickabouts.amarrete.com',
      },
      body: new URLSearchParams({ username: 'nuevoAlias' }).toString(),
      redirect: 'manual',
    });

    expect(res.status).toBe(400);
    const body = await res.text();
    expect(body).toContain('ya está en uso');
    // The attempted username stays in the input for correction.
    expect(body).toMatch(/name="username"[^>]*value="nuevoAlias"/);

    const row = await testEnv.DB.prepare(
      'SELECT username FROM users WHERE id = ?1',
    )
      .bind(player.id)
      .first<{ username: string }>();
    expect(row?.username).toBe('miAlias');
  });

  it('redirects anonymous visitors to the login route', async () => {
    const res = await SELF.fetch('https://example.com/perfil/username', {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        origin: 'https://kickabouts.amarrete.com',
      },
      body: new URLSearchParams({ username: 'anonimo' }).toString(),
      redirect: 'manual',
    });

    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/login');
  });
});
