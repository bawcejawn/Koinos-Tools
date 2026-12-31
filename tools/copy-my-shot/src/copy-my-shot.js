// Copy My Shot: the rules. No drawing, no clock, no Math.random. A shot is a court and two whole numbers (how far the
// ball was pulled back), and the ball moves in fixed steps using only + - * / and Math.sqrt, which every browser must
// round the same way. So the same shot takes the same path on every phone, and a link needs to carry only the numbers.
// Never use Math.sin, Math.pow, Math.hypot or ** here: browsers may round those differently.

export const W = 360, H = 560;
export const TICKS = 120;            // steps in a second
export const BALL = 15, RIM = 4, HOOP = 38; // sizes: the ball, a rim end, half the hoop's opening
export const PULL = 100;             // the longest pull, in whole units
export const MIN_PULL = 12;          // a shorter pull is a slip of the finger, not a shot
export const TRIES = 5;              // balls a friend gets to copy a shot
const POWER = 0.108, GRAVITY = 0.055, LONGEST = 9 * TICKS, FLOOR_HITS = 3;

/**
 * The courts. NEVER change or reorder one that is live: links already sent would play out differently. Add new ones at
 * the end. ball: where it starts. hoop: the middle of the opening. bumpers: [x, y, radius], round and springy.
 * planks: [x1, y1, x2, y2], a flat bar with round ends.
 */
export const COURTS = Object.freeze([
  { name: 'First Bounce', ball: [90, 470], hoop: [250, 230], bumpers: [], planks: [] },
  { name: 'The Button', ball: [180, 480], hoop: [80, 210], bumpers: [[255, 250, 30]], planks: [] },
  { name: 'Over the Fence', ball: [70, 480], hoop: [290, 330], bumpers: [], planks: [[185, 280, 185, 400]] },
  { name: 'Twin Buttons', ball: [180, 490], hoop: [180, 170], bumpers: [[70, 270, 26], [290, 270, 26]], planks: [] },
  { name: 'The Slide', ball: [290, 480], hoop: [90, 330], bumpers: [], planks: [[60, 130, 190, 200]] },
  { name: 'Low Roof', ball: [70, 490], hoop: [285, 260], bumpers: [[180, 130, 24]], planks: [[230, 150, 330, 150]] },
  { name: 'Side Door', ball: [180, 480], hoop: [60, 300], bumpers: [[300, 180, 28]], planks: [[125, 200, 125, 320]] },
  { name: 'Triangle', ball: [60, 480], hoop: [180, 270], bumpers: [[180, 130, 24], [80, 260, 20], [280, 260, 20]], planks: [] },
  { name: 'The Funnel', ball: [180, 500], hoop: [180, 330], bumpers: [], planks: [[60, 180, 125, 260], [300, 180, 235, 260]] },
  { name: 'Pinball', ball: [310, 490], hoop: [70, 190], bumpers: [[180, 240, 24], [250, 120, 20], [150, 380, 20]], planks: [] },
].map((c) => Object.freeze(c)));

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

/** A pull as whole numbers no longer than PULL, or null when it is too short to be a shot. */
export function cleanPull(x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const len = Math.sqrt(x * x + y * y);
  if (len < MIN_PULL) return null;
  const k = len > PULL ? PULL / len : 1;
  // Towards zero, so rounding can never make it longer than PULL.
  return [Math.trunc(x * k) + 0, Math.trunc(y * k) + 0];
}

/** A ball in the air. pull is where the finger went: the ball flies the other way. */
export function shoot(court, pull) {
  const c = COURTS[court];
  return { court, x: c.ball[0], y: c.ball[1], vx: -pull[0] * POWER, vy: -pull[1] * POWER,
    tick: 0, route: '', floor: 0, rim: false, hits: [], done: false, made: false };
}

// Something was touched. Touching the same thing twice in a row counts once, so nobody loses on a bounce too small to see.
function touch(s, id, x, y, hard) {
  if (s.route.slice(-1) !== id) { s.route += id; s.hits.push({ id, x, y, tick: s.tick }); }
  return { id, x, y, hard };
}

// Bounces the ball off a point it overlaps. Returns how hard it hit, or 0 when it did not touch.
function bounce(s, px, py, r, spring, least) {
  const dx = s.x - px, dy = s.y - py, reach = r + BALL, d2 = dx * dx + dy * dy;
  if (d2 >= reach * reach || d2 === 0) return 0;
  const d = Math.sqrt(d2), nx = dx / d, ny = dy / d, into = s.vx * nx + s.vy * ny;
  s.x = px + nx * reach; s.y = py + ny * reach;
  if (into >= 0) return 0;
  const out = Math.max(-into * spring, least);
  s.vx += (out - into) * nx; s.vy += (out - into) * ny;
  return -into;
}

/** Moves the ball on by one step. Returns what it touched in that step. Changes s. */
export function step(s) {
  if (s.done) return [];
  const c = COURTS[s.court], [hx, hy] = c.hoop, seen = [];
  s.tick += 1;
  s.vy += GRAVITY;
  // The hoop is kind: a ball coming down just above it drifts a little towards the middle.
  if (s.vy > 0 && s.y < hy && s.y > hy - 90 && s.x > hx - 70 && s.x < hx + 70) s.vx += (hx - s.x) * 0.0024;
  const before = s.y;
  s.x += s.vx; s.y += s.vy;

  if (s.x < BALL) { seen.push(touch(s, 'L', 0, s.y, -s.vx)); s.x = BALL; s.vx = -s.vx * 0.84; }
  else if (s.x > W - BALL) { seen.push(touch(s, 'R', W, s.y, s.vx)); s.x = W - BALL; s.vx = -s.vx * 0.84; }
  if (s.y < BALL) { seen.push(touch(s, 'T', s.x, 0, -s.vy)); s.y = BALL; s.vy = -s.vy * 0.84; }
  else if (s.y > H - BALL) {
    seen.push(touch(s, 'F', s.x, H, s.vy)); s.y = H - BALL; s.vy = -s.vy * 0.78; s.vx *= 0.98; s.floor += 1;
  }
  c.bumpers.forEach(([x, y, r], i) => {
    const hard = bounce(s, x, y, r, 0.96, 5.2);
    if (hard) seen.push(touch(s, String(i + 1), x, y, hard));
  });
  c.planks.forEach(([x1, y1, x2, y2], i) => {
    const ex = x2 - x1, ey = y2 - y1, t = clamp(((s.x - x1) * ex + (s.y - y1) * ey) / (ex * ex + ey * ey), 0, 1);
    const x = x1 + ex * t, y = y1 + ey * t, hard = bounce(s, x, y, 5, 0.84, 0);
    if (hard) seen.push(touch(s, 'abc'[i], x, y, hard));
  });
  for (const x of [hx - HOOP, hx + HOOP]) {
    const hard = bounce(s, x, hy, RIM, 0.55, 0);
    if (hard) { s.rim = true; seen.push({ id: 'rim', x, y: hy, hard }); }
  }
  if (before < hy && s.y >= hy && s.x > hx - HOOP && s.x < hx + HOOP) { s.made = true; s.done = true; }
  else if (s.floor >= FLOOR_HITS || s.tick >= LONGEST) s.done = true;
  return seen;
}

/** The whole shot at once. */
export function play(court, pull) {
  const s = shoot(court, pull);
  while (!s.done) step(s);
  return s;
}

/** Of the 80 pulls closest to this one, the share that goes in the same way. High means easy to copy. */
export function sameNearby(court, pull, route) {
  let same = 0, all = 0;
  for (let i = -4; i <= 4; i += 1) for (let j = -4; j <= 4; j += 1) {
    const p = i || j ? cleanPull(pull[0] + i, pull[1] + j) : null;
    if (!p) continue;
    const s = play(court, p);
    all += 1;
    if (s.made && s.route === route) same += 1;
  }
  return all ? same / all : 0;
}

/** The fields of a dare link: which court, the pull, and which turn of the rally it is. */
export const shotFields = ({ court, pull, turn }) => [court + 1, pull[0] + PULL, pull[1] + PULL, Math.min(turn, 999)];

/** A shot from the fields of a link, or null. Anyone can write a link, so the shot is played here and counts only if it goes in. */
export function readShot(fields) {
  if (fields?.length !== 4 || !fields.every((f) => /^\d{1,3}$/.test(f))) return null;
  const [court, x, y, turn] = [fields[0] - 1, fields[1] - PULL, fields[2] - PULL, Number(fields[3])];
  const pull = COURTS[court] && turn >= 1 ? cleanPull(x, y) : null;
  if (!pull || pull[0] !== x || pull[1] !== y || !play(court, pull).made) return null;
  return { court, pull, turn };
}

const NAMES = { L: 'left wall', R: 'right wall', T: 'roof', F: 'floor', 1: 'pink button', 2: 'mint button', 3: 'white button', a: 'orange bar', b: 'blue bar', c: 'green bar' };
export const nameOf = (id) => NAMES[id] ?? 'wall';

/** A shot in words: "Off the roof and in". */
export function words(route, rim) {
  if (!route) return rim ? 'Straight in' : 'Nothing but net';
  const parts = [...route].map((id) => nameOf(id));
  if (parts.length > 3) return `${parts.length} bounces and in`;
  const last = parts.pop();
  return `Off the ${parts.length ? `${parts.join(', ')} and ${last}` : last}, and in`;
}

/** Where a try stopped being the same shot: the place in the route of the first wrong touch, or -1. */
export function firstWrong(want, got) {
  for (let i = 0; i < got.length; i += 1) if (got[i] !== want[i]) return i;
  return -1;
}
