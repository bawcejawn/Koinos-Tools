// The Big Dig's page: draws the shared world, sends moves, and signs only this player's own greeting and spends.
// The wallet key is made here, kept in this browser, and never sent anywhere.
import { isMainnetChainId } from './chain-id.js';
import { base58Decode, concatBytes } from './fields.js';
import { CHUNK, WIDTH as W, chunkKey, hash, sparkle } from './ground.js';

const { Signer, utils } = window;
const $ = (i) => document.getElementById(i);
const c = $('c');
const x = c.getContext('2d');
const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
const rnd = Math.random;
const TEMPLATE = 'koinos-tools-dig-token/1'; // the token's code version (src/finds.js)
const KEY = 'big-dig.test-wallet.v1';

// ---------- this player's wallet ----------
let keptHere = true;
function openWallet() {
  let hex = null;
  try { hex = localStorage.getItem(KEY); } catch { keptHere = false; }
  if (!/^[0-9a-f]{64}$/.test(hex ?? '')) {
    const old = hex;
    hex = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('');
    try {
      if (old) localStorage.setItem(`${KEY}.damaged`, old); // never thrown away
      localStorage.setItem(KEY, hex);
    } catch { keptHere = false; }
  }
  return new Signer({ privateKey: hex });
}
const signer = openWallet();
const MY = signer.getAddress();

// ---------- numbers ----------
// Amounts under one token show as grains (1 token = 1,000 grains), so a find is always a number you can feel.
const fmt = (n) => (n >= 100 ? Math.round(n).toLocaleString('en') : n >= 10 ? n.toFixed(1) : n >= 1 ? n.toFixed(2) : n > 0 ? `${Math.max(1, Math.round(n * 1000))} grains` : '0');
const short = (n) => (n >= 1e4 ? `${Math.round(n / 1e3)}k` : n >= 100 ? String(Math.round(n)) : n >= 1 ? n.toFixed(1) : n > 0 ? `${Math.max(1, Math.round(n * 1000))}g` : '–');
const tokens = (units) => Number(BigInt(units ?? 0)) / 1e8;
const wrap = (a) => ((a % W) + W) % W;

// ---------- the ground ----------
const chunks = new Map();
const isDug = (a, b) => {
  if (b < 0) return true;
  const bits = chunks.get(chunkKey(wrap(a), b));
  if (!bits) return false;
  const i = (wrap(a) % CHUNK) + (b % CHUNK) * CHUNK;
  return ((bits[i >> 3] >> (i & 7)) & 1) === 1;
};
const dig = (a, b) => {
  const k = chunkKey(wrap(a), b);
  if (!chunks.has(k)) chunks.set(k, new Uint8Array((CHUNK * CHUNK) / 8));
  const i = (wrap(a) % CHUNK) + (b % CHUNK) * CHUNK;
  chunks.get(k)[i >> 3] |= 1 << (i & 7);
};
const LAY = [['#b5533c', '#9d4233', '#d07350'], ['#96404a', '#80323f', '#b45a5c'], ['#743154', '#612546', '#96466c'], ['#4f2a68', '#412057', '#70418c'], ['#2f3180', '#26276b', '#4a50ad'], ['#175a78', '#114a65', '#2c86a0']];
const layer = (b) => Math.min(LAY.length - 1, Math.floor(Math.max(0, b) / 28));
const NAMES = ['Pip', 'Moss', 'Tuck', 'Olive', 'Bramble', 'Digby', 'Nell', 'Fern', 'Rocky', 'Juno', 'Clover', 'Badger', 'Hazel', 'Biscuit', 'Otto', 'Wren'];
const COLS = ['#35d0c0', '#ffc52e', '#ff7fa5', '#8fd14f', '#7aa8ff', '#ff9d2e'];
const nameOf = (id) => `${NAMES[id % NAMES.length]} ${id}`;

// ---------- everyone ----------
const me = { c: 0, r: -1, x: 0, y: -1, dir: 'd', t: 0, face: 1, name: 'You', col: '#ff5a36', me: true, swing: 0, looks: 0 };
const folk = new Map();
let signs = [];
let bits = [];
let floats = [];
let playing = false;
let myId = 0;
let wallet = 0;
let ground = 0;
let goods = [];
let hello = null;
let ws = null;
let sent = 0;    // moves sent
let outbox = '';
let lockAt = 0;
let roundMs = 30_000;
let tired = false;
let bagCount = 0;
let showing = 0; // until when the opened rocks stay on show
let waiting = false;

function puff(a, b) {
  const L = LAY[layer(b)];
  for (let i = 0; i < (calm ? 2 : 7); i += 1) bits.push({ x: a + 0.5, y: b + 0.5, vx: (rnd() - 0.5) * 5, vy: -rnd() * 5, l: 0.6, col: L[i % 3], s: 3 + rnd() * 5 });
}
function glide(g, dt) {
  g.swing += dt * 9;
  g.x += (g.c - g.x) * Math.min(1, dt * 14);
  g.y += (g.r - g.y) * Math.min(1, dt * 14);
}
// My own miner moves at once; the server checks the same rules and puts me back if we differ.
function step(g, dt) {
  glide(g, dt);
  g.t -= dt;
  if (g.t > 0 || !playing || ws?.readyState !== 1) return;
  let m = g.dir;
  if (g.r < 0 || (g.dir !== 'd' && isDug(g.c, g.r + 1))) m = 'd'; // step into the ground, or fall into a hole
  if (m === 'd') g.r += 1;
  else { g.c += m === 'l' ? -1 : 1; g.face = m === 'l' ? -1 : 1; }
  outbox += m;
  if (isDug(g.c, g.r)) { g.t = 0.095; return; }
  dig(g.c, g.r);
  puff(g.c, g.r);
  tick(150 + rnd() * 60, 0.03, 0.05);
  g.t = 0.345;
}

// ---------- sound, off until asked for ----------
let au = null;
function tick(f, d, v, type = 'square') {
  if (!au) return;
  const o = au.createOscillator();
  const g = au.createGain();
  o.type = type;
  o.frequency.value = f;
  g.gain.setValueAtTime(v, au.currentTime);
  g.gain.exponentialRampToValueAtTime(0.0001, au.currentTime + d);
  o.connect(g).connect(au.destination);
  o.start();
  o.stop(au.currentTime + d);
}

// ---------- the server ----------
function connect() {
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/`);
  ws.onmessage = (e) => hear(JSON.parse(e.data));
  ws.onclose = (e) => {
    if (e.code === 4000) { stopped('You opened the game in another tab.'); return; }
    if (playing) news('Lost the world. Coming back…');
    setTimeout(connect, 1500 + rnd() * 2500);
  };
}
const send = (o) => ws?.readyState === 1 && ws.send(JSON.stringify(o));
function stopped(why) {
  playing = false;
  news(why, 1e9);
}
async function greet() {
  const text = `The Big Dig: this is my wallet (${hello.hi})`;
  send({ join: MY, sig: utils.encodeBase64url(await signer.signMessage(text)) });
}
async function hear(m) {
  if (m.hi) {
    // the world I started in stays my world: another chain or token is refused, mainnet always
    const bad = isMainnetChainId(m.chain) || (hello && ['chain', 'token'].some((k) => m[k] !== hello[k]));
    if (bad) { ws.onclose = null; ws.close(); stopped('This is not the test world you started in. Load the page again.'); return; }
    hello = m; roundMs = m.roundMs; if (playing || $('start').hidden) greet(); return; }
  if (m.you) {
    myId = m.you;
    sent = 0;
    outbox = '';
    chunks.clear();
    signs = [];
    folk.clear();
    Object.assign(me, { c: m.c, r: m.r, x: m.c, y: m.r, looks: m.looks });
    cam.x = me.x;
    cam.y = me.y;
    goods = m.goods;
    lockAt = performance.now() + m.next;
    if (!playing) begin();
  }
  if (m.ground) for (const [k, b] of m.ground) merge(k, b);
  if (m.signs) signs = signs.concat(m.signs).slice(-300);
  if (m.v) see(m);
  if (m.next !== undefined && !m.you) {
    lockAt = performance.now() + m.next;
    waiting = false;
    $('lode').textContent = fmt(m.lode);
    crowd = m.players;
  }
  if (m.lock) { waiting = true; }
  if (m.open) crack(m);
  if (m.money) {
    wallet = tokens(m.money.wallet);
    ground = tokens(m.money.ground);
    ready = tokens(m.money.ready);
    spends = m.money.spends;
    drawWallet();
  }
  if (m.did) show(m.did);
  if (m.moved) { $('takeT').textContent = 'Done. They are in your wallet on the test chain.'; $('take').disabled = false; }
  if (m.void) { waiting = false; news('That round did not count. Your rocks today were not used up.'); }
  if (m.spent) { me.looks = m.looks; $('burnt').textContent = 'Spent and burned for good.'; busy = false; if (m.item < 3) $('store').close(); drawGoods(); }
  if (m.sorry) {
    busy = false;
    $('take').disabled = false;
    for (const i of ['burnt', 'takeT']) $(i).textContent = m.sorry;
    if (!$('store').open && !$('wallet').open) news(m.sorry);
    drawGoods();
  }
}
let crowd = 1;
let ready = 0;
let spends = 0;
let busy = false;
function merge(k, b64) {
  const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
  const mine = chunks.get(k);
  if (mine) for (let i = 0; i < bytes.length; i += 1) bytes[i] |= mine[i];
  chunks.set(k, bytes);
}
function see({ m: [mc, mr, bag, done, isTired], v }) {
  tired = !!isTired;
  if (bag !== bagCount) {
    if (bag > bagCount) { floats.push({ x: me.x + 0.5, y: me.y, l: 0.8, t: 'Rock!', s: 22 }); tick(260, 0.08, 0.06, 'triangle'); }
    bagCount = bag;
    if (!showing) drawBag();
  }
  // everything I sent has been heard, and we still differ: the server is right
  if (done === sent && !outbox && (wrap(me.c) !== mc || me.r !== mr)) { me.c += near(mc, me.c); me.r = mr; }
  const seen = new Set([myId]);
  for (const part of v) {
    for (let i = 0; i < part.f.length; i += 2) {
      if (isDug(part.f[i], part.f[i + 1])) continue;
      dig(part.f[i], part.f[i + 1]);
      const a = me.c + near(part.f[i], me.c);
      if (Math.abs(a - me.c) < 20) puff(a, part.f[i + 1]);
    }
    for (const [id, a, b, looks] of part.p) {
      if (id === myId) continue;
      seen.add(id);
      const cc = me.c + near(a, me.c);
      let f = folk.get(id);
      if (!f) folk.set(id, (f = { x: cc, y: b, face: 1, dir: 'd', swing: rnd() * 6, name: nameOf(id), col: COLS[id % COLS.length] }));
      f.dir = b > (f.r ?? b) ? 'd' : 's';
      if (cc !== (f.c ?? cc)) f.face = cc < f.c ? -1 : 1;
      if (Math.abs(cc - f.x) > 40 || Math.abs(b - f.y) > 40) { f.x = cc; f.y = b; }
      Object.assign(f, { c: cc, r: b, looks });
    }
  }
  for (const id of folk.keys()) if (!seen.has(id)) folk.delete(id);
}
const near = (a, from) => wrap(a - wrap(from) + W / 2) - W / 2; // the short way around the world
setInterval(() => { if (outbox && ws?.readyState === 1 && playing) { send({ d: outbox }); sent += outbox.length; outbox = ''; } }, 400);

// ---------- rocks and rounds ----------
const slots = $('slots');
const slot = (cls, text) => { const d = document.createElement('div'); d.className = `slot ${cls}`; d.textContent = text; return d; };
function drawBag() { slots.replaceChildren(...Array.from({ length: 8 }, (_, i) => slot(i < bagCount ? 'r' : '', ''))); }
function crack(m) {
  goods = m.goods;
  if ($('store').open && !busy) drawGoods();
  for (const b of m.big) if (b.id !== myId) news(`${nameOf(b.id)} found ${b.kind === 'chest' ? 'a chest' : 'the mother lode'}: ${fmt(tokens(b.units))}`);
  if (!m.rocks.length) { $('bagT').textContent = 'No rocks in that one'; return; }
  const cells = m.rocks.map(([w, g, u]) => ({ w, g, a: tokens(u) }));
  const sum = cells.reduce((s, q) => s + q.a, 0);
  slots.replaceChildren(...Array.from({ length: 8 }, (_, i) => {
    const q = cells[i];
    return q ? slot(`pop ${q.g ? 'tg' : `t${q.w}`}`, `${q.g ? 'Gem ' : ''}${short(q.a)}`) : slot('', '');
  }));
  $('bagT').textContent = `${cells.filter((q) => q.a > 0).length} of ${cells.length} rocks had tokens: +${fmt(sum)}`;
  floats.push({ x: me.x + 0.5, y: me.y - 0.4, l: 2.2, t: `+${fmt(sum)}` });
  cells.forEach((q, i) => setTimeout(() => q.a > 0 && tick(380 + q.w * 9 + i * 45, 0.16, 0.07, 'triangle'), i * 90));
  showing = performance.now() + 4200;
  const big = m.big.find((b) => b.id === myId);
  if (!big) return;
  setTimeout(() => {
    $('bigN').textContent = fmt(tokens(big.units));
    $('bigT').textContent = big.kind === 'chest' ? 'You dug up a chest!' : 'You hit the mother lode!';
    $('big').hidden = false;
    $('bigOk').focus();
    [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => tick(f, 0.3, 0.1, 'triangle'), i * 120));
  }, 900);
}
let newsTo;
function news(t, ms = 5000) { $('newsT').textContent = t; $('news').hidden = false; clearTimeout(newsTo); if (ms < 1e8) newsTo = setTimeout(() => { $('news').hidden = true; }, ms); }

// ---------- the wallet and the shop ----------
function drawWallet() {
  $('inW').textContent = fmt(wallet);
  $('inG').textContent = fmt(ground);
  $('addr').textContent = `${MY.slice(0, 6)}…${MY.slice(-4)}`;
}
$('mine').onclick = () => { $('takeT').textContent = ready > 0 ? '' : 'New finds are ready to move a few minutes after you dig them.'; drawWallet(); $('wallet').showModal(); };
$('take').onclick = () => { $('take').disabled = true; $('takeT').textContent = 'Moving…'; send({ move: 1 }); };
$('walOk').onclick = () => $('wallet').close();
function drawGoods() {
  $('goods').replaceChildren(...goods.map((g) => {
    const b = document.createElement('button');
    const cost = tokens(g.units);
    const has = g.keep && me.looks & g.keep;
    b.disabled = busy || has || wallet + ready < cost;
    for (const t of [g.name, has ? 'Yours' : fmt(cost)]) { const s = document.createElement('span'); s.textContent = t; b.append(s); }
    b.onclick = () => { busy = true; $('burnt').textContent = `Spending ${fmt(cost)}…`; drawGoods(); pay(g); };
    return b;
  }));
}
$('shop').onclick = () => { busy = false; $('burnt').textContent = goods.length ? `You can spend ${fmt(wallet + ready)} now.${ground > ready ? ' Newer finds are ready a few minutes after you dig them.' : ''}` : 'The shop opens after the first round.'; drawGoods(); $('store').showModal(); };
$('storeOk').onclick = () => $('store').close();
// Signs exactly this spend: this chain, this token, my wallet, the price on the button, this item, my next number, good for 10 minutes. It can
// only burn my own tokens, only once. The game sends it to the chain and pays the Mana.
const eight = (v) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(v)); return b; };
async function pay({ item, units }) {
  try {
    const spend = spends + 1;
    const until = Date.now() + 10 * 60_000;
    const text = concatBytes(new TextEncoder().encode(`${TEMPLATE}:burn`), utils.decodeBase64url(hello.chain), base58Decode(hello.token), base58Decode(MY), eight(units), eight(item), eight(spend), eight(until));
    send({ buy: { item, units, spend, until, sig: utils.encodeBase64url(await signer.signMessage(text)) } });
  } catch (e) {
    busy = false;
    $('burnt').textContent = e.message;
    drawGoods();
  }
}
function show({ id, item, c: a, r: b }) {
  const at = me.c + near(a, me.c);
  if (item === 1) for (let i = 0; i < (calm ? 20 : 120); i += 1) bits.push({ x: at + 0.5, y: b - 2, vx: (rnd() - 0.5) * 18, vy: (rnd() - 0.8) * 14, l: 1.4, col: COLS[i % 6], s: 6 + rnd() * 5 });
  if (item === 2) signs.push([a, Math.max(-1, b - 1)]);
  if (id !== myId && item === 1) news(`${nameOf(id)} set off fireworks`);
}

// ---------- drawing ----------
let w = 0;
let h = 0;
let T = 44;
function size() { const d = Math.min(2, devicePixelRatio || 1); w = innerWidth; h = innerHeight; c.width = w * d; c.height = h * d; x.setTransform(d, 0, 0, d, 0, 0); T = Math.max(38, Math.min(58, w / 12)); }
addEventListener('resize', size);
size();
const cam = { x: me.x, y: -1 };
const oy = () => (playing ? h * 0.36 : h * 0.62);
const box = (a, b, ww, hh, r, f) => { x.fillStyle = f; x.beginPath(); x.roundRect(a, b, ww, hh, r); x.fill(); };
function guy(g) {
  const px = (g.x - cam.x) * T + w / 2;
  const py = (g.y - cam.y) * T + oy();
  if (py < -T || py > h + T || px < -T * 2 || px > w + T * 2) return;
  const u = T / 44;
  const sw = Math.sin(g.swing) * (playing || !g.me ? 1 : 0.25);
  x.save(); x.translate(px + T / 2, py + T); x.scale(u * g.face, u);
  box(-9, -9, 7, 9, 2, '#3a1526'); box(2, -9, 7, 9, 2, '#3a1526'); box(-12, -25, 24, 18, 7, g.col); box(-9, -35, 18, 14, 6, '#f7c49a'); box(-9, -27, 18, 8, 5, '#fff3dc'); box(1, -32, 3, 4, 1, '#3a1526');
  x.fillStyle = '#ffc52e'; x.beginPath(); x.arc(0, -34, 11, Math.PI, 0); x.fill(); box(-13, -35, 27, 4, 2, '#ffc52e');
  if (g.looks & 1) { x.fillStyle = '#35d0c0'; x.beginPath(); x.moveTo(-9, -42); x.lineTo(0, -66); x.lineTo(9, -42); x.fill(); x.fillStyle = '#ff7fa5'; x.beginPath(); x.arc(0, -66, 4, 0, 7); x.fill(); }
  x.fillStyle = '#fff'; x.beginPath(); x.arc(8, -38, 3.6, 0, 7); x.fill();
  x.translate(8, -17); x.rotate((g.dir === 'd' ? 1 : 0.35) + sw * 0.7); box(-2, -2, 22, 4, 2, '#8a4a2f'); x.strokeStyle = g.looks & 2 ? '#ffc52e' : '#e9e4ee'; x.lineWidth = 5; x.lineCap = 'round'; x.beginPath(); x.arc(8, 1, 12, -0.75, 0.75); x.stroke(); x.restore();
  x.font = '800 13px Nunito,sans-serif'; x.textAlign = 'center'; x.fillStyle = g.me ? '#ffc52e' : '#fff3dc';
  if (playing) x.fillText(g.name, px + T / 2, py - 2);
}
function draw() {
  const O = oy();
  const top = (0 - cam.y) * T + O;
  if (top > 0) {
    x.fillStyle = '#ffb45e'; x.fillRect(0, 0, w, top); x.fillStyle = '#ffd98a'; x.beginPath(); x.arc(w * 0.78, Math.min(top * 0.5, h * 0.3), Math.min(w, h) * 0.16, 0, 7); x.fill();
    x.fillStyle = '#f08a4b'; x.beginPath(); x.moveTo(0, top); for (let i = 0; i <= 8; i += 1) x.lineTo((i * w) / 8, top - 30 - hash(i, 3) * h * 0.12); x.lineTo(w, top); x.fill();
  }
  const a0 = Math.floor(cam.x - w / 2 / T) - 1;
  const a1 = Math.ceil(cam.x + w / 2 / T) + 1;
  const b0 = Math.max(0, Math.floor(cam.y - O / T) - 1);
  const b1 = Math.ceil(cam.y + (h - O) / T) + 1;
  for (let b = b0; b < b1; b += 1) {
    for (let col = a0; col < a1; col += 1) {
      const a = wrap(col);
      const L = LAY[layer(b + ((hash(a, b, 8) * 3) | 0))];
      const X = Math.floor((col - cam.x) * T + w / 2);
      const Y = Math.floor((b - cam.y) * T + O);
      const t = Math.ceil(T) + 1;
      if (isDug(a, b)) { x.fillStyle = L[1]; x.fillRect(X, Y, t, t); x.fillStyle = '#2b0a1e80'; x.fillRect(X, Y, t, t); continue; }
      x.fillStyle = L[0]; x.fillRect(X, Y, t, t);
      const q = hash(a, b, 1);
      x.fillStyle = L[2]; x.fillRect(X + q * T * 0.7, Y + hash(a, b, 2) * T * 0.7, T * 0.2, T * 0.12); x.fillStyle = L[1]; x.fillRect(X + hash(a, b, 5) * T * 0.7, Y + q * T * 0.75, T * 0.26, T * 0.14);
      if (sparkle(a, b)) { x.fillStyle = q > 0.98 ? '#35d0c0' : '#ffc52e'; x.beginPath(); const m = T * 0.5; x.moveTo(X + m, Y + m - T * 0.2); x.lineTo(X + m + T * 0.17, Y + m); x.lineTo(X + m, Y + m + T * 0.2); x.lineTo(X + m - T * 0.17, Y + m); x.fill(); }
      if (b === 0) { x.fillStyle = '#7fb83a'; x.fillRect(X, Y, t, T * 0.22); x.fillRect(X + q * T * 0.6, Y + T * 0.2, T * 0.2, T * 0.12); }
    }
  }
  for (const [sc, sr] of signs) {
    const X = (me.c + near(sc, me.c) - cam.x) * T + w / 2;
    const Y = (sr - cam.y) * T + O;
    if (Y < -T || Y > h || X < -T * 3 || X > w + T * 3) continue;
    box(X + T * 0.44, Y + T * 0.45, T * 0.12, T * 0.55, 2, '#8a4a2f'); box(X - T * 0.65, Y, T * 2.3, T * 0.5, 5, '#fff3dc'); x.fillStyle = '#3a1526'; x.textAlign = 'center'; x.font = '800 13px Nunito,sans-serif'; x.fillText('I was here', X + T / 2, Y + T * 0.33);
  }
  for (const f of folk.values()) guy(f);
  for (const p of bits) { x.globalAlpha = Math.max(0, Math.min(1, p.l / 0.6)); x.fillStyle = p.col; x.fillRect((p.x - cam.x) * T + w / 2, (p.y - cam.y) * T + O, p.s, p.s); }
  x.globalAlpha = 1;
  guy(me);
  x.textAlign = 'center';
  for (const f of floats) { x.globalAlpha = Math.min(1, f.l); x.font = `400 ${f.s || 34}px "Lilita One",sans-serif`; x.lineWidth = 6; x.strokeStyle = '#3a1526'; const X = (f.x - cam.x) * T + w / 2; const Y = (f.y - cam.y) * T + O; x.strokeText(f.t, X, Y); x.fillStyle = '#ffc52e'; x.fillText(f.t, X, Y); }
  x.globalAlpha = 1;
  if (playing) { x.font = '400 20px "Lilita One",sans-serif'; x.textAlign = 'left'; x.fillStyle = '#fff3dc'; x.fillText(`${Math.max(0, me.r + 1)} m deep`, 14, 102); }
}
let last = performance.now();
let lastS = '';
let shownMoney = 0;
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  step(me, dt);
  for (const f of folk.values()) glide(f, dt);
  if (playing) {
    if (showing && now > showing) { showing = 0; drawBag(); $('bagT').textContent = tired ? 'Tired: rocks are worth a tenth until tomorrow' : 'Your bag'; }
    const left = Math.max(0, lockAt - now);
    $('fill').style.width = `${100 - (100 * left) / roundMs}%`;
    const s = waiting ? 'Waiting for the Koinos block…' : `Bag closes in ${Math.ceil(left / 1000)}s`;
    if (s !== lastS) { lastS = s; $('clock').textContent = s; }
    const goal = wallet + ground;
    if (shownMoney !== goal) { shownMoney = Math.abs(goal - shownMoney) < goal * 0.002 ? goal : shownMoney + (goal - shownMoney) * 0.12; $('wal').textContent = fmt(shownMoney); }
  }
  bits = bits.filter((p) => (p.l -= dt) > 0);
  for (const p of bits) { p.vy += dt * 16; p.x += p.vx * dt; p.y += p.vy * dt; }
  floats = floats.filter((f) => (f.l -= dt) > 0);
  for (const f of floats) f.y -= dt * 0.9;
  cam.x += (me.x + 0.5 - cam.x) * Math.min(1, dt * 6);
  cam.y += (me.y - cam.y) * Math.min(1, dt * 6);
  draw();
  requestAnimationFrame(frame);
}

// ---------- controls ----------
const press = () => { for (const [k, d] of [['kl', 'l'], ['kd', 'd'], ['kr', 'r']]) $(k).setAttribute('aria-pressed', me.dir === d); };
const go = (d) => { me.dir = d; press(); };
$('kl').onclick = () => go('l');
$('kd').onclick = () => go('d');
$('kr').onclick = () => go('r');
addEventListener('keydown', (e) => { const d = { ArrowLeft: 'l', ArrowRight: 'r', ArrowDown: 'd' }[e.key]; if (d && playing && !$('store').open && !$('wallet').open) { go(d); e.preventDefault(); } });
c.addEventListener('pointerdown', (e) => { if (!playing) return; const dx = e.clientX - ((me.x - cam.x) * T + w / 2 + T / 2); const dy = e.clientY - ((me.y - cam.y) * T + oy() + T / 2); go(dy > Math.abs(dx) * 0.7 ? 'd' : dx < 0 ? 'l' : 'r'); });
function begin() { playing = true; $('start').hidden = true; $('top').hidden = false; $('dock').hidden = false; press(); drawBag(); $('news').hidden = true; if (crowd > 1) news(`${crowd} people are digging now`); }
$('go').onclick = () => { $('start').hidden = true; if (hello && ws.readyState === 1) greet(); else news('Finding the world…', 1e9); };
$('bigOk').onclick = () => { $('big').hidden = true; };
$('snd').onclick = () => { if (au) { au.close(); au = null; } else { try { au = new AudioContext(); } catch { /* no sound on this device */ } } $('snd').setAttribute('aria-pressed', String(!!au)); };

if (!keptHere) $('where').textContent = 'This browser does not let the game save anything, so your wallet and finds are gone when you close this tab.';
connect();
requestAnimationFrame(frame);
