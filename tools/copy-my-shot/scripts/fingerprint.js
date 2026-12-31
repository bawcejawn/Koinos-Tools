// One number for the exact path of thousands of shots. If two browsers give the same print, every ball was in the same
// place, to the last bit, at every step. The tests keep it fixed, so a court that people have links to can't change by
// accident. See it in any engine: `node tools/copy-my-shot/scripts/fingerprint.js`, or `bun` (Safari's engine) and
// `gjs -m` (Firefox's) with the same file.
import * as shots from '../src/copy-my-shot.js';

/** `E` is the rules (src/copy-my-shot.js), handed in so that a page can run this too. */
export function fingerprint(E, courts = E.COURTS.length, shotsPerCourt = 300) {
  const f = new Float64Array(4);
  const bits = new Uint32Array(f.buffer);
  let h = 2166136261;
  let made = 0;
  const add = (n) => { h = Math.imul(h ^ n, 16777619); h ^= h >>> 15; };
  for (let court = 0; court < courts; court += 1) for (let i = 0; i < shotsPerCourt; i += 1) {
    const pull = E.cleanPull((i * 73) % 201 - 100, (i * 41) % 101);
    if (!pull) continue;
    const s = E.shoot(court, pull);
    while (!s.done) {
      E.step(s);
      f.set([s.x, s.y, s.vx, s.vy]);
      for (const b of bits) add(b);
    }
    for (const c of s.route) add(c.charCodeAt(0));
    if (s.made) made += 1;
  }
  return `${(h >>> 0).toString(16).padStart(8, '0')} ${made}`;
}

const asked = typeof process === 'undefined' || /fingerprint\.js$/.test(process.argv?.[1] ?? '');
if (asked) (globalThis.console?.log ?? globalThis.print)(fingerprint(shots));
