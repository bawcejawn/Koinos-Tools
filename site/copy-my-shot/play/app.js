// Copy My Shot: drawing, sound and the turns. Every rule about the ball is in copy-my-shot.js.
import * as E from '../../lib/tools/copy-my-shot/src/copy-my-shot.js';
import { calm as lessMotion, dareLink, loop, note, readDare, sounds, rng, stage, boom, cheer } from '../../assets/dare.js';

const $ = (id) => document.getElementById(id), cv = $('c'), g = cv.getContext('2d');
const calm = lessMotion(), ui = stage();
const FIELDS = [['#1d46b8', '#2c5fe0'], ['#b8324a', '#e04a5f'], ['#0c7a5c', '#14996f'], ['#5b35b5', '#7449d6'], ['#b5541a', '#d96a26']];
const PARTS = { 1: '#ff8fc7', 2: '#8df0c8', 3: '#ffffff', P: '#c79bff', g: '#dff6ff', a: '#ffa53d', b: '#7cc7ff', c: '#b6ec6a' };
const INK = '#14213d', BALL = '#ffd23f', ROOM = 11; // ROOM: how thick the walls are drawn

// Kept in this browser: the last court, the stars won on each court, and the last day of today's shot. Nothing is lost when it can't be.
const KEY = 'koinos-tools.copy-my-shot.court.v1';
const lastCourt = () => { try { const n = Number(localStorage.getItem(KEY)); return Number.isInteger(n) && E.COURTS[n] ? n : 0; } catch { return 0; } };
const keep = (key, text) => { try { localStorage.setItem(key, text); } catch { /* private window */ } };
const STARS = 'koinos-tools.copy-my-shot.stars.v1', DAY = 'koinos-tools.copy-my-shot.day.v1';
const kept = (key) => { try { return localStorage.getItem(key) ?? ''; } catch { return ''; } };
const stars = E.COURTS.map((_, i) => Number(/^[0-3]*$/.test(kept(STARS)) ? kept(STARS)[i] ?? 0 : 0)); // one digit for each court
const today = () => new Date().toISOString().slice(0, 10);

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
let court = 0, dare = null;                // dare: the shot to copy, with its route and path
let copied = 0;                             // the ball that copied this friend's last shot, for the words I send back
let me = 0, you = 0;                        // the match with this friend: my points and theirs
let streak = 0, zoom = 1, crowd = 0, pops = [], shards = [], marks = []; // marks: where the finger was in the last moments
let phase = 'aim';                          // watch, aim, fly, rest, over
let S = null, fate = null;                  // the ball in the air, and how that shot ends
let made = null, tries = 0, wrongAt = -1, wrongFor = 0;
let pull = null, drag = null, old = [], friend = [], rest = 0;
let bits = [], rings = [], tail = [], lit = {}, net = 0, shake = 0, squash = [0, 0, 0], eyes = [0, -1], glad = 0, clock = 0;
let lastPop = 0;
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
  $('balls').hidden = !dare; $('court').hidden = !!dare; $('dare').hidden = !!dare || !made; $('today').hidden = !!dare || !!made || me + you > 0;
  $('today').textContent = kept(DAY) === today() ? 'Today’s shot ✓' : 'Today’s shot';
  $('balls').setAttribute('aria-label', `${E.TRIES - tries} balls left`);
  $('balls').replaceChildren(...Array.from({ length: E.TRIES }, (_, i) => { const li = document.createElement('li'); li.className = i < tries ? 'used' : ''; return li; }));
}
const pathOf = (c, p) => { const s = E.shoot(c, p), list = []; while (!s.done) { E.step(s); if (s.tick % 7 === 0) list.push([s.x, s.y]); } return list; };

const score = () => (me + you ? `You ${me}, friend ${you}` : '');
const goal = () => [`Pull back anywhere, then let go`, 'Two bounces wins the next star', 'Four bounces wins the last star', 'All three stars won'][stars[court]];
const starLine = (n) => '★'.repeat(n) + '☆'.repeat(3 - n);
/** The number of stars, on the button that leads to the next court. */
const total = () => stars.reduce((a, b) => a + b, 0);

function setUp(nextCourt) {
  dare = null; court = nextCourt % E.COURTS.length; made = null; old = []; friend = [];
  keep(KEY, String(court));
  toAim(); ui.close(); chips('');
  say(me + you ? 'Your turn to set one' : 'Make a trick shot', score() || goal(), false);
  showBalls();
}
function accept(d, daily = false) {
  const s = E.play(d.court, d.pull);
  dare = { ...d, daily, route: s.route, rim: s.rim, hits: s.hits }; court = d.court; made = null; tries = 0; copied = 0; old = []; friend = pathOf(d.court, d.pull);
  [me, you] = daily ? [0, 0] : [d.you, d.me]; // the sender's points are written first
  ui.close(); showBalls(); watch();
}
function watch() {
  say(dare.daily ? 'Today’s shot' : 'Your friend’s shot', dare.daily ? 'The same for everyone, all day' : score() || 'Watch closely', false);
  chips(dare.route); fly(dare.pull, 'watch');
}
function toAim() { phase = 'aim'; S = fate = pull = drag = null; tail = []; marks = []; wrongAt = -1; eyes = [0, -1]; }
function myTurn() { toAim(); chips(dare.route); showBalls(); say(tries ? `Ball ${tries + 1} of ${E.TRIES}` : 'Now copy it', tries ? '' : dare.route ? 'Same bounces, same order' : 'Straight in, no bounces', !tries); }

function fly(p, as = 'fly') {
  phase = as; S = E.shoot(court, p); fate = E.play(court, p); fate.pull = p; tail = []; wrongAt = -1; wrongFor = 0; glad = 0; lastPop = 0;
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
      const n = E.starsOf(S.route), fresh = n > stars[court];
      made = { court, pull: fate.pull, route: S.route, rim: S.rim, hard: E.hardness(E.sameNearby(court, fate.pull, S.route)) };
      streak += 1;
      if (fresh) { stars[court] = n; keep(STARS, stars.join('')); }
      say(`${E.words(S.route, S.rim)}!`, `${starLine(n)} ${fresh ? `New star! ${total()} of ${stars.length * 3}` : streak > 1 ? `${streak} in a row!` : `${made.hard} to copy`}`);
      showBalls();
    } else { streak = 0; say(['So close. Again!', 'Nope. Again!', 'Almost. Again!'][clock % 3], made ? 'Your last good shot is still ready to send' : goal(), false); }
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
  if (!dare) { toAim(); return; }
  if (S.made && S.route === dare.route && tries) finish(true);
  else if (tries >= E.TRIES) finish(false);
  else myTurn();
}
function finish(won) {
  phase = 'over'; tail = [];
  const balls = tries === 1 ? 'First ball!' : won ? `${tries} balls` : '';
  if (dare.daily) {
    if (won) keep(DAY, today());
    ui.result({
      title: won ? 'You copied it!' : 'Today’s shot wins', score: won ? balls : 'So far', under: won ? 'A new one comes at midnight UTC' : 'You have all day to get it', picture: picture(dare),
      dare: { label: 'Dare a friend with it', ...message({ court: dare.court, pull: dare.pull, route: dare.route, rim: dare.rim }, won ? `I copied today’s shot in ${tries === 1 ? 'one ball' : `${tries} balls`}. Your turn:` : 'I can’t copy this shot. Can you?') },
      buttons: won ? [{ label: 'Set my own shot', press: () => setUp(court) }] : [again(), { label: 'Set my own shot', press: () => setUp(court) }],
    });
    return;
  }
  // One dare, one point. Five more balls play for the same point again.
  const [mine, theirs] = won ? [dare.you + 1, dare.me] : [dare.you, dare.me + 1], over = Math.max(mine, theirs) >= E.WIN;
  const on = () => { copied = won ? tries : 0; [me, you] = over ? [0, 0] : [mine, theirs]; setUp(court + 1); };
  ui.result({
    title: over ? (won ? 'You win the match!' : 'They win the match') : won ? 'You copied it!' : 'They got you',
    score: `You ${mine}, friend ${theirs}`,
    under: over ? 'Set a shot to start a new match' : won ? `${balls === 'First ball!' ? balls : `It took ${balls}.`} Now set one they can’t copy` : `First to ${E.WIN} wins. Try again, or get even`,
    picture: picture(dare),
    dare: { label: 'Dare someone else', ...message({ ...dare, me: 0, you: 0 }) },
    buttons: won ? [{ label: over ? 'Start a new match' : 'Set the next shot', press: on, main: true }] : [again(), { label: over ? 'Start a new match' : 'Set my own shot', press: on }],
  });
}
const again = () => ({ label: 'Five more balls', press: () => { tries = 0; ui.close(); myTurn(); }, main: true });

/** A small drawing of the shot's path for the result card. */
function picture(shot) {
  const c = E.COURTS[shot.court], [dark, light] = FIELDS[shot.court % FIELDS.length], list = [c.ball, ...pathOf(shot.court, shot.pull), c.hoop];
  const el = document.createElement('canvas'), p = el.getContext('2d'), k = 0.5;
  el.width = E.W * k; el.height = E.H * k; el.className = 'shot'; el.setAttribute('role', 'img'); el.setAttribute('aria-label', E.words(shot.route, shot.rim));
  p.scale(k, k); p.fillStyle = light; p.fillRect(0, 0, E.W, E.H); p.lineCap = p.lineJoin = 'round';
  const bar = ([x1, y1, x2, y2], w, col) => { p.strokeStyle = col; p.lineWidth = w; p.beginPath(); p.moveTo(x1, y1); p.lineTo(x2, y2); p.stroke(); };
  const dot = (x, y, r, col) => { p.fillStyle = col; p.beginPath(); p.arc(x, y, r, 0, 6.2832); p.fill(); };
  c.planks.forEach((q, i) => bar(q, 12, PARTS['abc'[i]])); c.glass.forEach((q) => bar(q, 8, '#ffffffaa')); c.bumpers.forEach(([x, y, r], i) => dot(x, y, r, PARTS[i + 1]));
  if (c.portals) { dot(c.portals[0], c.portals[1], 24, PARTS.P); dot(c.portals[2], c.portals[3], 24, PARTS.P); }
  p.strokeStyle = '#fff'; p.lineWidth = 7; p.beginPath();
  let last = null;
  for (const [x, y] of list) { if (last && Math.abs(x - last[0]) + Math.abs(y - last[1]) < 130) p.lineTo(x, y); else p.moveTo(x, y); last = [x, y]; } // a jump through a portal leaves a gap
  p.stroke();
  bar([c.hoop[0] - E.HOOP, c.hoop[1], c.hoop[0] + E.HOOP, c.hoop[1]], 10, '#ff5a36'); dot(...c.ball, 17, dark); dot(...c.ball, 14, BALL);
  return el;
}

// ---- sending
const TAUNT = { Easy: 'You get five balls.', Hard: 'Five balls won’t be enough.', Brutal: 'Nobody copies this one.' };
const taunt = (shot) => `${copied && me + you ? `I copied yours on ball ${copied}. ` : ''}${E.words(shot.route, shot.rim)}. ${TAUNT[shot.hard] ?? TAUNT.Easy} Copy my shot:`;
const message = (shot, text = taunt(shot)) => ({ text, link: dareLink(...E.shotFields(shot)), sent: 'Sent? Now see if they can copy it.' });
$('dare').onclick = () => {
  if (!made) return;
  const shot = made, n = shot.route.length;
  phase = 'over'; tail = [];
  ui.result({
    title: 'Send this shot', score: n ? `${n} bounce${n > 1 ? 's' : ''}` : 'Straight in', under: `${shot.hard} to copy. They get five balls.`, picture: picture(shot),
    dare: { label: 'Dare a friend', ...message({ ...shot, me, you }) },
    buttons: [{ label: 'Make a trickier one', press: () => { ui.close(); toAim(); } }, { label: 'Next court', press: () => setUp(court + 1) }],
  });
  $('dare-send').click(); // one press sends it: the card is there for what comes next
};
$('court').onclick = () => { if (phase !== 'watch') setUp(court + 1); };
$('today').onclick = () => accept({ ...E.dailyShot(rng(`copy-my-shot:${today()}`)), me: 0, you: 0 }, true);

// ---- aiming: pull back anywhere on the screen
const REACH = 1.25; // finger travel, in court units, for one unit of pull
cv.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  if (phase === 'watch') { S = fate; landed(); next(); return; } // tap to skip the replay
  if (phase === 'fly' && (wrongAt >= 0 || !fate.made)) { S = fate; landed(); } // a lost ball needn't be watched to the end
  if (phase === 'rest') next();
  if (phase !== 'aim') return;
  marks = []; drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
  try { cv.setPointerCapture(e.pointerId); } catch { /* fine without */ }
});
cv.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  pull = E.cleanPull((e.clientX - drag.x) / view.k / REACH, (e.clientY - drag.y) / view.k / REACH);
  marks.push([e.timeStamp, pull]); if (marks.length > 40) marks.shift();
});
/** A finger slips a little as it lifts. A small move in the last moment is that slip, so the aim from just before it counts. */
function steady(now) {
  const held = marks.filter(([t]) => t <= now - 70).at(-1)?.[1];
  return held && pull && Math.abs(held[0] - pull[0]) + Math.abs(held[1] - pull[1]) <= 6 ? held : pull;
}
const letGo = (e) => { if (!drag || e.pointerId !== drag.id) return; const p = steady(e.timeStamp); drag = pull = null; if (p && e.type === 'pointerup') fly(p); };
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
  lit[t.id] = 1; squash = t.id === 'P' ? [0, 0, 1] : [1, t.x - S.x, t.y - S.y];
  if (t.id === 'P') { whoosh(300, 1200, 0.16, 0.3); tail = []; for (const [x, y] of [[S.x, S.y], [t.x, t.y]]) { rings.push({ x, y, r: 10, l: 1 }); burst(x, y, calm ? 0 : 12, PARTS.P, 3); } }
  if (t.id >= 'g') smash(t.id);
  if (n > lastPop) { lastPop = n; if (phase === 'fly') pops.push({ x: Math.min(E.W - 24, Math.max(24, S.x)), y: Math.max(30, S.y), n, l: 1 }); }
  const hard = Math.min(1, t.hard / 7);
  if (hard > 0.12) {
    note(n + 1, { volume: 0.08 + 0.14 * hard, seconds: 0.3 }); if (PARTS[t.id] && t.id < 'a') note(n + 6, { volume: 0.07, seconds: 0.35, type: 'square' });
    rings.push({ x: t.x, y: t.y, r: 6, l: 1 }); shake = Math.min(9, shake + hard * 4);
    burst(S.x, S.y, calm ? 0 : 4 + Math.round(hard * 7), PARTS[t.id] ?? '#fff', 3);
  }
  if (dare && phase === 'fly') { wrongAt = E.firstWrong(dare.route, S.route); chips(dare.route, wrongAt < 0 ? n : wrongAt, wrongAt); }
  if (dare && phase === 'watch') chips(dare.route, n);
}
const glassOf = (id) => 'ghi'.indexOf(id);
/** The pane falls apart: shards along its length, and a bright high rattle. */
function smash(id) {
  const [x1, y1, x2, y2] = E.COURTS[court].glass[glassOf(id)];
  for (let i = 0; i < 5; i += 1) note(17 + i % 3 * 3, { volume: 0.07, seconds: 0.18, type: 'square', late: i * 0.028 });
  if (calm) return;
  for (let i = 0; i < 26; i += 1) { const t = i / 25, a = i * 2.4; shards.push({ x: x1 + (x2 - x1) * t, y: y1 + (y2 - y1) * t, vx: S.vx * 0.3 + Math.cos(a) * 1.4, vy: S.vy * 0.3 + Math.sin(a) * 1.4, a, l: 1, z: 6 + i % 4 * 3 }); }
}
function burst(x, y, n, c, v) {
  for (let i = 0; i < n; i += 1) { const a = Math.random() * 6.283, s = v * (0.3 + Math.random()); bits.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, l: 1, c, z: 3 + Math.random() * 4 }); }
}
function party() {
  const good = !dare || phase === 'watch' || S.route === dare.route, [hx, hy] = E.COURTS[court].hoop, n = S.route.length;
  net = 1; glad = good ? 1 : 0; crowd = good ? 1 : 0; shake = good ? 10 : 4;
  boom();
  if (!good) return;
  cheer(); if (!dare && streak > 1) note(15 + Math.min(streak, 8), { volume: 0.1, seconds: 0.7, late: 0.4 });
  if (!calm && phase !== 'watch') { const all = [BALL, '#fff', '#ff8fc7', '#8df0c8', '#ffa53d']; for (const c of all) burst(hx, hy, 9 + 4 * Math.min(n, 6), c, 5); }
}
// One 120th of a second on screen. The ball itself moves only through E.step, so slow motion can't change a shot.
let slow = 0, aimZoom = 1;
function move() {
  if (phase !== 'watch' && phase !== 'fly') return;
  const left = fate.tick - S.tick, big = fate.made && left < 46 && (!dare || phase === 'watch' || fate.route === dare.route);
  aimZoom = big ? 1.16 : 1;
  if (big) { slow = (slow + 1) % 5; if (slow > 1) return; } // the last moment before the hoop, in slow motion
  const seen = E.step(S);
  for (const t of seen) touched(t);
  eyes = [S.vx, S.vy];
  tail.push([S.x, S.y]); if (tail.length > 22) tail.shift();
  if (dare && phase === 'fly' && wrongAt >= 0 && (wrongFor += 1) > 130 && !fate.made) S.done = true; // a wrong ball doesn't bounce on for ever
  if (S.done) { if (S.made) party(); else whoosh(200, 90, 0.16, 0.25); landed(); }
}
function pass() { // things that only look nice
  if (phase !== 'fly' && phase !== 'watch') aimZoom = 1;
  if (!calm) zoom += (aimZoom - zoom) * 0.05;
  crowd *= 0.985;
  for (const q of pops) { q.y -= 0.5; q.l -= 0.014; } pops = pops.filter((q) => q.l > 0);
  for (const q of shards) { q.x += q.vx; q.y += q.vy; q.vy += 0.06; q.a += 0.08; q.l -= 0.01; } shards = shards.filter((q) => q.l > 0);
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
/** Three good shots in a row set the ball on fire. */
const hot = () => !dare && streak >= 3;
/** The crowd along the floor: they watch the ball, and jump when it goes in. */
function people(dark) {
  const at = S && phase !== 'aim' ? S : { x: E.COURTS[court].hoop[0], y: 200 };
  for (let i = 0; i < 9; i += 1) {
    const px = 22 + i * 39.5, up = calm ? 0 : Math.abs(Math.sin(clock * 0.11 + i * 1.7)) * 20 * crowd, py = E.H - 10 - i % 2 * 5 - up, size = 17 + i * 7 % 5;
    const dx = at.x - px, dy = at.y - py, d = Math.sqrt(dx * dx + dy * dy) || 1;
    disc(px, py, size, dark); g.fillStyle = dark; g.fillRect(px - size, py, size * 2, E.H - py);
    if (crowd > 0.25) { line(px - size, py, px - size - 3, py - 17, 5, dark); line(px + size, py, px + size + 3, py - 17, 5, dark); }
    for (const e of [-1, 1]) { disc(px + e * 5.5, py - 4, 4, '#ffffffd0'); disc(px + e * 5.5 + dx / d * 1.8, py - 4 + dy / d * 1.8, 1.9, INK); }
    if (crowd > 0.25) disc(px, py + 5, 3.2, INK);
  }
}
function draw() {
  const { r, k, x, y, w, h } = view, c = E.COURTS[court], [dark, light] = FIELDS[court % FIELDS.length], [hx, hy] = c.hoop;
  const jx = calm ? 0 : (Math.random() - 0.5) * shake, jy = calm ? 0 : (Math.random() - 0.5) * shake;
  if (document.body.style.backgroundColor !== dark) document.body.style.backgroundColor = dark;
  g.setTransform(r, 0, 0, r, 0, 0); g.fillStyle = dark; g.fillRect(0, 0, w, h);
  g.setTransform(r * k * zoom, 0, 0, r * k * zoom, r * (x + jx - hx * k * (zoom - 1)), r * (y + jy - hy * k * (zoom - 1))); // closer to the hoop as the ball drops

  // walls, then the court inside them
  g.fillStyle = INK; g.beginPath(); g.roundRect(-ROOM, -ROOM, E.W + 2 * ROOM, E.H + 2 * ROOM, 14); g.fill();
  g.fillStyle = light; g.fillRect(0, 0, E.W, E.H);
  g.fillStyle = '#ffffff14'; for (let i = 0; i < 4; i += 1) g.fillRect(0, i * 160, E.W, 80);
  g.fillStyle = '#ffffff1c'; g.textAlign = 'center'; g.textBaseline = 'middle'; // the court's name, painted on the back wall
  c.name.split(' ').forEach((word, i, all) => { g.font = `700 ${Math.min(96, 520 / word.length)}px Rubik,sans-serif`; g.fillText(word, E.W / 2, E.H / 2 + (i - (all.length - 1) / 2) * 92); });
  people(dark);
  if (c.wind) {
    const [x1, y1, x2, y2, ax, ay] = c.wind, side = Math.abs(ax) > Math.abs(ay);
    g.fillStyle = '#ffffff1f'; g.fillRect(x1, y1, x2 - x1, y2 - y1);
    for (let i = 0; i < 9; i += 1) { // short streaks that run the way the wind pushes
      const go = (clock * 0.8 * (calm ? 0 : 1) + i * 71) % 100 / 100, t = (side ? ax : ay) > 0 ? go : 1 - go, across = (i * 0.37) % 1;
      const wx = side ? x1 + (x2 - x1) * t : x1 + 12 + (x2 - x1 - 24) * across, wy = side ? y1 + 12 + (y2 - y1 - 24) * across : y1 + (y2 - y1) * t;
      g.globalAlpha = 0.6 * Math.sin(go * 3.1416); line(wx, wy, side ? Math.min(x2, wx + 20) : wx, side ? wy : Math.min(y2, wy + 20), 3, '#fff');
    }
    g.globalAlpha = 1;
  }
  const wall = { L: [-ROOM, 0, ROOM, E.H], R: [E.W, 0, ROOM, E.H], T: [0, -ROOM, E.W, ROOM], F: [0, E.H, E.W, ROOM] };
  for (const [id, box] of Object.entries(wall)) if (lit[id] > 0.03) { g.globalAlpha = lit[id]; g.fillStyle = '#fff'; g.fillRect(...box); g.globalAlpha = 1; }

  // the friend's path helps from the third ball on; your own last try stays as small dots
  if (dare && (phase === 'aim' || phase === 'fly') && tries >= 2) for (const [px, py] of friend) disc(px, py, 3, '#ffffff66');
  if (phase === 'aim') for (const [px, py] of old) disc(px, py, 2, '#0005');

  c.planks.forEach(([x1, y1, x2, y2], i) => {
    const id = 'abc'[i], glow = lit[id] || 0; line(x1, y1 + 3, x2, y2 + 3, 11, '#0004'); line(x1, y1, x2, y2, 11 + glow * 4, INK); line(x1, y1, x2, y2, 7 + glow * 4, glow > 0.4 ? '#fff' : PARTS[id]);
  });
  c.glass.forEach(([x1, y1, x2, y2], i) => {
    if (S && phase !== 'aim' && S.broken.includes(i)) return;
    line(x1, y1, x2, y2, 8, '#ffffffd9'); line(x1, y1, x2, y2, 4, '#a9e4ff'); line(x1 + (x2 - x1) * 0.2, y1 + (y2 - y1) * 0.2, x1 + (x2 - x1) * 0.35, y1 + (y2 - y1) * 0.35, 2, '#fff');
  });
  if (c.portals) for (const d of [0, 2]) {
    const px = c.portals[d], py = c.portals[d + 1], spin = clock * (calm ? 0 : 0.04), q = E.PORTAL + (lit.P || 0) * 8;
    disc(px, py, q, INK); disc(px, py, q - 3, '#6a35c9'); g.strokeStyle = PARTS.P; g.lineWidth = 3; g.lineCap = 'round';
    for (let i = 0; i < 3; i += 1) { g.beginPath(); g.arc(px, py, q - 7 - i * 5, spin * (1 + i * 0.4) + i * 2, spin * (1 + i * 0.4) + i * 2 + 3.6); g.stroke(); }
  }
  c.bumpers.forEach(([bx, by, br], i) => {
    const id = String(i + 1), q = br + (lit[id] || 0) * 6; disc(bx, by + 4, q, '#0004'); disc(bx, by, q, INK); disc(bx, by, q - 2.5, PARTS[id]); disc(bx, by, q * 0.6, INK); disc(bx, by, q * 0.6 - 2.5, lit[id] > 0.4 ? '#fff' : PARTS[id]);
  });

  // numbers where the friend's ball bounced
  if (dare && phase !== 'watch') {
    const at = new Map();
    dare.hits.slice(0, 8).forEach((t, i) => { const key = '123P'.includes(t.id) ? `${t.id}${t.x}` : i; at.set(key, { x: t.x, y: t.y, n: [...(at.get(key)?.n ?? []), i + 1] }); });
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
    tail.forEach(([tx, ty], i) => { g.globalAlpha = 0.35 * i / tail.length; disc(tx, ty, E.BALL * (0.35 + 0.6 * i / tail.length), phase === 'watch' ? '#fff' : hot() ? ['#ff5a36', '#ffa53d', '#ffe27a'][(clock + i) % 3] : BALL); }); g.globalAlpha = 1;
    if (hot() && phase === 'fly' && !calm && clock % 3 === 0) bits.push({ x: S.x, y: S.y, vx: S.vx * 0.2, vy: S.vy * 0.2 - 0.6, l: 0.6, c: '#ffa53d', z: 5 });
    if (phase === 'rest') g.globalAlpha = Math.max(0, 1 - rest / 50);
    ballAt(S.x, S.y, S.vy > 6 && !S.made); g.globalAlpha = 1;
  }
  hoopFront(hx, hy);
  for (const q of shards) { g.save(); g.globalAlpha = Math.min(1, q.l * 1.6) * 0.9; g.translate(q.x, q.y); g.rotate(q.a); g.fillStyle = '#e6f8ff'; g.beginPath(); g.moveTo(-q.z / 2, q.z / 3); g.lineTo(q.z / 2, 0); g.lineTo(-q.z / 4, -q.z / 2); g.fill(); g.restore(); }
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
  for (const q of pops) { // each bounce counts itself, a little bigger every time
    g.globalAlpha = Math.min(1, q.l * 2); g.font = `700 ${Math.min(60, 26 + q.n * 5)}px Rubik,sans-serif`; g.strokeStyle = INK; g.lineWidth = 6; g.strokeText(q.n, q.x, q.y); g.fillStyle = BALL; g.fillText(q.n, q.x, q.y);
  }
  for (const t of rings) { g.globalAlpha = t.l; g.strokeStyle = '#fff'; g.lineWidth = 3; g.beginPath(); g.arc(t.x, t.y, t.r, 0, 6.2832); g.stroke(); }
  for (const b of bits) { g.globalAlpha = Math.min(1, b.l * 1.5); g.fillStyle = b.c; g.fillRect(b.x - b.z / 2, b.y - b.z / 2, b.z, b.z); }
  g.globalAlpha = 1;
}
const tick = () => { for (let i = 0; i < E.TICKS / 60; i += 1) { move(); pass(); } };

// ---- start
function open() { const d = E.readShot(readDare(location.hash)); if (d) accept(d); else { me = you = 0; setUp(lastCourt()); } }
addEventListener('hashchange', open);
size(); open(); loop(tick, draw);
