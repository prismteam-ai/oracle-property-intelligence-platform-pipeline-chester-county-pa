/**
 * Deterministic pseudo-random values derived from a string key.
 *
 * Seeding from the parcel's own UPI rather than a global counter means a given parcel receives
 * the same generated roof age on every run, on any machine, without the pipeline storing any
 * state. That is what keeps two ingestion runs byte-identical over unchanged upstream data, which
 * the publication gate depends on and which makes a published artifact reproducible by anyone.
 *
 * `Math.random()` would break all of that, so it is deliberately absent from this package.
 */

/** xmur3 string hash — spreads a key's bits before they seed the generator. */
function hashSeed(key: string): number {
  let h = 1779033703 ^ key.length;

  for (let i = 0; i < key.length; i += 1) {
    h = Math.imul(h ^ key.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }

  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^= h >>> 16) >>> 0;
}

/** A small, fast, well-distributed PRNG. Returns values in [0, 1). */
export function createRng(key: string): () => number {
  let state = hashSeed(key);

  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Integer in `[min, max]`, inclusive. */
export function intBetween(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

/** Pick one element. Throws on an empty list rather than returning undefined. */
export function pick<T>(rng: () => number, items: readonly T[]): T {
  if (items.length === 0) throw new Error('pick() requires a non-empty list');
  return items[Math.floor(rng() * items.length)] as T;
}

/**
 * Pick from weighted options.
 * Weights need not sum to 1; they are normalised against their own total.
 */
export function weightedPick<T>(rng: () => number, options: readonly (readonly [T, number])[]): T {
  const total = options.reduce((sum, [, weight]) => sum + weight, 0);
  let threshold = rng() * total;

  for (const [value, weight] of options) {
    threshold -= weight;
    if (threshold <= 0) return value;
  }

  return options[options.length - 1]?.[0] as T;
}
