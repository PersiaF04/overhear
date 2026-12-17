// Counters for sign-in limits (docs/accounts-signin.md): per key (an IP or an email), each with its own window. In memory.
export function createLimiter(now: () => number = Date.now, maxKeys = 50_000) {
  const hits = new Map<string, { n: number; until: number }>();
  const live = (k: string) => {
    const e = hits.get(k);
    if (e && e.until <= now()) { hits.delete(k); return undefined; }
    return e;
  };
  return {
    /** true once key has been counted limit times in its window. */
    over: (k: string, limit: number) => (live(k)?.n ?? 0) >= limit,
    /** Counts one for key; the window starts at the first count. */
    add(k: string, windowMs: number): void {
      const e = live(k);
      if (e) { e.n++; return; }
      if (hits.size >= maxKeys) for (const [key, v] of hits) if (v.until <= now() || hits.size >= maxKeys) hits.delete(key); else break;
      hits.set(k, { n: 1, until: now() + windowMs });
    },
    reset: (k: string) => void hits.delete(k),
  };
}
export type Limiter = ReturnType<typeof createLimiter>;
