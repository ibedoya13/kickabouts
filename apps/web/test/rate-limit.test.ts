import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { consumeRateLimit } from '../src/lib/rateLimit';

/** In-memory stand-in for the KV namespace: one Map, no TTL needed by the tests. */
function fakeKv(): KVNamespace {
  const store = new Map<string, string>();
  return {
    get: async (key: string) => store.get(key) ?? null,
    put: async (key: string, value: string) => {
      store.set(key, value);
    },
    delete: async (key: string) => {
      store.delete(key);
    },
    list: async () => ({ keys: [], list_complete: true, cacheStatus: null }),
  } as unknown as KVNamespace;
}

describe('consumeRateLimit', () => {
  beforeEach(() => {
    // The counter key is derived from Date.now(); freezing the clock keeps the
    // window boundaries deterministic.
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-01T00:00:10Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('allows requests up to the limit and refuses the next one', async () => {
    const kv = fakeKv();

    expect((await consumeRateLimit(kv, 'ocr-rate', 'u1', 2, 60)).allowed).toBe(
      true,
    );
    expect((await consumeRateLimit(kv, 'ocr-rate', 'u1', 2, 60)).allowed).toBe(
      true,
    );

    const blocked = await consumeRateLimit(kv, 'ocr-rate', 'u1', 2, 60);
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    // The caller waits until the window rolls over, never longer than one window.
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
    expect(blocked.retryAfterSeconds).toBeLessThanOrEqual(60);
  });

  it('counts remaining units down to zero', async () => {
    const kv = fakeKv();

    expect(
      (await consumeRateLimit(kv, 'ocr-rate', 'u1', 3, 60)).remaining,
    ).toBe(2);
    expect(
      (await consumeRateLimit(kv, 'ocr-rate', 'u1', 3, 60)).remaining,
    ).toBe(1);
    expect(
      (await consumeRateLimit(kv, 'ocr-rate', 'u1', 3, 60)).remaining,
    ).toBe(0);
  });

  it('keeps one subject from spending the budget of another', async () => {
    const kv = fakeKv();
    await consumeRateLimit(kv, 'ocr-rate', 'u1', 1, 60);
    await consumeRateLimit(kv, 'ocr-rate', 'u1', 1, 60);

    expect((await consumeRateLimit(kv, 'ocr-rate', 'u1', 1, 60)).allowed).toBe(
      false,
    );
    expect((await consumeRateLimit(kv, 'ocr-rate', 'u2', 1, 60)).allowed).toBe(
      true,
    );
  });

  it('starts a fresh budget on the next window', async () => {
    const kv = fakeKv();
    const windowSeconds = 60;

    expect(
      (await consumeRateLimit(kv, 'ocr-rate', 'u1', 1, windowSeconds)).allowed,
    ).toBe(true);
    expect(
      (await consumeRateLimit(kv, 'ocr-rate', 'u1', 1, windowSeconds)).allowed,
    ).toBe(false);

    // Jump past the rollover: the bucket name changes, so the counter resets
    // without any cleanup job.
    vi.setSystemTime(new Date('2026-07-01T00:01:30Z'));

    expect(
      (await consumeRateLimit(kv, 'ocr-rate', 'u1', 1, windowSeconds)).allowed,
    ).toBe(true);
  });

  it('reports the wait in seconds left in the window', async () => {
    const kv = fakeKv();
    await consumeRateLimit(kv, 'ocr-rate', 'u1', 1, 600);

    // 10 s into a 600 s window: 590 s to go.
    const blocked = await consumeRateLimit(kv, 'ocr-rate', 'u1', 1, 600);
    expect(blocked.retryAfterSeconds).toBe(590);
  });
});
