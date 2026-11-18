export type Modality = '1v1' | '2v2' | '2v3' | '3v3';
export type MatchTeam = 'a' | 'b';

export interface MatchParticipantInput {
  userId: number;
  team: MatchTeam;
  /** Optional per-player performance score (eFootball, typically 800-2000). */
  score?: number | null;
}

export class ValidationError extends Error {}

export interface CreateMatchArgs {
  modality: Modality;
  scoreTeamA: number;
  scoreTeamB: number;
  penaltiesTeamA?: number | null;
  penaltiesTeamB?: number | null;
  playedAt: string;
  createdBy: number;
  participants: MatchParticipantInput[];
  /** True when team B is anonymous online rivals (no user rows). */
  vsOnline?: boolean;
}

export interface ParticipantUser {
  userId: number;
  displayName: string;
  email: string;
  team: MatchTeam;
  score: number | null;
}

export interface MatchDetail {
  id: number;
  modality: Modality;
  scoreTeamA: number;
  scoreTeamB: number;
  penaltiesTeamA: number | null;
  penaltiesTeamB: number | null;
  playedAt: string;
  createdBy: number;
  teamA: ParticipantUser[];
  teamB: ParticipantUser[];
  /** True when team B is anonymous online rivals (no user rows). */
  vsOnline: boolean;
}

interface MatchRow {
  id: number;
  modality: Modality;
  score_team_a: number;
  score_team_b: number;
  penalties_team_a: number | null;
  penalties_team_b: number | null;
  played_at: string;
  created_by: number;
  vs_online: number;
}

interface ParticipantRow {
  matchId: number;
  userId: number;
  displayName: string;
  email: string;
  team: string;
  score: number | null;
}

/** Whether the team sizes match the modality (2v3 accepts both orientations). */
function compositionMatches(
  modality: Modality,
  countA: number,
  countB: number,
): boolean {
  switch (modality) {
    case '1v1':
      return countA === 1 && countB === 1;
    case '2v2':
      return countA === 2 && countB === 2;
    case '2v3':
      return (countA === 2 && countB === 3) || (countA === 3 && countB === 2);
    case '3v3':
      return countA === 3 && countB === 3;
  }
}

/**
 * Whether the registered-player count is valid against anonymous online
 * rivals (all participants go in team a; 1v1 has no online variant).
 */
function onlineCompositionMatches(modality: Modality, countA: number): boolean {
  switch (modality) {
    case '1v1':
      return false;
    case '2v2':
      return countA === 2;
    case '2v3':
      return countA === 2 || countA === 3;
    case '3v3':
      return countA === 3;
  }
}

/** Whether value is an integer >= 0. */
function isNonNegativeInteger(value: number): boolean {
  return Number.isInteger(value) && value >= 0;
}

/**
 * Creates a match and its participants, returning the new match id.
 * Throws ValidationError with a clear message when any rule is violated.
 */
export async function createMatch(
  db: D1Database,
  args: CreateMatchArgs,
): Promise<number> {
  const countA = args.participants.filter((p) => p.team === 'a').length;
  const countB = args.participants.length - countA;
  const vsOnline = args.vsOnline ?? false;

  const seen = new Set<number>();
  for (const participant of args.participants) {
    if (seen.has(participant.userId)) {
      throw new ValidationError(
        `Duplicate participant: user ${participant.userId} appears more than once.`,
      );
    }
    seen.add(participant.userId);
  }

  if (vsOnline && args.modality === '1v1') {
    throw new ValidationError(
      'Online rivals are not supported in modality 1v1.',
    );
  }

  if (vsOnline && countB > 0) {
    throw new ValidationError(
      'Matches against online rivals only accept participants in team a.',
    );
  }

  if (vsOnline) {
    if (!onlineCompositionMatches(args.modality, countA)) {
      throw new ValidationError(
        `Invalid composition for modality ${args.modality} against online rivals: got ${countA} player(s) in team a.`,
      );
    }
  } else if (!compositionMatches(args.modality, countA, countB)) {
    throw new ValidationError(
      `Invalid composition for modality ${args.modality}: got ${countA} player(s) in team a and ${countB} player(s) in team b.`,
    );
  }

  for (const [team, score] of [
    ['a', args.scoreTeamA],
    ['b', args.scoreTeamB],
  ] as const) {
    if (!isNonNegativeInteger(score)) {
      throw new ValidationError(
        `Score for team ${team} must be a non-negative integer.`,
      );
    }
  }

  for (const participant of args.participants) {
    const participantScore = participant.score;
    if (
      participantScore !== undefined &&
      participantScore !== null &&
      !isNonNegativeInteger(participantScore)
    ) {
      throw new ValidationError(
        `Participant score for user ${participant.userId} must be a non-negative integer.`,
      );
    }
  }

  const isDraw = args.scoreTeamA === args.scoreTeamB;
  const penaltiesA = args.penaltiesTeamA ?? null;
  const penaltiesB = args.penaltiesTeamB ?? null;

  if (isDraw) {
    if (penaltiesA === null || penaltiesB === null) {
      throw new ValidationError(
        'A draw requires penalty scores for both teams.',
      );
    }
    if (
      !isNonNegativeInteger(penaltiesA) ||
      !isNonNegativeInteger(penaltiesB)
    ) {
      throw new ValidationError(
        'Penalty scores must be non-negative integers.',
      );
    }
    if (penaltiesA === penaltiesB) {
      throw new ValidationError('Penalty scores must differ to decide a draw.');
    }
  } else if (penaltiesA !== null || penaltiesB !== null) {
    throw new ValidationError(
      'Penalty scores are only allowed when the match is a draw.',
    );
  }

  let matchId: number | undefined;
  try {
    const result = await db
      .prepare(
        'INSERT INTO matches (modality, score_team_a, score_team_b, penalties_team_a, penalties_team_b, played_at, created_by, vs_online) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)',
      )
      .bind(
        args.modality,
        args.scoreTeamA,
        args.scoreTeamB,
        penaltiesA,
        penaltiesB,
        args.playedAt,
        args.createdBy,
        vsOnline ? 1 : 0,
      )
      .run();
    matchId = result.meta.last_row_id;

    const insertParticipant = db.prepare(
      'INSERT INTO match_participants (match_id, user_id, team, score) VALUES (?1, ?2, ?3, ?4)',
    );
    await db.batch(
      args.participants.map((p) =>
        insertParticipant.bind(matchId, p.userId, p.team, p.score ?? null),
      ),
    );
  } catch (error) {
    // The match row must not survive a failed batch of participants.
    if (matchId !== undefined) {
      await db.prepare('DELETE FROM matches WHERE id = ?1').bind(matchId).run();
    }
    if (
      error instanceof Error &&
      error.message.includes('FOREIGN KEY constraint failed')
    ) {
      throw new ValidationError(
        'FOREIGN KEY constraint failed: some of the participants (or the creator) do not exist.',
      );
    }
    if (
      error instanceof Error &&
      error.message.includes('CHECK constraint failed')
    ) {
      throw new ValidationError(
        'CHECK constraint failed: one of the provided values is not allowed.',
      );
    }
    throw error;
  }

  return matchId;
}

/** Loads one match with its participants grouped by team, or null if missing. */
export async function getMatch(
  db: D1Database,
  id: number,
): Promise<MatchDetail | null> {
  const row = await db
    .prepare(
      'SELECT id, modality, score_team_a, score_team_b, penalties_team_a, penalties_team_b, played_at, created_by, vs_online FROM matches WHERE id = ?1',
    )
    .bind(id)
    .first<MatchRow>();
  if (row === null) {
    return null;
  }

  const { results } = await db
    .prepare(
      'SELECT mp.user_id AS userId, u.display_name AS displayName, u.email AS email, mp.team AS team, mp.score AS score FROM match_participants mp JOIN users u ON u.id = mp.user_id WHERE mp.match_id = ?1 ORDER BY mp.user_id',
    )
    .bind(id)
    .all<ParticipantRow>();

  const teamA: ParticipantUser[] = [];
  const teamB: ParticipantUser[] = [];
  for (const participant of results) {
    const user: ParticipantUser = {
      userId: participant.userId,
      displayName: participant.displayName,
      email: participant.email,
      team: participant.team as MatchTeam,
      score: participant.score,
    };
    if (participant.team === 'a') {
      teamA.push(user);
    } else {
      teamB.push(user);
    }
  }

  return {
    id: row.id,
    modality: row.modality,
    scoreTeamA: row.score_team_a,
    scoreTeamB: row.score_team_b,
    penaltiesTeamA: row.penalties_team_a,
    penaltiesTeamB: row.penalties_team_b,
    playedAt: row.played_at,
    createdBy: row.created_by,
    teamA,
    teamB,
    vsOnline: row.vs_online === 1,
  };
}

/** Lists matches, newest first (played_at DESC, id DESC), optionally limited. */
export async function listMatches(
  db: D1Database,
  limit?: number,
): Promise<MatchDetail[]> {
  const query =
    'SELECT id, modality, score_team_a, score_team_b, penalties_team_a, penalties_team_b, played_at, created_by, vs_online FROM matches ORDER BY played_at DESC, id DESC';
  const { results: rows } =
    limit === undefined
      ? await db.prepare(query).all<MatchRow>()
      : await db.prepare(`${query} LIMIT ?1`).bind(limit).all<MatchRow>();
  if (rows.length === 0) {
    return [];
  }

  const placeholders = rows.map(() => '?').join(', ');
  const { results: participants } = await db
    .prepare(
      `SELECT mp.match_id AS matchId, mp.user_id AS userId, u.display_name AS displayName, u.email AS email, mp.team AS team, mp.score AS score FROM match_participants mp JOIN users u ON u.id = mp.user_id WHERE mp.match_id IN (${placeholders}) ORDER BY mp.user_id`,
    )
    .bind(...rows.map((row) => row.id))
    .all<ParticipantRow>();

  const participantsByMatch = new Map<number, ParticipantUser[]>();
  for (const participant of participants) {
    const list = participantsByMatch.get(participant.matchId) ?? [];
    list.push({
      userId: participant.userId,
      displayName: participant.displayName,
      email: participant.email,
      team: participant.team as MatchTeam,
      score: participant.score,
    });
    participantsByMatch.set(participant.matchId, list);
  }

  return rows.map((row) => {
    const participants = participantsByMatch.get(row.id) ?? [];
    return {
      id: row.id,
      modality: row.modality,
      scoreTeamA: row.score_team_a,
      scoreTeamB: row.score_team_b,
      penaltiesTeamA: row.penalties_team_a,
      penaltiesTeamB: row.penalties_team_b,
      playedAt: row.played_at,
      createdBy: row.created_by,
      teamA: participants.filter((p) => p.team === 'a'),
      teamB: participants.filter((p) => p.team === 'b'),
      vsOnline: row.vs_online === 1,
    };
  });
}
