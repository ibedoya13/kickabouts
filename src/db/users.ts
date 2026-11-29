export class ValidationError extends Error {}

export interface UserRow {
  id: number;
  googleSub: string | null;
  email: string;
  displayName: string;
  role: 'admin' | 'player';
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
  created_at: string;
}

const USER_COLUMNS = 'id, google_sub, email, display_name, role, created_at';

function toUserRow(row: UserDbRow): UserRow {
  return {
    id: row.id,
    googleSub: row.google_sub,
    email: row.email,
    displayName: row.display_name,
    role: row.role,
    createdAt: row.created_at,
  };
}

/** Lists every registered user ordered by id. */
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
 */
export async function listPlayerOptions(
  db: D1Database,
): Promise<PlayerOption[]> {
  const { results } = await db
    .prepare('SELECT id, display_name FROM users ORDER BY id')
    .all<{ id: number; display_name: string }>();
  return (results ?? []).map((row) => ({
    id: row.id,
    displayName: row.display_name,
  }));
}

/** Finds a user by email, or null when missing. */
export async function getUserByEmail(
  db: D1Database,
  email: string,
): Promise<UserRow | null> {
  const row = await db
    .prepare(`SELECT ${USER_COLUMNS} FROM users WHERE email = ?1`)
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

/** Deletes a user by id; returns whether a row was removed. */
export async function deleteUser(db: D1Database, id: number): Promise<boolean> {
  const result = await db
    .prepare('DELETE FROM users WHERE id = ?1')
    .bind(id)
    .run();
  return result.meta.changes > 0;
}
