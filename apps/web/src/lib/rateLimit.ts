/**
 * Fixed-window rate limiting on top of the SESSIONS KV namespace.
 *
 * The OCR call is the only part of the app that costs money per request, so
 * it is the one place that needs a cap that holds even when a legitimate
 * session is used in a loop. A fixed window (one counter per bucket, named
 * after the window index) is used instead of a sliding one because KV has no
 * atomic increment: two concurrent requests can both read the same count and
 * let one extra request through, which is acceptable for an abuse cap and not
 * for a billing guarantee. The hard billing cap is the Cloud Run
 * `--max-instances 1` limit, not this counter.
 */

/** How a rate-limit check resolved. */
export interface RateLimitDecision {
  allowed: boolean;
  /** Requests left in the current window, after this one. */
  remaining: number;
  /** Seconds until the window rolls over; 0 when the request was allowed. */
  retryAfterSeconds: number;
}

/** Seconds left in the current fixed window. */
function secondsUntilWindowEnd(windowSeconds: number): number {
  const nowMs = Date.now();
  const windowMs = windowSeconds * 1000;
  return Math.ceil((windowMs - (nowMs % windowMs)) / 1000);
}

/**
 * Consumes one unit from the window `prefix` for `subject`.
 *
 * The counter key carries the window index, so every window starts from zero
 * without needing a reset job, and the TTL only has to outlive that window.
 */
export async function consumeRateLimit(
  kv: KVNamespace,
  prefix: string,
  subject: string,
  limit: number,
  windowSeconds: number,
): Promise<RateLimitDecision> {
  const windowIndex = Math.floor(Date.now() / (windowSeconds * 1000));
  const key = `${prefix}:${subject}:${windowIndex}`;

  const raw = await kv.get(key);
  const used = raw === null ? 0 : Number.parseInt(raw, 10) || 0;

  if (used >= limit) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: secondsUntilWindowEnd(windowSeconds),
    };
  }

  // The TTL is refreshed on every write, which only moves the expiry further
  // into the future: the key is already scoped to a single window.
  await kv.put(key, String(used + 1), {
    expirationTtl: windowSeconds + 60,
  });

  return {
    allowed: true,
    remaining: Math.max(0, limit - used - 1),
    retryAfterSeconds: 0,
  };
}
