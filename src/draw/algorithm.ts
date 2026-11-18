import { distributionSignature } from './signatures';

export interface DrawResult {
  teamA: number[];
  teamB: number[];
}

/**
 * Uniform random integer in [0, max) from Web Crypto, using rejection
 * sampling to avoid modulo bias.
 */
function randomIntBelow(max: number): number {
  const limit = 0x100000000 - (0x100000000 % max);
  const buffer = new Uint32Array(1);
  do {
    crypto.getRandomValues(buffer);
  } while (buffer[0] >= limit);
  return buffer[0] % max;
}

/** Fisher-Yates shuffle using crypto.getRandomValues (uniform, unbiased).
 *  Returns a new array; the input is not mutated. */
export function shuffle<T>(items: T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomIntBelow(i + 1);
    const temp = result[i] as T;
    result[i] = result[j] as T;
    result[j] = temp;
  }
  return result;
}

/** Draws teams of teamASize players vs the rest, avoiding repeating only the
 *  distribution of the previous draw (previousSignature). With n>=4 there are
 *  always >=6 partitions, so excluding 1 never runs out of options. */
export function drawTeams(
  userIds: number[],
  teamASize: number,
  previousSignature?: string | null,
): DrawResult {
  for (;;) {
    const shuffled = shuffle(userIds);
    const teamA = shuffled.slice(0, teamASize);
    const teamB = shuffled.slice(teamASize);
    if (distributionSignature(teamA, teamB) !== previousSignature) {
      return { teamA, teamB };
    }
  }
}
