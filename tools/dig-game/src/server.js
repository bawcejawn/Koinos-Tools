// The game server: one shared world over WebSockets, luck from Koinos blocks, finds to the players' own wallets.
// TEST CHAINS ONLY (src/chain.js refuses mainnet). It listens on this computer unless told otherwise.
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { balanceOf, burnOperation, chainReader, claimOperation, commitOperation, lastLocked, notMainnet, postOperation, readToken } from './chain.js';
import { OPENS_AFTER } from './checker.js';
import { buildTree, postText, signedBy, spendText } from './finds.js';
import { CHUNK, WIDTH, chunkKey } from './ground.js';
import { GroundFile } from './ground-file.js';
import { ROUND_MS } from './rules.js';
import { World } from './world.js';

const ROOT = new URL('../../../', import.meta.url);
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
export const FILES = { // the only files it serves
  '/': ['tools/dig-game/app/index.html', 'text/html; charset=utf-8'],
  '/app.js': ['tools/dig-game/app/app.js', 'text/javascript'],
  '/look.css': ['tools/dig-game/app/look.css', 'text/css'],
  '/ground.js': ['tools/dig-game/src/ground.js', 'text/javascript'],
  '/chain-id.js': ['tools/kit/src/chain-id.js', 'text/javascript'],
  '/fields.js': ['tools/kit/src/chain-read.js', 'text/javascript'],
  '/long.js': ['node_modules/long/umd/index.js', 'text/javascript'],
  '/koilib.js': ['node_modules/koilib/dist/koinos.min.js', 'text/javascript'],
  '/fonts/lilita-one.woff2': ['tools/dig-game/app/fonts/lilita-one-latin-400-normal.woff2', 'font/woff2'],
  '/fonts/nunito-600.woff2': ['tools/dig-game/app/fonts/nunito-latin-600-normal.woff2', 'font/woff2'],
  '/fonts/nunito-800.woff2': ['tools/dig-game/app/fonts/nunito-latin-800-normal.woff2', 'font/woff2'],
};
const HEADERS = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-cache',
};

// What finds buy: looks only, never faster digging or more luck. share: of what 20 minutes of digging finds.
export const GOODS = [
  { item: 1, name: 'Fireworks', share: 0.03 },
  { item: 2, name: 'A sign that says "I was here"', share: 0.08 },
  { item: 3, name: 'Party hat', share: 0.25, keep: 1 },
  { item: 4, name: 'Golden pickaxe', share: 1, keep: 2 },
];
export const joinText = (nonce) => `The Big Dig: this is my wallet (${nonce})`;

const LIMITS = { perSecond: 20, perIp: 60, sockets: 20_000, shown: 40,
  // What the game pays the Mana for, in a day: one player, one connection, everyone; and failed ones per player.
  paidADay: 20, paidPerIp: 200, paidAll: 5_000, failedADay: 3 };
const MOVE = 0; // "item" 0: only move finds to the wallet

/** One home or one attacker often holds a whole IPv6 /56 or /48, so that counts as one connection. */
export function sameHome(ip) {
  const s = String(ip ?? '').toLowerCase().replace(/^::ffff:(?=\d+\.)/, '');
  if (!s.includes(':')) return s;
  const [head, tail = ''] = s.split('%')[0].split('::');
  const a = head ? head.split(':') : [];
  const b = tail ? tail.split(':') : [];
  const all = s.includes('::') ? [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b] : a;
  return `${all.slice(0, 3).map((x) => x.replace(/^0+(?=.)/, '')).join(':')}::/48`;
}
const inTime = (p, ms) => new Promise((ok, no) => { const t = setTimeout(() => no(new Error('no answer in time')), ms); p.then(ok, no).finally(() => clearTimeout(t)); });

export class GameServer {
  // checkers: { n, add(entry), sign(list) } each (src/checker.js); only what `threshold` of them sign counts.
  // sender: locks rounds and posts lists. payer: another wallet, which sends players' moves and spends. savePath: a file with
  // everything needed to go on after a restart, read here when it exists; history: a History file, kept with it.
  // trustIpHeader: only a header your own proxy always writes itself (never x-forwarded-for).
  constructor({ world, provider, token, sender, payer = sender, savePath = '', history, checkers = [], roundMs = ROUND_MS, tickMs = 400, postMs = 5 * 60_000, goods = GOODS, limits = {}, trustIpHeader = '', log = () => {} }) {
    Object.assign(this, { world, provider, token, sender, payer, savePath, history, checkers, roundMs, tickMs, postMs, goods, trustIpHeader, log });
    this.limits = { ...LIMITS, ...limits };
    this.seeds = chainReader(provider, token);
    this.locks = new Map();  // where the list of every round that is not final yet is on the chain: n -> { height, tx }
    this.asking = new Map(); // checker -> what it is still busy with
    this.pending = new Map(); // moves and spends on their way: address -> { item, units, spend, sig, since, ids }
    this.working = new Set(); // addresses being looked up right now
    this.online = new Map(); // address -> socket
    this.signs = [];
    this.paid = null;
    this.tree = null;        // the list of finds the chain has now
    this.timers = [];
    this.prices = [];
    this.lastPrices = [];    // of the last few rounds: a button pressed as a round opens keeps its price
    const saved = (path) => (savePath && existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null);
    if (savePath) this.ground = new GroundFile(`${savePath}.ground`);
    const old = saved(savePath);
    if (!old) this.ground?.clear();
    if (old) {
      this.world = World.load(old.world, { now: world.now, limits: world.limits, chunks: this.ground.load() });
      this.locks = new Map(old.locks);
    }
    this.pending = new Map(saved(`${savePath}.pending`) ?? []);
  }

  async start({ port = 0, host = '127.0.0.1' } = {}) {
    this.chainId = await notMainnet(this.provider);
    this.info = await readToken(this.provider, this.token);
    const files = Object.fromEntries(Object.entries(FILES).map(([k, [path, type]]) => [k, [readFileSync(fileURLToPath(new URL(path, ROOT))), type]]));
    this.http = createServer((req, res) => {
      const file = Object.hasOwn(files, req.url.split('?')[0]) && req.method === 'GET' ? files[req.url.split('?')[0]] : null;
      if (!file) { res.writeHead(404, HEADERS).end('Not here'); return; }
      res.writeHead(200, { ...HEADERS, 'content-type': file[1] }).end(file[0]);
    });
    this.wss = new WebSocketServer({
      server: this.http, maxPayload: 16_384, perMessageDeflate: false,
      verifyClient: ({ req }) => {
        const { origin } = req.headers;
        try { return !origin || new URL(origin).host === req.headers.host; } catch { return false; }
      },
    });
    this.wss.on('connection', (ws, req) => this._connect(ws, req));
    await new Promise((r) => { this.http.listen(port, host, r); });
    this._every(this.tickMs, () => this._tick());
    this._loop(() => this._round());
    this._loop(async () => { await this._sleep(2_000); await this._settle(); });
    this._loop(async () => { await this._sleep(500); await this._pay(); });
    this._loop(async () => { await this._sleep(this.postMs); await this.post(); });
    return this.http.address().port;
  }

  async stop() {
    this.stopped = true;
    for (const t of this.timers) clearInterval(t);
    for (const ws of this.wss?.clients ?? []) ws.terminate();
    this.wss?.close();
    this.http?.closeAllConnections();
    await new Promise((r) => { this.http ? this.http.close(r) : r(); });
  }

  _sleep(ms) { return new Promise((r) => { setTimeout(r, ms).unref(); }); }
  _every(ms, f) { this.timers.push(setInterval(f, ms)); }
  async _loop(f) {
    while (!this.stopped) {
      try { await f(); } catch (e) {
        if (this.stopped) return;
        this.log(`Trying again: ${e.message}`);
        await this._sleep(500);
      }
    }
  }

  // ---------- players ----------

  _say(ws, o) {
    if (ws.readyState !== 1 || ws.bufferedAmount > 1_000_000) return false;
    ws.send(typeof o === 'string' ? o : JSON.stringify(o));
    return true;
  }
  _all(o) { const s = JSON.stringify(o); for (const ws of this.online.values()) this._say(ws, s); }

  _connect(ws, req) {
    ws.on('error', () => ws.terminate()); // first of all: a broken message on any connection must never stop the server
    const ip = sameHome((this.trustIpHeader && String(req.headers[this.trustIpHeader] ?? '')) || req.socket.remoteAddress);
    let same = 0;
    for (const o of this.wss.clients) if (o.ip === ip) same += 1;
    if (same >= this.limits.perIp || this.wss.clients.size > this.limits.sockets) { ws.terminate(); return; }
    Object.assign(ws, { ip, nonce: randomBytes(16).toString('hex'), second: 0, sent: 0, view: new Set(), done: 0 });
    const late = setTimeout(() => { if (!ws.player) ws.terminate(); }, 15_000);
    ws.on('close', () => {
      clearTimeout(late);
      if (!ws.player || this.online.get(ws.player.address) !== ws) return;
      this.online.delete(ws.player.address);
      const { address } = ws.player;
      if (!this.world.foundBy(address) && !this.world.inRound.has(address) && ws.player.rocks === 0) this.world.players.delete(address); // never dug: nothing to remember
    });
    ws.on('message', (data) => {
      if (ws.readyState !== 1) return; // cut off already
      const s = Math.floor(Date.now() / 1000);
      if (ws.second !== s) { ws.second = s; ws.sent = 0; }
      ws.sent += 1;
      if (ws.sent > this.limits.perSecond) { ws.close(1008, 'too fast'); return; }
      let m;
      try { m = JSON.parse(data); } catch { m = null; }
      if (!m || typeof m !== 'object') { ws.close(1008, 'not a message'); return; }
      this._message(ws, m).catch((e) => this._say(ws, { sorry: String(e.message).slice(0, 200) }));
    });
    this._say(ws, { hi: ws.nonce, chain: this.chainId, token: this.token, width: WIDTH, roundMs: this.roundMs });
  }

  async _message(ws, m) {
    if (!ws.player) return this._join(ws, m);
    const { address } = ws.player;
    if (this.online.get(address) !== ws) return undefined; // opened in another tab since
    if (m.d !== undefined) { this.world.dig(ws.player, m.d); ws.done += m.d.length; return undefined; }
    if (!m.move && !m.buy) return undefined;
    if (this.working.has(address) || this.pending.has(address)) throw new Error('One thing at a time: the last one is still on its way.');
    this.working.add(address); // per player, not per connection
    try {
      return await this._order(ws, m.buy ?? { item: MOVE });
    } finally { this.working.delete(address); }
  }

  async _join(ws, { join, sig }) {
    if (!ADDRESS.test(String(join)) || join === this.token) throw new Error('That is not a wallet address.');
    if (typeof sig !== 'string' || !signedBy(join, createHash('sha256').update(joinText(ws.nonce)).digest(), Buffer.from(sig, 'base64url'))) throw new Error('That wallet did not sign the greeting.');
    const old = this.online.get(join);
    const p = this.world.join(join, ws.ip);
    ws.player = p;
    this.online.set(join, ws);
    if (old) old.close(4000, 'opened in another tab');
    this._say(ws, { you: p.id, c: p.c, r: p.r, looks: p.looks ?? 0, next: this._left(), goods: this.prices });
    await this._refresh(ws);
  }

  async _refresh(ws) {
    Object.assign(ws, await balanceOf(this.provider, this.token, ws.player.address));
    this._money(ws);
  }

  _money(ws) {
    if (ws.moved === undefined) return;
    const { address } = ws.player;
    const ready = this.tree?.proofOf(address)?.found ?? 0n;
    this._say(ws, { money: { spends: ws.spends, wallet: String(ws.balance), ground: String(max0(this.world.foundBy(address) - ws.moved)), ready: String(max0(ready - ws.moved)) } });
  }

  // ---------- moving finds to the wallet, and spending ----------

  // Checks the day's limits, and with take counts one at once: nothing waits in between, so asking many times gains nothing.
  // Half of the day's pool is kept for players who were not paid for yet today.
  _budget(ws, take = false) {
    const day = this.world.day();
    if (this.paid?.day !== day) this.paid = { day, all: 0, by: new Map(), ip: new Map(), failed: new Map() };
    const { paid, limits } = this;
    const { address } = ws.player;
    const [mine, home] = [paid.by.get(address) ?? 0, paid.ip.get(ws.ip) ?? 0];
    if (mine >= limits.paidADay || home >= limits.paidPerIp || paid.all >= limits.paidAll / (mine ? 2 : 1) || (paid.failed.get(address) ?? 0) >= limits.failedADay) {
      throw new Error('That is all the game can pay for today. Your finds stay yours: try again tomorrow.');
    }
    if (!take) return;
    paid.by.set(address, mine + 1);
    paid.ip.set(ws.ip, home + 1);
    paid.all += 1;
  }

  // Anyone may send a move or a signed spend, so the payer's wallet sends both. A player never gets a signature of the
  // payer's, and no contract of a player's runs in its transactions.
  async _order(ws, { item, units = '0', spend = 0, until = 0, sig = '' }) {
    const p = ws.player;
    const { address } = p;
    if (item !== MOVE) {
      const good = [this.prices, ...this.lastPrices].flat().find((g) => g.item === item && g.units === units);
      if (!good) throw new Error('The price changed. Press it again.');
      if (good.keep && (p.looks ?? 0) & good.keep) throw new Error('You already have that.');
      if (!Number.isSafeInteger(until) || until < Date.now() + 60_000 || until > Date.now() + 3_600_000) throw new Error('The clock on your device looks wrong. Set it to the right time and press again.');
      const text = Number.isSafeInteger(spend) && spend > 0 && spendText({ chainId: this.chainId, contract: this.token }, { from: address, units, item, spend, until });
      if (!text || typeof sig !== 'string' || !signedBy(address, text, Buffer.from(sig, 'base64url'))) throw new Error('not signed by the player');
    }
    this._budget(ws);
    const order = { item, units, spend, until: item === MOVE ? Date.now() + 600_000 : until, sig, ids: [] };
    const { why, done } = await this._operations(address, order);
    if (why || done) { await this._refresh(ws); throw new Error(why ?? 'That one was paid for and handed over already.'); }
    this._budget(ws, true);
    this.pending.set(address, order);
    this._savePending();
  }

  // What an order still needs on the chain as it is now: { operations }, { done } or { why } it can't be done.
  async _operations(address, { item, units, spend, until, sig, found }) {
    const { balance, moved, spends, last } = await balanceOf(this.provider, this.token, address);
    const listed = this.tree?.proofOf(address) ?? null;
    const claim = listed && listed.found > moved ? listed : null;
    if (item === MOVE) {
      if (found !== undefined && moved >= BigInt(found)) return { done: true };
      return claim ? { operations: [claimOperation(this.token, address, claim)], found: String(claim.found) } : { why: 'Nothing is ready to move yet. New finds are ready a few minutes after you dig them.' };
    }
    if (spend === spends && last.units === units && last.item === item) return { done: true }; // someone else sent it first: still paid
    if (spend !== spends + 1) return { why: 'You spent something else meanwhile. Press it again.' };
    const short = balance < BigInt(units);
    if (short && balance + (claim ? claim.found - moved : 0n) < BigInt(units)) return { why: 'Not enough yet. New finds can be spent a few minutes after you dig them.' };
    const burn = burnOperation(this.token, { from: address, units, item, spend, until, signature: Buffer.from(sig, 'base64url') });
    return { operations: [...(short ? [claimOperation(this.token, address, claim)] : []), burn] };
  }

  /** Sends what is waiting, up to 10 in one transaction. If the chain turns a batch down, each goes alone. */
  async _pay() {
    const batch = [];
    for (const [address, order] of this.pending) {
      if (batch.length === 10 || (order.alone && batch.length)) break;
      let landed = false;
      for (const id of order.ids) landed ||= (await this.payer.fate(id))?.ok ?? false;
      if (landed) { await this._finish(address, order); continue; }
      if (Date.now() - (order.sent ?? 0) < 15_000) continue; // sent, but no answer came: it can still land
      const { operations, done, why: no, found } = await this._operations(address, order);
      const why = order.no ?? no ?? (Date.now() > order.until ? 'The chain did not take it in time, so nothing was spent or moved. Try again.' : undefined);
      if (!done && !order.no && no && !this.tree && Date.now() < order.until) continue; // just restarted: the list comes back in a moment
      if (done || why) { await this._finish(address, order, done ? '' : why); continue; }
      if (found) order.found = found;
      batch.push([address, order, operations]);
      if (order.alone) break;
    }
    if (!batch.length) return;
    try {
      await this.payer.send(batch.flatMap(([, , o]) => o), undefined, (id) => {
        for (const [, order] of batch) { order.ids.push(id); order.sent = Date.now(); }
        this._savePending(); // before it is sent: it may land even if no answer comes
      });
    } catch (e) {
      if (!e.refused) throw e;
      for (const [address, order] of batch) {
        if (batch.length > 1) order.alone = true;
        else if (/not in the newest list/.test(e.message)) continue; // a new list came meanwhile: once more with that
        else {
          this.paid?.failed.set(address, (this.paid.failed.get(address) ?? 0) + 1);
          order.no = `The chain said no: ${e.message}`.slice(0, 200); // told once it is sure that no earlier try landed
        }
      }
      return;
    }
    for (const [address, order] of batch) await this._finish(address, order);
  }

  /** Hands over what was paid for, even if the player left meanwhile. */
  async _finish(address, order, why = '') {
    if (!this.pending.delete(address)) return;
    const { item } = order;
    const ws = this.online.get(address);
    const p = this.world.players.get(address);
    const good = this.goods.find((g) => g.item === item);
    if (!why && p && good) {
      if (good.keep) p.looks = (p.looks ?? 0) | good.keep;
      if (item === 2) { this.signs.push([p.c, Math.max(-1, p.r - 1)]); this.signs = this.signs.slice(-2_000); }
      if (ws) this._near(p, { did: { id: p.id, item, c: p.c, r: p.r } });
      if (good.keep) this._save();
    }
    this._savePending();
    if (!ws) return;
    this._say(ws, why ? { sorry: why } : item === MOVE ? { moved: true } : { spent: true, item, looks: p?.looks ?? 0 });
    await this._refresh(ws).catch(() => {}); // only the numbers shown: they come again
  }

  // ---------- after a restart ----------

  _write(path, o) {
    if (!this.savePath) return;
    const fd = openSync(`${path}.new`, 'w');
    try { writeFileSync(fd, JSON.stringify(o)); fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(`${path}.new`, path); // the old one or the new one, never half of one
  }
  _save() {
    this.ground?.save(this.world.chunks, this.world.changed);
    this._write(this.savePath, { world: this.world.save(), locks: [...this.locks] });
  }
  _savePending() { this._write(`${this.savePath}.pending`, [...this.pending]); }

  _near(p, o) {
    const key = chunkKey(p.c, p.r);
    const s = JSON.stringify(o);
    for (const ws of this.online.values()) if (ws.view.has(key)) this._say(ws, s);
  }

  // ---------- what everyone sees ----------

  _tick() {
    const parts = new Map(); // chunk -> { p: players, f: fresh holes }
    const at = (c, r) => {
      const k = chunkKey(c, r);
      if (!parts.has(k)) parts.set(k, { p: [], f: [] });
      return parts.get(k);
    };
    for (const [c, r] of this.world.takeFresh()) at(c, r).f.push(c, r);
    for (const { player: p } of this.online.values()) {
      const part = at(p.c, p.r);
      if (part.p.length < this.limits.shown) part.p.push([p.id, p.c, p.r, p.looks ?? 0]);
    }
    const text = new Map([...parts].map(([k, v]) => [k, JSON.stringify(v)]));
    for (const ws of this.online.values()) {
      const p = ws.player;
      const view = around(p.c, p.r);
      const isNew = [...view].filter((k) => !ws.view.has(k));
      if (!isNew.length) ws.view = view;
      else {
        const ground = isNew.filter((k) => this.world.chunks.has(k)).map((k) => [k, Buffer.from(this.world.chunks.get(k)).toString('base64')]);
        const signs = this.signs.filter(([c, r]) => isNew.includes(chunkKey(c, r)));
        if (!(ground.length || signs.length) || this._say(ws, { ground, signs })) ws.view = view; // a full line gets it next time
      }
      const seen = [...view].map((k) => text.get(k)).filter(Boolean);
      this._say(ws, `{"m":[${p.c},${p.r},${this.world.bagOf(p)},${ws.done},${p.tired ? 1 : 0}],"v":[${seen.join(',')}]}`);
    }
  }

  // ---------- rounds ----------

  _left() { return Math.max(0, (this.lockAt ?? 0) - Date.now()); }

  async _round() {
    if (!this.world.locked) {
      this.lockAt = Date.now() + this.roundMs;
      this._all({ next: this.roundMs, players: this.online.size, lode: Math.floor(this.world.books.pots.lode) });
      await this._sleep(this.roundMs);
      if (this.stopped || !this.world.inRound.size) return; // nobody has a rock: nothing to put on the chain
      const round = this.world.lock();
      this._all({ lock: round.n, root: round.root, rocks: round.list.length });
    }
    // If a node does not answer, this starts again from here: the list stays locked until its block opened it.
    const { n } = this.world.locked;
    if (this.savedRound !== n) { this._save(); this.savedRound = n; } // before the chain has it: a restart must know this list
    if (!this.locks.has(n)) await this._place();
    const { height } = this.locks.get(n);
    const at = height + OPENS_AFTER;
    while ((await this.seeds.heights()).head < at) { if (this.stopped) return; await this._sleep(250); }
    const seed = await this.seeds.seedAt(at);
    const locked = await this.seeds.lockedAt(height, { by: this.by, round: n });
    if (!locked) { await this._place(); return; } // its block was replaced: look again
    const r = this.world.open(seed, locked.time);
    if (r.why) {
      this._all({ void: n });
      this.log(`List ${n} did not count: ${r.why}`);
      return;
    }
    if (this.world.usual > 0) {
      this.lastPrices = [this.prices, ...this.lastPrices].slice(0, 3);
      this.prices = this.goods.map((g) => ({ ...g, units: String(BigInt(Math.max(1, Math.floor(this.world.usual * g.share * 1e8)))) }));
    }
    const big = r.big.map(({ kind, who, units }) => ({ kind, id: this.world.players.get(who).id, units: String(units) }));
    const common = JSON.stringify({ open: n, block: at, seed: seed.toString('hex'), big, goods: this.prices }).slice(0, -1);
    for (const [address, ws] of this.online) {
      const rocks = r.rocks.get(address)?.map(([w, g, u]) => [w, g ? 1 : 0, String(u)]) ?? [];
      this._say(ws, `${common},"rocks":${JSON.stringify(rocks)}}`);
      this._money(ws);
    }
  }

  get by() { return this.sender.signer.getAddress(); }

  // Never two at once: the round loop and the settling both ask for it.
  _place() {
    this.placing ??= this._placeNow().finally(() => { this.placing = null; });
    return this.placing;
  }

  /**
   * Makes sure every list that is not final yet is on the chain, in order, and that we know in which block. After a
   * replaced block a lock can sit in another block, or be gone: then the same list is locked again.
   */
  async _placeNow() {
    const last = await lastLocked(this.provider, this.token, this.by);
    for (const round of [...this.world.recent.map((r) => r.round), this.world.locked].filter(Boolean)) {
      const { n } = round;
      if (n > last.round) {
        const { id, blockNumber } = await this.sender.send([commitOperation(this.token, this.by, n, round.root)]);
        this.locks.set(n, { height: blockNumber, tx: id });
        continue;
      }
      const old = this.locks.get(n);
      let height = n === last.round ? last.height : (old && (await this.sender.fate(old.tx)))?.blockNumber;
      const at = (x) => this.seeds.lockedAt(x, { by: this.by, round: n });
      let there = height && (await at(height));
      for (let x = last.height, i = 0; !there && i < 300 && x > 0; x -= 1, i += 1) { there = await at(x); if (there) height = x; } // moved while we were away
      if (!there) throw new Error(`list ${n} is on the chain, but its block does not show it yet`);
      if (there.root !== round.root) throw new Error(`the chain has another list ${n}`);
      this.locks.set(n, { height, tx: there.tx });
    }
  }

  /** Gives a checker the final rounds up to n that it does not have yet. */
  async _catchUp(c, upTo) {
    while (c.n < upTo) {
      const { n } = c;
      await c.add(this.history.get(n + 1));
      if (c.n === n) throw new Error('it does not move on');
    }
  }

  // One question at a time per checker: one that never answers must not pile up work.
  _ask(c, job) {
    if (this.asking.has(c)) return Promise.reject(new Error('it is still busy'));
    const p = job().finally(() => this.asking.delete(c));
    this.asking.set(c, p);
    return inTime(p, 20_000);
  }

  // Never two at once: the round loop, the posts and the tests all wait for the same one.
  _settle() {
    this.settling ??= this._settleNow().finally(() => { this.settling = null; });
    return this.settling;
  }

  async _settleNow() {
    const { final } = await this.seeds.heights();
    while (this.world.recent.length) {
      const [{ round }] = this.world.recent;
      const lock = this.locks.get(round.n);
      if (!lock) { await this._place(); return; }
      if (lock.height + OPENS_AFTER > final) return;
      const locked = await this.seeds.lockedAt(lock.height, { by: this.by, round: round.n });
      if (!locked) { await this._place(); return; } // it moved to another block, or has to be locked again
      const seed = await this.seeds.seedAt(lock.height + OPENS_AFTER);
      if (round.n > this.history.length) this.history.add({ round: { n: round.n, ms: round.ms, list: round.list }, height: lock.height }); // first: a full disk must not lose a round
      if (this.world.settle(round.n, seed, locked.time)) this.log('A block was replaced: finds worked out again.');
      this.locks.delete(round.n);
    }
  }

  /** Puts the newest final totals on the chain, once enough checkers got the same answer. */
  async post() {
    await this._settle();
    const state = await readToken(this.provider, this.token);
    this.info = state;
    const { n, total } = this.world.final; // no waiting from here until the tree is built
    if (total < state.found || (total === state.found && this.tree?.root === state.root)) return null;
    if (total > state.allowed) throw new Error('above the release curve: not posted');
    const tree = buildTree(this.token, this.world.final.found);
    if (tree.root === state.root) { this.tree = tree; for (const ws of this.online.values()) this._money(ws); return null; } // after a restart
    const list = { post: state.posts + 1, n, root: tree.root, total };
    const asked = await Promise.allSettled(this.checkers.map((c) => this._ask(c, () => this._catchUp(c, n).then(() => c.sign(list)))));
    const text = postText({ chainId: this.chainId, contract: this.token, post: list.post }, tree);
    const given = asked.filter((a) => a.status === 'fulfilled').map((a) => a.value);
    // only good ones, one per checker: a broken signature would make the contract turn down the whole list
    const signatures = state.checkers.map((c) => given.find((g) => signedBy(c, text, g))).filter(Boolean).slice(0, state.threshold);
    if (signatures.length < state.threshold) throw new Error(`only ${signatures.length} of the ${state.threshold} checkers needed signed: ${asked.find((a) => a.reason)?.reason.message}`);
    await this.sender.send([postOperation(this.token, list, signatures)]);
    this.tree = tree;
    for (const ws of this.online.values()) this._money(ws);
    return list;
  }
}

const max0 = (n) => (n > 0n ? n : 0n);
/** The 9 chunks around a player. */
export function around(c, r) {
  const out = new Set();
  for (let x = -1; x <= 1; x += 1) for (let y = -1; y <= 1; y += 1) out.add(chunkKey((c + x * CHUNK + WIDTH) % WIDTH, r + y * CHUNK));
  return out;
}
