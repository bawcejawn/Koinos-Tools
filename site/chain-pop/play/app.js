// Chain Pop, full screen. The rules are in tools/chain-pop/src/chain-pop.js; the frame, sounds and dare link in
// assets/dare.js. No wallet, nothing read from or sent to anywhere; every word is shown as text.
import { best, boom, calm, cheer, dareLink, fit, keepBest, loop, newBoard, note, readScoreDare, rng, stage, verdict } from '../../assets/dare.js';
import { H, MOST, ROUNDS, W, boardOfDay, cheerOf, makeRound, sizeOf, step, tap } from '../../lib/tools/chain-pop/src/chain-pop.js';

const GAME = 'chain-pop';
const PAUSE = 85; // ticks between rounds
// One look today. A board could name another later: only the colours change, never the rules.
const LOOK = {
  field: ['#4a1750', '#0b5753', '#8c2319'],
  board: ['#5e2266', '#0f6b66', '#a52f23'],
  dots: ['#ffc928', '#ff8a73', '#74e6c4', '#8fd0ff', '#fff7e6'],
  ink: '#35103a',
};

const canvas = document.getElementById('board');
const g = canvas.getContext('2d');
const frame = stage();
const { view, at } = fit(canvas, W, H);

let board;
let dare; // { score } to beat, or null
let scores;
let round;
let index;
let playing = false;
let pause = 0; // ticks since a round ended
let arrive = 0; // dots grow in when a round starts, 0 to 1
let shake = 0;
let swell = 0; // the big number swells as it climbs
let aim = null; // the keyboard's aim
let bits = [];

const total = () => scores.reduce((a, b) => a + b, 0);
const FIRST = 'Tap once where it\'s crowded';

function startRound(i) {
  index = i;
  round = makeRound(rng(`${board}:${i}`), i);
  pause = 0;
  swell = 0;
  arrive = calm() ? 1 : 0;
  document.body.style.setProperty('--field', LOOK.field[i]);
  if (i) frame.say(`Round ${i + 1}`, 'One tap. Go!');
  else if (dare) frame.say(`Beat ${dare.score}`, `Your friend's dots. ${FIRST}`);
  else frame.say('Chain Pop', FIRST);
}

function start(name, friend = null) {
  board = name;
  dare = friend;
  scores = [];
  bits = [];
  playing = true;
  frame.close();
  startRound(0);
  canvas.focus({ preventScroll: true });
}

function fire(x, y) {
  if (!playing || pause || !tap(round, x, y)) return;
  aim = null;
  frame.hush();
  boom();
  note(0, { volume: 0.2 });
  shake = 6;
}

canvas.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  canvas.focus({ preventScroll: true });
  const p = at(e);
  fire(p.x, p.y);
});
const MOVES = { ArrowLeft: [-14, 0], ArrowRight: [14, 0], ArrowUp: [0, -14], ArrowDown: [0, 14] };
canvas.addEventListener('keydown', (e) => {
  const move = MOVES[e.key];
  if (!move && e.key !== ' ' && e.key !== 'Enter') return;
  e.preventDefault();
  if (e.repeat && !move) return;
  aim ??= { x: W / 2, y: H / 2 };
  if (move) aim = { x: Math.min(W, Math.max(0, aim.x + move[0])), y: Math.min(H, Math.max(0, aim.y + move[1])) };
  else fire(aim.x, aim.y);
});

function burst(pop) {
  const count = calm() ? 0 : pop.star ? 16 : 8;
  for (let i = 0; i < count; i += 1) {
    const angle = Math.random() * 2 * Math.PI;
    const speed = 1.5 + Math.random() * (pop.star ? 6 : 4);
    bits.push({ x: pop.x, y: pop.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, life: 1, color: LOOK.dots[pop.color], size: 2 + Math.random() * 4 });
  }
}
function confetti(count) {
  if (calm()) return;
  for (let i = 0; i < count; i += 1) {
    bits.push({ x: Math.random() * W, y: -10 - Math.random() * 80, vx: Math.random() * 2 - 1, vy: 2 + Math.random() * 4, life: 1.7, color: LOOK.dots[i % 5], size: 4 + Math.random() * 5 });
  }
}

function finish() {
  playing = false;
  const score = total();
  const before = best(GAME);
  const isBest = keepBest(GAME, score) && before > 0;
  const won = dare && score > dare.score;
  const again = { label: dare && !won ? 'Try again' : 'Same dots again', press: () => start(board, dare), main: Boolean(dare && !won) };
  frame.result({
    title: verdict(score, dare, isBest),
    score,
    under: `of ${MOST}${before >= score ? `. Your best is ${before}` : ''}`,
    rows: scores.map((s, i) => ({ label: `Round ${i + 1}`, text: `${s} of ${ROUNDS[i]}`, part: s / ROUNDS[i] })),
    dare: {
      label: won ? 'Send it back' : 'Dare a friend',
      text: `I popped ${score} on Chain Pop. Same dots, one tap each round. Your turn:`,
      link: dareLink(board, score),
    },
    buttons: [again, { label: 'New dots', press: () => start(newBoard()) }],
  });
}

function endOfRound() {
  pause += 1;
  if (pause === 1) {
    scores.push(round.popped);
    const part = round.popped / ROUNDS[index];
    frame.say(cheerOf(round.popped, ROUNDS[index]), `${round.popped} of ${ROUNDS[index]}`);
    if (part > 0.6) {
      cheer();
      confetti(part > 0.85 ? 90 : 40);
    }
  }
  if (pause === PAUSE) {
    if (index < ROUNDS.length - 1) startRound(index + 1);
    else finish();
  }
}

function tick() {
  if (playing && round.done) endOfRound();
  else if (playing) {
    const fresh = step(round);
    fresh.forEach((pop, i) => {
      if (i < 4) note((round.popped - fresh.length + i) / 2, pop.star ? { volume: 0.2, seconds: 0.5, type: 'square', late: i * 0.02 } : { volume: 0.13, late: i * 0.02 });
      if (pop.star) boom(0.3);
      shake = pop.star ? Math.min(14, shake + 7) : Math.min(9, shake + 1.2);
      burst(pop);
    });
  }
  swell += (round.popped - swell) * 0.15;
  shake *= 0.86;
  arrive = Math.min(1, arrive + 0.06);
  for (const b of bits) {
    b.x += b.vx;
    b.y += b.vy;
    b.vx *= 0.97;
    b.vy = b.vy * 0.97 + 0.08;
    b.life -= 0.022;
  }
  bits = bits.filter((b) => b.life > 0);
}

// ---------- drawing ----------

function disc(x, y, r, color) {
  g.fillStyle = color;
  g.beginPath();
  g.arc(x, y, r, 0, 2 * Math.PI);
  g.fill();
}

/** Every dot is a small face. It looks at the nearest pop, and gasps when that is close. */
function face(d) {
  const r = d.r * arrive;
  if (r <= 0) return;
  let look = [d.vx, d.vy];
  let near = Infinity;
  for (const p of round.pops) {
    const away = Math.hypot(p.x - d.x, p.y - d.y);
    if (away < near) {
      near = away;
      look = [(p.x - d.x) / (away || 1), (p.y - d.y) / (away || 1)];
    }
  }
  const gasp = near < 130;
  if (d.star) {
    g.fillStyle = '#fff';
    g.beginPath();
    for (let i = 0; i < 20; i += 1) {
      const angle = i * (Math.PI / 10) + (calm() ? 0 : round.tick * 0.02);
      const far = i % 2 ? r * 1.05 : r * 1.5;
      g.lineTo(d.x + Math.cos(angle) * far, d.y + Math.sin(angle) * far);
    }
    g.fill();
  }
  disc(d.x, d.y + r * 0.18, r, 'rgb(0 0 0 / .2)');
  disc(d.x, d.y, r, LOOK.dots[d.color]);
  disc(d.x - r * 0.3, d.y - r * 0.45, r * 0.24, 'rgb(255 255 255 / .6)');
  for (const side of [-1, 1]) {
    disc(d.x + side * r * 0.36, d.y, r * (gasp ? 0.33 : 0.27), '#fff');
    disc(d.x + side * r * 0.36 + look[0] * r * 0.12, d.y + look[1] * r * 0.12, r * 0.15, LOOK.ink);
  }
  g.fillStyle = LOOK.ink;
  g.beginPath();
  if (gasp) g.arc(d.x, d.y + r * 0.52, r * 0.18, 0, 2 * Math.PI);
  else g.arc(d.x, d.y + r * 0.36, r * 0.22, 0, Math.PI);
  g.fill();
}

function drawPop(p) {
  const size = sizeOf(p, round.tick);
  g.globalAlpha = 0.42;
  disc(p.x, p.y, size, LOOK.dots[p.color]);
  g.globalAlpha = 0.95;
  g.strokeStyle = LOOK.dots[p.color];
  g.lineWidth = p.star || p.first ? 5 : 3;
  g.beginPath();
  g.arc(p.x, p.y, size, 0, 2 * Math.PI);
  g.stroke();
  g.globalAlpha = 1;
}

function draw() {
  const { ratio, k, x, y, width, height } = view;
  const jolt = calm() ? 0 : shake;
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  g.fillStyle = LOOK.field[index];
  g.fillRect(0, 0, width, height);
  g.setTransform(ratio * k, 0, 0, ratio * k, ratio * (x + (Math.random() - 0.5) * jolt), ratio * (y + (Math.random() - 0.5) * jolt));
  g.fillStyle = LOOK.board[index];
  g.beginPath();
  if (g.roundRect) g.roundRect(-4, -4, W + 8, H + 8, 22);
  else g.rect(-4, -4, W + 8, H + 8);
  g.fill();
  if (round.tapped) {
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = 'rgb(255 255 255 / .22)';
    g.font = `700 ${190 * (1 + Math.min(0.25, Math.max(0, round.popped - swell) * 0.05))}px Rubik, sans-serif`;
    g.fillText(String(round.popped), W / 2, H / 2);
  }
  round.pops.forEach(drawPop);
  for (const d of round.dots) if (!d.popped) face(d);
  for (const b of bits) {
    g.globalAlpha = Math.min(1, b.life);
    g.fillStyle = b.color;
    g.fillRect(b.x - b.size / 2, b.y - b.size / 2, b.size, b.size);
  }
  g.globalAlpha = 1;
  if (aim) {
    g.strokeStyle = '#fff';
    g.lineWidth = 3;
    g.beginPath();
    g.arc(aim.x, aim.y, 18, 0, 2 * Math.PI);
    g.moveTo(aim.x - 26, aim.y);
    g.lineTo(aim.x + 26, aim.y);
    g.moveTo(aim.x, aim.y - 26);
    g.lineTo(aim.x, aim.y + 26);
    g.stroke();
  }
  const sofar = total() + (pause || !playing ? 0 : round.popped);
  frame.score(dare ? `${sofar} popped, beat ${dare.score}` : `${sofar} popped`);
}

// ---------- go ----------

function open() {
  const friend = readScoreDare(location.hash, MOST);
  if (friend) start(friend.board, friend);
  else start(boardOfDay(Date.now()));
}
addEventListener('hashchange', open);
open();
loop(tick, draw);
