// Practice mode: a small pretend chain that lives only in this browser, so every action in the
// book can be done for real-looking, step by step, before any contract is on mainnet. Nothing here
// touches a wallet, a node or real coins. Pure code (no page), so the tests can check every rule.
//
// Amounts are whole "units" with 8 decimals (like KOIN), kept as BigInt and saved as strings.

export const DECIMALS = 8;
const ONE = 10n ** BigInt(DECIMALS);
export const POOL_FEE_BPS = 300n; // 3% swap fee, like the real BUN/FLOUR pool on A Few Pools (Carl, 2026-12-08)
// FLOUR pays a 2% tax on every trade with a marked pool (like the real FLOUR on mainnet). A Few Pools' quote is
// what the POOL sends: a FLOUR buyer then gets 2% less; selling or adding FLOUR needs 2% extra in the wallet,
// taken on top; taking liquidity out, the FLOUR part arrives 2% short.
export const FLOUR_TAX_BPS = 200n;
export const taxOn = (token, amount) => (token === 'FLOUR' ? (amount * FLOUR_TAX_BPS) / 10000n : 0n);
export const MAX_TAX_BPS = 1000n; // 10%, like the launch template
export const OWN_SUPPLY = 1_000_000n;

// Friends in the story who also hold coins, so airdrops to holders have someone to reach.
export const FRIENDS = ['@mia', '@lee', '@ana', '@jo', '@kim'];
export const BAKERY = '@bakery';
export const COPYCAT = '@copycat-app';
export const SHOPPERS = '@shoppers'; // pretend shoppers who trade in the pool (pool share page)

// The three airdrops readers can claim. Carl, 2026-12-07: FLOUR is the plentiful coin (it pays a 2% tax on
// A Few Pools trades) and BUN the scarce one. `drop` is the airdrop's id on the real token on mainnet (fixed
// forever at set-up; tools/book-flour BOOK_FLOUR and tools/book-rewards BOOK_TOKENS.BUN). The practice id
// "flour" stays as it was, so readers' saved progress still reads.
export const AIRDROPS = {
  welcome: { token: 'FLOUR', amount: 100n, title: 'Welcome gift', drop: 'welcome' },
  flour: { token: 'BUN', amount: 10n, title: 'Market day Bun Coin', drop: 'bonus-first-coins' },
  holders: { token: 'FLOUR', amount: 50n, title: 'Thank-you for holding FLOUR', onlyHolders: 'FLOUR', drop: 'holders' },
};

// Chapter bonuses: finishing a chapter of the story opens one more airdrop (Carl, 2026-12-06: readers collect
// more airdrops as they go). Like every airdrop: once per wallet, and coins are only made by claims. Carl,
// 2026-12-07: the story gives every FLOUR drop (230 FLOUR) and only three 10 BUN drops, spread out (market day,
// Kondor, team). BUN's other drops (20, 30, 50) are hidden on the Koinos Tools site (EGGS below).
export const CHAPTER_BONUS = {
  'first-coins': { token: 'FLOUR', amount: 10n, title: 'Bonus: First coins done' },
  safe: { token: 'FLOUR', amount: 10n, title: 'Bonus: Safety star' },
  friends: { token: 'FLOUR', amount: 10n, title: 'Bonus: Good friend' },
  kondor: { token: 'BUN', amount: 10n, title: 'Bonus: Kondor friend', drop: 'bonus-safe' },
  'your-coin': { token: 'FLOUR', amount: 20n, title: 'Bonus: Coin maker' },
  team: { token: 'BUN', amount: 10n, title: 'Bonus: Team player', drop: 'bonus-friends' },
  night: { token: 'FLOUR', amount: 30n, title: 'Bonus: You finished the story!' },
};
for (const [chapter, b] of Object.entries(CHAPTER_BONUS)) AIRDROPS[`bonus-${chapter}`] = { drop: `bonus-${chapter}`, ...b, chapter };

// Hidden airdrops (Carl, 2026-12-07): BUN's bigger drops are not in the story. Each one hides on a different page
// of the Koinos Tools site, as a small link to the book with ?egg=<code>. Whoever clicks around and finds one claims
// it here, once per wallet, like any airdrop. Not a secret: anyone can read this file; it is a treasure hunt.
export const EGGS = {
  'warm-oven': { token: 'BUN', amount: 20n, title: 'Hidden Bun Coin: the warm oven', drop: 'bonus-your-coin' },
  'night-owl': { token: 'BUN', amount: 30n, title: 'Hidden Bun Coin: the night owl', drop: 'bonus-night' },
  'golden-crumb': { token: 'BUN', amount: 50n, title: 'Hidden Bun Coin: the golden crumb', drop: 'holders', onlyHolders: 'BUN' },
};
for (const [code, e] of Object.entries(EGGS)) AIRDROPS[`egg-${code}`] = { ...e, egg: code };

export class LedgerError extends Error {}
const fail = (message) => { throw new LedgerError(message); };

export const units = (whole) => BigInt(whole) * ONE;

// "12.5" -> units. Plain positive numbers only, at most 8 decimals.
export function parseAmount(text) {
  const s = String(text).trim();
  if (!/^\d{1,12}(\.\d{1,8})?$/.test(s)) fail('Type an amount like 10 or 2.5');
  const [whole, frac = ''] = s.split('.');
  const value = BigInt(whole) * ONE + BigInt(frac.padEnd(DECIMALS, '0'));
  if (value <= 0n) fail('The amount must be more than 0');
  return value;
}

// units -> "12.5" (at most 2 decimals shown, rounded down; tiny amounts show as "< 0.01").
export function fmt(value) {
  const v = BigInt(value);
  if (v > 0n && v < ONE / 100n) return '< 0.01';
  const whole = v / ONE;
  const cents = (v % ONE) / (ONE / 100n);
  const w = whole.toLocaleString('en-US');
  return cents === 0n ? w : `${w}.${cents.toString().padStart(2, '0').replace(/0$/, '')}`;
}

const SYMBOL = /^[A-Z][A-Z0-9]{1,7}$/;
const NAME = /^[A-Za-z0-9 ]{2,24}$/;
export function checkNewToken(name, symbol, taken) {
  if (!NAME.test(String(name).trim())) fail('Name: 2 to 24 letters, numbers or spaces');
  if (!SYMBOL.test(symbol)) fail('Symbol: 2 to 8 capital letters or numbers, starting with a letter');
  if (taken.includes(symbol)) fail(`${symbol} is already taken in this book`);
}

// Constant product pool math with the fee taken from what goes in (like most AMMs).
export function swapOut(amountIn, reserveIn, reserveOut, feeBps = POOL_FEE_BPS) {
  if (amountIn <= 0n || reserveIn <= 0n || reserveOut <= 0n) return 0n;
  const inWithFee = amountIn * (10000n - feeBps);
  return (inWithFee * reserveOut) / (reserveIn * 10000n + inWithFee);
}

export function newLedger(me) {
  const L = {
    v: 1,
    me,
    tokens: {
      FLOUR: { name: 'Flour', by: 'book', checked: true },
      BUN: { name: 'Bun Coin', by: 'book', checked: true },
    },
    bal: {},
    allowances: [{ token: 'FLOUR', owner: me, spender: COPYCAT, label: 'Free Coins Now! app', amount: 'all' }],
    pools: {},
    claims: {},
    name: null,
    contacts: [],
    locks: [],
    stakes: [],
    stakingPools: [],
    chapters: {}, // chapters the reader finished (finishChapter): each opens its bonus airdrop
    poll: null, // the free poll the reader started (startPoll / pollVote)
    lpIn: {}, // what the reader put into each pool (for the pool share page)
    dao: null, // the FLOUR DAO proposal the reader made (see propose / vote / endVote)
    sponsored: 0,
    done: {},
    log: [],
  };
  // The story's friends already hold some FLOUR and BUN, and the bakery seeded the first pool.
  for (const [i, f] of FRIENDS.entries()) {
    give(L, f, 'FLOUR', units(120 + i * 35));
    if (i % 2 === 0) give(L, f, 'BUN', units(12 + i));
  }
  give(L, BAKERY, 'FLOUR', units(10_000));
  give(L, BAKERY, 'BUN', units(1_000));
  addLiquidity(L, BAKERY, 'FLOUR', 'BUN', units(10_000), units(1_000), { quiet: true });
  return L;
}

function bal(L, who, token) {
  return BigInt(L.bal[who]?.[token] ?? '0');
}
export const balanceOf = bal;
function give(L, who, token, amount) {
  L.bal[who] ??= {};
  L.bal[who][token] = String(bal(L, who, token) + amount);
}
function take(L, who, token, amount) {
  const have = bal(L, who, token);
  if (have < amount) fail(`Not enough ${token}: you have ${fmt(have)}, this needs ${fmt(amount)}`);
  L.bal[who][token] = String(have - amount);
}
function note(L, text) {
  L.log.unshift({ n: L.log.length + 1, text });
  if (L.log.length > 200) L.log.length = 200;
}
function sponsor(L) {
  L.sponsored += 1;
}

export function holders(L, token) {
  return Object.keys(L.bal).filter((who) => bal(L, who, token) > 0n && !who.startsWith('pool:') && who !== SHOPPERS);
}

// What a wallet holds, skipping fakes, with each token's value in FLOUR from its pool.
export function portfolio(L, who = L.me) {
  return Object.entries(L.bal[who] ?? {})
    .filter(([token, v]) => BigInt(v) > 0n && !token.startsWith('LP:'))
    .map(([token, v]) => {
      const amount = BigInt(v);
      const t = L.tokens[token];
      const fake = Boolean(t?.fake);
      let inBun = null;
      if (token === 'FLOUR') inBun = amount;
      else {
        const p = poolFor(L, token, 'FLOUR');
        if (p) inBun = (amount * BigInt(p.r[p.a === 'FLOUR' ? 0 : 1])) / BigInt(p.r[p.a === 'FLOUR' ? 1 : 0]);
      }
      return { token, name: t?.name ?? token, amount, fake, inBun: fake ? null : inBun };
    });
}

// ---- Actions (each is one pretend transaction; the book sponsor pays its Mana) ----

export function claim(L, id) {
  const a = AIRDROPS[id] ?? fail('No such airdrop');
  if (L.claims[id]) fail('You already claimed this one');
  if (a.chapter && !L.chapters?.[a.chapter]) fail('Finish this chapter first to open its bonus');
  if (a.onlyHolders && bal(L, L.me, a.onlyHolders) <= 0n) fail(`Only people holding ${a.onlyHolders} can claim this. Get some first.`);
  give(L, L.me, a.token, units(a.amount));
  L.claims[id] = true;
  sponsor(L);
  note(L, `You claimed ${a.amount} ${a.token} (${a.title}).`);
  return units(a.amount);
}

export function setName(L, name) {
  if (!/^@[a-z][a-z0-9]{2,15}$/.test(name)) fail('A name is @ then 3 to 16 small letters or numbers, starting with a letter');
  if (FRIENDS.includes(name) || name === BAKERY) fail(`${name} is taken. Try another.`);
  L.name = name;
  sponsor(L);
  note(L, `You made the name ${name}.`);
}

export function revoke(L, spender) {
  const before = L.allowances.length;
  L.allowances = L.allowances.filter((a) => !(a.owner === L.me && a.spender === spender));
  if (L.allowances.length === before) fail('Nothing to cancel');
  sponsor(L);
  note(L, `You cancelled the permission for ${spender}.`);
}

// The Copycat sends a fake coin; the token list marks it.
export function copycatSendsFake(L) {
  if (L.tokens.K0IN) return;
  L.tokens.K0IN = { name: 'K0IN (fake copy of KOIN)', by: COPYCAT, fake: true };
  give(L, L.me, 'K0IN', units(1_000_000));
  note(L, 'Someone sent you 1,000,000 K0IN. It is a fake copy.');
}

export function poolKey(a, b) {
  return [a, b].sort().join('/');
}
export function poolFor(L, a, b) {
  return L.pools[poolKey(a, b)] ?? null;
}

export function addLiquidity(L, who, a, b, amountA, amountB, { quiet = false } = {}) {
  const key = poolKey(a, b);
  let p = L.pools[key];
  const [x, y, ax, by] = key.startsWith(`${a}/`) ? [a, b, amountA, amountB] : [b, a, amountB, amountA];
  let useX = ax;
  let useY = by;
  let shares;
  if (!p) {
    p = { a: x, b: y, r: ['0', '0'], shares: '0', venue: 'A Few Pools' };
    L.pools[key] = p;
    shares = ax; // first liquidity sets the price
  } else {
    const rx = BigInt(p.r[0]);
    const ry = BigInt(p.r[1]);
    const total = BigInt(p.shares);
    // use the pool's ratio; the extra of one side stays with you
    if (ax * ry > by * rx) useX = (by * rx) / ry;
    else useY = (ax * ry) / rx;
    shares = (useX * total) / rx;
  }
  if (useX <= 0n || useY <= 0n || shares <= 0n) fail('Those amounts are too small for this pool');
  // the bakery owns FLOUR and pays no tax (like Carl's owner wallet on mainnet)
  const taxX = who === BAKERY ? 0n : taxOn(x, useX);
  const taxY = who === BAKERY ? 0n : taxOn(y, useY);
  if (bal(L, who, x) < useX + taxX) fail(`Not enough ${x}: you need ${fmt(useX + taxX)} with the 2% tax`);
  if (bal(L, who, y) < useY + taxY) fail(`Not enough ${y}: you need ${fmt(useY + taxY)} with the 2% tax`);
  take(L, who, x, useX + taxX);
  take(L, who, y, useY + taxY);
  p.r = [String(BigInt(p.r[0]) + useX), String(BigInt(p.r[1]) + useY)];
  p.shares = String(BigInt(p.shares) + shares);
  give(L, who, `LP:${key}`, shares);
  if (who === L.me) {
    // What the reader put in, so the pool share page can compare "pooled" with "just kept".
    L.lpIn ??= {};
    const was = L.lpIn[key] ?? ['0', '0'];
    L.lpIn[key] = [String(BigInt(was[0]) + useX), String(BigInt(was[1]) + useY)];
  }
  if (!quiet) {
    sponsor(L);
    note(L, `You added ${fmt(useX)} ${x} and ${fmt(useY)} ${y} to the ${key} pool on A Few Pools.`);
  }
  return { usedA: x === a ? useX : useY, usedB: x === a ? useY : useX, taxA: x === a ? taxX : taxY, taxB: x === a ? taxY : taxX, shares };
}

export function removeLiquidity(L, who, a, b, shares) {
  const key = poolKey(a, b);
  const p = L.pools[key] ?? fail('No such pool');
  if (shares <= 0n) fail('Pick how much to take out');
  const had = bal(L, who, `LP:${key}`);
  take(L, who, `LP:${key}`, shares);
  if (who === L.me && L.lpIn?.[key]) {
    // Taking out part of the shares takes out the same part of what was put in.
    const left = had - shares;
    L.lpIn[key] = L.lpIn[key].map((v) => String((BigInt(v) * left) / had));
    if (left === 0n) delete L.lpIn[key];
  }
  const total = BigInt(p.shares);
  const outX = (BigInt(p.r[0]) * shares) / total;
  const outY = (BigInt(p.r[1]) * shares) / total;
  p.r = [String(BigInt(p.r[0]) - outX), String(BigInt(p.r[1]) - outY)];
  p.shares = String(total - shares);
  const gotX = outX - taxOn(p.a, outX);
  const gotY = outY - taxOn(p.b, outY);
  give(L, who, p.a, gotX);
  give(L, who, p.b, gotY);
  sponsor(L);
  note(L, `You took ${fmt(gotX)} ${p.a} and ${fmt(gotY)} ${p.b} out of the ${key} pool.`);
  return { [p.a]: gotX, [p.b]: gotY };
}

export function quote(L, tokenIn, tokenOut, amountIn) {
  const p = poolFor(L, tokenIn, tokenOut) ?? fail(`No ${tokenIn}/${tokenOut} pool yet`);
  const inFirst = p.a === tokenIn;
  return swapOut(amountIn, BigInt(p.r[inFirst ? 0 : 1]), BigInt(p.r[inFirst ? 1 : 0]));
}

function swapAs(L, who, tokenIn, tokenOut, amountIn) {
  const p = poolFor(L, tokenIn, tokenOut) ?? fail(`No ${tokenIn}/${tokenOut} pool yet`);
  const out = quote(L, tokenIn, tokenOut, amountIn);
  if (out <= 0n) fail('That swap is too small');
  const taxIn = taxOn(tokenIn, amountIn);
  if (bal(L, who, tokenIn) < amountIn + taxIn) fail(`Not enough ${tokenIn}: you need ${fmt(amountIn + taxIn)} with the 2% tax`);
  take(L, who, tokenIn, amountIn + taxIn);
  const inFirst = p.a === tokenIn;
  const r = [BigInt(p.r[0]), BigInt(p.r[1])];
  r[inFirst ? 0 : 1] += amountIn;
  r[inFirst ? 1 : 0] -= out;
  p.r = r.map(String);
  const got = out - taxOn(tokenOut, out);
  give(L, who, tokenOut, got);
  return got;
}
export function swap(L, tokenIn, tokenOut, amountIn) {
  const out = swapAs(L, L.me, tokenIn, tokenOut, amountIn);
  sponsor(L);
  note(L, `You swapped ${fmt(amountIn)} ${tokenIn} for ${fmt(out)} ${tokenOut} on A Few Pools.`);
  return out;
}
// Practice only: shoppers in the story trade FLOUR for BUN and half of it back, so the pool
// collects fees and its price moves (the reader's wallet is not touched).
export function shoppersTrade(L, bun = units(60)) {
  give(L, SHOPPERS, 'FLOUR', bun + taxOn('FLOUR', bun));
  const flour = swapAs(L, SHOPPERS, 'FLOUR', 'BUN', bun);
  swapAs(L, SHOPPERS, 'BUN', 'FLOUR', flour / 2n);
}

export function addContact(L, name, address) {
  if (!/^@[a-z][a-z0-9]{2,15}$/.test(name)) fail('Pick a friend from the list');
  if (L.contacts.some((c) => c.name === name)) fail(`${name} is already in your book`);
  L.contacts.push({ name, address });
  note(L, `You saved ${name} in your address book.`);
}

export function send(L, to, token, amount) {
  if (to === L.me) fail('That is you');
  take(L, L.me, token, amount);
  give(L, to, token, amount);
  sponsor(L);
  note(L, `You sent ${fmt(amount)} ${token} to ${to}.`);
}

// Choices for a new coin, like the launch template's: supply, buy and sell tax (at most 10%, and on
// mainnet the owner can only lower them), and whether the code is locked forever.
export const SUPPLY_CHOICES = [100_000n, 1_000_000n, 10_000_000n, 1_000_000_000n];
export function createToken(L, name, symbol, options = {}) {
  if (L.own) fail('You already made your token in this book');
  checkNewToken(name, symbol, Object.keys(L.tokens));
  const supply = BigInt(options.supply ?? OWN_SUPPLY);
  if (!SUPPLY_CHOICES.includes(supply)) fail('Pick one of the supply choices');
  const buyTax = BigInt(options.buyTaxBps ?? 0);
  const sellTax = BigInt(options.sellTaxBps ?? 0);
  for (const t of [buyTax, sellTax]) if (t < 0n || t > MAX_TAX_BPS) fail('Taxes go from 0% to 10%');
  const rules = { buyTaxBps: String(buyTax), sellTaxBps: String(sellTax), taxTo: L.me, codeLocked: options.lockCode === true };
  L.tokens[symbol] = { name: name.trim(), by: L.me, checked: true, mine: true, supply: String(units(supply)), rules };
  give(L, L.me, symbol, units(supply));
  L.own = symbol;
  sponsor(L);
  note(L, `You launched ${name.trim()} (${symbol}): ${supply.toLocaleString('en-US')} tokens, all yours for now.`);
}
export const ownSupply = (L) => (L.own ? BigInt(L.tokens[L.own].supply) : 0n);

// Send `each` of your own token to every FLOUR holder at once (no claim needed for them).
export function airdropToHolders(L, each) {
  const sym = L.own ?? fail('Make your token first');
  const to = holders(L, 'FLOUR').filter((h) => h !== L.me);
  if (to.length === 0) fail('Nobody holds FLOUR yet');
  take(L, L.me, sym, each * BigInt(to.length));
  for (const h of to) give(L, h, sym, each);
  sponsor(L);
  note(L, `You airdropped ${fmt(each)} ${sym} to each of ${to.length} FLOUR holders.`);
  return to;
}

export function lockTokens(L, token, amount, days, label) {
  if (!Number.isInteger(days) || days < 1 || days > 3650) fail('Pick 1 to 3650 days');
  take(L, L.me, token, amount);
  L.locks.push({ token, amount: String(amount), days, label, left: days, opened: false });
  sponsor(L);
  note(L, `You locked ${fmt(amount)} ${token} for ${days} days (${label}).`);
}

// A lock whose days ran out can be opened: the coins go back to the wallet.
export function openLock(L, index) {
  const l = L.locks[index] ?? fail('No such lock');
  if (l.opened) fail('Already taken out');
  if (l.left > 0) fail(`Still locked: ${l.left} days to go`);
  l.opened = true;
  give(L, L.me, l.token, BigInt(l.amount));
  sponsor(L);
  note(L, `Your lock opened: ${fmt(BigInt(l.amount))} ${l.token} came back to your wallet.`);
}
export function lockedOf(L, token) {
  return L.locks.filter((l) => l.token === token && !l.opened).reduce((t, l) => t + BigInt(l.amount), 0n);
}

export function makeStakingPool(L, token, rewards) {
  take(L, L.me, token, rewards);
  L.stakingPools.push({ token, rewards: String(rewards) });
  sponsor(L);
  note(L, `You made a staking pool for ${token} with ${fmt(rewards)} ${token} of rewards.`);
}

export const STAKE_RATE_BPS_PER_WEEK = 100n; // 1% a week in the bakery's practice staking pool
export function stake(L, amount) {
  take(L, L.me, 'FLOUR', amount);
  L.stakes.push({ token: 'FLOUR', amount: String(amount), weeks: 0 });
  sponsor(L);
  note(L, `You staked ${fmt(amount)} FLOUR in the bakery staking pool.`);
}
export function waitWeek(L) {
  for (const s of L.stakes) s.weeks += 1;
  for (const l of L.locks) l.left = Math.max(0, l.left - 7);
  note(L, 'A week went by.');
}
export function unstake(L) {
  if (L.stakes.length === 0) fail('Nothing staked');
  let total = 0n;
  let reward = 0n;
  for (const s of L.stakes) {
    const a = BigInt(s.amount);
    total += a;
    reward += (a * STAKE_RATE_BPS_PER_WEEK * BigInt(s.weeks)) / 10000n;
  }
  L.stakes = [];
  give(L, L.me, 'FLOUR', total + reward);
  sponsor(L);
  note(L, `You unstaked ${fmt(total)} FLOUR and got ${fmt(reward)} FLOUR in rewards.`);
  return reward;
}

// Vote: FLOUR is locked while you vote, so it cannot vote twice.
// The FLOUR DAO: anyone holding FLOUR can make a proposal; FLOUR holders vote with FLOUR, which stays locked
// until the vote ends (so nobody votes twice with the same coins). The friends vote too.
export const DAO_IDEAS = [
  { id: 'flavor', title: 'Bake a new flavor: chocolate buns', friends: { yes: 380, no: 120 } },
  { id: 'sunday', title: 'Open the bakery on Sundays', friends: { yes: 210, no: 260 } },
  { id: 'school', title: 'Give 100 FLOUR to the school bake sale', friends: { yes: 400, no: 90 } },
];
export const PROPOSE_MIN = 10n; // FLOUR you must hold to make a proposal
export function propose(L, ideaId) {
  if (L.dao) fail('You already made a proposal');
  const idea = DAO_IDEAS.find((i) => i.id === ideaId) ?? fail('Pick a proposal');
  if (bal(L, L.me, 'FLOUR') < units(PROPOSE_MIN)) fail(`Hold at least ${PROPOSE_MIN} FLOUR to make a proposal`);
  L.dao = { idea: idea.id, title: idea.title, yes: String(units(idea.friends.yes)), no: String(units(idea.friends.no)), mine: null, locked: '0', ended: false, passed: null };
  sponsor(L);
  note(L, `You proposed to the FLOUR DAO: ${idea.title}.`);
}
export function vote(L, choice, amount) {
  const d = L.dao ?? fail('Make a proposal first');
  if (!['yes', 'no'].includes(choice)) fail('Vote yes or no');
  if (d.ended) fail('The vote is over');
  if (d.mine) fail('You already voted');
  take(L, L.me, 'FLOUR', amount);
  d.mine = choice;
  d.locked = String(amount);
  d[choice] = String(BigInt(d[choice]) + amount);
  sponsor(L);
  note(L, `You voted ${choice} with ${fmt(amount)} FLOUR (locked until the vote ends).`);
}
export function endVote(L) {
  const d = L.dao ?? fail('Make a proposal first');
  if (!d.mine) fail('Vote first');
  if (d.ended) fail('The vote is over');
  const back = BigInt(d.locked);
  d.locked = '0';
  d.ended = true;
  d.passed = BigInt(d.yes) > BigInt(d.no);
  give(L, L.me, 'FLOUR', back);
  note(L, `The vote ended: "${d.title}" ${d.passed ? 'passed' : 'did not pass'}. Your ${fmt(back)} FLOUR came back.`);
  return d.passed;
}

// ---- Newer tools, so readers can try them too ----

// Early-bird airdrop (the shrinking claims tool): each claim gets a little less than the one before.
// Some friends already claimed, so the reader sees the curve and why coming early pays.
export const EARLY_BIRD = { token: 'FLOUR', first: 40n, step: 5n, last: 5n, friendsBefore: 3, title: 'Early bird buns' };
export function earlyBirdAmount(claimNumber) {
  const n = BigInt(claimNumber);
  if (n < 1n) fail('Claims start at number 1');
  const a = EARLY_BIRD.first - (n - 1n) * EARLY_BIRD.step;
  return a > EARLY_BIRD.last ? a : EARLY_BIRD.last;
}
// The reader's place in line: right after the friends (the same before and after claiming).
export function earlyBirdNext() {
  return EARLY_BIRD.friendsBefore + 1;
}
export function claimEarlyBird(L) {
  if (L.claims.early) fail('You already claimed this one');
  const number = earlyBirdNext(L);
  const amount = earlyBirdAmount(number);
  give(L, L.me, EARLY_BIRD.token, units(amount));
  L.claims.early = true;
  sponsor(L);
  note(L, `You claimed ${amount} ${EARLY_BIRD.token} (${EARLY_BIRD.title}, claim number ${number}).`);
  return units(amount);
}

// Community poll: free to vote, one wallet = one vote, no coins locked. The friends vote too.
export const POLL_IDEAS = [
  { id: 'bun', q: 'Which bun should the bakery bake next: cinnamon?', friends: { yes: 4, no: 1 } },
  { id: 'music', q: 'Play music in the bakery?', friends: { yes: 2, no: 3 } },
  { id: 'open', q: 'Open one hour earlier?', friends: { yes: 3, no: 2 } },
];
export function startPoll(L, ideaId) {
  if (L.poll) fail('You already started a poll');
  const idea = POLL_IDEAS.find((i) => i.id === ideaId) ?? fail('Pick a question');
  L.poll = { idea: idea.id, q: idea.q, yes: idea.friends.yes, no: idea.friends.no, mine: null };
  sponsor(L);
  note(L, `You started a free poll: ${idea.q}`);
}
export function pollVote(L, choice) {
  const p = L.poll ?? fail('Start a poll first');
  if (!['yes', 'no'].includes(choice)) fail('Vote yes or no');
  if (p.mine) fail('One wallet, one vote: you already voted');
  p.mine = choice;
  p[choice] += 1;
  sponsor(L);
  note(L, `You voted ${choice} in the poll. No coins were locked.`);
}

// Pool share: what the reader's pool shares hold now, next to what they would have if they had
// just kept what they put in. Both are valued in FLOUR at the pool's price now.
export function poolShare(L, a, b) {
  const key = poolKey(a, b);
  const p = L.pools[key] ?? fail('No such pool');
  const mine = bal(L, L.me, `LP:${key}`);
  if (mine <= 0n) fail('You have no pool shares yet');
  const total = BigInt(p.shares);
  const r = [BigInt(p.r[0]), BigInt(p.r[1])];
  const now = [(r[0] * mine) / total, (r[1] * mine) / total];
  const put = L.lpIn?.[key] ? L.lpIn[key].map(BigInt) : null;
  // value of [x, y] in the first token of the pair (FLOUR for BUN/FLOUR) at the pool's price now
  const inFirst = ([x, y]) => x + (y * r[0]) / r[1];
  return { key, first: p.a, second: p.b, shares: mine, now, put, nowValue: inFirst(now), keptValue: put ? inFirst(put) : null };
}

// Known contracts: a few long addresses with the names people know them by. Anything else is
// unknown, which is a reason to be careful, not proof of a scam.
export const KNOWN = [
  { address: '17JXKTCKbhAemkUnU7414frEXBj2X6DebR', name: 'A Few Pools: pools', kind: 'Swaps and pools' },
  { address: '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK', name: 'KOIN', kind: 'The main Koinos coin' },
];
export const STRANGER = '1FreeCoinsNowZz9x8w7v6u5t4s3r2q1p';
export function lookUp(text) {
  const t = String(text).trim();
  if (!/^[1-9A-HJ-NP-Za-km-z]{25,40}$/.test(t)) fail('Paste a Koinos address: about 34 letters and numbers, starting with 1');
  return KNOWN.find((k) => k.address === t) ?? null;
}

// The book calls this when every step of a chapter is done; it opens that chapter's bonus airdrop.
export function finishChapter(L, chapterId) {
  if (!/^[a-z0-9-]{1,40}$/.test(String(chapterId))) fail('No such chapter');
  L.chapters ??= {};
  L.chapters[chapterId] = true;
}

export function markDone(L, id) {
  L.done[id] = true;
}

// Saved state: BigInt fields are kept as strings already.
export function save(L) {
  return JSON.stringify(L, (k, v) => (typeof v === 'bigint' ? String(v) : v));
}
// A saved practice chain someone edited by hand must not break the page: check its shape.
const DIGITS = /^\d{1,40}$/;
function wellFormed(L) {
  const obj = (x) => x && typeof x === 'object' && !Array.isArray(x);
  if (!obj(L.bal) || !obj(L.tokens) || !obj(L.pools) || !obj(L.claims) || !obj(L.done)) return false;
  if (L.chapters !== undefined && !(obj(L.chapters) && Object.values(L.chapters).every((v) => v === true))) return false;
  if (L.dao !== null && L.dao !== undefined && !(obj(L.dao) && DIGITS.test(L.dao.yes) && DIGITS.test(L.dao.no) && DIGITS.test(L.dao.locked))) return false;
  if (L.poll !== null && L.poll !== undefined && !(obj(L.poll) && Number.isInteger(L.poll.yes) && Number.isInteger(L.poll.no))) return false;
  if (L.lpIn !== undefined && !(obj(L.lpIn) && Object.values(L.lpIn).every((v) => Array.isArray(v) && v.length === 2 && v.every((x) => DIGITS.test(String(x)))))) return false;
  for (const l of L.locks ?? []) if (!obj(l) || !DIGITS.test(String(l.amount)) || !Number.isInteger(l.left)) return false;
  for (const k of ['log', 'contacts', 'allowances', 'locks', 'stakingPools', 'stakes']) if (!Array.isArray(L[k])) return false;
  for (const who of Object.values(L.bal)) {
    if (!obj(who)) return false;
    for (const v of Object.values(who)) if (typeof v !== 'string' || !DIGITS.test(v)) return false;
  }
  for (const p of Object.values(L.pools)) {
    if (!obj(p) || !Array.isArray(p.r) || p.r.length !== 2 || !p.r.every((v) => DIGITS.test(String(v))) || !DIGITS.test(String(p.shares))) return false;
  }
  return Boolean(L.pools[poolKey('FLOUR', 'BUN')]);
}

export function load(text, me) {
  try {
    const L = JSON.parse(text);
    if (L?.v === 1 && L.me === me && wellFormed(L)) {
      L.dao ??= null;
      L.poll ??= null;
      if (L.vote && DIGITS.test(String(L.vote.locked ?? '0'))) give(L, L.me, 'FLOUR', BigInt(L.vote.locked ?? '0')); // v1.1 flavor vote: FLOUR back
      delete L.vote; // the old flavor vote became the FLOUR DAO
      return L;
    }
  } catch { /* start fresh */ }
  return null;
}
