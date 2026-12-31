// The shape of the ground, the same on the server and in the page. The world wraps around sideways.
export const WIDTH = 4096;
export const CHUNK = 64;
export const chunkKey = (c, r) => `${Math.floor(c / CHUNK)},${Math.floor(r / CHUNK)}`;

/** A fixed number from 0 to 1 for a block of earth: what it looks like and whether it sparkles. */
export function hash(a, b, q = 0) {
  let h = (a * 374761393 + b * 668265263 + q * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
export const sparkle = (c, r) => hash(c, r, 1) > 0.93;
