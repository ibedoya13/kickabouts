export class ValidationError extends Error {}

export interface UserRow {
  id: number;
  googleSub: string | null;
  email: string;
  displayName: string;
  role: 'admin' | 'player';
  /** False when the user was deactivated instead of deleted. */
  active: boolean;
  createdAt?: string;
}

/**
 * Minimal user data for the player pickers (match and draw forms).
 *
 * It deliberately omits the email: those lists are visible to every
 * authenticated user, so the address stays in the admin view only.
 */
export interface PlayerOption {
  id: number;
  displayName: string;
}

/** Raw snake_case shape returned by D1 for the users table. */
interface UserDbRow {
  id: number;
  google_sub: string | null;
  email: string;
  display_name: string;
  role: 'admin' | 'player';
  active: number;
  created_at: string;
}

const USER_COLUMNS =
  'id, google_sub, email, display_name, role, active, created_at';

function toUserRow(row: UserDbRow): UserRow {
  return {
    id: row.id,
    googleSub: row.google_sub,
    email: row.email,
    displayName: row.display_name,
    role: row.role,
    active: row.active === 1,
    createdAt: row.created_at,
  };
}

/** Lists every registered user ordered by id, including deactivated ones. */
export async function listUsers(db: D1Database): Promise<UserRow[]> {
  const { results } = await db
    .prepare(`SELECT ${USER_COLUMNS} FROM users ORDER BY id`)
    .all<UserDbRow>();
  return (results ?? []).map(toUserRow);
}

/**
 * Lists the registered players with the minimum data the pickers need.
 *
 * Unlike listUsers, this never returns the email address: the match and draw
 * forms are visible to every authenticated user, not only to admins.
 * Deactivated users are excluded: they can no longer take part in matches.
 */
export async function listPlayerOptions(
  db: D1Database,
): Promise<PlayerOption[]> {
  const { results } = await db
    .prepare('SELECT id, display_name FROM users WHERE active = 1 ORDER BY id')
    .all<{ id: number; display_name: string }>();
  return (results ?? []).map((row) => ({
    id: row.id,
    displayName: row.display_name,
  }));
}

/**
 * Finds an active user by email, or null when missing or deactivated.
 *
 * The login flow uses this: a deactivated account must not be able to sign
 * in again.
 */
export async function getUserByEmail(
  db: D1Database,
  email: string,
): Promise<UserRow | null> {
  const row = await db
    .prepare(
      `SELECT ${USER_COLUMNS} FROM users WHERE email = ?1 AND active = 1`,
    )
    .bind(email)
    .first<UserDbRow>();
  return row === null ? null : toUserRow(row);
}

/**
 * Creates a user with google_sub NULL (linked on first login). Rejects
 * duplicated emails with a ValidationError.
 */
export async function createUser(
  db: D1Database,
  args: { email: string; displayName: string; role: 'admin' | 'player' },
): Promise<UserRow> {
  const existing = await getUserByEmail(db, args.email);
  if (existing) {
    throw new ValidationError('email already registered');
  }

  let result: D1Result;
  try {
    result = await db
      .prepare(
        'INSERT INTO users (google_sub, email, display_name, role) VALUES (NULL, ?1, ?2, ?3)',
      )
      .bind(args.email, args.displayName, args.role)
      .run();
  } catch (error) {
    // Guard against the unique-constraint race between check and insert.
    if (String(error).includes('UNIQUE constraint failed: users.email')) {
      throw new ValidationError('email already registered');
    }
    throw error;
  }

  const row = await db
    .prepare(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?1`)
    .bind(result.meta.last_row_id)
    .first<UserDbRow>();
  if (!row) {
    throw new Error('user not found right after insert');
  }
  return toUserRow(row);
}

/**
 * Deactivates a user instead of deleting the row.
 *
 * The matches, draws and participations reference users(id), so a hard
 * DELETE fails with a foreign key constraint as soon as the user has any
 * history. Deactivating keeps that history intact while removing the
 * access: the session is revalidated against this table on every request
 * and the login flow ignores inactive accounts.
 *
 * Returns whether a row was updated.
 */
export async function deactivateUser(
  db: D1Database,
  id: number,
): Promise<boolean> {
  const result = await db
    .prepare('UPDATE users SET active = 0 WHERE id = ?1')
    .bind(id)
    .run();
  return result.meta.changes > 0;
}
