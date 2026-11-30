import { describe, expect, it } from 'vitest';
import { parseId } from '../src/lib/parseId';

describe('parseId', () => {
  it('accepts plain positive integers', () => {
    expect(parseId('1')).toBe(1);
    expect(parseId('42')).toBe(42);
    expect(parseId('007')).toBe(7);
  });

  it('rejects ids with trailing junk that parseInt would accept', () => {
    // Number.parseInt('1abc', 10) === 1: the loose form would target user 1.
    expect(parseId('1abc')).toBeNull();
    expect(parseId('1.5')).toBeNull();
    expect(parseId('12x')).toBeNull();
    expect(parseId('0x10')).toBeNull();
  });

  it('rejects empty, blank and non-numeric values', () => {
    expect(parseId('')).toBeNull();
    expect(parseId('   ')).toBeNull();
    expect(parseId('abc')).toBeNull();
    expect(parseId('-1')).toBeNull();
    expect(parseId('1e3')).toBeNull();
  });

  it('rejects zero and negative ids', () => {
    expect(parseId('0')).toBeNull();
    expect(parseId('-5')).toBeNull();
  });

  it('rejects values beyond the safe integer range', () => {
    expect(parseId('9007199254740993')).toBeNull();
  });

  it('rejects null and undefined', () => {
    expect(parseId(null)).toBeNull();
    expect(parseId(undefined)).toBeNull();
  });
});
