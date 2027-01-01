// The gems' look: each kind has its own colour, number of sides and cut, so they can be told apart without colour.
import { GEMS, STAR, radius } from '../../lib/tools/gem-minute/src/gem-minute.js';

//            light      body       dark    sides
const CUTS = [['#ff7a7f', '#e3263c', '#94102b', 6], ['#fff1a0', '#ffcb2e', '#d98a00', 5], ['#9ff5e6', '#1fc4b2', '#0a7f7d', 8],
  ['#ffd3e6', '#ff86b8', '#d14586', 4], ['#9dc0ff', '#3a6cf5', '#1b37ab', 7], ['#8ff0ab', '#1fae5b', '#0b6b3c', 8],
  ['#e0b3ff', '#a14cf0', '#6120ab', 9], ['#ffffff', '#c9f1ff', '#7cc4e8', 12]];
export const colour = (kind) => (kind === STAR ? '#ffffff' : CUTS[kind][1]);

const mix = (a, b, t) => {
  const n = (h, i) => parseInt(h.slice(i, i + 2), 16);
  return `rgb(${[1, 3, 5].map((i) => Math.round(n(a, i) * (1 - t) + n(b, i) * t)).join(' ')})`;
};

/** Draws one gem around 0,0. */
export function drawGem(c, kind, r = radius(kind)) {
  c.lineJoin = 'round';
  if (kind === STAR) {
    const star = (big, small) => { c.beginPath(); for (let i = 0; i < 10; i += 1) { const a = i * Math.PI / 5 - Math.PI / 2, q = i % 2 ? small : big; c.lineTo(Math.cos(a) * q, Math.sin(a) * q); } c.closePath(); };
    star(r * 1.05, r * .62); c.fillStyle = '#ff5a36'; c.strokeStyle = '#ff5a36'; c.lineWidth = r * .3; c.fill(); c.stroke();
    star(r * .92, r * .5); c.fillStyle = '#fff'; c.strokeStyle = '#fff'; c.lineWidth = r * .16; c.fill(); c.stroke();
    return;
  }
  const [light, body, dark, n] = CUTS[kind];
  // Few sides leave gaps between round gems, so those corners reach a little further out.
  const out = r * (n < 6 ? 1.08 : 1.02), inn = out * .6, turn = Math.PI / n;
  const at = (i, q, off = 0) => [Math.cos((i + off) * 2 * turn - Math.PI / 2) * q, Math.sin((i + off) * 2 * turn - Math.PI / 2) * q];
  const shape = (...pts) => { c.beginPath(); pts.forEach((p) => c.lineTo(...p)); c.closePath(); };
  const ring = (q) => Array.from({ length: n }, (_, i) => at(i, q));
  c.save();
  // Rounded outline: a circle and the cut shape together.
  shape(...ring(out * .9)); c.strokeStyle = dark; c.lineWidth = out * .2; c.stroke();
  c.beginPath(); c.arc(0, 0, r * .97, 0, 7); c.fillStyle = dark; c.fill(); c.clip();
  for (let i = 0; i < n; i += 1) {
    const facet = (a, pts) => { const lit = (Math.cos(a) * -.6 + Math.sin(a) * -.8 + 1) / 2; shape(...pts); c.fillStyle = lit > .5 ? mix(body, light, (lit - .5) * 1.7) : mix(dark, body, lit * 2); c.fill(); };
    const angle = (i + .5) * 2 * turn - Math.PI / 2;
    facet(angle, [at(i, out * 1.2), at(i + 1, out * 1.2), at(i, inn, .5)]);
    facet(angle - turn, [at(i, out * 1.2), at(i, inn, .5), at(i, inn, -.5)]);
  }
  shape(...Array.from({ length: n }, (_, i) => at(i, inn, .5))); c.fillStyle = mix(body, light, .35); c.fill();
  c.clip();
  shape([-r, -r], [r * .25, -r], [-r, r * .45]); c.fillStyle = '#ffffff70'; c.fill();
  c.restore();
}

/** Ready-made pictures of every gem at one size, because drawing facets every frame is slow. */
export function sprites(scale) {
  const all = new Map();
  for (const kind of [STAR, ...GEMS.keys()]) {
    const half = Math.ceil(radius(kind) * 1.25 * scale) + 1;
    const cv = document.createElement('canvas');
    cv.width = cv.height = half * 2;
    const c = cv.getContext('2d');
    c.translate(half, half); c.scale(scale, scale);
    drawGem(c, kind);
    all.set(kind, { cv, half: half / scale });
  }
  return all;
}
