import { describe, expect, it } from 'vitest';
import { drawTeams, shuffle } from '../src/draw/algorithm';
import {
  distributionSignature,
  playersSignature,
} from '../src/draw/signatures';

describe('playersSignature', () => {
  it('sorts ids ascending regardless of input order', () => {
    expect(playersSignature([4, 3, 2, 1])).toBe('1,2,3,4');
    expect(playersSignature([1, 2, 3, 4])).toBe('1,2,3,4');
    expect(playersSignature([10, 2, 33])).toBe('2,10,33');
  });

  it('does not deduplicate ids', () => {
    expect(playersSignature([3, 1, 2, 1])).toBe('1,1,2,3');
  });
});

describe('distributionSignature', () => {
  it('produces the same canonical signature for the same partition', () => {
    expect(distributionSignature([1, 2], [3, 4, 5])).toBe('1,2|3,4,5');
    expect(distributionSignature([5, 4, 3], [2, 1])).toBe('1,2|3,4,5');
    expect(distributionSignature([3, 4, 5], [1, 2])).toBe('1,2|3,4,5');
    expect(distributionSignature([2, 1], [5, 3, 4])).toBe('1,2|3,4,5');
  });

  it('orders the two teams lexicographically', () => {
    expect(distributionSignature([1, 2, 3], [4, 5])).toBe('1,2,3|4,5');
    expect(distributionSignature([4, 5], [1, 2, 3])).toBe('1,2,3|4,5');
  });

  it('sorts numerically, not lexicographically, inside each team', () => {
    expect(distributionSignature([2, 10], [1, 33])).toBe('1,33|2,10');
  });
});

describe('shuffle', () => {
  it('returns every element exactly once', () => {
    const ids = [1, 2, 3, 4, 5, 6];
    const result = shuffle(ids);
    expect([...result].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('respects the input size', () => {
    const ids = [1, 2, 3, 4, 5];
    expect(shuffle(ids)).toHaveLength(5);
    expect(shuffle([])).toEqual([]);
    expect(shuffle([7])).toEqual([7]);
  });

  it('does not mutate the original array', () => {
    const ids = [1, 2, 3, 4, 5, 6];
    const snapshot = [...ids];
    shuffle(ids);
    expect(ids).toEqual(snapshot);
  });
});

describe('drawTeams', () => {
  it('splits 4 ids into teams of 2 and 2 with every id present', () => {
    const ids = [1, 2, 3, 4];
    const result = drawTeams(ids, 2);
    expect(result.teamA).toHaveLength(2);
    expect(result.teamB).toHaveLength(2);
    const all = [...result.teamA, ...result.teamB].sort((a, b) => a - b);
    expect(all).toEqual([1, 2, 3, 4]);
  });

  it('never returns the distribution excluded by previousSignature (20 runs)', () => {
    const ids = [1, 2, 3, 4];
    const previousSignature = distributionSignature([1, 2], [3, 4]);
    for (let run = 0; run < 20; run++) {
      const result = drawTeams(ids, 2, previousSignature);
      const signature = distributionSignature(result.teamA, result.teamB);
      expect(signature).not.toBe(previousSignature);
      expect(result.teamA).toHaveLength(2);
      expect(result.teamB).toHaveLength(2);
    }
  });

  it('returns immediately without a previousSignature', () => {
    const ids = [1, 2, 3, 4, 5];
    for (const previousSignature of [undefined, null]) {
      const result = drawTeams(ids, 2, previousSignature);
      expect(result.teamA).toHaveLength(2);
      expect(result.teamB).toHaveLength(3);
      const all = [...result.teamA, ...result.teamB].sort((a, b) => a - b);
      expect(all).toEqual([1, 2, 3, 4, 5]);
    }
  });
});
