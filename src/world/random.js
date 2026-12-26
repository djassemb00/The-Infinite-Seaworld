/**
 * Small, platform-independent deterministic hash helpers.
 * The prototype uses 32-bit hashes for speed; the Android design can use the
 * same inputs with a versioned 64-bit hash without changing world semantics.
 */
export function hash32(...values) {
  let hash = 2166136261;

  for (const value of values) {
    const text = String(value);
    for (let index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index) & 0xff;
      hash = Math.imul(hash, 16777619);
      hash ^= (text.charCodeAt(index) >>> 8) & 0xff;
      hash = Math.imul(hash, 16777619);
    }
    hash ^= 0x9e;
    hash = Math.imul(hash, 16777619);
  }

  hash ^= hash >>> 16;
  hash = Math.imul(hash, 2246822507);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 3266489909);
  return (hash ^ (hash >>> 16)) >>> 0;
}

export function hashUnit(...values) {
  return hash32(...values) / 4294967296;
}

export function seededRandom(seed) {
  let state = hash32(seed) || 0x6d2b79f5;

  return () => {
    // xorshift32: deterministic and sufficient for visual prototype variation.
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 4294967296;
  };
}
