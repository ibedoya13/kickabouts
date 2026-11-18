/**
 * Canonical signature of a player selection: ids sorted ascending and joined
 * by commas, e.g. '1,2,3,4'.
 */
export function playersSignature(userIds: number[]): string {
  return [...userIds].sort((a, b) => a - b).join(',');
}

/**
 * Canonical signature of a team distribution: each team sorted ascending and
 * joined by commas, then the pair of team strings sorted lexicographically
 * and joined by '|', e.g. '1,2|3,4,5'. The team labels (A/B) and the input
 * order are irrelevant.
 */
export function distributionSignature(
  teamA: number[],
  teamB: number[],
): string {
  const a = [...teamA].sort((x, y) => x - y).join(',');
  const b = [...teamB].sort((x, y) => x - y).join(',');
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}
