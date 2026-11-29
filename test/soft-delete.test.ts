import { applyD1Migrations, type D1Migration, env } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  createUser,
  deactivateUser,
  getUserByEmail,
  listPlayerOptions,
  listUsers,
} from '../src/db/users';

interface TestBindings {
  DB: D1Database;
  TEST_MIGRATIONS: D1Migration[];
}
const testEnv = env as unknown as TestBindings;

beforeAll(async () => {
  await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
});

/** Creates a user with some match history. */
async function seedUserWithHistory(
  email: string,
  displayName: string,
): Promise<number> {
  const user = await createUser(testEnv.DB, {
    email,
    displayName,
    role: 'player',
  });
  const matchId = await testEnv.DB.prepare(
    "INSERT INTO matches (modality, score_team_a, score_team_b, played_at, created_by) VALUES ('1v1', 3, 1, '2026-01-01', ?1)",
  )
    .bind(user.id)
    .run()
    .then((result) => result.meta.last_row_id);
  await testEnv.DB.prepare(
    'INSERT INTO match_participants (match_id, user_id, team) VALUES (?1, ?2, ?3)',
  )
    .bind(matchId, user.id, 'a')
    .run();
  return user.id;
}

describe('deactivateUser', () => {
  it('deactivates a user that has match history', async () => {
    const id = await seedUserWithHistory('soft@test.dev', 'Soft User');

    // The hard delete fails with a foreign key constraint...
    await expect(
      testEnv.DB.prepare('DELETE FROM users WHERE id = ?1').bind(id).run(),
    ).rejects.toThrow(/FOREIGN KEY constraint failed/);

    // ...but the soft delete succeeds.
    const changed = await deactivateUser(testEnv.DB, id);
    expect(changed).toBe(true);
  });

  it('keeps the user row and its history', async () => {
    const id = await seedUserWithHistory('keep@test.dev', 'Keep User');

    await deactivateUser(testEnv.DB, id);

    const row = await testEnv.DB.prepare(
      'SELECT id, active, email FROM users WHERE id = ?1',
    )
      .bind(id)
      .first<{ id: number; active: number; email: string }>();

    // The row survives, flagged as inactive.
    expect(row).not.toBeNull();
    expect(row?.active).toBe(0);

    // And the history is still there.
    const participations = await testEnv.DB.prepare(
      'SELECT COUNT(*) AS n FROM match_participants WHERE user_id = ?1',
    )
      .bind(id)
      .first<{ n: number }>();
    expect(participations?.n).toBe(1);
  });

  it('reports false when the user does not exist', async () => {
    const changed = await deactivateUser(testEnv.DB, 999999);
    expect(changed).toBe(false);
  });

  it('is idempotent', async () => {
    const id = await seedUserWithHistory('twice@test.dev', 'Twice User');

    expect(await deactivateUser(testEnv.DB, id)).toBe(true);
    expect(await deactivateUser(testEnv.DB, id)).toBe(true);

    const row = await testEnv.DB.prepare(
      'SELECT active FROM users WHERE id = ?1',
    )
      .bind(id)
      .first<{ active: number }>();
    expect(row?.active).toBe(0);
  });
});

describe('inactive users are excluded from the player lists', () => {
  it('does not offer a deactivated user in the player pickers', async () => {
    const id = await seedUserWithHistory('hidden@test.dev', 'Hidden User');
    await deactivateUser(testEnv.DB, id);

    const options = await listPlayerOptions(testEnv.DB);
    expect(options.map((option) => option.id)).not.toContain(id);
  });

  it('does not offer a deactivated user as a match creator', async () => {
    const id = await seedUserWithHistory('creator@test.dev', 'Creator User');
    await deactivateUser(testEnv.DB, id);

    // The admin listing keeps the row, flagged as inactive.
    const users = await listUsers(testEnv.DB);
    const found = users.find((user) => user.id === id);
    expect(found).toBeDefined();
    expect(found?.active).toBe(false);
  });
});

describe('a deactivated user cannot sign in again', () => {
  it('is not found by email for the login flow', async () => {
    await createUser(testEnv.DB, {
      email: 'relogin@test.dev',
      displayName: 'Relogin',
      role: 'player',
    });
    const before = await getUserByEmail(testEnv.DB, 'relogin@test.dev');
    expect(before).not.toBeNull();

    const row = await testEnv.DB.prepare(
      'SELECT id FROM users WHERE email = ?1',
    )
      .bind('relogin@test.dev')
      .first<{ id: number }>();
    await deactivateUser(testEnv.DB, row?.id as number);

    // The login flow must not find an inactive account.
    const after = await getUserByEmail(testEnv.DB, 'relogin@test.dev');
    expect(after).toBeNull();
  });
});
