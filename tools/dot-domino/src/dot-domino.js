// Dot Domino's rules: drifting dots, one tap, and a pop that spreads. Firework dots throw sparks that pop dots further away. No drawing, no clock and no chance of its own, and only
// + - * / and Math.sqrt, so the same board, moment and tap give the same score on every phone.

export const W = 360;
export const H = 600;
export const ROUNDS = Object.freeze([45, 55, 65]); // dots in each round
export const MOST = ROUNDS.reduce((a, b) => a + b, 0);
const DOT = 9; // size of a dot
const STAR = 13;
const STARS = 3; // dots in each round that blow up bigger
const GROW = 16; // a pop grows, holds and fades, in ticks (60 a second)
const HOLD = 85;
const FADE = 14;
const REACH = Object.freeze({ tap: 80, dot: 40, star: 76, spark: 36 });
export const FIRES = Object.freeze([2, 3, 4]); // firework dots in each round
const FLIGHT = 24; // ticks a spark flies
const SPARK = 5; // how far it flies in a tick
const HALF = 0.8660254037844386; // half the square root of 3: the six ways sparks fly
const WAYS = Object.freeze([[1, 0], [0.5, HALF], [-0.5, HALF], [-1, 0], [-0.5, -HALF], [0.5, -HALF]]);
export const LONGEST = 36_000; // dots stop drifting after ten minutes without a tap, so a tap always fits in a link
export const STARS_AT = Object.freeze([90, 125, 145]); // the score for one, two and three stars

/** One round. `next` gives numbers from 0 to 1 and decides where every dot starts (rng() of site/assets/dare.js). */
export function makeRound(next, index) {
  const dots = [];
  for (let i = 0; i < ROUNDS[index]; i += 1) {
    const star = i < STARS;
    const fire = !star && i < STARS + FIRES[index];
    const r = star || fire ? STAR : DOT;
    let a;
    let b;
    let length;
    do {
      a = next() * 2 - 1;
      b = next() * 2 - 1;
      length = a * a + b * b;
    } while (length > 1 || length < 0.05);
    length = Math.sqrt(length);
    const speed = 0.45 + next() * 0.55;
    dots.push({
      x: r + next() * (W - 2 * r), y: r + next() * (H - 2 * r), vx: (a / length) * speed, vy: (b / length) * speed,
      r, star, fire, color: Math.floor(next() * 4), popped: false,
    });
  }
  return { dots, pops: [], sparks: [], tick: 0, tapped: false, popped: 0, done: false };
}

/** How big a pop is now. */
export function sizeOf(pop, tick) {
  const age = tick - pop.born;
  if (age < GROW) {
    const k = 1 - age / GROW;
    return pop.max * (1 - k * k);
  }
  if (age < GROW + HOLD) return pop.max;
  return Math.max(0, pop.max * (1 - (age - GROW - HOLD) / FADE));
}

/** The one tap of a round. False when it was used already. */
export function tap(round, x, y) {
  if (round.tapped || !Number.isFinite(x) || !Number.isFinite(y)) return false;
  round.tapped = true;
  // Whole numbers, so the tap in a link is exactly the tap that was played.
  const at = [Math.round(Math.min(W, Math.max(0, x))), Math.round(Math.min(H, Math.max(0, y)))];
  round.taken = { tick: round.tick, x: at[0], y: at[1] };
  round.pops.push({ x: at[0], y: at[1], born: round.tick, max: REACH.tap, color: 4, first: true });
  return true;
}

function drift(d) {
  d.x += d.vx;
  d.y += d.vy;
  if (d.x < d.r) { d.x = d.r; d.vx = -d.vx; } else if (d.x > W - d.r) { d.x = W - d.r; d.vx = -d.vx; }
  if (d.y < d.r) { d.y = d.r; d.vy = -d.vy; } else if (d.y > H - d.r) { d.y = H - d.r; d.vy = -d.vy; }
}

/** Moves the round on by one tick (1/60 second). Returns the pops that started in it. */
export function step(round) {
  if (round.done || (!round.tapped && round.tick >= LONGEST)) return [];
  round.tick += 1;
  for (const d of round.dots) if (!d.popped) drift(d);
  const fresh = [];
  const landed = [];
  for (const s of round.sparks) {
    s.x += s.vx;
    s.y += s.vy;
    // Off the board a spark lands on its edge, so none is wasted.
    if (s.x < 0 || s.x > W || s.y < 0 || s.y > H || round.tick - s.born >= FLIGHT) {
      s.landed = true;
      landed.push({ x: Math.min(W, Math.max(0, s.x)), y: Math.min(H, Math.max(0, s.y)), born: round.tick, max: REACH.spark, color: s.color, spark: true });
    }
  }
  round.sparks = round.sparks.filter((s) => !s.landed);
  for (const pop of round.pops) {
    const size = sizeOf(pop, round.tick);
    for (const d of round.dots) {
      if (d.popped) continue;
      const dx = d.x - pop.x;
      const dy = d.y - pop.y;
      const reach = size + d.r;
      if (dx * dx + dy * dy > reach * reach) continue;
      d.popped = true;
      round.popped += 1;
      fresh.push({ x: d.x, y: d.y, born: round.tick, max: d.star ? REACH.star : REACH.dot, color: d.color, star: d.star, fire: d.fire });
      if (d.fire) for (const [vx, vy] of WAYS) round.sparks.push({ x: d.x, y: d.y, vx: vx * SPARK, vy: vy * SPARK, born: round.tick, color: d.color });
    }
  }
  round.pops = round.pops.filter((p) => round.tick - p.born < GROW + HOLD + FADE).concat(landed, fresh);
  if (round.tapped && !round.pops.length && !round.sparks.length) round.done = true;
  return fresh;
}

// ---------- a whole game in a link ----------

/** The three taps as 21 letters and digits: when, and where. */
export const packTaps = (taps) => taps.map((t) => [[t.tick, 3], [t.x, 2], [t.y, 2]].map(([n, size]) => n.toString(36).padStart(size, '0')).join('')).join('');

/** The taps of a link, or null when they are not three taps on the board. */
export function readTaps(text) {
  if (typeof text !== 'string' || !/^[0-9a-z]{21}$/.test(text)) return null;
  const taps = [0, 7, 14].map((i) => ({ tick: parseInt(text.slice(i, i + 3), 36), x: parseInt(text.slice(i + 3, i + 5), 36), y: parseInt(text.slice(i + 5, i + 7), 36) }));
  return taps.every((t) => t.tick <= LONGEST && t.x <= W && t.y <= H) ? taps : null;
}

/** Plays a game again from its taps: { score, rounds }. Each round has its score and how many had popped at each tick after the tap. */
export function replay(taps, nextOf) {
  const rounds = taps.map((t, i) => {
    const round = makeRound(nextOf(i), i);
    while (round.tick < t.tick) step(round);
    tap(round, t.x, t.y);
    const curve = [0];
    while (!round.done) {
      step(round);
      curve.push(round.popped);
    }
    return { popped: round.popped, curve };
  });
  return { rounds, score: rounds.reduce((sum, r) => sum + r.popped, 0) };
}

/** Stars for a score, 0 to 3, and how many more dots the next star takes (0 when there is none left). */
export function starsOf(score) {
  const stars = STARS_AT.filter((n) => score >= n).length;
  return { stars, more: stars < 3 ? STARS_AT[stars] - score : 0 };
}

/** A word for how a round went. */
export function cheerOf(popped, of) {
  if (popped === of) return 'Every one!';
  const part = popped / of;
  return part > 0.85 ? 'Huge!' : part > 0.6 ? 'Great chain!' : part > 0.3 ? 'Nice!' : 'Small one!';
}
