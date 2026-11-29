/**
 * Detection of SQLite foreign key violations raised by D1.
 *
 * D1 reports the failure as `FOREIGN KEY constraint failed` (or the
 * extended code `SQLITE_CONSTRAINT_FOREIGNKEY`), so the message is the
 * only signal available to the caller.
 */
export function isForeignKeyError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  return (
    error.message.includes('FOREIGN KEY constraint failed') ||
    error.message.includes('SQLITE_CONSTRAINT_FOREIGNKEY')
  );
}
