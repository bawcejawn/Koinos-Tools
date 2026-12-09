// Spot the fake (item 119): ten quick rounds, pick the real one of two. Runs in Node.js 22+ and the browser.
//
// Every round teaches one habit that stops a real Koinos scam:
//  - token:   two tokens with the SAME name, both really on chain (from the token list's same-name groups).
//             The real one matches the address the clue gives: check the address, not the name.
//  - address: an address and a look-alike with the same first and last letters (address poisoning).
//             Check the middle too.
//  - name:    an @name and a copy with a swapped letter (0 for o, 1 for l, rn for m).
//  - website: a real Koinos site and a copy with one small change. Use your bookmark.
//
// Nothing is read from a node and nothing is signed: the game runs on this site's own token list files.
// The same seed gives the same ten rounds, so "today's ten" is the same for everyone.

export const ROUNDS = 10;
export const KINDS = ['token', 'address', 'name', 'website'];
const PLAN = ['token', 'address', 'name', 'website', 'token', 'address', 'website', 'token', 'name', 'address'];
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;

// Real sites of Koinos projects (each is linked as official in the token list or the book; a test checks).
export const SITES = Object.freeze([
  { name: 'Koinos', host: 'koinos.io' },
  { name: 'A Few Pools', host: 'afewpools.com' },
  { name: 'KoinDX', host: 'koindx.com' },
  { name: 'Knode Games', host: 'knodegames.com' },
]);
// Real-looking @names people trust (made-up examples for the game, not claims about who owns them).
export const NAMES = Object.freeze(['koinos', 'afewpools', 'kondor', 'koindx', 'knodegames', 'mana', 'koinvault', 'burnkoin']);

/** A small seeded random source (mulberry32): the same seed gives the same game. Returns () => [0, 1). */
export function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Today's seed (UTC day), so everyone gets the same ten rounds today: 20261208. */
export const daySeed = (now = new Date()) => now.getUTCFullYear() * 10000 + (now.getUTCMonth() + 1) * 100 + now.getUTCDate();

const pick = (list, random) => list[Math.floor(random() * list.length)];
const shuffle = (list, random) => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

/** A look-alike address: same first 5 and last 5 letters, a different middle (the address-poisoning trick). */
export function poisoned(address, random) {
  const a = String(address);
  if (!ADDRESS.test(a)) throw new Error('not an address');
  for (;;) {
    let middle = '';
    for (let i = 5; i < a.length - 5; i += 1) middle += B58[Math.floor(random() * 58)];
    const out = a.slice(0, 5) + middle + a.slice(-5);
    if (out !== a) return out;
  }
}

const SWAPS = [['o', '0'], ['l', '1'], ['i', '1'], ['m', 'rn'], ['w', 'vv'], ['e', '3'], ['a', '4'], ['s', '5']];

/** A copy of a word with one letter swapped for a look-alike (o -> 0, l -> 1, m -> rn ...). */
export function lookalikeWord(word, random) {
  const options = [];
  for (const [from, to] of SWAPS) {
    for (let i = 0; i < word.length; i += 1) if (word[i] === from) options.push([i, from, to]);
  }
  if (!options.length) return `${word}s`;
  const [i, from, to] = pick(options, random);
  return word.slice(0, i) + to + word.slice(i + from.length);
}

/** A copy of a site's host: a swapped letter, an extra dash, or another ending. */
export function lookalikeHost(host, random) {
  const [label, ...rest] = host.split('.');
  const tld = rest.join('.');
  const tricks = [
    () => `${lookalikeWord(label, random)}.${tld}`,
    () => `${label}-${pick(['app', 'io', 'claim', 'official'], random)}.${tld}`,
    () => `${label}.${pick(['co', 'net', 'org', 'app', 'xyz'].filter((t) => t !== tld), random)}`,
  ];
  for (;;) {
    const out = pick(tricks, random)();
    if (out !== host) return out;
  }
}

/**
 * The same-name groups that have a verified real token and at least one copy, from the token list files.
 * tokenList: site/token-list/mainnet.json, sameNames: site/token-list/same-names.json.
 * Returns [{ symbol, real, copies: [address] }].
 */
export function tokenPairs(tokenList, sameNames) {
  const verified = new Map((tokenList?.tokens ?? []).filter((t) => ADDRESS.test(t?.address ?? '')).map((t) => [t.address, t]));
  const out = [];
  for (const g of sameNames?.names ?? []) {
    if (!g?.verified || !verified.has(g.verified)) continue;
    const copies = (g.tokens ?? []).filter((a) => ADDRESS.test(a) && a !== g.verified);
    if (copies.length) out.push({ symbol: verified.get(g.verified).symbol, real: g.verified, copies });
  }
  for (const l of tokenList?.lookalikes ?? []) {
    if (l?.chain !== 'koinos' || !verified.has(l.looksLike) || !ADDRESS.test(l.address ?? '')) continue;
    out.push({ symbol: verified.get(l.looksLike).symbol, fakeSymbol: String(l.symbol ?? '').slice(0, 12), real: l.looksLike, copies: [l.address] });
  }
  return out;
}

const short = (a) => `${a.slice(0, 6)}…${a.slice(-6)}`;

function round(kind, data, random) {
  if (kind === 'token' && data.pairs.length) {
    const p = pick(data.pairs, random);
    const copy = pick(p.copies, random);
    const options = shuffle([
      { text: p.symbol, sub: p.real, real: true },
      { text: p.fakeSymbol || p.symbol, sub: copy, real: false },
    ], random);
    return {
      kind,
      clue: `The verified token list says the real ${p.symbol} is ${p.real}. Which one is it?`,
      options,
      why: `Both are real tokens on Koinos${p.fakeSymbol && p.fakeSymbol !== p.symbol ? ' with a look-alike name' : ' with the same name'}. Only the address tells them apart: always check it on the token list.`,
    };
  }
  if (kind === 'address' || (kind === 'token' && !data.pairs.length)) {
    const real = pick(data.addresses, random);
    const fake = poisoned(real, random);
    return {
      kind: 'address',
      clue: `Your friend's address is ${real}. A message asks you to pay one of these. Which is your friend?`,
      options: shuffle([{ text: short(real), sub: real, real: true }, { text: short(fake), sub: fake, real: false }], random),
      why: 'Both start and end the same. Scammers make look-alike addresses and send you tiny amounts so they show up in your history. Check the middle too, or use your address book.',
    };
  }
  if (kind === 'name') {
    const name = pick(NAMES, random);
    const fake = lookalikeWord(name, random);
    return {
      kind,
      clue: `Which one is @${name}, spelled with plain letters only?`,
      options: shuffle([{ text: `@${name}`, sub: 'plain letters', real: true }, { text: `@${fake}`, sub: 'one letter swapped', real: false }], random),
      hideSub: true,
      why: `@${fake} swaps one letter for one that looks like it. Names can be copied this way: check every letter, and look the name up before you pay.`,
    };
  }
  const site = pick(SITES, random);
  const fake = lookalikeHost(site.host, random);
  return {
    kind: 'website',
    clue: `Which is the real website of ${site.name}?`,
    options: shuffle([{ text: site.host, sub: 'real', real: true }, { text: fake, sub: 'copy', real: false }], random),
    hideSub: true,
    why: `${fake} is a copy with one small change. Fake sites ask you to connect your wallet and sign. Open real sites from a bookmark, never from a message.`,
  };
}

/**
 * Ten rounds from the token list files. seed: a number (daySeed() for today's ten).
 * Returns [{ kind, clue, options: [{ text, sub, real }], why, hideSub? }]; exactly one option is real.
 */
export function makeRounds({ tokenList, sameNames, seed = daySeed(), count = ROUNDS } = {}) {
  const random = seeded(seed);
  const pairs = tokenPairs(tokenList, sameNames);
  const addresses = (tokenList?.tokens ?? []).map((t) => t?.address).filter((a) => ADDRESS.test(a ?? ''));
  if (!addresses.length) throw new Error('The token list did not load, so the game cannot start. Try again in a minute.');
  const data = { pairs, addresses };
  return Array.from({ length: count }, (_, i) => round(PLAN[i % PLAN.length], data, random));
}

/** The score line and a short share text. answers: [bool] (true = picked the real one). */
export function result(answers, { seed } = {}) {
  const right = answers.filter(Boolean).length;
  const total = answers.length;
  const words = right === total ? 'Perfect: no scammer gets past you.'
    : right >= total - 2 ? 'Sharp eyes. Read the ones you missed once more.'
      : right >= total / 2 ? 'Not bad. The tips under each round are worth a read.'
        : 'Scammers count on this. Read the tips, then try again.';
  const grid = answers.map((a) => (a ? '🟩' : '🟥')).join('');
  const day = seed && seed > 20000000 ? ` (${String(seed).slice(0, 4)}-${String(seed).slice(4, 6)}-${String(seed).slice(6, 8)})` : '';
  return { right, total, words, share: `Spot the fake${day}: ${right}/${total}\n${grid}\nhttps://bawcejawn.github.io/Koinos-Tools/spot-the-fake/` };
}
