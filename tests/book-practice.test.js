// The picture book's guest wallet (site/book/guest-wallet.js) and practice chain (site/book/ledger.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Signer } from 'koilib';
import * as G from '../site/book/guest-wallet.js';
import * as L from '../site/book/ledger.js';

const memory = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), map: m };
};

// ---- guest wallet ----
test('guest wallet: a real key whose address matches, made from the browser random source', () => {
  const w = G.createGuest(Signer);
  assert.match(w.address, G.KOINOS_ADDRESS);
  assert.match(w.wif, /^[KL][1-9A-HJ-NP-Za-km-z]{51}$/);
  assert.equal(Signer.fromWif(w.wif).getAddress(), w.address);
  assert.equal(w.backedUp, false);
  assert.equal(w.kondor, null);
  assert.notEqual(G.createGuest(Signer).address, w.address, 'two wallets are different');
});

test('guest wallet: keys out of range are refused and tried again; a broken random source fails loudly', () => {
  let calls = 0;
  const zeros = (a) => { calls += 1; return calls === 1 ? a.fill(0) : a.fill(7); };
  assert.equal(G.randomKeyHex(zeros), '07'.repeat(32));
  assert.equal(calls, 2);
  assert.throws(() => G.randomKeyHex((a) => a.fill(0xff)), /could not make a random key/);
});

test('guest wallet: saved and loaded; a damaged or mismatched wallet is not used', () => {
  const s = memory();
  const w = G.createGuest(Signer);
  assert.equal(G.saveGuest(s, w), true);
  assert.deepEqual(G.loadGuest(s, Signer), w);
  const other = G.createGuest(Signer);
  s.setItem(G.STORE, JSON.stringify({ ...w, wif: other.wif }));
  assert.equal(G.loadGuest(s, Signer), null, 'the key must give the saved address');
  s.setItem(G.STORE, '{not json');
  assert.equal(G.loadGuest(s, Signer), null);
  s.setItem(G.STORE, JSON.stringify({ ...w, address: '<img src=x>' }));
  assert.equal(G.loadGuest(s, Signer), null);
  s.setItem(G.STORE, JSON.stringify({ ...w, kondor: 'javascript:alert(1)' }));
  assert.equal(G.loadGuest(s, Signer).kondor, null);
  assert.equal(G.loadGuest({ getItem: () => { throw new Error('blocked'); } }, Signer), null);
  assert.equal(G.saveGuest({ setItem: () => { throw new Error('full'); } }, w), false);
  s.setItem(G.STORE, JSON.stringify(w));
  assert.equal(G.loadGuest(s, undefined), null, 'without koilib the key cannot be checked, so it is not trusted');
});

test('guest wallet: the warning stays until a real wallet is connected', () => {
  const w = G.createGuest(Signer);
  assert.match(G.warning(null), /no wallet/);
  assert.match(G.warning(w), /not backed up/);
  assert.match(G.warning({ ...w, backedUp: true }), /Connect Kondor/);
  assert.equal(G.warning({ ...w, backedUp: true, kondor: w.address }), null);
  assert.equal(G.warning({ ...w, kondor: w.address }), null);
  const other = G.createGuest(Signer).address;
  assert.match(G.warning({ ...w, kondor: other }), /not backed up/, 'another Kondor account does not make the guest key safe');
  assert.equal(G.warning({ ...w, backedUp: true, kondor: other }), null);
});

test('no other page of the site reads the guest wallet', async () => {
  const { readdirSync, statSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const site = fileURLToPath(new URL('../site/', import.meta.url));
  const hits = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (name === 'lib') continue; // built bundles, git-ignored
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(js|html)$/.test(name) && readFileSync(full, 'utf8').includes('book.guest')) hits.push(full.slice(site.length).replaceAll('\\', '/'));
    }
  };
  walk(site);
  assert.deepEqual(hits, ['book/guest-wallet.js']);
});

test('guest wallet: the backup file has the key, plain warnings and import steps', () => {
  const w = G.createGuest(Signer);
  const text = G.backupText(w);
  assert.ok(text.includes(w.address) && text.includes(w.wif));
  assert.match(text, /NEVER share/);
  assert.match(text, /Kondor/);
});

test('guest wallet code: no network, no key typed in, key shown only on request', () => {
  const code = readFileSync(new URL('../site/book/guest-wallet.js', import.meta.url), 'utf8');
  assert.doesNotMatch(code, /fetch\(|XMLHttpRequest|WebSocket|sendBeacon|postMessage|import\(/);
  assert.doesNotMatch(code, /Math\.random/);
  const actions = readFileSync(new URL('../site/book/actions.js', import.meta.url), 'utf8');
  assert.doesNotMatch(actions, /fetch\(|XMLHttpRequest|sendBeacon/);
  // the only places the key appears on screen: "Show my key" and the backup file
  assert.equal((actions.match(/\.wif\b/g) ?? []).length, 1);
  const html = readFileSync(new URL('../site/book/index.html', import.meta.url), 'utf8');
  assert.match(html, /connect-src 'self' https:\/\/api\.koinos\.io;/, 'the book page talks only to this site and the public Koinos node (real claims)');
});

// ---- practice chain ----
test('a damaged saved practice chain is not loaded', () => {
  const l = L.newLedger(ME);
  L.claim(l, 'welcome');
  assert.ok(L.load(L.save(l), ME));
  assert.equal(L.load(L.save(l), 'someone else'), null);
  for (const damage of [
    (x) => { x.bal[ME].FLOUR = 'lots'; },
    (x) => { delete x.log; },
    (x) => { x.pools = {}; },
    (x) => { x.bal = []; },
    (x) => { x.pools[Object.keys(x.pools)[0]].r = ['1']; },
  ]) {
    const x = JSON.parse(L.save(l));
    damage(x);
    assert.equal(L.load(JSON.stringify(x), ME), null, String(damage));
  }
});

const ME = '1AdzuXSpC6K9qtXdCBgD5NUpDNwHjMgrc9';

test('amounts: parsing and showing, with 8 decimals', () => {
  assert.equal(L.parseAmount('12.5'), 1_250_000_000n);
  assert.equal(L.parseAmount('0.00000001'), 1n);
  for (const bad of ['', '-1', '0', '1e5', '1.123456789', 'abc', '1,000']) assert.throws(() => L.parseAmount(bad), L.LedgerError, bad);
  assert.equal(L.fmt(L.units(1234)), '1,234');
  assert.equal(L.fmt(L.parseAmount('1.5')), '1.5');
  assert.equal(L.fmt(L.parseAmount('1.25')), '1.25');
  assert.equal(L.fmt(1n), '< 0.01');
});

test('a new reader starts with no coins and one risky permission; friends hold FLOUR', () => {
  const l = L.newLedger(ME);
  assert.deepEqual(L.portfolio(l), []);
  assert.equal(l.allowances.length, 1);
  assert.ok(L.holders(l, 'FLOUR').length >= 5);
  assert.ok(!L.holders(l, 'FLOUR').includes(ME));
  assert.ok(L.poolFor(l, 'FLOUR', 'BUN'), 'the bakery seeded the BUN/FLOUR pool');
});

test('airdrops: once each; the holders-only one needs FLOUR', () => {
  const l = L.newLedger(ME);
  assert.throws(() => L.claim(l, 'holders'), /Only people holding FLOUR/);
  L.claim(l, 'welcome');
  assert.equal(L.balanceOf(l, ME, 'FLOUR'), L.units(100));
  assert.throws(() => L.claim(l, 'welcome'), /already claimed/);
  L.claim(l, 'holders');
  L.claim(l, 'flour');
  assert.equal(L.balanceOf(l, ME, 'FLOUR'), L.units(150));
  assert.equal(L.balanceOf(l, ME, 'BUN'), L.units(10));
  assert.throws(() => L.claim(l, 'nope'), /No such airdrop/);
  assert.equal(l.sponsored, 3, 'the sponsor paid the Mana of each claim');
});

test('swap: matches the quote, follows x*y=k with a 3% fee, FLOUR pays its 2% tax, and refuses what you do not have', () => {
  const l = L.newLedger(ME);
  L.claim(l, 'welcome');
  const p = L.poolFor(l, 'FLOUR', 'BUN');
  const k = BigInt(p.r[0]) * BigInt(p.r[1]);
  const q = L.quote(l, 'FLOUR', 'BUN', L.units(10));
  const flourBefore = L.balanceOf(l, ME, 'FLOUR');
  assert.equal(L.swap(l, 'FLOUR', 'BUN', L.units(10)), q);
  assert.equal(flourBefore - L.balanceOf(l, ME, 'FLOUR'), L.units(10) + L.units(10) / 50n, 'selling FLOUR: the 2% tax comes on top');
  assert.equal(L.POOL_FEE_BPS, 300n, 'the real BUN/FLOUR pool keeps 3% (Carl, 2026-12-08)');
  assert.ok(BigInt(p.r[0]) * BigInt(p.r[1]) >= k, 'the pool never loses value');
  assert.ok(q < L.parseAmount('0.97') && q > L.parseAmount('0.96'), 'about 1 BUN for 10 FLOUR, less the 3% fee');
  // buying FLOUR: the reader gets 2% less than the pool sends
  const sent = L.quote(l, 'BUN', 'FLOUR', L.parseAmount('0.5'));
  const got = L.swap(l, 'BUN', 'FLOUR', L.parseAmount('0.5'));
  assert.equal(got, sent - (sent * 200n) / 10000n);
  assert.throws(() => L.swap(l, 'FLOUR', 'BUN', L.balanceOf(l, ME, 'FLOUR')), /with the 2% tax/, 'all your FLOUR leaves nothing for the tax');
  assert.throws(() => L.swap(l, 'FLOUR', 'BUN', L.units(1000)), /Not enough FLOUR/);
  assert.throws(() => L.swap(l, 'FLOUR', 'NOPE', L.units(1)), /No FLOUR\/NOPE pool/);
});

test('liquidity: added at the pool ratio, removed with both coins back, never more than put in (without fees)', () => {
  const l = L.newLedger(ME);
  L.claim(l, 'welcome');
  L.claim(l, 'flour');
  const flourBefore = L.balanceOf(l, ME, 'FLOUR');
  const r = L.addLiquidity(l, ME, 'FLOUR', 'BUN', L.units(50), L.units(20));
  assert.equal(r.usedA, L.units(50));
  assert.equal(r.taxA, L.units(1), 'adding FLOUR: 2% tax on top');
  assert.equal(flourBefore - L.balanceOf(l, ME, 'FLOUR'), L.units(51));
  assert.equal(r.usedB, L.units(5), 'only the BUN the ratio needs is taken');
  assert.equal(L.balanceOf(l, ME, 'BUN'), L.units(5));
  const shares = L.balanceOf(l, ME, 'LP:BUN/FLOUR');
  const out = L.removeLiquidity(l, ME, 'FLOUR', 'BUN', shares);
  assert.ok(out.FLOUR <= L.units(49) && out.FLOUR >= L.units(49) - 2n, 'taking out: the FLOUR part arrives 2% short');
  assert.ok(out.BUN <= L.units(5) && out.BUN >= L.units(5) - 2n);
  assert.throws(() => L.removeLiquidity(l, ME, 'FLOUR', 'BUN', 1n), /Not enough LP/);
  assert.throws(() => L.addLiquidity(l, ME, 'FLOUR', 'BUN', L.units(1000), L.units(1000)), /Not enough/);
});

test('safety steps: revoke removes the permission; the fake coin is marked and never counted', () => {
  const l = L.newLedger(ME);
  L.revoke(l, L.COPYCAT);
  assert.equal(l.allowances.length, 0);
  assert.throws(() => L.revoke(l, L.COPYCAT), /Nothing to cancel/);
  L.copycatSendsFake(l);
  L.copycatSendsFake(l);
  const fake = L.portfolio(l).find((x) => x.token === 'K0IN');
  assert.equal(fake.fake, true);
  assert.equal(fake.inBun, null);
  assert.equal(L.balanceOf(l, ME, 'K0IN'), L.units(1_000_000), 'sent once');
});

test('names and contacts follow the rules', () => {
  const l = L.newLedger(ME);
  for (const bad of ['sam', '@Sam', '@s', '@1sam', '@mia', '@sam bakes', '@<b>']) assert.throws(() => L.setName(l, bad), L.LedgerError, bad);
  L.setName(l, '@sambakes');
  assert.equal(l.name, '@sambakes');
  L.addContact(l, '@mia', '@mia');
  assert.throws(() => L.addContact(l, '@mia', '@mia'), /already/);
});

test('your own coin: launch, then airdrop to every FLOUR holder', () => {
  const l = L.newLedger(ME);
  L.claim(l, 'welcome');
  assert.throws(() => L.createToken(l, 'X', 'CAKE'), /Name/);
  assert.throws(() => L.createToken(l, 'Sam Cakes', 'cake'), /Symbol/);
  assert.throws(() => L.createToken(l, 'Sam Cakes', 'FLOUR'), /taken/);
  L.createToken(l, 'Sam Cakes', 'CAKE');
  assert.throws(() => L.createToken(l, 'Again', 'TWO'), /already made/);
  assert.equal(L.balanceOf(l, ME, 'CAKE'), L.units(L.OWN_SUPPLY));

  const holders = L.holders(l, 'FLOUR').filter((h) => h !== ME);
  const to = L.airdropToHolders(l, L.units(1000));
  assert.deepEqual(to.sort(), holders.sort());
  for (const h of holders) assert.equal(L.balanceOf(l, h, 'CAKE'), L.units(1000));

});

test('locks, staking and voting', () => {
  const l = L.newLedger(ME);
  L.claim(l, 'welcome');
  L.createToken(l, 'Sam Cakes', 'CAKE');
  assert.throws(() => L.lockTokens(l, 'CAKE', L.units(1), 0, 'x'), /1 to 3650/);
  L.lockTokens(l, 'CAKE', L.units(100_000), 365, 'team coins');
  assert.equal(L.balanceOf(l, ME, 'CAKE'), L.units(900_000));
  L.makeStakingPool(l, 'CAKE', L.units(10_000));
  assert.throws(() => L.unstake(l), /Nothing staked/);
  L.stake(l, L.units(20));
  L.waitWeek(l);
  L.waitWeek(l);
  assert.equal(L.unstake(l), L.parseAmount('0.4'), '1% a week for 2 weeks on 20 FLOUR');
  assert.equal(l.locks[0].left, 365 - 14);
});

test('locks open only when their days are up, and the wallet bar can count what is locked', () => {
  const l = L.newLedger(ME);
  L.createToken(l, 'Sam Cakes', 'CAKE');
  L.lockTokens(l, 'CAKE', L.units(1000), 7, 'team coins');
  assert.equal(L.lockedOf(l, 'CAKE'), L.units(1000));
  assert.throws(() => L.openLock(l, 0), /Still locked: 7 days/);
  assert.throws(() => L.openLock(l, 5), /No such lock/);
  L.waitWeek(l);
  L.openLock(l, 0);
  assert.equal(L.balanceOf(l, ME, 'CAKE'), L.units(1_000_000));
  assert.equal(L.lockedOf(l, 'CAKE'), 0n);
  assert.throws(() => L.openLock(l, 0), /Already taken out/);
});

test('launch options: supply choices, taxes 0 to 10%, code lock', () => {
  const l = L.newLedger(ME);
  assert.throws(() => L.createToken(l, 'Big Coin', 'BIG', { supply: 5n }), /supply choices/);
  assert.throws(() => L.createToken(l, 'Big Coin', 'BIG', { buyTaxBps: 1001 }), /0% to 10%/);
  assert.throws(() => L.createToken(l, 'Big Coin', 'BIG', { sellTaxBps: -1 }), /0% to 10%/);
  L.createToken(l, 'Big Coin', 'BIG', { supply: 1_000_000_000n, buyTaxBps: 250, sellTaxBps: 500, lockCode: true });
  assert.equal(L.balanceOf(l, ME, 'BIG'), L.units(1_000_000_000));
  assert.equal(L.ownSupply(l), L.units(1_000_000_000));
  assert.deepEqual(l.tokens.BIG.rules, { buyTaxBps: '250', sellTaxBps: '500', taxTo: ME, codeLocked: true });
});

test('the FLOUR DAO: holders propose, vote with locked FLOUR, and the count decides', () => {
  const l = L.newLedger(ME);
  assert.throws(() => L.propose(l, 'flavor'), /Hold at least 10 FLOUR/);
  assert.throws(() => L.vote(l, 'yes', L.units(1)), /proposal first/);
  L.claim(l, 'welcome');
  assert.throws(() => L.propose(l, 'nope'), /Pick a proposal/);
  L.propose(l, 'sunday');
  assert.throws(() => L.propose(l, 'flavor'), /already made/);
  assert.throws(() => L.endVote(l), /Vote first/);
  assert.throws(() => L.vote(l, 'maybe', L.units(1)), /yes or no/);
  L.vote(l, 'yes', L.units(10));
  assert.throws(() => L.vote(l, 'no', L.units(10)), /already voted/);
  assert.equal(L.balanceOf(l, ME, 'FLOUR'), L.units(90), 'the vote locks 10 FLOUR');
  // friends: 210 yes, 260 no; your 10 yes is not enough
  assert.equal(L.endVote(l), false);
  assert.equal(L.balanceOf(l, ME, 'FLOUR'), L.units(100), 'FLOUR back when the vote ends');
  assert.throws(() => L.endVote(l), /over/);
  assert.throws(() => L.vote(l, 'yes', L.units(1)), /over/);
  const k = L.newLedger(ME);
  L.claim(k, 'welcome');
  L.propose(k, 'school');
  L.vote(k, 'no', L.units(10));
  assert.equal(L.endVote(k), true, '400 yes beats 90 + 10 no');
});

test('an older saved book (with the flavor vote) still loads, and its locked FLOUR comes back', () => {
  const l = L.newLedger(ME);
  L.claim(l, 'welcome');
  const old = JSON.parse(L.save(l));
  delete old.dao;
  old.vote = { yes: '0', no: '0', mine: 'chocolate', locked: String(L.units(10)) };
  old.bal[ME].FLOUR = String(L.units(90));
  const back = L.load(JSON.stringify(old), ME);
  assert.ok(back);
  assert.equal(back.dao, null);
  assert.equal(back.vote, undefined);
  assert.equal(L.balanceOf(back, ME, 'FLOUR'), L.units(100));
});

test('saved practice comes back only for the same wallet', () => {
  const l = L.newLedger(ME);
  L.claim(l, 'welcome');
  const text = L.save(l);
  assert.deepEqual(L.load(text, ME), JSON.parse(text));
  assert.equal(L.load(text, '1BRmrUgtSQVUggoeE9weG4f7nidyydnYfQ'), null);
  assert.equal(L.load('nope', ME), null);
  assert.equal(L.balanceOf(L.load(text, ME), ME, 'FLOUR'), L.units(100));
});

// ---- newer tools in the book: early bird airdrop, polls, pool share, known contracts ----
test('early bird airdrop: each claim gets less, never under the floor; the reader claims once', () => {
  const E = L.EARLY_BIRD;
  assert.equal(L.earlyBirdAmount(1), E.first);
  for (let i = 2; i < 20; i++) {
    assert.ok(L.earlyBirdAmount(i) <= L.earlyBirdAmount(i - 1));
    assert.ok(L.earlyBirdAmount(i) >= E.last);
  }
  assert.equal(L.earlyBirdAmount(100), E.last);
  assert.throws(() => L.earlyBirdAmount(0), L.LedgerError);
  const l = L.newLedger(ME);
  const n = L.earlyBirdNext(l);
  assert.equal(n, E.friendsBefore + 1);
  const got = L.claimEarlyBird(l);
  assert.equal(got, L.units(L.earlyBirdAmount(n)));
  assert.equal(L.balanceOf(l, ME, E.token), got);
  assert.throws(() => L.claimEarlyBird(l), /already claimed/);
  assert.equal(L.earlyBirdNext(l), n, 'the reader keeps their claim number');
  assert.match(l.log[0].text, new RegExp(`claim number ${n}`));
});

test('polls: free, one wallet one vote, nothing locked', () => {
  const l = L.newLedger(ME);
  L.claim(l, 'welcome');
  const before = L.balanceOf(l, ME, 'FLOUR');
  assert.throws(() => L.pollVote(l, 'yes'), /Start a poll/);
  assert.throws(() => L.startPoll(l, 'nope'), /Pick a question/);
  L.startPoll(l, 'bun');
  assert.throws(() => L.startPoll(l, 'music'), /already/);
  const yes = l.poll.yes;
  assert.throws(() => L.pollVote(l, 'maybe'), /yes or no/);
  L.pollVote(l, 'yes');
  assert.equal(l.poll.yes, yes + 1);
  assert.throws(() => L.pollVote(l, 'no'), /one vote/);
  assert.equal(L.balanceOf(l, ME, 'FLOUR'), before, 'no coins locked or spent');
  const back = L.load(L.save(l), ME);
  assert.equal(back.poll.mine, 'yes');
});

test('pool share: what the shares hold now next to just keeping; taking some out shrinks both', () => {
  const l = L.newLedger(ME);
  assert.throws(() => L.poolShare(l, 'FLOUR', 'BUN'), /no pool shares/);
  L.claim(l, 'welcome');
  L.claim(l, 'flour');
  const r = L.addLiquidity(l, ME, 'FLOUR', 'BUN', L.units(50), L.units(10));
  let s = L.poolShare(l, 'FLOUR', 'BUN');
  // put and now are in the pool's own order (BUN first, then FLOUR); addLiquidity answers in the order asked.
  assert.deepEqual([s.first, s.second], ['BUN', 'FLOUR']);
  assert.deepEqual(s.put, [r.usedB, r.usedA]);
  assert.ok(s.now[0] <= r.usedB && r.usedB - s.now[0] <= 1n, 'right after adding, the shares hold what went in (rounded down)');
  const holdersBefore = L.holders(l, 'FLOUR').length;
  for (let i = 0; i < 5; i++) L.shoppersTrade(l);
  assert.equal(L.holders(l, 'FLOUR').length, holdersBefore, 'the pretend shoppers are not holders for airdrops');
  s = L.poolShare(l, 'FLOUR', 'BUN');
  assert.notEqual(s.nowValue, s.keptValue, 'trades move the numbers');
  assert.ok(s.now[0] + s.now[1] > 0n);
  const shares = L.balanceOf(l, ME, 'LP:BUN/FLOUR');
  L.removeLiquidity(l, ME, 'FLOUR', 'BUN', shares / 2n);
  const half = L.poolShare(l, 'FLOUR', 'BUN');
  assert.equal(half.put[0], (s.put[0] * (shares - shares / 2n)) / shares);
  L.removeLiquidity(l, ME, 'FLOUR', 'BUN', L.balanceOf(l, ME, 'LP:BUN/FLOUR'));
  assert.equal(l.lpIn['BUN/FLOUR'], undefined);
  assert.throws(() => L.poolShare(l, 'FLOUR', 'BUN'), /no pool shares/);
  // a book saved before this page existed has no record: the page still works, without the compare row
  const old = L.newLedger(ME);
  L.claim(old, 'welcome');
  L.claim(old, 'flour');
  L.addLiquidity(old, ME, 'FLOUR', 'BUN', L.units(50), L.units(10));
  delete old.lpIn;
  const loaded = L.load(L.save(old), ME);
  assert.ok(loaded);
  assert.equal(L.poolShare(loaded, 'FLOUR', 'BUN').put, null);
});

test('known contracts: known addresses get their name, anything else is unknown, junk is refused', () => {
  assert.equal(L.lookUp('17JXKTCKbhAemkUnU7414frEXBj2X6DebR').name, 'A Few Pools: pools');
  assert.equal(L.lookUp(' 19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK ').name, 'KOIN');
  assert.equal(L.lookUp(L.STRANGER), null);
  for (const bad of ['', 'hello', '<img src=x>', '0OIl'.repeat(9)]) assert.throws(() => L.lookUp(bad), L.LedgerError);
});

test('a saved book with a damaged poll or pool record is not loaded', () => {
  const l = L.newLedger(ME);
  for (const damage of [(x) => { x.poll = { yes: 'a', no: 1 }; }, (x) => { x.lpIn = { 'BUN/FLOUR': ['1'] }; }, (x) => { x.lpIn = { 'BUN/FLOUR': ['x', '1'] }; }]) {
    const x = JSON.parse(L.save(l));
    damage(x);
    assert.equal(L.load(JSON.stringify(x), ME), null, String(damage));
  }
});

test('chapter bonuses: closed until the chapter is done, then once per wallet; a damaged record is refused', () => {
  const l = L.newLedger(ME);
  assert.ok(L.AIRDROPS['bonus-safe']);
  assert.throws(() => L.claim(l, 'bonus-safe'), /Finish this chapter first/);
  L.finishChapter(l, 'safe');
  const before = L.balanceOf(l, ME, 'FLOUR');
  L.claim(l, 'bonus-safe');
  assert.equal(L.balanceOf(l, ME, 'FLOUR') - before, L.units(L.CHAPTER_BONUS.safe.amount));
  assert.throws(() => L.claim(l, 'bonus-safe'), /already claimed/);
  assert.throws(() => L.claim(l, 'bonus-team'), /Finish this chapter first/);
  assert.throws(() => L.finishChapter(l, '<b>'), L.LedgerError);
  const back = L.load(L.save(l), ME);
  assert.equal(back.chapters.safe, true);
  assert.equal(back.claims['bonus-safe'], true);
  const x = JSON.parse(L.save(l));
  x.chapters = { safe: 'yes' };
  assert.equal(L.load(JSON.stringify(x), ME), null);
  // a book saved before chapters existed still loads; its bonuses open as chapters finish
  const old = JSON.parse(L.save(L.newLedger(ME)));
  delete old.chapters;
  const loaded = L.load(JSON.stringify(old), ME);
  assert.ok(loaded);
  L.finishChapter(loaded, 'friends');
  L.claim(loaded, 'bonus-friends');
});

// Audit AB-038 / AB-041: the guest key can be forgotten once Kondor holds it; the book tells the truth about real claims.
test('guest wallet: forget the key in this browser, only once Kondor holds that same account', () => {
  const s = memory();
  const w = G.createGuest(Signer);
  G.saveGuest(s, w);
  assert.throws(() => G.forgetKey(w), /into Kondor first/, 'not in Kondor yet: forgetting would lose the coins');
  assert.throws(() => G.forgetKey({ ...w, kondor: G.createGuest(Signer).address }), /into Kondor first/, 'Kondor holds another account');
  const gone = G.forgetKey({ ...w, kondor: w.address });
  assert.equal(gone.wif, null);
  assert.equal(G.saveGuest(s, gone), true);
  const raw = s.getItem(G.STORE);
  assert.doesNotMatch(raw, new RegExp(w.wif), 'the key is no longer stored');
  const back = G.loadGuest(s, Signer);
  assert.deepEqual(back, { address: w.address, wif: null, forgotten: true, backedUp: false, kondor: w.address, made: w.made });
  assert.equal(G.warning(back), null);
  assert.throws(() => G.forgetKey(back), /already forgot/);
  // a planted "forgotten" record for an address Kondor does not hold is not trusted
  s.setItem(G.STORE, JSON.stringify({ ...back, kondor: null }));
  assert.equal(G.loadGuest(s, Signer), null);
  const code = readFileSync(new URL('../site/book/guest-wallet.js', import.meta.url), 'utf8');
  assert.match(code, /removeItem\(STORE\)/);
});

test('the book: key reveal says small amounts only; forget button; footer tells the truth about real claims', () => {
  const actions = readFileSync(new URL('../site/book/actions.js', import.meta.url), 'utf8');
  const reveal = actions.slice(actions.indexOf('function keyReveal('), actions.indexOf('const err ='));
  assert.match(reveal, /small, learning amounts only/);
  assert.match(reveal, /if \(!hasKey\(ctx\.wallet\(\)\)\)/, 'no key to show once forgotten');
  assert.match(actions, /Forget my key in this browser/);
  assert.match(actions, /ctx\.setWallet\(forgetKey\(ctx\.wallet\(\)\)\)/);
  const real = actions.slice(actions.indexOf('function realBox('), actions.indexOf('function claimAction('));
  assert.ok(real.indexOf('if (!hasKey(w))') < real.indexOf('realClaim('), 'no real claim without the guest key');
  const html = readFileSync(new URL('../site/book/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /nothing is sent to Koinos/i);
  assert.match(html, /sends one real Koinos claim, signed with your guest wallet's key in this browser/);
});

test('audit AB-025/022/047: the risks of BUN and FLOUR are said where it counts', () => {
  const actions = readFileSync(new URL('../site/book/actions.js', import.meta.url), 'utf8');
  const kondor = actions.slice(actions.indexOf('  kondor: {'), actions.indexOf("  'create-token': {"));
  assert.match(kondor, /act-say oops', '⚠️ Once your key is in Kondor, sign only for apps you trust\. An app you sign for can move your BUN and FLOUR/);
  const setup = readFileSync(new URL('../site/book-setup/index.html', import.meta.url), 'utf8');
  const box = setup.slice(setup.indexOf('id="flour-good-to-know"'), setup.indexOf('</ul>', setup.indexOf('id="flour-good-to-know"')));
  assert.match(box, /only as safe as the A Few Pools pool contract/);
  assert.match(box, /sign only for apps they trust/);
  assert.match(box, /claim each airdrop once per wallet, paid by the sponsor/);
  assert.match(box, /never pair BUN or FLOUR with KOIN/);
});
