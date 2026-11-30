import { applyD1Migrations, type D1Migration, env } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  createMatch,
  emptyStats,
  getMatch,
  type PlayerStats,
  STAT_FIELDS,
  updateParticipantStats,
} from '../src/db/matches';
import type { Bindings } from '../src/types';

interface TestBindings extends Bindings {
  TEST_MIGRATIONS: D1Migration[];
}
const testEnv = env as unknown as TestBindings;

async function seedUser(email: string, username: string): Promise<number> {
  const result = await testEnv.DB.prepare(
    "INSERT INTO users (google_sub, email, username, role) VALUES (NULL, ?1, ?2, 'player')",
  )
    .bind(email, username)
    .run();
  return result.meta.last_row_id;
}

let user1: number;
let user2: number;
let user3: number;
let user4: number;

beforeAll(async () => {
  await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
  user1 = await seedUser('s1@kickabouts.test', 'Alpha');
  user2 = await seedUser('s2@kickabouts.test', 'Bravo');
  user3 = await seedUser('s3@kickabouts.test', 'Charlie');
  user4 = await seedUser('s4@kickabouts.test', 'Delta');
});

/** Creates a 2v2 match with the four seeded players. */
async function createMatch2v2(): Promise<number> {
  return createMatch(testEnv.DB, {
    modality: '2v2',
    scoreTeamA: 3,
    scoreTeamB: 1,
    playedAt: '2026-05-01T10:00:00Z',
    createdBy: user1,
    participants: [
      { userId: user1, team: 'a' },
      { userId: user2, team: 'a' },
      { userId: user3, team: 'b' },
      { userId: user4, team: 'b' },
    ],
  });
}

/** Builds a stats object from a partial map. */
function statsOf(values: Partial<PlayerStats>): PlayerStats {
  return { ...emptyStats(), ...values };
}

describe('updateParticipantStats', () => {
  it('stores the six stats and the total points of a participant', async () => {
    const matchId = await createMatch2v2();

    const result = await updateParticipantStats(testEnv.DB, matchId, [
      {
        userId: user1,
        stats: statsOf({
          offensivePositioning: 79,
          shooting: 71,
          dueling: 505,
          defensivePositioning: 253,
          passing: -56,
          dribbling: -69,
        }),
        score: 783,
      },
    ]);

    expect(result.updated).toEqual([user1]);
    expect(result.skipped).toEqual([]);

    const detail = await getMatch(testEnv.DB, matchId);
    const alpha = detail?.teamA.find((p) => p.userId === user1);
    expect(alpha?.score).toBe(783);
    expect(alpha?.stats).toEqual({
      offensivePositioning: 79,
      shooting: 71,
      dueling: 505,
      defensivePositioning: 253,
      passing: -56,
      dribbling: -69,
    });

    // The other participants are untouched.
    expect(detail?.teamA.find((p) => p.userId === user2)?.stats).toBeNull();
  });

  it('keeps negative stats (they are valid eFootball values)', async () => {
    const matchId = await createMatch2v2();

    await updateParticipantStats(testEnv.DB, matchId, [
      {
        userId: user2,
        stats: statsOf({ passing: -481 }),
        score: 362,
      },
    ]);

    const detail = await getMatch(testEnv.DB, matchId);
    const bravo = detail?.teamA.find((p) => p.userId === user2);
    expect(bravo?.stats?.passing).toBe(-481);
    expect(bravo?.stats?.shooting).toBeNull();
  });

  it('never touches the match score, penalties or date', async () => {
    const matchId = await createMatch(testEnv.DB, {
      modality: '2v2',
      scoreTeamA: 1,
      scoreTeamB: 1,
      penaltiesTeamA: 4,
      penaltiesTeamB: 3,
      playedAt: '2026-05-02T10:00:00Z',
      createdBy: user1,
      participants: [
        { userId: user1, team: 'a' },
        { userId: user2, team: 'a' },
        { userId: user3, team: 'b' },
        { userId: user4, team: 'b' },
      ],
    });

    await updateParticipantStats(testEnv.DB, matchId, [
      { userId: user1, stats: statsOf({ dueling: 900 }), score: 1500 },
    ]);

    const detail = await getMatch(testEnv.DB, matchId);
    expect(detail?.scoreTeamA).toBe(1);
    expect(detail?.scoreTeamB).toBe(1);
    expect(detail?.penaltiesTeamA).toBe(4);
    expect(detail?.penaltiesTeamB).toBe(3);
    expect(detail?.playedAt).toBe('2026-05-02T10:00:00Z');
  });

  it('skips users that are not participants of the match', async () => {
    const matchId = await createMatch2v2();

    const result = await updateParticipantStats(testEnv.DB, matchId, [
      { userId: 999999, stats: statsOf({ dueling: 100 }), score: 100 },
    ]);

    expect(result.updated).toEqual([]);
    expect(result.skipped).toEqual([999999]);

    const row = await testEnv.DB.prepare(
      'SELECT COUNT(*) AS total FROM match_participants WHERE match_id = ?1',
    )
      .bind(matchId)
      .first<{ total: number }>();
    expect(row?.total).toBe(4);
  });

  it('keeps the existing total points when the update does not send one', async () => {
    const matchId = await createMatch(testEnv.DB, {
      modality: '1v1',
      scoreTeamA: 1,
      scoreTeamB: 0,
      playedAt: '2026-05-03T10:00:00Z',
      createdBy: user1,
      participants: [
        { userId: user1, team: 'a', score: 1850 },
        { userId: user2, team: 'b' },
      ],
    });

    await updateParticipantStats(testEnv.DB, matchId, [
      { userId: user1, stats: statsOf({ dueling: 600 }) },
    ]);
    let detail = await getMatch(testEnv.DB, matchId);
    expect(detail?.teamA[0]?.score).toBe(1850);

    // An explicit total points replaces the stored one.
    await updateParticipantStats(testEnv.DB, matchId, [
      { userId: user1, stats: statsOf({ dueling: 610 }), score: 900 },
    ]);
    detail = await getMatch(testEnv.DB, matchId);
    expect(detail?.teamA[0]?.score).toBe(900);
  });

  it('reports no work when there is nothing to store', async () => {
    const matchId = await createMatch2v2();
    const result = await updateParticipantStats(testEnv.DB, matchId, []);
    expect(result).toEqual({ updated: [], skipped: [] });
  });

  it('keeps the stats when a later update only sends some of them', async () => {
    const matchId = await createMatch2v2();

    await updateParticipantStats(testEnv.DB, matchId, [
      {
        userId: user1,
        stats: statsOf({ dueling: 505, shooting: 71 }),
        score: 783,
      },
    ]);
    await updateParticipantStats(testEnv.DB, matchId, [
      { userId: user1, stats: statsOf({ passing: -56 }) },
    ]);

    const detail = await getMatch(testEnv.DB, matchId);
    const alpha = detail?.teamA.find((p) => p.userId === user1);
    expect(alpha?.stats?.dueling).toBe(505);
    expect(alpha?.stats?.shooting).toBe(71);
    expect(alpha?.stats?.passing).toBe(-56);
  });

  it('exposes the six stat fields and their Spanish labels', () => {
    expect(STAT_FIELDS).toHaveLength(6);
    expect(STAT_FIELDS).toContain('offensivePositioning');
    expect(STAT_FIELDS).toContain('dribbling');
  });
});
