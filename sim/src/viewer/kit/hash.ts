// Content hashes for test probes and cache keys (docs/plans/viewer.md 4.11).
// 32-bit FNV-1a. hashFloats runs over the little-endian bytes of each value as a float64,
// arrays in order; hashString runs over UTF-16 code units. Both give 8 lower-case hex characters.

const OFFSET = 0x811c9dc5;
const PRIME = 0x01000193;

const scratch = new DataView(new ArrayBuffer(8));

function hex(h: number): string {
  return (h >>> 0).toString(16).padStart(8, "0");
}

export function hashFloats(...arrays: ArrayLike<number>[]): string {
  let h = OFFSET;
  for (const a of arrays) {
    const n = a.length;
    for (let i = 0; i < n; i++) {
      scratch.setFloat64(0, a[i], true);
      for (let b = 0; b < 8; b++) {
        h ^= scratch.getUint8(b);
        h = Math.imul(h, PRIME);
      }
    }
  }
  return hex(h);
}

export function hashString(s: string): string {
  let h = OFFSET;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, PRIME);
  }
  return hex(h);
}
