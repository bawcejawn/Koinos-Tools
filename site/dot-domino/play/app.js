// Dot Domino, full screen. The rules are in tools/dot-domino/src/dot-domino.js; the frame, sounds and dare link in
// assets/dare.js. No wallet, nothing read from or sent to anywhere; every word is shown as text.
import { best, boardOfDay, boom, buzz, calm, cheer, dareLink, fit, keepBest, loop, newBoard, note, readDare, rng, squares, stage, verdict } from '../../assets/dare.js';
import { H, ROUNDS, W, cheerOf, makeRound, packTaps, readTaps, replay, sizeOf, starsOf, step, tap } from '../../lib/tools/dot-domino/src/dot-domino.js';

const GAME = 'dot-domino';
const NAME = 'Dot Domino';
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
let dare; // whom to beat, or null: { score, taps, rounds, own }, played again from the taps in the link
let watch = false; // true while the friend's game plays by itself
let taps;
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
let words = []; // small words that float up from a pop
let beat = 0;
let since = 0; // ticks since this round's tap, for the race with the friend

const total = () => scores.reduce((a, b) => a + b, 0);
const FIRST = 'Tap once where it\'s crowded';

function startRound(i) {
  index = i;
  since = 0;
  words = [];
  round = makeRound(rng(`${board}:${i}`), i);
  // A friend who waited long before tapping: skip most of the wait.
  while (watch && round.tick < dare.taps[i].tick - 90) step(round);
  pause = 0;
  swell = 0;
  arrive = calm() ? 1 : 0;
  document.body.style.setProperty('--field', LOOK.field[i]);
  if (i) frame.say(`Round ${i + 1}`, 'One tap. Go!');
  else if (watch) frame.say('Watch this', `${dare.score} popped`);
  else if (dare) frame.say(`Beat ${dare.score}`, `${dare.own ? 'That was you' : 'Your friend\'s dots'}. ${FIRST}`);
  else frame.say(NAME, FIRST);
}

function start(name, friend = null, watching = false) {
  board = name;
  dare = friend;
  watch = watching;
  scores = [];
  taps = [];
  bits = [];
  playing = true;
  frame.close();
  startRound(0);
  canvas.focus({ preventScroll: true });
}

function fire(x, y) {
  if (!playing || pause || !tap(round, x, y)) return;
  taps.push(round.taken);
  aim = null;
  frame.hush();
  boom();
  buzz(15);
  note(0, { volume: 0.2 });
  shake = 6;
}

canvas.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  canvas.focus({ preventScroll: true });
  const p = at(e);
  if (!watch) fire(p.x, p.y);
});
const MOVES = { ArrowLeft: [-14, 0], ArrowRight: [14, 0], ArrowUp: [0, -14], ArrowDown: [0, 14] };
canvas.addEventListener('keydown', (e) => {
  const move = MOVES[e.key];
  if (!move && e.key !== ' ' && e.key !== 'Enter') return;
  e.preventDefault();
  if (watch || (e.repeat && !move)) return;
  aim ??= { x: W / 2, y: H / 2 };
  if (move) aim = { x: Math.min(W, Math.max(0, aim.x + move[0])), y: Math.min(H, Math.max(0, aim.y + move[1])) };
  else fire(aim.x, aim.y);
});

function burst(pop) {
  const count = calm() ? 0 : pop.star || pop.fire ? 16 : 8;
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

/** What this game leaves for the next one to beat. */
const mine = () => ({ ...replay(taps, (i) => rng(`${board}:${i}`)), taps, own: true });

function finish() {
  playing = false;
  if (watch) {
    start(board, dare);
    return;
  }
  const score = total();
  const before = best(GAME);
  const isBest = keepBest(GAME, score) && before > 0;
  const won = dare && score > dare.score;
  const friend = dare && !dare.own ? dare : null;
  const { stars, more } = starsOf(score);
  const next = more ? `${more} more for ${['a star', 'two stars', 'three stars'][stars]}` : 'All three stars!';
  const row = document.createElement('p');
  row.className = 'dare-number is-words';
  row.textContent = '★'.repeat(stars) + '☆'.repeat(3 - stars);
  row.setAttribute('role', 'img');
  row.setAttribute('aria-label', `${stars} of 3 stars`);
  const buttons = [{ label: friend && !won ? 'Try again' : 'Same dots again', press: () => start(board, friend ?? mine()), main: Boolean(friend && !won) }];
  if (friend) buttons.push({ label: 'Watch their game', press: () => start(board, friend, true) });
  buttons.push({ label: 'New dots', press: () => start(newBoard()) });
  frame.result({
    title: verdict(score, dare, isBest),
    score,
    under: `${next}${before > score ? `. Your best is ${before}` : ''}`,
    rows: scores.map((s, i) => ({ label: `Round ${i + 1}`, text: friend ? `You ${s}, friend ${friend.rounds[i].popped}` : `${s} of ${ROUNDS[i]}`, part: s / ROUNDS[i] })),
    picture: row,
    dare: {
      label: friend && won ? 'Send it back' : 'Dare a friend',
      text: `${friend && won ? `I beat your ${friend.score} on ${NAME} with ${score}! Your turn.` : `I popped ${score} on ${NAME}. Same dots, one tap each round. Can you beat it?`}\n${scores.map((s, i) => `${squares(s / ROUNDS[i], ['🟪', '🟩', '🟥'][i])} ${s} of ${ROUNDS[i]}\n`).join('')}`,
      link: dareLink(board, packTaps(taps)),
    },
    buttons,
  });
  if (won || stars === 3) confetti(120);
}

function endOfRound() {
  pause += 1;
  if (pause === 1) {
    scores.push(round.popped);
    const part = round.popped / ROUNDS[index];
    const lead = dare && !watch ? round.popped - dare.rounds[index].popped : 0;
    const race = dare && !watch ? (lead > 0 ? `, ${lead} ahead` : lead < 0 ? `, ${-lead} behind` : ', a tie') : '';
    frame.say(cheerOf(round.popped, ROUNDS[index]), `${round.popped} of ${ROUNDS[index]}${race}`);
    if (part > 0.6) {
      cheer();
      buzz(part === 1 ? [30, 40, 30, 40, 80] : 30);
      confetti(part === 1 ? 200 : part > 0.85 ? 90 : 40);
    }
  }
  if (pause === PAUSE) {
    if (index < ROUNDS.length - 1) startRound(index + 1);
    else finish();
  }
}

/** The last pops are fading and nothing new has popped for a while: will they still catch one? Time slows down. */
const tense = () => playing && round.tapped && !round.done && !round.sparks.length && round.popped > 5 && round.popped < ROUNDS[index] && round.pops.every((p) => round.tick - p.born > 58);

function tick() {
  beat += 1;
  const slow = tense() && !calm();
  if (playing && round.done) endOfRound();
  else if (playing && !(slow && beat % 2)) {
    if (watch && !round.tapped && round.tick === dare.taps[index].tick) fire(dare.taps[index].x, dare.taps[index].y);
    const before = round.popped;
    const fresh = step(round);
    if (round.tapped) since += 1;
    if (slow && fresh.length) {
      words.push({ x: fresh[0].x, y: fresh[0].y, text: 'Saved!', life: 1 });
      buzz(20);
    }
    const tens = Math.floor(round.popped / 10);
    if (fresh.length && tens > Math.floor(before / 10)) words.push({ x: fresh[0].x, y: fresh[0].y, text: `${tens * 10}!`, life: 1 });
    fresh.forEach((pop, i) => {
      if (i < 4) note((round.popped - fresh.length + i) / 2, pop.star ? { volume: 0.2, seconds: 0.5, type: 'square', late: i * 0.02 } : { volume: 0.13, late: i * 0.02 });
      if (pop.star || pop.fire) {
        boom(0.3);
        buzz(10);
      }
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
  for (const w of words) {
    w.y -= 0.7;
    w.life -= 0.018;
  }
  words = words.filter((w) => w.life > 0);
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
  if (d.fire) { // six short rays, the ways its sparks will fly
    g.strokeStyle = '#ffc928';
    g.lineWidth = 4;
    g.beginPath();
    for (let i = 0; i < 6; i += 1) {
      const [x, y] = [Math.cos(i * Math.PI / 3), Math.sin(i * Math.PI / 3)];
      g.moveTo(d.x + x * r, d.y + y * r);
      g.lineTo(d.x + x * r * 1.6, d.y + y * r * 1.6);
    }
    g.stroke();
  }
  disc(d.x, d.y + r * 0.18, r, 'rgb(0 0 0 / .2)');
  disc(d.x, d.y, r, d.fire ? '#ff5a4d' : LOOK.dots[d.color]);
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
  for (const p of round.sparks) {
    g.strokeStyle = '#ffe9a8';
    g.lineWidth = 5;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(p.x - p.vx * 4, p.y - p.vy * 4);
    g.lineTo(p.x, p.y);
    g.stroke();
  }
  // Where the friend tapped, shown only once you have tapped yourself.
  if (dare && !watch && round.tapped) {
    const spot = dare.taps[index];
    g.strokeStyle = '#fff';
    g.lineWidth = 3;
    g.setLineDash([6, 6]);
    g.beginPath();
    g.arc(spot.x, spot.y, 20, 0, 2 * Math.PI);
    g.stroke();
    g.setLineDash([]);
  }
  for (const d of round.dots) if (!d.popped) face(d);
  for (const b of bits) {
    g.globalAlpha = Math.min(1, b.life);
    g.fillStyle = b.color;
    g.fillRect(b.x - b.size / 2, b.y - b.size / 2, b.size, b.size);
  }
  g.globalAlpha = 1;
  g.textAlign = 'center';
  for (const w of words) {
    g.globalAlpha = Math.min(1, w.life * 2);
    g.font = '700 30px Rubik, sans-serif';
    g.lineWidth = 6;
    g.lineJoin = 'round';
    g.strokeStyle = 'rgb(0 0 0 / .45)';
    const x = Math.min(W - 50, Math.max(50, w.x));
    g.strokeText(w.text, x, w.y);
    g.fillStyle = '#fff';
    g.fillText(w.text, x, w.y);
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
  if (watch) frame.score(`Your friend: ${sofar}`);
  else if (dare && playing) {
    // Their count at the same moment after the tap, so the race is live.
    const done = pause ? index + 1 : index;
    const { curve } = dare.rounds[index];
    const theirs = dare.rounds.slice(0, done).reduce((a, b) => a + b.popped, 0) + (pause ? 0 : curve[Math.min(since, curve.length - 1)]);
    frame.score(`You ${sofar} · ${dare.own ? 'Before' : 'Friend'} ${theirs}`);
  } else frame.score(`${sofar} popped`);
}

// ---------- go ----------

function open() {
  // The link holds the friend's taps, not a score: the score comes from playing them again.
  const f = readDare(location.hash);
  const theirs = f?.length === 2 && /^[a-z0-9]{5}$/.test(f[0]) ? readTaps(f[1]) : null;
  if (theirs) start(f[0], { ...replay(theirs, (i) => rng(`${f[0]}:${i}`)), taps: theirs, own: false });
  else start(boardOfDay());
}
addEventListener('hashchange', open);
open();
loop(tick, draw);
