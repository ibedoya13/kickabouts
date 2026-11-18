import { applyD1Migrations, type D1Migration, env } from 'cloudflare:test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createMatch,
  getMatch,
  listMatches,
  ValidationError,
} from '../src/db/matches';
import type { Bindings } from '../src/types';

// The test env carries the wrangler-declared bindings plus the auxiliary
// TEST_MIGRATIONS binding configured in vitest.config.ts, so cast through
// the full test bindings.
interface TestBindings extends Bindings {
  TEST_MIGRATIONS: D1Migration[];
}
const testEnv = env as unknown as TestBindings;

/** Inserts a user row with the given email and display name, returning its id. */
async function seedUser(email: string, displayName: string): Promise<number> {
  const result = await testEnv.DB.prepare(
    "INSERT INTO users (google_sub, email, display_name, role) VALUES (NULL, ?1, ?2, 'player')",
  )
    .bind(email, displayName)
    .run();
  return result.meta.last_row_id;
}

let user1: number;
let user2: number;
let user3: number;
let user4: number;
let user5: number;
let user6: number;

beforeAll(async () => {
  // Bring the test D1 database up to date with migrations/0001_init.sql.
  await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);

  user1 = await seedUser('p1@kickabouts.test', 'Player One');
  user2 = await seedUser('p2@kickabouts.test', 'Player Two');
  user3 = await seedUser('p3@kickabouts.test', 'Player Three');
  user4 = await seedUser('p4@kickabouts.test', 'Player Four');
  user5 = await seedUser('p5@kickabouts.test', 'Player Five');
  user6 = await seedUser('p6@kickabouts.test', 'Player Six');
});

/** Counts match rows, to assert failed creations leave no orphans. */
async function countMatches(): Promise<number> {
  const row = await testEnv.DB.prepare(
    'SELECT COUNT(*) AS total FROM matches',
  ).first<{ total: number }>();
  return row?.total ?? 0;
}

describe('createMatch', () => {
  it('creates a 1v1 match and returns its id', async () => {
    const id = await createMatch(testEnv.DB, {
      modality: '1v1',
      scoreTeamA: 2,
      scoreTeamB: 1,
      playedAt: '2026-01-01T10:00:00Z',
      createdBy: user1,
      participants: [
        { userId: user1, team: 'a' },
        { userId: user2, team: 'b' },
      ],
    });
    expect(id).toBeGreaterThan(0);

    const detail = await getMatch(testEnv.DB, id);
    expect(detail).not.toBeNull();
    expect(detail?.modality).toBe('1v1');
    expect(detail?.scoreTeamA).toBe(2);
    expect(detail?.scoreTeamB).toBe(1);
  });

  it('creates a 2v2 match with penalties decided draw', async () => {
    const id = await createMatch(testEnv.DB, {
      modality: '2v2',
      scoreTeamA: 1,
      scoreTeamB: 1,
      penaltiesTeamA: 4,
      penaltiesTeamB: 3,
      playedAt: '2026-01-02T10:00:00Z',
      createdBy: user1,
      participants: [
        { userId: user1, team: 'a' },
        { userId: user2, team: 'a' },
        { userId: user3, team: 'b' },
        { userId: user4, team: 'b' },
      ],
    });
    const detail = await getMatch(testEnv.DB, id);
    expect(detail?.penaltiesTeamA).toBe(4);
    expect(detail?.penaltiesTeamB).toBe(3);
  });

  it('creates a 2v3 match with 2 players in team a and 3 in team b', async () => {
    const id = await createMatch(testEnv.DB, {
      modality: '2v3',
      scoreTeamA: 0,
      scoreTeamB: 5,
      playedAt: '2026-01-03T10:00:00Z',
      createdBy: user3,
      participants: [
        { userId: user1, team: 'a' },
        { userId: user2, team: 'a' },
        { userId: user3, team: 'b' },
        { userId: user4, team: 'b' },
        { userId: user5, team: 'b' },
      ],
    });
    const detail = await getMatch(testEnv.DB, id);
    expect(detail?.modality).toBe('2v3');
    expect(detail?.teamA).toHaveLength(2);
    expect(detail?.teamB).toHaveLength(3);
  });

  it('creates a 2v3 match with 3 players in team a and 2 in team b', async () => {
    const id = await createMatch(testEnv.DB, {
      modality: '2v3',
      scoreTeamA: 5,
      scoreTeamB: 0,
      playedAt: '2026-01-04T10:00:00Z',
      createdBy: user4,
      participants: [
        { userId: user1, team: 'a' },
        { userId: user2, team: 'a' },
        { userId: user3, team: 'a' },
        { userId: user4, team: 'b' },
        { userId: user5, team: 'b' },
      ],
    });
    const detail = await getMatch(testEnv.DB, id);
    expect(detail?.modality).toBe('2v3');
    expect(detail?.teamA).toHaveLength(3);
    expect(detail?.teamB).toHaveLength(2);
  });

  it('creates a 3v3 match', async () => {
    const id = await createMatch(testEnv.DB, {
      modality: '3v3',
      scoreTeamA: 3,
      scoreTeamB: 2,
      playedAt: '2026-01-05T10:00:00Z',
      createdBy: user1,
      participants: [
        { userId: user1, team: 'a' },
        { userId: user2, team: 'a' },
        { userId: user3, team: 'a' },
        { userId: user4, team: 'b' },
        { userId: user5, team: 'b' },
        { userId: user6, team: 'b' },
      ],
    });
    const detail = await getMatch(testEnv.DB, id);
    expect(detail?.modality).toBe('3v3');
    expect(detail?.teamA).toHaveLength(3);
    expect(detail?.teamB).toHaveLength(3);
  });

  it('rejects an invalid composition (3 players on one side of 2v2)', async () => {
    const before = await countMatches();
    await expect(
      createMatch(testEnv.DB, {
        modality: '2v2',
        scoreTeamA: 1,
        scoreTeamB: 0,
        playedAt: '2026-01-06T10:00:00Z',
        createdBy: user1,
        participants: [
          { userId: user1, team: 'a' },
          { userId: user2, team: 'a' },
          { userId: user3, team: 'a' },
          { userId: user4, team: 'b' },
        ],
      }),
    ).rejects.toThrow(ValidationError);
    await expect(
      createMatch(testEnv.DB, {
        modality: '2v2',
        scoreTeamA: 1,
        scoreTeamB: 0,
        playedAt: '2026-01-06T10:00:00Z',
        createdBy: user1,
        participants: [
          { userId: user1, team: 'a' },
          { userId: user2, team: 'a' },
          { userId: user3, team: 'a' },
          { userId: user4, team: 'b' },
        ],
      }),
    ).rejects.toThrow(/composition/i);
    expect(await countMatches()).toBe(before);
  });

  it('rejects duplicate participants', async () => {
    await expect(
      createMatch(testEnv.DB, {
        modality: '1v1',
        scoreTeamA: 1,
        scoreTeamB: 0,
        playedAt: '2026-01-07T10:00:00Z',
        createdBy: user1,
        participants: [
          { userId: user1, team: 'a' },
          { userId: user1, team: 'b' },
        ],
      }),
    ).rejects.toThrow(/duplicate/i);
  });

  it('rejects a draw without penalties', async () => {
    await expect(
      createMatch(testEnv.DB, {
        modality: '1v1',
        scoreTeamA: 1,
        scoreTeamB: 1,
        playedAt: '2026-01-08T10:00:00Z',
        createdBy: user1,
        participants: [
          { userId: user1, team: 'a' },
          { userId: user2, team: 'b' },
        ],
      }),
    ).rejects.toThrow(/penalt/i);
  });

  it('rejects a draw with equal penalties', async () => {
    await expect(
      createMatch(testEnv.DB, {
        modality: '2v2',
        scoreTeamA: 2,
        scoreTeamB: 2,
        penaltiesTeamA: 3,
        penaltiesTeamB: 3,
        playedAt: '2026-01-09T10:00:00Z',
        createdBy: user1,
        participants: [
          { userId: user1, team: 'a' },
          { userId: user2, team: 'a' },
          { userId: user3, team: 'b' },
          { userId: user4, team: 'b' },
        ],
      }),
    ).rejects.toThrow(/differ/i);
  });

  it('rejects penalties on a non-draw match', async () => {
    await expect(
      createMatch(testEnv.DB, {
        modality: '1v1',
        scoreTeamA: 2,
        scoreTeamB: 1,
        penaltiesTeamA: 4,
        penaltiesTeamB: 3,
        playedAt: '2026-01-10T10:00:00Z',
        createdBy: user1,
        participants: [
          { userId: user1, team: 'a' },
          { userId: user2, team: 'b' },
        ],
      }),
    ).rejects.toThrow(/draw/i);
  });

  it('rejects unknown participant or creator users and leaves no orphan match', async () => {
    const before = await countMatches();

    await expect(
      createMatch(testEnv.DB, {
        modality: '1v1',
        scoreTeamA: 1,
        scoreTeamB: 0,
        playedAt: '2026-01-11T10:00:00Z',
        createdBy: user1,
        participants: [
          { userId: 999999, team: 'a' },
          { userId: user2, team: 'b' },
        ],
      }),
    ).rejects.toThrow(/FOREIGN KEY constraint failed/i);

    await expect(
      createMatch(testEnv.DB, {
        modality: '1v1',
        scoreTeamA: 1,
        scoreTeamB: 0,
        playedAt: '2026-01-11T10:00:00Z',
        createdBy: 999999,
        participants: [
          { userId: user1, team: 'a' },
          { userId: user2, team: 'b' },
        ],
      }),
    ).rejects.toThrow(/FOREIGN KEY constraint failed/i);

    expect(await countMatches()).toBe(before);
  });
});

describe('online rivals (vsOnline)', () => {
  // listMatches orders by played_at across the whole table, so this describe
  // must not leave match rows behind either.
  afterAll(async () => {
    await testEnv.DB.prepare('DELETE FROM match_participants').run();
    await testEnv.DB.prepare('DELETE FROM matches').run();
  });

  it('creates a 2v2 online match with 2 registered players, all in team a', async () => {
    const id = await createMatch(testEnv.DB, {
      modality: '2v2',
      scoreTeamA: 3,
      scoreTeamB: 1,
      playedAt: '2026-01-20T10:00:00Z',
      createdBy: user1,
      vsOnline: true,
      participants: [
        { userId: user1, team: 'a' },
        { userId: user2, team: 'a' },
      ],
    });
    expect(id).toBeGreaterThan(0);

    const detail = await getMatch(testEnv.DB, id);
    expect(detail?.vsOnline).toBe(true);
    expect(detail?.teamA.map((p) => p.userId)).toEqual([user1, user2]);
    expect(detail?.teamB).toEqual([]);
  });

  it('creates a 2v3 online match with 2 registered players', async () => {
    const id = await createMatch(testEnv.DB, {
      modality: '2v3',
      scoreTeamA: 2,
      scoreTeamB: 0,
      playedAt: '2026-01-21T10:00:00Z',
      createdBy: user1,
      vsOnline: true,
      participants: [
        { userId: user1, team: 'a' },
        { userId: user2, team: 'a' },
      ],
    });
    const detail = await getMatch(testEnv.DB, id);
    expect(detail?.vsOnline).toBe(true);
    expect(detail?.modality).toBe('2v3');
    expect(detail?.teamA).toHaveLength(2);
    expect(detail?.teamB).toEqual([]);
  });

  it('creates a 2v3 online match with 3 registered players', async () => {
    const id = await createMatch(testEnv.DB, {
      modality: '2v3',
      scoreTeamA: 4,
      scoreTeamB: 2,
      playedAt: '2026-01-22T10:00:00Z',
      createdBy: user1,
      vsOnline: true,
      participants: [
        { userId: user1, team: 'a' },
        { userId: user2, team: 'a' },
        { userId: user3, team: 'a' },
      ],
    });
    const detail = await getMatch(testEnv.DB, id);
    expect(detail?.vsOnline).toBe(true);
    expect(detail?.teamA).toHaveLength(3);
    expect(detail?.teamB).toEqual([]);
  });

  it('creates a 3v3 online match with 3 registered players', async () => {
    const id = await createMatch(testEnv.DB, {
      modality: '3v3',
      scoreTeamA: 5,
      scoreTeamB: 4,
      playedAt: '2026-01-23T10:00:00Z',
      createdBy: user1,
      vsOnline: true,
      participants: [
        { userId: user1, team: 'a' },
        { userId: user2, team: 'a' },
        { userId: user3, team: 'a' },
      ],
    });
    const detail = await getMatch(testEnv.DB, id);
    expect(detail?.vsOnline).toBe(true);
    expect(detail?.modality).toBe('3v3');
    expect(detail?.teamA).toHaveLength(3);
    expect(detail?.teamB).toEqual([]);
  });

  it('round-trips vsOnline through getMatch and listMatches (false by default)', async () => {
    const onlineId = await createMatch(testEnv.DB, {
      modality: '2v2',
      scoreTeamA: 1,
      scoreTeamB: 0,
      playedAt: '2026-01-24T10:00:00Z',
      createdBy: user1,
      vsOnline: true,
      participants: [
        { userId: user1, team: 'a' },
        { userId: user2, team: 'a' },
      ],
    });
    const registeredId = await createMatch(testEnv.DB, {
      modality: '2v2',
      scoreTeamA: 2,
      scoreTeamB: 0,
      playedAt: '2026-01-24T11:00:00Z',
      createdBy: user1,
      participants: [
        { userId: user1, team: 'a' },
        { userId: user2, team: 'a' },
        { userId: user3, team: 'b' },
        { userId: user4, team: 'b' },
      ],
    });

    expect((await getMatch(testEnv.DB, onlineId))?.vsOnline).toBe(true);
    expect((await getMatch(testEnv.DB, registeredId))?.vsOnline).toBe(false);

    const listed = await listMatches(testEnv.DB);
    expect(listed.find((match) => match.id === onlineId)?.vsOnline).toBe(true);
    expect(listed.find((match) => match.id === registeredId)?.vsOnline).toBe(
      false,
    );
  });

  it('rejects a 1v1 match against online rivals and leaves no orphan', async () => {
    const before = await countMatches();
    await expect(
      createMatch(testEnv.DB, {
        modality: '1v1',
        scoreTeamA: 2,
        scoreTeamB: 1,
        playedAt: '2026-01-25T10:00:00Z',
        createdBy: user1,
        vsOnline: true,
        participants: [{ userId: user1, team: 'a' }],
      }),
    ).rejects.toThrow(ValidationError);
    await expect(
      createMatch(testEnv.DB, {
        modality: '1v1',
        scoreTeamA: 2,
        scoreTeamB: 1,
        playedAt: '2026-01-25T10:00:00Z',
        createdBy: user1,
        vsOnline: true,
        participants: [{ userId: user1, team: 'a' }],
      }),
    ).rejects.toThrow(/online rivals are not supported/i);
    expect(await countMatches()).toBe(before);
  });

  it('rejects online matches with participants in team b', async () => {
    const before = await countMatches();
    await expect(
      createMatch(testEnv.DB, {
        modality: '2v2',
        scoreTeamA: 1,
        scoreTeamB: 0,
        playedAt: '2026-01-26T10:00:00Z',
        createdBy: user1,
        vsOnline: true,
        participants: [
          { userId: user1, team: 'a' },
          { userId: user2, team: 'a' },
          { userId: user3, team: 'b' },
        ],
      }),
    ).rejects.toThrow(ValidationError);
    await expect(
      createMatch(testEnv.DB, {
        modality: '2v2',
        scoreTeamA: 1,
        scoreTeamB: 0,
        playedAt: '2026-01-26T10:00:00Z',
        createdBy: user1,
        vsOnline: true,
        participants: [
          { userId: user1, team: 'a' },
          { userId: user2, team: 'a' },
          { userId: user3, team: 'b' },
        ],
      }),
    ).rejects.toThrow(/only accept participants in team a/i);
    expect(await countMatches()).toBe(before);
  });

  it('rejects online matches with a wrong team a size', async () => {
    const before = await countMatches();
    // 2v2 online with 3 registered players.
    await expect(
      createMatch(testEnv.DB, {
        modality: '2v2',
        scoreTeamA: 1,
        scoreTeamB: 0,
        playedAt: '2026-01-27T10:00:00Z',
        createdBy: user1,
        vsOnline: true,
        participants: [
          { userId: user1, team: 'a' },
          { userId: user2, team: 'a' },
          { userId: user3, team: 'a' },
        ],
      }),
    ).rejects.toThrow(/composition.*online rivals/i);
    // 3v3 online with 2 registered players.
    await expect(
      createMatch(testEnv.DB, {
        modality: '3v3',
        scoreTeamA: 1,
        scoreTeamB: 0,
        playedAt: '2026-01-27T11:00:00Z',
        createdBy: user1,
        vsOnline: true,
        participants: [
          { userId: user1, team: 'a' },
          { userId: user2, team: 'a' },
        ],
      }),
    ).rejects.toThrow(/composition.*online rivals/i);
    expect(await countMatches()).toBe(before);
  });
});

describe('participant scores', () => {
  // The listMatches assertions below order by played_at across the whole
  // table, so this describe must not leave match rows behind.
  afterAll(async () => {
    await testEnv.DB.prepare('DELETE FROM match_participants').run();
    await testEnv.DB.prepare('DELETE FROM matches').run();
  });

  it('stores per-player scores and returns them via getMatch and listMatches', async () => {
    const id = await createMatch(testEnv.DB, {
      modality: '2v2',
      scoreTeamA: 2,
      scoreTeamB: 2,
      penaltiesTeamA: 5,
      penaltiesTeamB: 4,
      playedAt: '2026-04-01T10:00:00Z',
      createdBy: user1,
      participants: [
        { userId: user1, team: 'a', score: 1850 },
        { userId: user2, team: 'a', score: 940 },
        { userId: user3, team: 'b', score: 2000 },
        { userId: user4, team: 'b', score: 800 },
      ],
    });

    const detail = await getMatch(testEnv.DB, id);
    expect(detail?.teamA).toEqual([
      {
        userId: user1,
        displayName: 'Player One',
        email: 'p1@kickabouts.test',
        team: 'a',
        score: 1850,
      },
      {
        userId: user2,
        displayName: 'Player Two',
        email: 'p2@kickabouts.test',
        team: 'a',
        score: 940,
      },
    ]);
    expect(detail?.teamB).toEqual([
      {
        userId: user3,
        displayName: 'Player Three',
        email: 'p3@kickabouts.test',
        team: 'b',
        score: 2000,
      },
      {
        userId: user4,
        displayName: 'Player Four',
        email: 'p4@kickabouts.test',
        team: 'b',
        score: 800,
      },
    ]);

    const listed = (await listMatches(testEnv.DB)).find(
      (match) => match.id === id,
    );
    const listedScores = [
      ...(listed?.teamA ?? []),
      ...(listed?.teamB ?? []),
    ].map((participant) => [participant.userId, participant.score]);
    expect(listedScores).toEqual([
      [user1, 1850],
      [user2, 940],
      [user3, 2000],
      [user4, 800],
    ]);
  });

  it('leaves scores as null when omitted or explicitly null', async () => {
    const id = await createMatch(testEnv.DB, {
      modality: '1v1',
      scoreTeamA: 1,
      scoreTeamB: 0,
      playedAt: '2026-04-02T10:00:00Z',
      createdBy: user1,
      participants: [
        { userId: user1, team: 'a' },
        { userId: user2, team: 'b', score: null },
      ],
    });

    const detail = await getMatch(testEnv.DB, id);
    expect(detail?.teamA[0]?.score).toBeNull();
    expect(detail?.teamB[0]?.score).toBeNull();

    const listed = (await listMatches(testEnv.DB)).find(
      (match) => match.id === id,
    );
    expect(listed?.teamA[0]?.score).toBeNull();
    expect(listed?.teamB[0]?.score).toBeNull();
  });

  it('rejects a negative participant score', async () => {
    await expect(
      createMatch(testEnv.DB, {
        modality: '1v1',
        scoreTeamA: 1,
        scoreTeamB: 0,
        playedAt: '2026-04-03T10:00:00Z',
        createdBy: user1,
        participants: [
          { userId: user1, team: 'a', score: -1 },
          { userId: user2, team: 'b' },
        ],
      }),
    ).rejects.toThrow(ValidationError);
    await expect(
      createMatch(testEnv.DB, {
        modality: '1v1',
        scoreTeamA: 1,
        scoreTeamB: 0,
        playedAt: '2026-04-03T10:00:00Z',
        createdBy: user1,
        participants: [
          { userId: user1, team: 'a', score: -1 },
          { userId: user2, team: 'b' },
        ],
      }),
    ).rejects.toThrow(/participant score/i);
  });

  it('rejects a non-integer participant score', async () => {
    await expect(
      createMatch(testEnv.DB, {
        modality: '1v1',
        scoreTeamA: 1,
        scoreTeamB: 0,
        playedAt: '2026-04-04T10:00:00Z',
        createdBy: user1,
        participants: [
          { userId: user1, team: 'a', score: 1850.5 },
          { userId: user2, team: 'b' },
        ],
      }),
    ).rejects.toThrow(ValidationError);
    await expect(
      createMatch(testEnv.DB, {
        modality: '1v1',
        scoreTeamA: 1,
        scoreTeamB: 0,
        playedAt: '2026-04-04T10:00:00Z',
        createdBy: user1,
        participants: [
          { userId: user1, team: 'a', score: 1850.5 },
          { userId: user2, team: 'b' },
        ],
      }),
    ).rejects.toThrow(/participant score/i);
  });
});

describe('getMatch', () => {
  it('returns null for a nonexistent match', async () => {
    expect(await getMatch(testEnv.DB, 999999)).toBeNull();
  });

  it('returns full detail with participants grouped by team', async () => {
    const id = await createMatch(testEnv.DB, {
      modality: '2v2',
      scoreTeamA: 2,
      scoreTeamB: 3,
      playedAt: '2026-01-12T10:00:00Z',
      createdBy: user1,
      participants: [
        { userId: user4, team: 'a' },
        { userId: user2, team: 'a' },
        { userId: user3, team: 'b' },
        { userId: user1, team: 'b' },
      ],
    });

    const detail = await getMatch(testEnv.DB, id);
    expect(detail).toMatchObject({
      id,
      modality: '2v2',
      scoreTeamA: 2,
      scoreTeamB: 3,
      penaltiesTeamA: null,
      penaltiesTeamB: null,
      playedAt: '2026-01-12T10:00:00Z',
      createdBy: user1,
    });
    expect(detail?.teamA).toEqual([
      {
        userId: user2,
        displayName: 'Player Two',
        email: 'p2@kickabouts.test',
        team: 'a',
        score: null,
      },
      {
        userId: user4,
        displayName: 'Player Four',
        email: 'p4@kickabouts.test',
        team: 'a',
        score: null,
      },
    ]);
    expect(detail?.teamB).toEqual([
      {
        userId: user1,
        displayName: 'Player One',
        email: 'p1@kickabouts.test',
        team: 'b',
        score: null,
      },
      {
        userId: user3,
        displayName: 'Player Three',
        email: 'p3@kickabouts.test',
        team: 'b',
        score: null,
      },
    ]);
  });
});

describe('listMatches', () => {
  it('lists newest first (played_at DESC, id DESC) and honors the limit', async () => {
    const oldestId = await createMatch(testEnv.DB, {
      modality: '1v1',
      scoreTeamA: 1,
      scoreTeamB: 0,
      playedAt: '2026-02-01T10:00:00Z',
      createdBy: user1,
      participants: [
        { userId: user1, team: 'a' },
        { userId: user2, team: 'b' },
      ],
    });
    const middleId = await createMatch(testEnv.DB, {
      modality: '2v2',
      scoreTeamA: 1,
      scoreTeamB: 0,
      playedAt: '2026-02-02T10:00:00Z',
      createdBy: user1,
      participants: [
        { userId: user1, team: 'a' },
        { userId: user2, team: 'a' },
        { userId: user3, team: 'b' },
        { userId: user4, team: 'b' },
      ],
    });
    // Same played_at as the previous one: the tie must break by id DESC.
    const newestId = await createMatch(testEnv.DB, {
      modality: '2v2',
      scoreTeamA: 0,
      scoreTeamB: 1,
      playedAt: '2026-02-02T10:00:00Z',
      createdBy: user3,
      participants: [
        { userId: user3, team: 'a' },
        { userId: user4, team: 'a' },
        { userId: user1, team: 'b' },
        { userId: user2, team: 'b' },
      ],
    });

    const all = await listMatches(testEnv.DB);
    const positionOf = (id: number) =>
      all.findIndex((match) => match.id === id);
    expect(positionOf(newestId)).toBeLessThan(positionOf(middleId));
    expect(positionOf(middleId)).toBeLessThan(positionOf(oldestId));

    const limited = await listMatches(testEnv.DB, 1);
    expect(limited).toHaveLength(1);
    expect(limited[0]?.id).toBe(newestId);
    expect(limited[0]?.teamA.map((p) => p.userId)).toEqual([user3, user4]);
    expect(limited[0]?.teamB.map((p) => p.userId)).toEqual([user1, user2]);
  });
});
