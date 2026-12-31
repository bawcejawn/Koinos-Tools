// Chain Pop's rules: drifting dots, one tap, and a pop that spreads. No drawing, no clock and no chance of its own, and only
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
const REACH = Object.freeze({ tap: 76, dot: 48, star: 90 });

/** Today's board, the same for everyone (it changes at midnight UTC). */
export const boardOfDay = (ms) => `d${Math.floor(ms / 86_400_000).toString(36).padStart(4, '0').slice(-4)}`;

/** One round. `next` gives numbers from 0 to 1 and decides where every dot starts (rng() of site/assets/dare.js). */
export function makeRound(next, index) {
  const dots = [];
  for (let i = 0; i < ROUNDS[index]; i += 1) {
    const star = i < STARS;
    const r = star ? STAR : DOT;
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
      r, star, color: Math.floor(next() * 4), popped: false,
    });
  }
  return { dots, pops: [], tick: 0, tapped: false, popped: 0, done: false };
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
  round.pops.push({ x: Math.min(W, Math.max(0, x)), y: Math.min(H, Math.max(0, y)), born: round.tick, max: REACH.tap, color: 4, first: true });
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
  if (round.done) return [];
  round.tick += 1;
  for (const d of round.dots) if (!d.popped) drift(d);
  const fresh = [];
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
      fresh.push({ x: d.x, y: d.y, born: round.tick, max: d.star ? REACH.star : REACH.dot, color: d.color, star: d.star });
    }
  }
  round.pops = round.pops.filter((p) => round.tick - p.born < GROW + HOLD + FADE).concat(fresh);
  if (round.tapped && !round.pops.length) round.done = true;
  return fresh;
}

/** A word for how a round went. */
export function cheerOf(popped, of) {
  if (popped === of) return 'Every one!';
  const part = popped / of;
  return part > 0.85 ? 'Huge!' : part > 0.6 ? 'Great chain!' : part > 0.3 ? 'Nice!' : 'Small one!';
}
