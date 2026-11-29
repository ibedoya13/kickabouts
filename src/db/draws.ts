export type DrawModality = '2v2' | '2v3' | '3v3';
export type DrawTeam = 'a' | 'b';

export class ValidationError extends Error {}

export interface DrawTeamInput {
  userId: number;
  team: DrawTeam;
}

export interface CreateDrawArgs {
  modality: DrawModality;
  /** Sorted ids of the selected group: '1,2,3,4'. */
  playersSignature: string;
  /** Canonical distribution signature: '1,2|3,4'. */
  distributionSignature: string;
  createdBy: number;
  teams: DrawTeamInput[];
}

export interface DrawParticipant {
  userId: number;
  /** Game username of the participant. */
  username: string;
  team: DrawTeam;
}

export interface DrawDetail {
  id: number;
  modality: DrawModality;
  playersSignature: string;
  distributionSignature: string;
  createdBy: number;
  createdAt: string;
  teams: DrawParticipant[];
}

interface DrawRow {
  id: number;
  modality: DrawModality;
  players_signature: string;
  distribution_signature: string;
  created_by: number;
  created_at: string;
}

interface ParticipantRow {
  userId: number;
  username: string;
  team: string;
}

interface ParticipantWithDrawRow extends ParticipantRow {
  drawId: number;
}

interface DistributionSignatureRow {
  distribution_signature: string;
}

/**
 * Creates a draw and its teams, returning the new draw id.
 * Throws ValidationError when a foreign key constraint is violated.
 */
export async function createDraw(
  db: D1Database,
  args: CreateDrawArgs,
): Promise<number> {
  let drawId: number | undefined;
  try {
    const result = await db
      .prepare(
        'INSERT INTO draws (modality, players_signature, distribution_signature, created_by) VALUES (?1, ?2, ?3, ?4)',
      )
      .bind(
        args.modality,
        args.playersSignature,
        args.distributionSignature,
        args.createdBy,
      )
      .run();
    drawId = result.meta.last_row_id;

    const insertTeam = db.prepare(
      'INSERT INTO draw_teams (draw_id, user_id, team) VALUES (?1, ?2, ?3)',
    );
    await db.batch(
      args.teams.map((team) => insertTeam.bind(drawId, team.userId, team.team)),
    );
  } catch (error) {
    // The draw row must not survive a failed batch of teams.
    if (drawId !== undefined) {
      await db
        .prepare('DELETE FROM draw_teams WHERE draw_id = ?1')
        .bind(drawId)
        .run();
      await db.prepare('DELETE FROM draws WHERE id = ?1').bind(drawId).run();
    }
    if (
      error instanceof Error &&
      error.message.includes('FOREIGN KEY constraint failed')
    ) {
      throw new ValidationError(
        'FOREIGN KEY constraint failed: some of the participants (or the creator) do not exist.',
      );
    }
    throw error;
  }

  return drawId;
}

/**
 * Distribution signature of the most recent draw for the given group and
 * modality (anti-repetition only against the previous draw); null if none.
 */
export async function getLatestDrawSignature(
  db: D1Database,
  playersSignature: string,
  modality: DrawModality,
): Promise<string | null> {
  const row = await db
    .prepare(
      'SELECT distribution_signature FROM draws WHERE players_signature = ?1 AND modality = ?2 ORDER BY id DESC LIMIT 1',
    )
    .bind(playersSignature, modality)
    .first<DistributionSignatureRow>();
  return row?.distribution_signature ?? null;
}

/** Loads one draw with its participants joined to users, or null if missing. */
export async function getDraw(
  db: D1Database,
  id: number,
): Promise<DrawDetail | null> {
  const row = await db
    .prepare(
      'SELECT id, modality, players_signature, distribution_signature, created_by, created_at FROM draws WHERE id = ?1',
    )
    .bind(id)
    .first<DrawRow>();
  if (row === null) {
    return null;
  }

  const { results } = await db
    .prepare(
      'SELECT dt.user_id AS userId, u.username AS username, dt.team AS team FROM draw_teams dt JOIN users u ON u.id = dt.user_id WHERE dt.draw_id = ?1 ORDER BY dt.user_id',
    )
    .bind(id)
    .all<ParticipantRow>();

  const teams: DrawParticipant[] = results.map((participant) => ({
    userId: participant.userId,
    username: participant.username,
    team: participant.team as DrawTeam,
  }));

  return {
    id: row.id,
    modality: row.modality,
    playersSignature: row.players_signature,
    distributionSignature: row.distribution_signature,
    createdBy: row.created_by,
    createdAt: row.created_at,
    teams,
  };
}

/** Lists draws, newest first (id DESC), optionally limited. */
export async function listDraws(
  db: D1Database,
  limit?: number,
): Promise<DrawDetail[]> {
  const query =
    'SELECT id, modality, players_signature, distribution_signature, created_by, created_at FROM draws ORDER BY id DESC';
  const { results: rows } =
    limit === undefined
      ? await db.prepare(query).all<DrawRow>()
      : await db.prepare(`${query} LIMIT ?1`).bind(limit).all<DrawRow>();
  if (rows.length === 0) {
    return [];
  }

  const placeholders = rows.map(() => '?').join(', ');
  const { results: participants } = await db
    .prepare(
      `SELECT dt.draw_id AS drawId, dt.user_id AS userId, u.username AS username, dt.team AS team FROM draw_teams dt JOIN users u ON u.id = dt.user_id WHERE dt.draw_id IN (${placeholders}) ORDER BY dt.user_id`,
    )
    .bind(...rows.map((row) => row.id))
    .all<ParticipantWithDrawRow>();

  const participantsByDraw = new Map<number, DrawParticipant[]>();
  for (const participant of participants) {
    const list = participantsByDraw.get(participant.drawId) ?? [];
    list.push({
      userId: participant.userId,
      username: participant.username,
      team: participant.team as DrawTeam,
    });
    participantsByDraw.set(participant.drawId, list);
  }

  return rows.map((row) => ({
    id: row.id,
    modality: row.modality,
    playersSignature: row.players_signature,
    distributionSignature: row.distribution_signature,
    createdBy: row.created_by,
    createdAt: row.created_at,
    teams: participantsByDraw.get(row.id) ?? [],
  }));
}
