/**
 * Strict parsing of numeric identifiers coming from URLs and query strings.
 *
 * `Number.parseInt('1abc', 10)` returns 1, so a malformed id such as
 * `/users/1abc/delete` would silently target user 1. Every id that reaches
 * the database must therefore be a plain positive integer.
 */
const POSITIVE_INTEGER = /^\d+$/;

/**
 * Parses a positive integer id; null when the value is missing, malformed
 * or out of the safe integer range.
 */
export function parseId(value: string | undefined | null): number | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (!POSITIVE_INTEGER.test(trimmed)) {
    return null;
  }
  const id = Number(trimmed);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return null;
  }
  return id;
}
