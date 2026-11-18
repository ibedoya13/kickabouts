import { applyD1Migrations, type D1Migration, env } from 'cloudflare:test';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  type CreateDrawArgs,
  createDraw,
  type DrawModality,
  type DrawTeam,
  type DrawTeamInput,
  getDraw,
  getLatestDrawSignature,
  listDraws,
  ValidationError,
} from '../src/db/draws';
import type { Bindings } from '../src/types';

// The test env carries the wrangler-declared bindings plus the auxiliary
// TEST_MIGRATIONS binding configured in vitest.config.ts, so cast through
// the full test bindings.
interface TestBindings extends Bindings {
  TEST_MIGRATIONS: D1Migration[];
}
const testEnv = env as unknown as TestBindings;

// Fixed user ids: tables are wiped before each test (the workers pool
// persists D1 between tests of the same file) and users are re-seeded
// idempotently, so signatures built from these ids are stable.
const SEED_USERS = [
  { id: 1, email: 'p1@kickabouts.test', displayName: 'Player One' },
  { id: 2, email: 'p2@kickabouts.test', displayName: 'Player Two' },
  { id: 3, email: 'p3@kickabouts.test', displayName: 'Player Three' },
  { id: 4, email: 'p4@kickabouts.test', displayName: 'Player Four' },
  { id: 5, email: 'p5@kickabouts.test', displayName: 'Player Five' },
  { id: 6, email: 'p6@kickabouts.test', displayName: 'Player Six' },
];

beforeAll(async () => {
  // Bring the test D1 database up to date with migrations/0001_init.sql.
  await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
});

beforeEach(async () => {
  // Draws persist between tests in this file: start each test from scratch.
  await testEnv.DB.prepare('DELETE FROM draw_teams').run();
  await testEnv.DB.prepare('DELETE FROM draws').run();
  await testEnv.DB.prepare('DELETE FROM users').run();
  for (const user of SEED_USERS) {
    await testEnv.DB.prepare(
      "INSERT OR IGNORE INTO users (id, google_sub, email, display_name, role) VALUES (?1, NULL, ?2, ?3, 'player')",
    )
      .bind(user.id, user.email, user.displayName)
      .run();
  }
});

/** Builds a sorted players signature like '1,2,3,4'. */
function playersSignature(ids: number[]): string {
  return [...ids].sort((a, b) => a - b).join(',');
}

/** Builds placeholder teams from a players signature (createDraw does not validate composition). */
function teamsFromSignature(signature: string): DrawTeamInput[] {
  return signature.split(',').map((id) => ({
    userId: Number(id),
    team: (Number(id) % 2 === 0 ? 'a' : 'b') as DrawTeam,
  }));
}

/** Creates a minimal draw for the given group/modality and returns its id. */
function seedDraw(
  groupSignature: string,
  distributionSignature: string,
  modality: DrawModality = '2v2',
): Promise<number> {
  return createDraw(testEnv.DB, {
    modality,
    playersSignature: groupSignature,
    distributionSignature,
    createdBy: 1,
    teams: teamsFromSignature(groupSignature),
  } satisfies CreateDrawArgs);
}

/** Counts rows of a draws-related table, to assert no orphans survive. */
async function countRows(table: 'draws' | 'draw_teams'): Promise<number> {
  const row = await testEnv.DB.prepare(
    `SELECT COUNT(*) AS total FROM ${table}`,
  ).first<{ total: number }>();
  return row?.total ?? 0;
}

describe('createDraw', () => {
  it('creates a draw and round-trips through getDraw with joined display names', async () => {
    const group = playersSignature([4, 1, 3, 2]); // '1,2,3,4'
    const id = await createDraw(testEnv.DB, {
      modality: '2v2',
      playersSignature: group,
      distributionSignature: '2,4|1,3',
      createdBy: 1,
      teams: [
        { userId: 4, team: 'a' },
        { userId: 2, team: 'a' },
        { userId: 1, team: 'b' },
        { userId: 3, team: 'b' },
      ],
    });
    expect(id).toBeGreaterThan(0);

    const detail = await getDraw(testEnv.DB, id);
    expect(detail).not.toBeNull();
    expect(detail).toMatchObject({
      id,
      modality: '2v2',
      playersSignature: '1,2,3,4',
      distributionSignature: '2,4|1,3',
      createdBy: 1,
    });
    expect(detail?.createdAt).toEqual(expect.any(String));
    // Participants come from the JOIN, ordered by user id, each with its team.
    expect(detail?.teams).toEqual([
      { userId: 1, displayName: 'Player One', team: 'b' },
      { userId: 2, displayName: 'Player Two', team: 'a' },
      { userId: 3, displayName: 'Player Three', team: 'b' },
      { userId: 4, displayName: 'Player Four', team: 'a' },
    ]);
  });

  it('rejects unknown participant or creator users and leaves no orphans', async () => {
    const drawsBefore = await countRows('draws');
    const teamsBefore = await countRows('draw_teams');

    await expect(
      createDraw(testEnv.DB, {
        modality: '2v2',
        playersSignature: '1,2,3,4',
        distributionSignature: '1,2|3,4',
        createdBy: 1,
        teams: [
          { userId: 999999, team: 'a' },
          { userId: 2, team: 'a' },
          { userId: 3, team: 'b' },
          { userId: 4, team: 'b' },
        ],
      }),
    ).rejects.toThrow(ValidationError);

    await expect(
      createDraw(testEnv.DB, {
        modality: '2v2',
        playersSignature: '1,2,3,4',
        distributionSignature: '1,2|3,4',
        createdBy: 999999,
        teams: [
          { userId: 1, team: 'a' },
          { userId: 2, team: 'a' },
          { userId: 3, team: 'b' },
          { userId: 4, team: 'b' },
        ],
      }),
    ).rejects.toThrow(/FOREIGN KEY constraint failed/i);

    expect(await countRows('draws')).toBe(drawsBefore);
    expect(await countRows('draw_teams')).toBe(teamsBefore);
  });
});

describe('getLatestDrawSignature', () => {
  it('returns null when the group has no draws yet', async () => {
    await expect(
      getLatestDrawSignature(testEnv.DB, '1,2,3,4', '2v2'),
    ).resolves.toBeNull();
  });

  it('returns the signature of the most recent draw for the same group and modality', async () => {
    const group = '1,2,3,4';
    const firstId = await seedDraw(group, '1,2|3,4');
    const secondId = await seedDraw(group, '3,4|1,2');
    expect(secondId).toBeGreaterThan(firstId);

    await expect(
      getLatestDrawSignature(testEnv.DB, group, '2v2'),
    ).resolves.toBe('3,4|1,2');
  });

  it('ignores draws from other groups or modalities', async () => {
    await seedDraw('1,2,3,4', '1,2|3,4');

    await expect(
      getLatestDrawSignature(testEnv.DB, '1,2,5,6', '2v2'),
    ).resolves.toBeNull();
    await expect(
      getLatestDrawSignature(testEnv.DB, '1,2,3,4', '3v3'),
    ).resolves.toBeNull();
  });
});

describe('getDraw', () => {
  it('returns null for a nonexistent draw', async () => {
    expect(await getDraw(testEnv.DB, 999999)).toBeNull();
  });
});

describe('listDraws', () => {
  it('lists draws newest first and honors the limit', async () => {
    const oldestId = await seedDraw('1,2,3,4', '1,2|3,4');
    const middleId = await seedDraw('1,2,5,6', '1,2|5,6');
    const newestId = await seedDraw('1,2,3,4', '3,4|1,2', '3v3');

    const all = await listDraws(testEnv.DB);
    expect(all.map((draw) => draw.id)).toEqual([newestId, middleId, oldestId]);
    expect(all.map((draw) => draw.distributionSignature)).toEqual([
      '3,4|1,2',
      '1,2|5,6',
      '1,2|3,4',
    ]);
    // Every listed draw carries its participants with joined display names.
    expect(all[0]?.teams).toHaveLength(4);
    expect(
      all[0]?.teams.every((participant) =>
        participant.displayName.startsWith('Player '),
      ),
    ).toBe(true);

    const limited = await listDraws(testEnv.DB, 2);
    expect(limited.map((draw) => draw.id)).toEqual([newestId, middleId]);

    const single = await listDraws(testEnv.DB, 1);
    expect(single.map((draw) => draw.id)).toEqual([newestId]);
  });
});
