// Gem Minute's rules: gems fall into a tray, two of a kind join into a bigger one, for 60 seconds. No drawing, no clock and no
// chance of its own, and only + - * / and Math.sqrt, so the same gems and the same drops give the same score on every phone.
// `deal(name)` gives a list of numbers from 0 to 1 that depends only on the name: rng() of site/assets/dare.js.

export const W = 360;
export const H = 590;
export const TICKS = 60; // a second
export const MOST = 999_999; // no game comes near it: a link that says more is made up
export const LENGTH = 60 * TICKS;
export const RUSH = 10 * TICKS; // the last ten seconds count double
export const LINE = 136; // gems resting above this line spill
export const HANG = 44; // height of the gem in your hand
export const WAIT = 28; // ticks between two drops
export const CHAIN = 50; // a joined gem that joins again within this many ticks makes a chain
export const TOP_CHAIN = 9;
export const PULL = 4 * TICKS; // how long matching gems fly together once the rush meter is full
export const METER = 22; // what the first full meter takes; the next ones take MORE more each time
const MORE = 8;
const PULL_CHAIN = 2; // a chain the magnet makes for you stops at two, so a careful tray still wins
export const SPILL_WAIT = 2 * TICKS;
export const SPILL_COST = 500;

/** The gems, small to large. Two of a kind join into the next; two of the last burst. */
export const GEMS = Object.freeze([
  { name: 'Garnet', r: 18, points: 10 },
  { name: 'Citrine', r: 25, points: 15 },
  { name: 'Turquoise', r: 33, points: 25 },
  { name: 'Rose quartz', r: 43, points: 40 },
  { name: 'Sapphire', r: 54, points: 70 },
  { name: 'Emerald', r: 67, points: 120 },
  { name: 'Amethyst', r: 82, points: 200 },
  { name: 'Diamond', r: 98, points: 400 },
].map(Object.freeze));
export const STAR = -1; // joins with whatever gem it touches first
const STAR_R = 19;
const BURST = 1000;

const GRAVITY = 0.42;
const STEPS = 3; // small steps in a tick
const ROUNDS = 3; // rounds of pushing gems apart in a small step
const DRAG = 0.995;
const STRONG = 1.1; // how hard the magnet pulls
const PULLED = 3; // the biggest gems it moves: the big ones stay up to you

/** Today's gems, the same for everyone (they change at midnight UTC). */
export const boardOfDay = (ms) => `d${Math.floor(ms / 86_400_000).toString(36).padStart(4, '0').slice(-4)}`;

export const radius = (kind) => (kind === STAR ? STAR_R : GEMS[kind].r);

/** The order the gems come in. Every tenth one is a star. */
function* order(next) {
  for (let i = 1; ; i += 1) {
    const n = next();
    if (i % 10 === 0) yield STAR;
    else if (i <= 3) yield 0;
    else yield n < 0.45 ? 0 : n < 0.8 ? 1 : 2;
  }
}

/** A new game on a board (its name). The same name always gives the same gems in the same order. */
export function newGame(board, deal) {
  const line = order(deal(`gem-minute:${board}`));
  const g = {
    line, hand: line.next().value, next: line.next().value,
    gems: [], id: 0, tick: 0, ready: 0, score: 0,
    joins: 0, bestChain: 0, biggest: 0, spills: 0, drops: [], bonus: 0, meter: 0, need: METER, pullEnds: 0, pulls: 0, pace: [], done: false,
  };
  // A few gems are in the tray already, so the first drop can join something. No two neighbours are alike.
  const set = deal(`gem-minute:${board}:tray`);
  for (let i = 0, was = -1; i < 6; i += 1) {
    let kind = Math.floor(set() * 3);
    if (kind === was) kind = (kind + 1) % 3;
    was = kind;
    g.gems.push(gem(g, kind, 30 + 60 * i, H - radius(kind), 0, 0));
  }
  return g;
}

/** Where a drop at x lands inside the walls. */
export const aim = (kind, x) => {
  const r = radius(kind);
  return Math.min(W - r, Math.max(r, Math.round(x)));
};

export const canDrop = (g) => !g.done && g.tick >= g.ready;

/** Lets go of the gem in hand. False when it is too soon. */
export function drop(g, x) {
  if (!canDrop(g) || !Number.isFinite(x)) return false;
  const kind = g.hand;
  const at = aim(kind, x);
  g.drops.push([g.tick, at]);
  g.gems.push(gem(g, kind, at, HANG, 0, 5));
  g.hand = g.next;
  g.next = g.line.next().value;
  g.ready = g.tick + WAIT;
  return true;
}

function gem(g, kind, x, y, vx, vy) {
  g.id += 1;
  return { id: g.id, kind, r: radius(kind), x, y, px: x, py: y, vx, vy, turn: 0, born: g.tick, chain: 0, high: 0, gone: false };
}

const chainOf = (g, o) => (g.tick - o.born <= CHAIN ? o.chain : 0);
/** Is the magnet on? */
export const pulling = (g) => g.tick < g.pullEnds;
export const rushing = (g) => g.tick >= LENGTH - RUSH;

function join(g, a, b, events) {
  a.gone = true; b.gone = true;
  const kind = a.kind === STAR ? b.kind : a.kind;
  const chain = Math.min(pulling(g) ? PULL_CHAIN : TOP_CHAIN, Math.max(chainOf(g, a), chainOf(g, b)) + 1);
  g.bestChain = Math.max(g.bestChain, chain);
  g.joins += 1;
  if (!pulling(g)) g.meter += chain * 2 - 1;
  const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
  const last = kind === GEMS.length - 1;
  const made = kind + 1;
  const points = (last ? BURST : GEMS[made].points) * chain * (rushing(g) ? 2 : 1);
  g.score += points;
  let r = GEMS[kind].r * 2;
  if (!last) {
    const n = gem(g, made, Math.min(W - GEMS[made].r, Math.max(GEMS[made].r, x)), Math.min(H - GEMS[made].r, y), (a.vx + b.vx) / 2, (a.vy + b.vy) / 2 - 1.5);
    n.chain = chain;
    g.gems.push(n);
    g.biggest = Math.max(g.biggest, made);
    r = n.r;
  }
  // A little push outwards, so one join often sets off the next.
  const reach = r + 46, push = last ? 8 : 1 + made * 0.2;
  for (const o of g.gems) {
    if (o.gone || o.id === g.id) continue;
    const dx = o.x - x, dy = o.y - y, d = Math.sqrt(dx * dx + dy * dy) || 1;
    if (d > reach + o.r) continue;
    const k = push * (1 - d / (reach + o.r + 1));
    o.vx += dx / d * k; o.vy += dy / d * k;
  }
  events.push({ type: last ? 'burst' : 'join', x, y, kind: last ? kind : made, points, chain, star: a.kind === STAR || b.kind === STAR });
}

const matches = (a, b) => (a.kind === STAR) !== (b.kind === STAR) || (a.kind === b.kind && a.kind !== STAR);

// While the magnet is on, every small gem is drawn to the nearest one it can join with.
function pull(g) {
  for (const a of g.gems) {
    if (a.kind > PULLED) continue;
    let to = null, near = 0;
    for (const b of g.gems) {
      if (b === a || !matches(a, b)) continue;
      const dx = b.x - a.x, dy = b.y - a.y, dd = dx * dx + dy * dy;
      if (!to || dd < near) { to = b; near = dd; }
    }
    if (!to) continue;
    const d = Math.sqrt(near) || 1;
    a.vx += (to.x - a.x) / d * STRONG; a.vy += (to.y - a.y) / d * STRONG;
  }
}

function physics(g, events) {
  const dt = 1 / STEPS;
  for (let s = 0; s < STEPS; s += 1) {
    const list = g.gems;
    for (const o of list) {
      o.vy += GRAVITY * dt;
      o.vx *= DRAG; o.vy *= DRAG;
      o.px = o.x; o.py = o.y;
      o.x += o.vx * dt; o.y += o.vy * dt;
    }
    const joined = [];
    for (let k = 0; k < ROUNDS; k += 1) {
      for (let i = 0; i < list.length; i += 1) {
        const a = list[i];
        for (let j = i + 1; j < list.length; j += 1) {
          const b = list[j];
          const dx = b.x - a.x, dy = b.y - a.y, sum = a.r + b.r;
          if (dx >= sum || dx <= -sum || dy >= sum || dy <= -sum) continue;
          const dd = dx * dx + dy * dy;
          if (dd >= sum * sum) continue;
          if (k === 0 && matches(a, b)) joined.push([a, b]);
          const d = Math.sqrt(dd) || 0.001;
          const over = (sum - d) / d;
          const ma = a.r * a.r, mb = b.r * b.r, all = ma + mb;
          a.x -= dx * over * mb / all; a.y -= dy * over * mb / all;
          b.x += dx * over * ma / all; b.y += dy * over * ma / all;
        }
      }
      for (const o of list) {
        if (o.x < o.r) o.x = o.r; else if (o.x > W - o.r) o.x = W - o.r;
        if (o.y > H - o.r) o.y = H - o.r;
      }
    }
    for (const o of list) {
      // The speed is what the gem really moved, so a gem that is held up comes to rest.
      const vx = (o.x - o.px) / dt, vy = (o.y - o.py) / dt;
      const floor = o.y >= H - o.r - 0.01;
      o.vx = Math.max(-14, Math.min(14, vx)) * (floor ? 0.985 : 1);
      o.vy = Math.max(-14, Math.min(14, vy));
      o.turn += o.vx * dt / o.r;
    }
    for (const [a, b] of joined) if (!a.gone && !b.gone) join(g, a, b, events);
    if (joined.length) g.gems = g.gems.filter((o) => !o.gone);
  }
}

// Too full: the small gems crack to make room, your hand stops for two seconds, and it costs points and the rush meter.
// Never while the magnet is on: it throws gems about, and that is not your doing.
function spill(g, events) {
  if (pulling(g)) { for (const o of g.gems) o.high = 0; return; }
  let over = false;
  for (const o of g.gems) {
    if (g.tick - o.born > 45 && o.y - o.r < LINE) o.high += 1; else o.high = 0;
    if (o.high > 50) over = true;
  }
  if (!over) return;
  const lost = g.gems.filter((o) => o.kind <= 1 || o.high > 0);
  for (const o of lost) o.gone = true;
  g.gems = g.gems.filter((o) => !o.gone);
  g.spills += 1;
  g.meter = 0;
  const cost = Math.min(g.score, SPILL_COST);
  g.score -= cost;
  g.ready = g.tick + SPILL_WAIT;
  events.push({ type: 'spill', gems: lost, cost });
}

/** Moves the game on by one tick and returns what happened in it. */
export function step(g) {
  if (g.done) return [];
  const events = [];
  g.tick += 1;
  if (g.meter >= g.need) {
    g.meter = 0; g.need += MORE; g.pulls += 1; g.pullEnds = g.tick + PULL;
    events.push({ type: 'magnet' });
  }
  if (pulling(g)) pull(g);
  physics(g, events);
  spill(g, events);
  if (g.tick % MARK === 0) g.pace.push(g.score);
  if (g.tick >= LENGTH) {
    // Time is up: every gem left in the tray pays once more.
    g.done = true;
    for (const o of g.gems) g.bonus += o.kind === STAR ? 0 : GEMS[o.kind].points;
    g.score += g.bonus;
    events.push({ type: 'end' });
  }
  return events;
}

// ---------- racing a friend ----------

const MARK = 5 * TICKS; // the score is noted every five seconds, and goes along in the dare link
const MARKS = LENGTH / MARK;

/** The noted scores as 36 letters and digits. */
export const paceText = (g) => g.pace.map((n) => Math.min(46_655, n / 5).toString(36).padStart(3, '0')).join('');

/** The noted scores from a link, or null when they are not that. A link can say anything: it only moves the friend's number. */
export function readPace(text) {
  if (!/^[0-9a-z]+$/.test(text ?? '') || text.length !== MARKS * 3) return null;
  return Array.from({ length: MARKS }, (_, i) => parseInt(text.slice(i * 3, i * 3 + 3), 36) * 5);
}

/** The friend's score at a moment of the game, drawn straight between two notes. */
export function friendAt(pace, tick) {
  const i = Math.min(MARKS - 1, Math.floor(tick / MARK));
  const from = i ? pace[i - 1] : 0;
  return Math.round((from + (pace[i] - from) * Math.min(1, tick / MARK - i)) / 5) * 5;
}

/** What a score is called, and the next name to reach. */
export const RANKS = Object.freeze([[0, 'Pebble finder'], [3000, 'Polisher'], [5000, 'Gem cutter'], [8000, 'Jeweller'], [12_000, 'Gem master'], [18_000, 'Gem legend']]);
export function rankOf(score) {
  let i = 0;
  while (i + 1 < RANKS.length && score >= RANKS[i + 1][0]) i += 1;
  return { name: RANKS[i][1], from: RANKS[i][0], next: RANKS[i + 1] ?? null };
}

/** Plays a list of [tick, x] drops from the start: how a score can be checked. */
export function replay(board, drops, deal) {
  const g = newGame(board, deal);
  let i = 0;
  while (!g.done) {
    while (i < drops.length && drops[i][0] === g.tick) { if (!drop(g, drops[i][1])) return null; i += 1; }
    step(g);
  }
  return i === drops.length ? g : null;
}
