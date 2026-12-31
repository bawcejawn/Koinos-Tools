// The whole game on a local test chain: many players in one world, rounds opened by real blocks, finds moved to
// wallets and spent, cheats refused, and the real page in a phone-sized browser. Never touches mainnet.
// Run it with: npm run test:dig-game   (needs Docker and Playwright's Chromium; builds the contract first)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect } from 'node:net';
import { Signer } from 'koilib';
import { balanceOf, lastLocked, readToken } from '../src/chain.js';
import { startLocal } from '../src/local.js';
import { GOODS, GameServer } from '../src/server.js';
import { World } from '../src/world.js';
import { Player } from './player.js';

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

test('the shared world on a local chain', { timeout: 10 * 60_000 }, async (t) => {
  const runDir = mkdtempSync(join(tmpdir(), 'dig-game-'));
  const logs = [];
  const it = await startLocal({ runDir, project: 'koinos-tools-dig-game-test', rpcPort: 8634, blockMs: 400, roundMs: 6_000, postMs: 1e9, goods: GOODS.map((g) => ({ ...g, share: g.share / 100 })), log: (m) => logs.push(m) });
  const players = [];
  t.after(async () => { for (const p of players) p.close(); if (it.game !== game) await it.game.stop(); await it.stop().catch(() => {}); rmSync(runDir, { recursive: true, force: true }); });
  const { game, world, chain, token, checkers } = it;
  const provider = chain.provider;
  const add = async () => { const p = new Player(it.url); players.push(p); await p.join(); return p; };

  await t.test('only the wallet\'s own key can play as it', async () => {
    const p = new Player(it.url);
    players.push(p);
    const r = await p.join(new Signer({ privateKey: randomBytes(32) }));
    assert.match(r.sorry, /did not sign/);
    p.send({ d: 'ddd' });
    await sleep(300);
    assert.equal(world.players.has(p.address), false);
  });

  await t.test('a crowd from one connection and broken messages never stop the server', async () => {
    const { port, hostname } = new URL(it.url);
    const all = [];
    let left = 0;
    for (let i = 0; i < 70; i += 1) {
      const s = connect(Number(port), hostname);
      all.push(s);
      s.on('error', () => {});
      s.resume();
      s.on('close', () => { left += 1; });
      s.write(`GET / HTTP/1.1\r\nHost: ${hostname}:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${randomBytes(16).toString('base64')}\r\nSec-WebSocket-Version: 13\r\n\r\n`);
      s.write(Buffer.from([0xff, 0xff, 1, 2, 3])); // not a WebSocket message
    }
    await sleep(1_000);
    assert.equal(left, 70);
    for (const s of all) s.destroy();
    assert.equal((await fetch(it.url)).status, 200);
  });

  let first;
  let away;
  await t.test('20 people dig in one world; every hole is shared; a block opens everyone\'s rocks at once', async () => {
    for (let i = 0; i < 20; i += 1) (await add()).digDown();
    [, , first] = players;
    // two of the five checkers are away for the first rounds: the game goes on, and they catch up later
    away = checkers.slice(3).map((c) => { const { add } = c; c.add = async () => { throw new Error('away'); }; return () => Object.assign(c, { add }); });
    const lock = await first.next((m) => m.lock && m.rocks > 10, 40_000);
    const open = await first.next((m) => m.open === lock.lock);
    const c = await lastLocked(provider, token, game.by);
    assert.deepEqual(c, { round: lock.lock, root: lock.root, height: open.block - 2 }, 'the list was on the chain two blocks before the one that opened it');
    // a node that stops answering for a moment does not stop the game
    const { heights, seedAt } = game.seeds;
    let fails = 3;
    game.seeds.seedAt = (h) => { if (fails-- > 0) return Promise.reject(new Error('fetch failed')); game.seeds.seedAt = seedAt; return seedAt(h); };
    await first.next((m) => m.open > lock.lock, 40_000);
    assert.equal(game.seeds.heights, heights);
    assert.match(open.seed, /^[0-9a-f]{64}$/);
    assert.ok(open.rocks.length >= 1);
    const late = await add();
    await sleep(900);
    const got = late.heard.filter((m) => m.ground).flatMap((m) => m.ground);
    assert.ok(got.length >= 1, 'a newcomer sees holes dug before they came');
    assert.ok(players.some((p) => p.found > 0n));
  });

  await t.test('asking to dig faster digs nothing extra', async () => {
    const fast = await add();
    const from = fast.at?.[1] ?? -1;
    const t0 = Date.now();
    for (let i = 0; i < 20; i += 1) { fast.send({ d: 'd'.repeat(200) }); await sleep(100); }
    await sleep(500);
    assert.ok(fast.at[1] - from <= (Date.now() - t0) / 80, 'never more than the clock allows');
    const dug = fast.at[1];
    assert.ok(dug < 60, `dug ${dug} in ${Date.now() - t0} ms`);
    for (let i = 0; i < 30; i += 1) fast.send({ d: 'd' });
    await sleep(300);
    assert.equal(fast.closed, 1008, 'flooding is cut off');
  });

  await t.test('finds reach the player\'s own wallet once 3 of 5 checkers got the same answer', async () => {
    const { sorry } = await first.move();
    assert.match(sorry, /Nothing is ready/);
    for (let i = 0; i < 100 && !(world.final.n >= 1 && (world.final.found.get(first.address) ?? 0n) > 0n); i += 1) { await sleep(500); await game._settle(); }
    for (const back of away) back();
    const list = await game.post();
    assert.ok(list.total > 0n);
    for (let i = 0; i < 40 && checkers.some((c) => c.n < list.n); i += 1) await sleep(250);
    assert.ok(checkers.every((c) => c.n >= list.n), 'the two that were away caught up');
    const s = await readToken(provider, token);
    assert.equal(s.found, list.total);
    assert.ok(s.found <= s.allowed);
    const mine = game.tree.proofOf(first.address).found;
    assert.ok((await first.move()).moved);
    assert.deepEqual(await balanceOf(provider, token, first.address), { balance: mine, moved: mine, spends: 0, last: { units: '0', item: 0 } });
    assert.match((await first.move()).sorry, /Nothing is ready/);
  });

  await t.test('a game server that lies gets no signatures, so nothing goes on the chain', async () => {
    const thief = new Signer({ privateKey: randomBytes(32) }).getAddress();
    world.final.found.set(thief, 1_000n);
    world.final.total += 1_000n;
    await assert.rejects(game.post(), /only 0 of the 3 checkers.*my own count is different/);
    world.final.found.delete(thief);
    world.final.total -= 1_000n;
  });

  await t.test('spending burns tokens for good; the player signs the spend and nothing else, and the game pays the Mana', async () => {
    const before = await readToken(provider, token);
    const had = await balanceOf(provider, token, first.address);
    const good = game.prices.find((g) => g.item === 1);
    const price = BigInt(good.units);
    assert.ok(price > 0n && had.balance > price);
    // cheats: another price, another number, another item than was signed, someone else's key
    assert.match((await first.buy(good, { change: { units: '1' } })).sorry, /price changed/);
    assert.match((await first.buy(good, { change: { spend: 9 } })).sorry, /spent something else/);
    assert.match((await first.buy(good, { change: { item: 2 }, after: { item: 1 } })).sorry, /not signed by the player/);
    assert.match((await first.buy(good, { signer: new Signer({ privateKey: randomBytes(32) }) })).sorry, /not signed by the player/);
    assert.match((await first.ask({ buy: {} }, (m) => m.spent)).sorry, /price changed/);
    assert.match((await first.buy(good, { change: { until: 5 } })).sorry, /clock/);
    assert.equal(game.paid.by.get(first.address), 1, 'refused ones cost nobody anything');
    assert.equal((await readToken(provider, token)).burned, before.burned);
    const done = await first.buy(good);
    assert.ok(done.spent, done.sorry);
    first.send(first.lastSent); // the same signed message once more: paid once, handed over once
    assert.match((await first.next((m) => m.sorry || m.spent)).sorry, /handed over already/);
    assert.equal((await readToken(provider, token)).burned, before.burned + price);
    assert.deepEqual(await balanceOf(provider, token, first.address), { ...had, balance: had.balance - price, spends: 1, last: { units: good.units, item: 1 } });
  });

  await t.test('a spend that someone else sends first still hands over what was paid for', async () => {
    const good = game.prices.find((g) => g.item === 3);
    const { send } = game.payer;
    let sent = 0;
    game.payer.send = async (ops, limit, onId) => { game.payer.send = send; sent += 1; await it.sender.send(ops); return send.call(game.payer, ops, limit, onId); };
    const r = await first.buy(good);
    assert.equal(sent, 1);
    assert.equal(r.looks, 1, r.sorry);
  });

  await t.test('several at once share one transaction; one that the chain refuses does not hold up the others', async () => {
    const rich = players.filter((p) => p !== first && p.id && p.closed === null && game.tree.proofOf(p.address)).slice(0, 3);
    assert.equal(rich.length, 3);
    const real = game._operations;
    // the third player's finds were moved by someone else between the look and the sending
    game._operations = async (a, o) => { const r = await real.call(game, a, o); return a === rich[2].address && r.operations ? { ...r, operations: [...r.operations, ...r.operations] } : r; };
    const answers = await Promise.all(rich.map((p) => p.move()));
    game._operations = real;
    assert.ok(answers[0].moved && answers[1].moved, JSON.stringify(answers));
    assert.match(answers[2].sorry, /nothing new/);
    assert.equal(game.pending.size, 0);
  });

  await t.test('stopped right after a list went on the chain, the game goes on with that same list', async () => {
    const lock = await first.next((m) => m.lock, 40_000);
    game.stopped = true; // the round loop ends here, as in a crash
    for (let i = 0; i < 100 && (await lastLocked(provider, token, game.by)).round < lock.lock; i += 1) await sleep(200);
    assert.ok(world.locked?.n === lock.lock, 'locked, not opened');
    await game.stop();
    for (const p of players) p.close();
    players.length = 0;
    const next = new GameServer({ world: new World({ startMs: world.startMs }), history: game.history, provider, token, sender: it.sender, payer: game.payer, savePath: game.savePath, checkers, roundMs: 6_000, postMs: 1e9, goods: game.goods, log: (m) => logs.push(m) });
    assert.equal(next.world.locked.n, lock.lock);
    assert.equal(next.world.players.size > 20, true);
    assert.ok(next.world.chunks.size > 0 && next.world.chunks.size <= world.chunks.size, 'the ground came back');
    it.url = `http://127.0.0.1:${await next.start()}/`;
    it.game = next;
    for (let i = 0; i < 200 && next.world.final.n < lock.lock; i += 1) await sleep(500);
    assert.ok(next.world.final.n >= lock.lock, 'opened and final');
    assert.ok(await next.post(), 'and enough checkers signed it');
  });

  await t.test('the page: press Start, dig with the others, see a round open, nothing loaded from elsewhere', async () => {
    const { game } = it;
    const { world } = game;
    for (let i = 0; i < 6; i += 1) (await add()).digDown();
    const { chromium } = await import('playwright');
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      const errors = [];
      const outside = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
      page.on('request', (r) => { if (!r.url().startsWith(it.url) && !r.url().startsWith('data:')) outside.push(r.url()); });
      await page.goto(it.url);
      await page.click('#go');
      await page.waitForSelector('#dock:not([hidden])');
      await page.waitForFunction(() => /rocks had tokens/.test(document.querySelector('#bagT').textContent), null, { timeout: 60_000 });
      if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
      const address = await page.evaluate(() => new window.Signer({ privateKey: localStorage.getItem('big-dig.test-wallet.v1') }).getAddress());
      const p = world.players.get(address);
      assert.ok(p.r > 5, 'the server has the page\'s miner underground');
      const drift = await page.evaluate(() => document.querySelector('#news').textContent);
      assert.doesNotMatch(drift, /Lost the world/);
      for (let i = 0; i < 100 && !(world.final.found.get(address) > 3n * BigInt(game.prices[0].units)); i += 1) { await sleep(500); await game._settle(); }
      await game.post();
      await page.click('#mine');
      await page.click('#take');
      await page.waitForFunction(() => /in your wallet/.test(document.querySelector('#takeT').textContent), null, { timeout: 20_000 });
      assert.ok((await balanceOf(provider, token, address)).balance > 0n);
      await page.click('#walOk');
      await page.click('#shop');
      await page.click('#goods button:first-child');
      await page.waitForFunction(() => !document.querySelector('#store').open || /burned for good/.test(document.querySelector('#burnt').textContent), null, { timeout: 20_000 });
      assert.deepEqual(errors, []);
      assert.deepEqual(outside, []);
    } finally { await browser.close(); }
  });

  assert.deepEqual(logs.filter((l) => /did not count|Trying again/.test(l) && !/fetch failed/.test(l)), []);
});
