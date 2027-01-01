// Copy My Shot: the rules. No drawing, no clock, no Math.random. A shot is a court and two whole numbers (how far the
// ball was pulled back), and the ball moves in fixed steps using only + - * / and Math.sqrt, which every browser must
// round the same way. So the same shot takes the same path on every phone, and a link needs to carry only the numbers.
// Never use Math.sin, Math.pow, Math.hypot or ** here: browsers may round those differently.

export const W = 360, H = 560;
export const TICKS = 120;            // steps in a second
export const BALL = 15, RIM = 4, HOOP = 38, PORTAL = 24; // sizes: the ball, a rim end, half the hoop's opening, a portal
export const PULL = 100;             // the longest pull, in whole units
export const MIN_PULL = 12;          // a shorter pull is a slip of the finger, not a shot
export const TRIES = 5;              // balls a friend gets to copy a shot
const POWER = 0.108, GRAVITY = 0.055, LONGEST = 9 * TICKS, FLOOR_HITS = 3;

/**
 * The courts. NEVER change or reorder one that is live: links already sent would play out differently. Add new ones at
 * the end. ball: where it starts. hoop: the middle of the opening. bumpers: [x, y, radius], round and springy.
 * planks: [x1, y1, x2, y2], a flat bar with round ends. glass: the same, but it breaks and lets the ball through, slower.
 * portals: [x1, y1, x2, y2], in at one and out at the other. wind: [left, top, right, bottom, push x, push y].
 */
export const COURTS = Object.freeze([
  { name: 'First Bounce', ball: [90, 470], hoop: [250, 230], bumpers: [], planks: [] },
  { name: 'Smash', ball: [80, 480], hoop: [280, 300], bumpers: [], planks: [], glass: [[180, 60, 180, 260]] },
  { name: 'The Button', ball: [180, 480], hoop: [65, 240], bumpers: [[290, 210, 30]], planks: [] },
  { name: 'Portal', ball: [80, 480], hoop: [280, 380], bumpers: [], planks: [[180, 250, 180, 540]], portals: [90, 170, 280, 130] },
  { name: 'Over the Fence', ball: [70, 480], hoop: [290, 330], bumpers: [], planks: [[185, 280, 185, 400]] },
  { name: 'Lift Off', ball: [290, 480], hoop: [80, 180], bumpers: [], planks: [[150, 250, 150, 400]], wind: [175, 120, 345, 420, -0.01, -0.035] },
  { name: 'The Slide', ball: [290, 480], hoop: [90, 330], bumpers: [], planks: [[60, 130, 190, 200]] },
  { name: 'Glass House', ball: [180, 490], hoop: [180, 260], bumpers: [], planks: [], glass: [[85, 170, 275, 170], [85, 170, 85, 300], [275, 170, 275, 300]] },
  { name: 'Swap Shop', ball: [300, 480], hoop: [70, 400], bumpers: [[180, 300, 24]], planks: [], portals: [70, 140, 290, 190] },
  { name: 'Low Roof', ball: [70, 490], hoop: [285, 260], bumpers: [[180, 130, 24]], planks: [[230, 150, 330, 150]] },
  { name: 'Side Wind', ball: [180, 490], hoop: [285, 230], bumpers: [[70, 200, 24]], planks: [], wind: [10, 60, 350, 300, 0.022, 0] },
  { name: 'Pinball', ball: [310, 490], hoop: [70, 190], bumpers: [[180, 240, 24], [250, 120, 20], [150, 380, 20]], planks: [] },
  { name: 'Break In', ball: [180, 490], hoop: [65, 330], bumpers: [[290, 240, 26]], planks: [[120, 250, 120, 410]], glass: [[8, 230, 120, 230]] },
  { name: 'Triangle', ball: [60, 480], hoop: [180, 295], bumpers: [[180, 125, 24], [90, 295, 20], [270, 295, 20]], planks: [] },
  { name: 'The Funnel', ball: [180, 500], hoop: [180, 330], bumpers: [], planks: [[60, 180, 125, 260], [300, 180, 235, 260]] },
  { name: 'Wormhole', ball: [180, 490], hoop: [180, 380], bumpers: [[180, 200, 26]], planks: [[90, 330, 90, 440], [270, 330, 270, 440]], portals: [60, 90, 300, 90] },
  { name: 'Side Door', ball: [180, 480], hoop: [65, 330], bumpers: [[265, 220, 28]], planks: [[125, 240, 125, 360]] },
  { name: 'Roof Garden', ball: [60, 490], hoop: [290, 190], bumpers: [[110, 200, 22], [200, 270, 22]], planks: [[210, 90, 350, 90]] },
  { name: 'Twin Buttons', ball: [180, 490], hoop: [180, 200], bumpers: [[35, 320, 26], [325, 320, 26]], planks: [] },
  { name: 'The Works', ball: [70, 490], hoop: [285, 340], bumpers: [[70, 260, 22]], planks: [[210, 300, 210, 420]], glass: [[210, 60, 210, 180]], portals: [120, 80, 300, 150], wind: [225, 180, 350, 280, 0, -0.012] },
].map((c) => Object.freeze({ glass: [], portals: null, wind: null, ...c })));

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
    tick: 0, route: '', floor: 0, rim: false, broken: [], inPortal: false, hits: [], done: false, made: false };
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
  if (c.wind && s.x > c.wind[0] && s.y > c.wind[1] && s.x < c.wind[2] && s.y < c.wind[3]) { s.vx += c.wind[4]; s.vy += c.wind[5]; }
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
  c.glass.forEach(([x1, y1, x2, y2], i) => {
    if (s.broken.includes(i)) return;
    const ex = x2 - x1, ey = y2 - y1, t = clamp(((s.x - x1) * ex + (s.y - y1) * ey) / (ex * ex + ey * ey), 0, 1);
    const dx = s.x - (x1 + ex * t), dy = s.y - (y1 + ey * t), reach = BALL + 3;
    if (dx * dx + dy * dy >= reach * reach) return;
    s.broken.push(i);
    s.vx *= 0.8; s.vy *= 0.8;
    seen.push(touch(s, 'ghi'[i], x1 + ex * t, y1 + ey * t, 7));
  });
  if (c.portals) {
    const [x1, y1, x2, y2] = c.portals;
    const to1 = (s.x - x1) * (s.x - x1) + (s.y - y1) * (s.y - y1), to2 = (s.x - x2) * (s.x - x2) + (s.y - y2) * (s.y - y2);
    const near = Math.min(to1, to2);
    if (s.inPortal) { if (near > (PORTAL + BALL) * (PORTAL + BALL)) s.inPortal = false; } // out of the way before it can take the ball again
    else if (near < PORTAL * PORTAL) {
      seen.push(touch(s, 'P', to1 < to2 ? x1 : x2, to1 < to2 ? y1 : y2, 5));
      [s.x, s.y] = to1 < to2 ? [x2, y2] : [x1, y1];
      s.inPortal = true;
      return seen; // the jump itself never counts as dropping through the hoop
    }
  }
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

/** Points that win a match: every dare gives one, to the friend who copies it or to the one who set it. */
export const WIN = 3;

/** The fields of a dare link: which court, the pull, and the points in the match so far (the sender's, then the friend's). */
export const shotFields = ({ court, pull, me = 0, you = 0 }) => [court + 1, pull[0] + PULL, pull[1] + PULL, me, you];

/** A shot from the fields of a link, or null. Anyone can write a link, so the shot is played here and counts only if it goes in. */
export function readShot(fields) {
  if (fields?.length !== 5 || !fields.every((f) => /^\d{1,3}$/.test(f))) return null;
  const [court, x, y, me, you] = [fields[0] - 1, fields[1] - PULL, fields[2] - PULL, Number(fields[3]), Number(fields[4])];
  const pull = COURTS[court] && me < WIN && you < WIN ? cleanPull(x, y) : null;
  if (!pull || pull[0] !== x || pull[1] !== y || !play(court, pull).made) return null;
  return { court, pull, me, you };
}

/** Stars for a shot that went in: one for that, two for 2 bounces or more, three for 4 or more. */
export const starsOf = (route) => (route.length >= 4 ? 3 : route.length >= 2 ? 2 : 1);

/** How hard a shot is to copy, from the share of close shots that go in the same way. */
export const hardness = (share) => (share >= 0.4 ? 'Easy' : share >= 0.12 ? 'Hard' : 'Brutal');

/** The shot everybody gets on one day: `next` gives numbers from 0 to 1 that depend only on the day. 2 or 3 bounces, fair to copy. */
export function dailyShot(next) {
  for (let i = 0; i < 20000; i += 1) {
    const court = Math.floor(next() * COURTS.length);
    const pull = cleanPull(Math.floor(next() * 201) - 100, Math.floor(next() * 101));
    if (!pull) continue;
    const s = play(court, pull);
    if (!s.made || s.route.length < 2 || s.route.length > 3) continue;
    const share = sameNearby(court, pull, s.route);
    if (share >= 0.25 && share <= 0.75) return { court, pull };
  }
  return { court: 0, pull: [36, 90] };
}

const NAMES = { L: 'left wall', R: 'right wall', T: 'roof', F: 'floor', 1: 'pink button', 2: 'mint button', 3: 'white button', a: 'orange bar', b: 'blue bar', c: 'green bar', g: 'glass', h: 'glass', i: 'glass', P: 'portal' };
export const nameOf = (id) => NAMES[id] ?? 'wall';

/** A shot in words: "Off the roof and in". */
export function words(route, rim) {
  if (!route) return rim ? 'Straight in' : 'Nothing but net';
  const parts = [...route].map((id) => nameOf(id));
  if (parts.length > 3) return `${parts.length} bounces and in`;
  const last = parts.pop();
  return `${last === 'portal' && !parts.length ? 'Through' : 'Off'} the ${parts.length ? `${parts.join(', ')} and ${last}` : last}, and in`;
}

/** Where a try stopped being the same shot: the place in the route of the first wrong touch, or -1. */
export function firstWrong(want, got) {
  for (let i = 0; i < got.length; i += 1) if (got[i] !== want[i]) return i;
  return -1;
}
