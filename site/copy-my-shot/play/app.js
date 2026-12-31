// Copy My Shot: drawing, sound and the turns. Every rule about the ball is in copy-my-shot.js.
import * as E from '../../lib/tools/copy-my-shot/src/copy-my-shot.js';
import { calm as lessMotion, dareLink, loop, note, readDare, sounds, stage, boom, cheer } from '../../assets/dare.js';

const $ = (id) => document.getElementById(id), cv = $('c'), g = cv.getContext('2d');
const calm = lessMotion(), ui = stage();
const FIELDS = [['#1d46b8', '#2c5fe0'], ['#b8324a', '#e04a5f'], ['#0c7a5c', '#14996f'], ['#5b35b5', '#7449d6'], ['#b5541a', '#d96a26']];
const PARTS = { 1: '#ff8fc7', 2: '#8df0c8', 3: '#ffffff', a: '#ffa53d', b: '#7cc7ff', c: '#b6ec6a' };
const INK = '#14213d', BALL = '#ffd23f', ROOM = 11; // ROOM: how thick the walls are drawn

// The last court played, kept in this browser. Nothing is lost when it can't be.
const KEY = 'koinos-tools.copy-my-shot.court.v1';
const lastCourt = () => { try { const n = Number(localStorage.getItem(KEY)); return Number.isInteger(n) && E.COURTS[n] ? n : 0; } catch { return 0; } };
const keepCourt = (n) => { try { localStorage.setItem(KEY, String(n)); } catch { /* private window */ } };

/** A quick slide from one pitch to another: the launch, and a ball that drops dead. */
function whoosh(from, to, volume, seconds) {
  const s = sounds();
  if (!s) return;
  const t = s.audio.currentTime, o = s.audio.createOscillator(), v = s.audio.createGain();
  o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(to, t + seconds);
  v.gain.setValueAtTime(volume, t); v.gain.exponentialRampToValueAtTime(0.001, t + seconds);
  o.connect(v).connect(s.out); o.start(t); o.stop(t + seconds);
}

// ---- the game
let court = 0, turn = 1, dare = null;      // dare: the friend's shot, with its route and path
let phase = 'aim';                          // watch, aim, fly, rest, over
let S = null, fate = null;                  // the ball in the air, and how that shot ends
let made = null, tries = 0, wrongAt = -1, best = 0;
let pull = null, drag = null, old = [], friend = [], rest = 0;
let bits = [], rings = [], tail = [], lit = {}, net = 0, shake = 0, squash = [0, 0, 0], eyes = [0, -1], glad = 0, clock = 0;
let view = { k: 1, x: 0, y: 0, r: 1 };

function say(title, sub = '', pop = true) {
  $('title').textContent = title; $('sub').textContent = sub; $('sub').hidden = !sub;
  if (pop) { $('title').classList.remove('pop'); void $('title').offsetWidth; $('title').classList.add('pop'); }
}
function chips(route, right = 0, wrong = -1) {
  const list = [...route].slice(0, 8).map((id, i) => {
    const li = document.createElement('li'), b = document.createElement('b'), name = document.createElement('span');
    b.textContent = i + 1; name.textContent = E.nameOf(id); li.append(b, name);
    li.className = i < right ? 'yes' : i === wrong ? 'no now' : i === right ? 'now' : '';
    return li;
  });
  if (route.length > 8) { const li = document.createElement('li'); li.className = 'more'; li.textContent = `+${route.length - 8}`; list.push(li); }
  $('path').className = route.length > 3 ? 'many' : ''; // many: only the next one is named
  $('path').replaceChildren(...list);
}
function showBalls() {
  $('balls').hidden = !dare; $('court').hidden = !!dare; $('dare').hidden = !!dare || !made;
  $('balls').setAttribute('aria-label', `${E.TRIES - tries} balls left`);
  $('balls').replaceChildren(...Array.from({ length: E.TRIES }, (_, i) => { const li = document.createElement('li'); li.className = i < tries ? 'used' : ''; return li; }));
}
const pathOf = (c, p) => { const s = E.shoot(c, p), list = []; while (!s.done) { E.step(s); if (s.tick % 7 === 0) list.push([s.x, s.y]); } return list; };

function setUp(nextCourt, nextTurn) {
  dare = null; court = nextCourt % E.COURTS.length; turn = nextTurn; made = null; best = 0; old = []; friend = [];
  keepCourt(court);
  toAim(); ui.close(); chips('');
  say(turn > 1 ? 'Your turn to set one' : 'Make a trick shot', 'Pull back anywhere, then let go', false);
  showBalls();
}
function accept(d) {
  const s = E.play(d.court, d.pull);
  dare = { ...d, route: s.route, rim: s.rim, hits: s.hits }; court = d.court; turn = d.turn; tries = 0; old = []; friend = pathOf(d.court, d.pull);
  ui.close(); showBalls(); watch();
}
function watch() {
  say(turn > 1 ? `Shot ${turn} of your rally` : 'Your friend made this shot', 'Watch closely', false);
  chips(dare.route); fly(dare.pull, 'watch');
}
function toAim() { phase = 'aim'; S = fate = pull = drag = null; tail = []; wrongAt = -1; eyes = [0, -1]; }
function myTurn() { toAim(); chips(dare.route); showBalls(); say(tries ? `Ball ${tries + 1} of ${E.TRIES}` : 'Now copy it', tries ? '' : dare.route ? 'Same bounces, same order' : 'Straight in, no bounces', !tries); }

function fly(p, as = 'fly') {
  phase = as; S = E.shoot(court, p); fate = E.play(court, p); fate.pull = p; tail = []; wrongAt = -1; glad = 0;
  if (as === 'fly') { old = pathOf(court, p); }
  whoosh(180, 520, 0.2, 0.18); try { if (as === 'fly') navigator.vibrate?.(12); } catch { /* no buzz */ }
}

function landed() {
  const same = dare && S.made && S.route === dare.route;
  rest = 0;
  if (phase === 'watch') { phase = 'rest'; return; }
  phase = 'rest';
  if (!dare) {
    if (S.made) {
      const near = E.sameNearby(court, fate.pull, S.route), n = S.route.length;
      made = { court, pull: fate.pull, turn, route: S.route, rim: S.rim, hard: near >= 0.4 ? 'Easy' : near >= 0.12 ? 'Hard' : 'Brutal' };
      say(`${E.words(S.route, S.rim)}!`, `${made.hard} to copy${n > best && best ? '. Your trickiest here' : ''}`);
      best = Math.max(best, n); showBalls();
    } else say(['So close. Again!', 'Nope. Again!', 'Almost. Again!'][clock % 3], made ? 'Your last good shot is still ready to send' : 'Pull back anywhere, then let go', false);
    return;
  }
  tries += 1; showBalls();
  if (same) { say('Copied!'); return; }
  const at = E.firstWrong(dare.route, S.route);
  if (S.made && at < 0) say('It went in too early', `It needed the ${E.nameOf(dare.route[S.route.length])} first`);
  else if (at >= dare.route.length) say(S.made ? 'It went in, but not like that' : 'One bounce too many');
  else if (at >= 0) say(`That was the ${E.nameOf(S.route[at])}`, `It had to be the ${E.nameOf(dare.route[at])}`);
  else say('Right bounces, but it missed');
}
function next() {
  if (!dare) { const m = made; toAim(); made = m; return; }
  if (S.made && S.route === dare.route && tries) finish(true);
  else if (tries >= E.TRIES) finish(false);
  else myTurn();
}
function finish(won) {
  phase = 'over'; tail = [];
  ui.result({
    title: won ? 'You copied it!' : 'They got you',
    score: won ? (tries === 1 ? 'First ball' : `${tries} balls`) : 'Not this time',
    under: won ? 'Now set one they can’t copy' : 'Five more balls, or get even with your own shot',
    dare: { label: 'Dare someone else', ...message(dare) },
    buttons: won
      ? [{ label: 'Set the next shot', press: () => setUp(court + 1, turn + 1), main: true }]
      : [{ label: 'Five more balls', press: () => { tries = 0; ui.close(); myTurn(); }, main: true }, { label: 'Set my own shot', press: () => setUp(court + 1, turn + 1) }],
  });
}

// ---- sending
const message = (shot) => ({ text: `${E.words(shot.route, shot.rim)}. Copy my shot:`, link: dareLink(...E.shotFields(shot)), sent: 'Sent? Now see if they can copy it.' });
$('dare').onclick = () => {
  if (!made) return;
  const shot = made, n = shot.route.length;
  phase = 'over'; tail = [];
  ui.result({
    title: 'Send this shot', score: n ? `${n} bounce${n > 1 ? 's' : ''}` : 'Straight in', under: `${shot.hard} to copy. They get five balls.`,
    dare: { label: 'Dare a friend', ...message(shot) },
    buttons: [{ label: 'Make a trickier one', press: () => { ui.close(); toAim(); made = shot; } }, { label: 'New court', press: () => setUp(court + 1, turn) }],
  });
  $('dare-send').click(); // one press sends it: the card is there for what comes next
};
$('court').onclick = () => { if (phase !== 'watch') setUp(court + 1, turn); };

// ---- aiming: pull back anywhere on the screen
const REACH = 1.25; // finger travel, in court units, for one unit of pull
cv.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  if (phase === 'watch') { S = fate; landed(); next(); return; } // tap to skip the replay
  if (phase === 'fly' && (wrongAt >= 0 || !fate.made)) { S = fate; landed(); } // a lost ball needn't be watched to the end
  if (phase === 'rest') next();
  if (phase !== 'aim') return;
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
  try { cv.setPointerCapture(e.pointerId); } catch { /* fine without */ }
});
cv.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  pull = E.cleanPull((e.clientX - drag.x) / view.k / REACH, (e.clientY - drag.y) / view.k / REACH);
});
const letGo = (e) => { if (!drag || e.pointerId !== drag.id) return; const p = pull; drag = pull = null; if (p && e.type === 'pointerup') fly(p); };
cv.addEventListener('pointerup', letGo); cv.addEventListener('pointercancel', letGo);
cv.addEventListener('keydown', (e) => {
  const move = { ArrowLeft: [-3, 0], ArrowRight: [3, 0], ArrowUp: [0, -3], ArrowDown: [0, 3] }[e.key], fire = e.key === ' ' || e.key === 'Enter';
  if (!move && !fire) return;
  e.preventDefault();
  if (phase === 'watch') { S = fate; landed(); next(); return; }
  if (phase === 'rest') next();
  if (phase !== 'aim') return;
  const was = pull ?? [0, 66];
  if (move) pull = E.cleanPull(was[0] + move[0], was[1] + move[1]) ?? was; else { pull = null; fly(was); }
});

// ---- time
function touched(t) {
  const n = S.route.length;
  if (t.id === 'rim') { note(9, { volume: 0.1, seconds: 0.12, type: 'square' }); net = Math.max(net, 0.4); return; }
  lit[t.id] = 1; squash = [1, t.x - S.x, t.y - S.y];
  const hard = Math.min(1, t.hard / 7);
  if (hard > 0.12) {
    note(n + 1, { volume: 0.08 + 0.14 * hard, seconds: 0.3 }); if (PARTS[t.id] && t.id < 'a') note(n + 6, { volume: 0.07, seconds: 0.35, type: 'square' });
    rings.push({ x: t.x, y: t.y, r: 6, l: 1 }); shake = Math.min(9, shake + hard * 4);
    burst(S.x, S.y, calm ? 0 : 4 + Math.round(hard * 7), PARTS[t.id] ?? '#fff', 3);
  }
  if (dare && phase === 'fly') { wrongAt = E.firstWrong(dare.route, S.route); chips(dare.route, wrongAt < 0 ? n : wrongAt, wrongAt); }
  if (dare && phase === 'watch') chips(dare.route, n);
}
function burst(x, y, n, c, v) {
  for (let i = 0; i < n; i += 1) { const a = Math.random() * 6.283, s = v * (0.3 + Math.random()); bits.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, l: 1, c, z: 3 + Math.random() * 4 }); }
}
function party() {
  const good = !dare || phase === 'watch' || S.route === dare.route, [hx, hy] = E.COURTS[court].hoop, n = S.route.length;
  net = 1; glad = good ? 1 : 0; shake = good ? 10 : 4;
  boom();
  if (!good) return;
  cheer();
  if (!calm && phase !== 'watch') { const all = [BALL, '#fff', '#ff8fc7', '#8df0c8', '#ffa53d']; for (const c of all) burst(hx, hy, 9 + 4 * Math.min(n, 6), c, 5); }
}
// One 120th of a second on screen. The ball itself moves only through E.step, so slow motion can't change a shot.
let slow = 0;
function move() {
  if (phase !== 'watch' && phase !== 'fly') return;
  const left = fate.tick - S.tick, big = fate.made && left < 46 && (!dare || phase === 'watch' || fate.route === dare.route);
  if (big) { slow = (slow + 1) % 5; if (slow > 1) return; } // the last moment before the hoop, in slow motion
  const seen = E.step(S);
  for (const t of seen) touched(t);
  eyes = [S.vx, S.vy];
  tail.push([S.x, S.y]); if (tail.length > 22) tail.shift();
  if (S.done) { if (S.made) party(); else whoosh(200, 90, 0.16, 0.25); landed(); }
}
function pass() { // things that only look nice
  clock += 1; shake *= 0.93; squash[0] *= 0.9; net *= 0.965;
  for (const k in lit) lit[k] *= 0.96;
  for (const b of bits) { b.x += b.vx; b.y += b.vy; b.vx *= 0.985; b.vy = b.vy * 0.985 + 0.05; b.l -= 0.012; }
  bits = bits.filter((b) => b.l > 0);
  for (const r of rings) { r.r += 1.6; r.l -= 0.035; } rings = rings.filter((r) => r.l > 0);
  if (phase === 'rest') {
    rest += 1;
    const wait = S.made ? 150 : dare ? 130 : 60;
    if (S.made) { S.y += 1.6; S.x += (E.COURTS[court].hoop[0] - S.x) * 0.06; }
    if (rest > wait) { if (dare && !tries) myTurn(); else next(); }
  }
}

// ---- drawing
g.roundRect ??= function plain(x, y, w, h) { this.rect(x, y, w, h); }; // older phones get square corners
function size() {
  const r = Math.min(devicePixelRatio || 1, 2), w = innerWidth, h = innerHeight, low = h <= 620, top = low ? 78 : 104, foot = low ? 66 : 84;
  cv.width = w * r; cv.height = h * r;
  const k = Math.min((w - 2 * ROOM) / E.W, (h - top - foot - 2 * ROOM) / E.H);
  view = { r, k, w, h, x: (w - E.W * k) / 2, y: top + (h - top - foot - E.H * k) / 2 };
  const side = Math.max(16, view.x - ROOM);
  $('top').style.paddingLeft = `${side}px`; $('top').style.paddingRight = `${Math.max(62, side)}px`;
}
addEventListener('resize', size);
const disc = (x, y, r, c) => { g.fillStyle = c; g.beginPath(); g.arc(x, y, Math.max(0, r), 0, 6.2832); g.fill(); };
const line = (x1, y1, x2, y2, w, c) => { g.strokeStyle = c; g.lineWidth = w; g.lineCap = 'round'; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); };

function ballAt(x, y, scared) {
  const r = E.BALL, s = squash[0] * 0.28, a = Math.atan2(squash[2], squash[1]);
  g.save(); g.translate(x, y); g.rotate(a); g.scale(1 - s, 1 + s); g.rotate(-a);
  disc(0, 0, r, INK); disc(0, 0, r - 2, BALL); disc(-4, -6, 2.6, '#fffb');
  const len = Math.sqrt(eyes[0] ** 2 + eyes[1] ** 2) || 1, ex = eyes[0] / len, ey = eyes[1] / len;
  for (const d of [-1, 1]) {
    if (glad) { g.strokeStyle = INK; g.lineWidth = 2; g.beginPath(); g.arc(d * 4.6 + ex, -0.5, 2.8, 3.4, 6.0); g.stroke(); }
    else { disc(d * 4.6 + ex, -1 + ey, scared ? 4.3 : 3.8, '#fff'); disc(d * 4.6 + ex * 2.6, -1 + ey * 2.6, 2, INK); }
  }
  g.strokeStyle = g.fillStyle = INK; g.lineWidth = 1.8; g.beginPath();
  if (glad) { g.arc(ex, 4, 4, 0, 3.1416); g.fill(); } else if (scared) { g.arc(ex, 6.5 + ey, 2, 0, 6.2832); g.fill(); } else { g.arc(ex, 4 + ey, 3, 0.3, 2.84); g.stroke(); }
  g.restore();
}
function hoopBack(hx, hy) { g.strokeStyle = '#7a1f12'; g.lineWidth = 5; g.beginPath(); g.ellipse(hx, hy, E.HOOP, 8, 0, 3.1416, 6.2832); g.stroke(); }
function hoopFront(hx, hy) {
  const w = E.HOOP, sway = Math.sin(clock * 0.16) * net * 6, drop = 40 + net * 12;
  g.strokeStyle = '#fff'; g.lineWidth = 2; g.lineCap = 'round'; g.beginPath();
  for (let i = 0; i <= 6; i += 1) {
    const a = -1 + i / 3, y0 = hy + 8 * Math.sqrt(Math.max(0, 1 - a * a));
    for (const lean of [-1, 1]) {
      const b = Math.max(-1, Math.min(1, a + lean / 3));
      g.moveTo(hx + a * w, y0); g.quadraticCurveTo(hx + (a + b) / 2 * w * 0.85 + sway, hy + drop * 0.5, hx + b * w * 0.52 + sway, hy + drop);
    }
  }
  g.stroke();
  g.strokeStyle = net > 0.5 ? '#ffd23f' : '#ff5a36'; g.lineWidth = 6; g.beginPath(); g.ellipse(hx, hy, w, 8, 0, 0, 3.1416); g.stroke();
  disc(hx - w, hy, 4.5, '#ff5a36'); disc(hx + w, hy, 4.5, '#ff5a36');
}
function draw() {
  const { r, k, x, y, w, h } = view, c = E.COURTS[court], [dark, light] = FIELDS[court % FIELDS.length], [hx, hy] = c.hoop;
  const jx = calm ? 0 : (Math.random() - 0.5) * shake, jy = calm ? 0 : (Math.random() - 0.5) * shake;
  if (document.body.style.backgroundColor !== dark) document.body.style.backgroundColor = dark;
  g.setTransform(r, 0, 0, r, 0, 0); g.fillStyle = dark; g.fillRect(0, 0, w, h);
  g.setTransform(r * k, 0, 0, r * k, r * (x + jx), r * (y + jy));

  // walls, then the court inside them
  g.fillStyle = INK; g.beginPath(); g.roundRect(-ROOM, -ROOM, E.W + 2 * ROOM, E.H + 2 * ROOM, 14); g.fill();
  g.fillStyle = light; g.fillRect(0, 0, E.W, E.H);
  g.fillStyle = '#ffffff14'; for (let i = 0; i < 4; i += 1) g.fillRect(0, i * 160, E.W, 80);
  g.fillStyle = '#ffffff1c'; g.textAlign = 'center'; g.textBaseline = 'middle'; // the court's name, painted on the back wall
  c.name.split(' ').forEach((word, i, all) => { g.font = `700 ${Math.min(96, 520 / word.length)}px Rubik,sans-serif`; g.fillText(word, E.W / 2, E.H / 2 + (i - (all.length - 1) / 2) * 92); });
  g.fillStyle = '#0002'; g.fillRect(0, E.H - 46, E.W, 46);
  const wall = { L: [-ROOM, 0, ROOM, E.H], R: [E.W, 0, ROOM, E.H], T: [0, -ROOM, E.W, ROOM], F: [0, E.H, E.W, ROOM] };
  for (const [id, box] of Object.entries(wall)) if (lit[id] > 0.03) { g.globalAlpha = lit[id]; g.fillStyle = '#fff'; g.fillRect(...box); g.globalAlpha = 1; }

  // the friend's path helps from the third ball on; your own last try stays as small dots
  if (dare && (phase === 'aim' || phase === 'fly') && tries >= 2) for (const [px, py] of friend) disc(px, py, 3, '#ffffff66');
  if (phase === 'aim') for (const [px, py] of old) disc(px, py, 2, '#0005');

  c.planks.forEach(([x1, y1, x2, y2], i) => {
    const id = 'abc'[i], glow = lit[id] || 0; line(x1, y1 + 3, x2, y2 + 3, 11, '#0004'); line(x1, y1, x2, y2, 11 + glow * 4, INK); line(x1, y1, x2, y2, 7 + glow * 4, glow > 0.4 ? '#fff' : PARTS[id]);
  });
  c.bumpers.forEach(([bx, by, br], i) => {
    const id = String(i + 1), q = br + (lit[id] || 0) * 6; disc(bx, by + 4, q, '#0004'); disc(bx, by, q, INK); disc(bx, by, q - 2.5, PARTS[id]); disc(bx, by, q * 0.6, INK); disc(bx, by, q * 0.6 - 2.5, lit[id] > 0.4 ? '#fff' : PARTS[id]);
  });

  // numbers where the friend's ball bounced
  if (dare && phase !== 'watch') {
    const at = new Map();
    dare.hits.slice(0, 8).forEach((t, i) => { const key = '123'.includes(t.id) ? t.id : i; at.set(key, { x: t.x, y: t.y, n: [...(at.get(key)?.n ?? []), i + 1] }); });
    const got = S && phase !== 'aim' ? (wrongAt < 0 ? S.route.length : wrongAt) : 0;
    g.font = '800 14px Rubik,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const t of at.values()) {
      const px = Math.min(E.W - 15, Math.max(15, t.x)), py = Math.min(E.H - 15, Math.max(15, t.y)), ok = t.n.at(-1) <= got, text = t.n.join(' '), wide = Math.max(24, text.length * 8 + 12);
      g.fillStyle = ok ? '#17a35b' : '#fff'; g.beginPath(); g.roundRect(px - wide / 2, py - 12, wide, 24, 12); g.fill();
      g.fillStyle = ok ? '#fff' : INK; g.fillText(text, px, py + 1);
    }
  }

  hoopBack(hx, hy);
  const [bx, by] = c.ball;
  if (phase === 'aim') {
    disc(bx, by + 2, 21, '#0003');
    if (pull) {
      const s = E.shoot(court, pull), most = dare ? 62 : 88;
      for (let n = 0; n < most && !s.done; n += 1) { if (E.step(s).length && dare) break; if (n % 7 === 5) disc(s.x, s.y, 4.2 - 2.4 * n / most, '#fff'); }
      const px = bx + pull[0] * 0.34, py = by + pull[1] * 0.34; eyes = [-pull[0], -pull[1]];
      line(bx - 17, by, px, py, 5, INK); line(bx + 17, by, px, py, 5, INK);
      ballAt(px, py, Math.abs(pull[0]) + Math.abs(pull[1]) > 95);
    } else {
      glad = 0; ballAt(bx, by - Math.abs(Math.sin(clock * 0.035)) * (calm ? 0 : 5));
      if (!old.length && !dare && !calm) { // show how: a finger pulls back, again and again
        const t = clock % 200 / 200, q = Math.min(1, t * 1.7), fade = t > 0.72 ? 1 - (t - 0.72) / 0.28 : 1;
        g.globalAlpha = Math.max(0, fade) * 0.9; line(bx, by + 16, bx - 10 * q, by + 16 + 44 * q, 5, '#ffffff88'); disc(bx - 10 * q, by + 16 + 44 * q, 11, '#fff'); g.globalAlpha = 1;
      }
    }
    disc(bx - 17, by, 5, INK); disc(bx + 17, by, 5, INK);
  }
  if (S && (phase === 'fly' || phase === 'watch' || phase === 'rest')) {
    tail.forEach(([tx, ty], i) => { g.globalAlpha = 0.35 * i / tail.length; disc(tx, ty, E.BALL * (0.35 + 0.6 * i / tail.length), phase === 'watch' ? '#fff' : BALL); }); g.globalAlpha = 1;
    if (phase === 'rest') g.globalAlpha = Math.max(0, 1 - rest / 50);
    ballAt(S.x, S.y, S.vy > 6 && !S.made); g.globalAlpha = 1;
  }
  hoopFront(hx, hy);
  for (const t of rings) { g.globalAlpha = t.l; g.strokeStyle = '#fff'; g.lineWidth = 3; g.beginPath(); g.arc(t.x, t.y, t.r, 0, 6.2832); g.stroke(); }
  for (const b of bits) { g.globalAlpha = Math.min(1, b.l * 1.5); g.fillStyle = b.c; g.fillRect(b.x - b.z / 2, b.y - b.z / 2, b.z, b.z); }
  g.globalAlpha = 1;
}
const tick = () => { for (let i = 0; i < E.TICKS / 60; i += 1) { move(); pass(); } };

// ---- start
function open() { const d = E.readShot(readDare(location.hash)); if (d) accept(d); else setUp(lastCourt(), 1); }
addEventListener('hashchange', open);
size(); open(); loop(tick, draw);
