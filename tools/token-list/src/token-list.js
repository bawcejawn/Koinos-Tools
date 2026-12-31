// Verified token list and look-alikes: read, check and use a Koinos token list
// (standard: standards/token-list/README.md). One ES module, no dependencies, runs in Node and in
// the browser.
//
// The golden rule: a token is identified by its contract ADDRESS, never by its symbol or name.
// Anyone can make a token called "KOIN". The symbol is only used to warn that a token's name reads
// like a verified token's name.
//
// Provenance: look() and its look-alike letter map started from A Few Pools js/token-safety.js
// (bawcejawn/A-Few-Pools commit d85bee9c9fb6d6d5ac883615d56756d09e369b58), released here under MIT
// by its author, Carl (bawcejawn), and rewritten and extended for this repo.

import { sameNameCheck } from './same-names.js';
import { isMainnetChainId } from '../../kit/src/chain-id.js';

export const STANDARD = 'koinos-token-list/1';
export const MAINNET_CHAIN_ID = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';
export const CHAINS = ['koinos', 'ethereum', 'solana'];

// A Koinos address: base58 (no 0, O, I or l), starting with 1, 26 to 35 characters.
export const KOINOS_ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const ADDRESS_BY_CHAIN = {
  koinos: KOINOS_ADDRESS,
  ethereum: /^0x[0-9a-fA-F]{40}$/,
  solana: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/,
};
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SYMBOL = /^[A-Za-z0-9._-]{1,16}$/;
// Symbols of tokens that are not verified are shown as the chain gives them: 1 to 32 characters,
// no control or invisible format characters.
const CHAIN_SYMBOL = /^[^\p{C}]{1,32}$/u;
const HEX64 = /^[0-9a-f]{64}$/;

// How much is known about a listed token (see standards/token-list/README.md, "Tiers"):
//   verified    the address is confirmed by a public source (the project itself or an established list);
//   known-code  found on chain, and it runs exactly a token code someone has checked (codeTemplates);
//   unreviewed  found on chain (for example in a public pool), nothing checked yet.
export const TIERS = ['verified', 'known-code', 'unreviewed'];
export const tierOf = (token) => token?.tier ?? 'verified';

// Letters from other alphabets that look like Latin letters. Capitals are folded to small letters
// first (toLowerCase), so only small letters are needed here.
// Mapped by how the CAPITAL letter looks, since symbols are mostly written in capitals
// (Greek Η looks like H, so η maps to h).
const CONFUSABLE = {
  // Cyrillic
  а: 'a', в: 'b', е: 'e', ё: 'e', з: '3', к: 'k', м: 'm', н: 'h', о: 'o', р: 'p', с: 'c', т: 't',
  у: 'y', х: 'x', і: 'i', ї: 'i', ј: 'j', ѕ: 's', ԁ: 'd', ԛ: 'q', ԝ: 'w', һ: 'h', ӏ: 'l', ү: 'y',
  ѵ: 'v',
  // Greek
  α: 'a', β: 'b', ε: 'e', ζ: 'z', η: 'h', ι: 'i', κ: 'k', μ: 'm', ν: 'n', ο: 'o', ρ: 'p', τ: 't',
  υ: 'y', χ: 'x', ϲ: 'c', ϳ: 'j',
  // Latin letters that look like other Latin letters, and small capitals
  ı: 'i', ȷ: 'j', ɡ: 'g', ł: 'l', ø: 'o', ß: 'b',
  ᴀ: 'a', ʙ: 'b', ᴄ: 'c', ᴅ: 'd', ᴇ: 'e', ɢ: 'g', ʜ: 'h', ɪ: 'i', ᴊ: 'j', ᴋ: 'k', ʟ: 'l', ᴍ: 'm', ɴ: 'n', ᴏ: 'o',
  ᴘ: 'p', ʀ: 'r', ꜱ: 's', ᴛ: 't', ᴜ: 'u', ᴠ: 'v', ᴡ: 'w', ʏ: 'y', ᴢ: 'z',
  // Armenian (audit AB-130: "KՕIN"); capitals fold to these small letters first
  օ: 'o', ս: 'u', ո: 'n', ց: 'g', հ: 'h', զ: 'q', ա: 'w', ռ: 'n', ք: 'p', ɩ: 'i', ի: 'h', լ: 'l', ճ: 'n', ջ: 'g',
  // Cherokee (capitals; small ones are listed after toLowerCase below) and Lisu: whole alphabets of Latin look-alikes
  Ꭺ: 'a', Ᏼ: 'b', Ꮯ: 'c', Ꭰ: 'd', Ꭼ: 'e', Ꮐ: 'g', Ꮋ: 'h', Ꭵ: 'i', Ꭻ: 'j', Ꮶ: 'k', Ꮮ: 'l', Ꮇ: 'm', Ꮑ: 'n', Ꮎ: 'o',
  Ꮲ: 'p', Ꭱ: 'r', Ꮪ: 's', Ꭲ: 't', Ꮩ: 'v', Ꮃ: 'w', Ꮤ: 'w', Ꮓ: 'z', Ꮢ: 'r', Ᏻ: 'g',
  ꓐ: 'b', ꓑ: 'p', ꓓ: 'd', ꓔ: 't', ꓖ: 'g', ꓗ: 'k', ꓙ: 'j', ꓚ: 'c', ꓜ: 'z', ꓝ: 'f', ꓟ: 'm', ꓠ: 'n', ꓡ: 'l',
  ꓢ: 's', ꓣ: 'r', ꓦ: 'v', ꓧ: 'h', ꓪ: 'w', ꓫ: 'x', ꓬ: 'y', ꓮ: 'a', ꓰ: 'e', ꓲ: 'i', ꓳ: 'o', ꓴ: 'u',
  // Coptic and other Greek-like letters
  ⲁ: 'a', ⲃ: 'b', ⲉ: 'e', ⲅ: 'r', ⲏ: 'h', ⲓ: 'i', ⲕ: 'k', ⲙ: 'm', ⲛ: 'n', ⲟ: 'o', ⲣ: 'p', ⲥ: 'c', ⲧ: 't', ⲩ: 'y', ⲭ: 'x',
};
// Cherokee small letters (U+AB70-ABBF) are the capitals' lower-case forms: map them the same way.
for (const [big, latin] of Object.entries(CONFUSABLE)) {
  const small = big.toLowerCase();
  if (small !== big && !(small in CONFUSABLE)) CONFUSABLE[small] = latin;
}
// Any other letter outside plain Latin stays in the folded form as '?' (never dropped): "KՕIN" must not read as
// "KIN", and sameLook() lets a '?' stand for one letter, so an unmapped look-alike still matches (AB-130).
const OTHER_LETTER = /\p{L}/u;

// A symbol the way people read it: width and accents folded (NFKD, marks removed), case ignored,
// look-alike letters from other alphabets read as Latin, spaces and punctuation ignored, and
// 0/O, 1/l/I, 5/S and 3/E treated as the same. Two symbols with the same look() are easy to mix up.
export function look(symbol) {
  return String(symbol ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/./gsu, (c) => CONFUSABLE[c] ?? CONFUSABLE[c.toLowerCase()] ?? c.toLowerCase())
    .replace(/./gsu, (c) => (/[a-z0-9]/.test(c) ? c : OTHER_LETTER.test(c) ? '?' : ''))
    .replace(/0/g, 'o')
    .replace(/[1l]/g, 'i')
    .replace(/5/g, 's')
    .replace(/3/g, 'e');
}

/**
 * True when two look() keys read the same: equal, or the same length where every '?' (a letter from another alphabet
 * that has no mapping) stands for any one letter, and at least half the letters match exactly.
 */
export function sameLook(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.length !== b.length || (!a.includes('?') && !b.includes('?'))) return false;
  let exact = 0;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] === b[i] && a[i] !== '?') exact += 1;
    else if (a[i] !== '?' && b[i] !== '?') return false;
  }
  return exact * 2 >= a.length;
}

// Signs, currency symbols and digits people read as a letter: "KO|N", "vU$DT", "VH₽" (audit, 2026-12-22). look() drops the
// signs, so "KO|N" was only "KON". Each may also just be punctuation ("$KOIN"), so readsLike() tries both ways.
const SIGN = new Map();
for (const [letter, signs] of Object.entries({
  a: '@₳^∧△∆▲', b: '₿฿', c: '¢©₵₡(⊂', d: '₫', e: '€£∈∑=≡', f: '₣', g: '₲', h: '#', i: '|!¡/\\¦∣│┃❘❙❚⎮₤£:;[]', k: '₭', l: '₺₾', m: '₼', n: '₦∩',
  o: '@*°•●○◯◦⚪⚫⭕⊙⊚⊕⊗∅■□◆◇🔴🔵🟠🟡🟢🟣🟤🔘🪙💰🌕🌑☉☻☺', p: '₱₽℗', r: '®₹', s: '$💲§₴', t: '†‡₮₸⊤┬', u: '∪', v: '∨√▽▼', w: '₩', x: '×✕✖✗✘❌', y: '¥',
})) for (const c of signs) SIGN.set(c, (SIGN.get(c) ?? '') + (letter === 'l' ? 'i' : letter));
// Digits beyond look()'s 0, 1, 3 and 5. Only in names of 3 letters or more: "K9" is not "KG".
const DIGIT = { 2: 'z', 4: 'a', 6: 'g', 7: 't', 8: 'b', 9: 'g' };
// Letters drawn with more than one character, longest first.
const DRAWN = Object.entries({
  '\\/\\/': 'w', '|\\/|': 'm', '/\\/\\': 'm', '|\\|': 'n', '/\\/': 'n', '|-|': 'h', '|_|': 'u', '|=|': 'h', '()': 'o', '[]': 'o', '{}': 'o', '<>': 'o', '\\/': 'v', '/\\': 'a', '|<': 'k', '|{': 'k',
  '|(': 'k', '|)': 'd', '|>': 'p', '|*': 'p', '|°': 'p', '|]': 'd', vv: 'w', rn: 'm',
}).sort((a, b) => b[0].length - a[0].length);
const IN_DRAWN = new Set(DRAWN.flatMap(([drawn]) => [...drawn]));

// Emoji letters: 🅚 🅺 🇰 are letters to a reader but signs to a computer.
function emojiLetter(c) {
  const n = c.codePointAt(0);
  for (const start of [0x1f150, 0x1f170, 0x1f1e6]) if (n >= start && n < start + 26) return String.fromCharCode(97 + n - start);
  return null;
}

/** A symbol longer than this is no real token name: checkToken() warns about it, whatever it says. */
export const LONGEST_SYMBOL = 64;
const READ_AT_MOST = 200;

// A token contract picks its own symbol, so it can be a million characters long, and one check compares it with every
// known name. So a text is prepared once, not once per name: { text, key: look(text), chars: its first characters }.
let lastReading = { text: null, key: '', chars: [] };
export function reading(text) {
  const t = String(text ?? '');
  if (lastReading.text !== t) {
    // Hidden characters, spaces, dots and long runs of one sign are dropped before the cut, so they cannot push the
    // real letters past it.
    const shown = t.normalize('NFKD').replace(/\p{M}|\p{C}/gu, '').toLowerCase();
    const chars = [];
    const matters = new Map();
    for (const c of shown) {
      if (!matters.has(c)) matters.set(c, look(c) !== '' || SIGN.has(c) || IN_DRAWN.has(c) || emojiLetter(c) !== null);
      const run = chars.length > 2 && !/[\p{L}\p{N}]/u.test(c) && chars.slice(-3).every((x) => x === c);
      if (matters.get(c) && !run && chars.push(c) === READ_AT_MOST) break;
    }
    lastReading = { text: t, key: look(t), chars };
  }
  return lastReading;
}

/**
 * True when a person could read `text` as `symbol`: the same look() key, or the same letters once signs, currency
 * symbols, digits and drawn letters ("K()IN", "|<OIN") are read as the letters they look like. An unknown letter
 * from another alphabet stands for any one letter, for at most half of the name, as in sameLook().
 */
export function readsLike(text, symbol) {
  const key = look(symbol);
  if (!key) return false;
  const { key: plainKey, chars } = reading(text);
  if (sameLook(plainKey, key)) return true;
  if (key.length > READ_AT_MOST) return false;
  // best[j]: the fewest unknown letters used to read the characters so far as the first j letters of the key
  const best = Array.from({ length: chars.length + 1 }, () => new Array(key.length + 1).fill(Infinity));
  best[0][0] = 0;
  const reach = (i, j, cost) => { if (cost < best[i][j]) best[i][j] = cost; };
  const drawnAt = chars.map((_, i) => DRAWN.filter(([drawn]) => [...drawn].every((c, k) => chars[i + k] === c)));
  for (let i = 0; i < chars.length; i += 1) {
    const c = chars[i];
    const plain = look(c); // one letter or digit, '?', or '' for a sign
    const letters = emojiLetter(c)?.replace('l', 'i') ?? (plain || SIGN.get(c) || '');
    const digit = key.length >= 3 ? DIGIT[c] : undefined;
    for (let j = 0; j <= key.length; j += 1) {
      const cost = best[i][j];
      if (cost === Infinity) continue;
      if (!plain) reach(i + 1, j, cost); // only punctuation or a picture
      if (j === key.length) continue;
      if (plain === '?') reach(i + 1, j + 1, cost + 1);
      else if (letters.includes(key[j]) || digit === key[j]) reach(i + 1, j + 1, cost);
      for (const [drawn, letter] of drawnAt[i]) if (letter === key[j]) reach(i + drawn.length, j + 1, cost);
    }
  }
  return best[chars.length][key.length] * 2 <= key.length;
}

// True when the text has any character outside plain printable ASCII (a sign of a disguised name).
export const hasHiddenLetters = (text) => /[^\x20-\x7e]/.test(String(text ?? ''));

const isHttps = (url) => {
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
};

const fail = (errors, where, message) => errors.push(`${where}: ${message}`);

function checkLinks(errors, where, links, field, { required = false } = {}) {
  if (links === undefined && !required) return;
  if (!Array.isArray(links) || (required && links.length === 0)) {
    fail(errors, where, `${field} must be a${required ? ' non-empty' : 'n'} array`);
    return;
  }
  links.forEach((link, i) => {
    if (!link || typeof link.name !== 'string' || !link.name.trim() || link.name.length > 80) fail(errors, where, `${field}[${i}].name is missing or too long`);
    if (!isHttps(link?.url)) fail(errors, where, `${field}[${i}].url must be an https:// link`);
  });
}

const KNOWN_TOKEN_FIELDS = new Set(['address', 'symbol', 'name', 'decimals', 'tier', 'codeSha256', 'website', 'note', 'apps', 'otherChains', 'allowances', 'sources', 'checked', 'logoURI']);
const KNOWN_TEMPLATE_FIELDS = new Set(['codeSha256', 'name', 'note', 'sources', 'checked']);
const KNOWN_LOOKALIKE_FIELDS = new Set(['chain', 'address', 'symbol', 'looksLike', 'reason', 'sources', 'checked']);

// Checks a token list against the standard. Returns a list of problems (empty when it is valid).
export function validateList(list) {
  const errors = [];
  if (!list || typeof list !== 'object') return ['the list is not a JSON object'];
  if (list.standard !== STANDARD) fail(errors, 'list', `standard must be "${STANDARD}"`);
  if (typeof list.name !== 'string' || !list.name.trim()) fail(errors, 'list', 'name is missing');
  const v = list.version;
  if (!v || ![v.major, v.minor, v.patch].every((n) => Number.isInteger(n) && n >= 0)) fail(errors, 'list', 'version must be { major, minor, patch } whole numbers');
  if (!DATE.test(list.updated ?? '')) fail(errors, 'list', 'updated must be a YYYY-MM-DD date');
  if (typeof list.network !== 'string' || !list.network) fail(errors, 'list', 'network is missing');
  if (typeof list.chainId !== 'string' || !list.chainId) fail(errors, 'list', 'chainId is missing');
  if (list.network === 'mainnet' && !isMainnetChainId(list.chainId)) fail(errors, 'list', 'chainId is not the Koinos mainnet chain id');
  if (!Array.isArray(list.tokens)) return [...errors, 'list: tokens must be an array'];
  if (!Array.isArray(list.lookalikes ?? [])) return [...errors, 'list: lookalikes must be an array'];

  const templates = new Set();
  if (list.codeTemplates !== undefined && !Array.isArray(list.codeTemplates)) fail(errors, 'list', 'codeTemplates must be an array');
  (Array.isArray(list.codeTemplates) ? list.codeTemplates : []).forEach((c, i) => {
    const where = `codeTemplates[${i}]`;
    if (!c || typeof c !== 'object') return fail(errors, where, 'not an object');
    for (const key of Object.keys(c)) if (!KNOWN_TEMPLATE_FIELDS.has(key)) fail(errors, where, `unknown field "${key}"`);
    if (!HEX64.test(c.codeSha256 ?? '')) fail(errors, where, 'codeSha256 must be 64 lowercase hex characters');
    else if (templates.has(c.codeSha256)) fail(errors, where, 'codeSha256 is listed twice');
    else templates.add(c.codeSha256);
    if (typeof c.name !== 'string' || !c.name.trim() || c.name.length > 80) fail(errors, where, 'name must be 1 to 80 characters');
    if (typeof c.note !== 'string' || !c.note.trim() || c.note.length > 300) fail(errors, where, 'note must be 1 to 300 characters');
    checkLinks(errors, where, c.sources, 'sources', { required: true });
    if (!DATE.test(c.checked ?? '')) fail(errors, where, 'checked must be a YYYY-MM-DD date');
  });

  const addresses = new Map();
  const verifiedAt = new Set();
  const looks = new Map();
  list.tokens.forEach((t, i) => {
    const where = `tokens[${i}]${t?.symbol ? ` (${t.symbol})` : ''}`;
    if (!t || typeof t !== 'object') return fail(errors, where, 'not an object');
    for (const key of Object.keys(t)) if (!KNOWN_TOKEN_FIELDS.has(key)) fail(errors, where, `unknown field "${key}"`);
    if (!KOINOS_ADDRESS.test(t.address ?? '')) fail(errors, where, 'address is not a Koinos address');
    else if (addresses.has(t.address)) fail(errors, where, `address is listed twice (also ${addresses.get(t.address)})`);
    else addresses.set(t.address, where);
    const tier = tierOf(t);
    if (!TIERS.includes(tier)) fail(errors, where, `tier must be one of ${TIERS.join(', ')}`);
    if (tier === 'verified') {
      if (KOINOS_ADDRESS.test(t.address ?? '')) verifiedAt.add(t.address);
      if (!SYMBOL.test(t.symbol ?? '')) fail(errors, where, 'symbol must be 1 to 16 plain letters, digits, dots, dashes or underscores');
      const key = look(t.symbol);
      if (key && looks.has(key)) fail(errors, where, `symbol reads the same as ${looks.get(key)}: wallets could not warn about copies of either`);
      else if (key) looks.set(key, where);
    } else if (typeof t.symbol !== 'string' || !CHAIN_SYMBOL.test(t.symbol)) {
      fail(errors, where, 'symbol must be 1 to 32 characters with no hidden control characters');
    }
    if (t.codeSha256 !== undefined && !HEX64.test(t.codeSha256)) fail(errors, where, 'codeSha256 must be 64 lowercase hex characters');
    if (tier === 'known-code' && !templates.has(t.codeSha256)) fail(errors, where, 'a known-code token must have the codeSha256 of one of the codeTemplates');
    if (typeof t.name !== 'string' || !t.name.trim() || t.name.length > 64) fail(errors, where, 'name must be 1 to 64 characters');
    if (!Number.isInteger(t.decimals) || t.decimals < 0 || t.decimals > 18) fail(errors, where, 'decimals must be a whole number from 0 to 18');
    if (t.website !== undefined && !isHttps(t.website)) fail(errors, where, 'website must be an https:// link');
    if (t.logoURI !== undefined && !isHttps(t.logoURI)) fail(errors, where, 'logoURI must be an https:// link');
    if (t.note !== undefined && (typeof t.note !== 'string' || t.note.length > 200)) fail(errors, where, 'note must be text up to 200 characters');
    if (t.allowances !== undefined && typeof t.allowances !== 'boolean') fail(errors, where, 'allowances must be true or false');
    checkLinks(errors, where, t.apps, 'apps');
    checkLinks(errors, where, t.sources, 'sources', { required: true });
    if (!DATE.test(t.checked ?? '')) fail(errors, where, 'checked must be a YYYY-MM-DD date');
    if (t.otherChains !== undefined) {
      if (!Array.isArray(t.otherChains)) fail(errors, where, 'otherChains must be an array');
      else t.otherChains.forEach((o, j) => {
        if (!CHAINS.includes(o?.chain) || o.chain === 'koinos') fail(errors, where, `otherChains[${j}].chain must be one of ${CHAINS.slice(1).join(', ')}`);
        else if (!ADDRESS_BY_CHAIN[o.chain].test(o.address ?? '')) fail(errors, where, `otherChains[${j}].address is not a ${o.chain} address`);
        if (!SYMBOL.test(o?.symbol ?? '')) fail(errors, where, `otherChains[${j}].symbol is not valid`);
        if (o?.sources !== undefined) checkLinks(errors, where, o.sources, `otherChains[${j}].sources`);
      });
    }
  });

  // A token that is not verified but reads like a verified one is a copy of its name: it belongs
  // in lookalikes, so no app shows it as if it were the real one.
  list.tokens.forEach((t, i) => {
    if (tierOf(t) === 'verified' || typeof t?.symbol !== 'string') return;
    const real = looks.get(look(t.symbol)) ?? [...looks].find(([key]) => readsLike(t.symbol, key))?.[1];
    if (real) fail(errors, `tokens[${i}] (${t.symbol})`, `symbol reads the same as verified ${real}: list it under lookalikes instead`);
  });

  (list.lookalikes ?? []).forEach((l, i) => {
    const where = `lookalikes[${i}]${l?.symbol ? ` (${l.symbol})` : ''}`;
    if (!l || typeof l !== 'object') return fail(errors, where, 'not an object');
    for (const key of Object.keys(l)) if (!KNOWN_LOOKALIKE_FIELDS.has(key)) fail(errors, where, `unknown field "${key}"`);
    if (!CHAINS.includes(l.chain)) fail(errors, where, `chain must be one of ${CHAINS.join(', ')}`);
    else if (!ADDRESS_BY_CHAIN[l.chain].test(l.address ?? '')) fail(errors, where, `address is not a ${l.chain} address`);
    if (l.chain === 'koinos' && addresses.has(l.address)) fail(errors, where, 'address is also listed as a verified token');
    if (typeof l.symbol !== 'string' || !l.symbol || l.symbol.length > 32) fail(errors, where, 'symbol must be 1 to 32 characters');
    if (!verifiedAt.has(l.looksLike)) fail(errors, where, 'looksLike must be the address of a verified token in this list');
    if (typeof l.reason !== 'string' || !l.reason.trim() || l.reason.length > 300) fail(errors, where, 'reason must be 1 to 300 characters');
    checkLinks(errors, where, l.sources, 'sources', { required: true });
    if (!DATE.test(l.checked ?? '')) fail(errors, where, 'checked must be a YYYY-MM-DD date');
  });
  return errors;
}

// Letters a quick reader mixes up, compared after look() (which already folds 0/O, 1/I/l, $/S and the like).
const MIXED_UP = new Set(['oq', 'do', 'dq', 'ij', 'uv', 'vy', 'cg', 'co', 'gq', 'mn', 'hn']);

function oneSlipAway(a, b) {
  if (a === b || Math.min(a.length, b.length) < 3) return false;
  if (a.length === b.length) {
    const off = [...b].map((_, i) => i).filter((i) => a[i] !== b[i]);
    if (off.length === 1) return MIXED_UP.has([a[off[0]], b[off[0]]].sort().join('')); // KQIN, vUSOT
    return off.length === 2 && off[1] === off[0] + 1 && a[off[0]] === b[off[1]] && a[off[1]] === b[off[0]]; // KION
  }
  if (a.length !== b.length + 1) return false; // a letter missing is not flagged: VHP is not a slip of pVHP
  let i = 0;
  while (i < b.length && a[i] === b[i]) i += 1;
  return i > 0 && a[i] === a[i - 1] && a.slice(i + 1) === b.slice(i); // KOINN
}

/**
 * The verified token a symbol is one small slip away from (KQIN, KOJN, vUSOT, KION, KOINN), or null. Weaker than a
 * look-alike: an honest token can have such a name, so it is a warning to compare addresses, never a verdict.
 */
export function nearMiss(list, symbol) {
  if (symbol === undefined || symbol === null || String(symbol).length > LONGEST_SYMBOL) return null;
  const { key } = reading(symbol);
  const verified = list.tokens.filter((t) => tierOf(t) === 'verified');
  if (!key || verified.some((t) => look(t.symbol) === key)) return null;
  return verified.find((t) => oneSlipAway(key, look(t.symbol))) ?? null;
}

// What a list says about one token. `token` is { address } and, if known (for example read from the
// chain), { symbol }. Returns { status, token?, lookalike?, real?, warnings[] } where status is:
//   'verified'        the address is a verified token: this is the real token of that name;
//   'listed'          the address is on the list but not verified (token.tier says what is known);
//   'known-lookalike' the address is on the look-alike list: the list says it is NOT the real one;
//   'lookalike'       not verified, and its symbol reads like a verified token's symbol;
//   'unknown'         not on the list, and its symbol does not read like a verified one.
// 'listed' and 'unknown' also carry `near`, a verified token, when the symbol is one small slip away from it (nearMiss).
// Unknown is not the same as bad: most tokens are simply not on any list.
export function checkToken(list, token) {
  const address = String(token?.address ?? '').trim();
  const symbol = token?.symbol;
  const warnings = [];
  const verifiedTokens = list.tokens.filter((t) => tierOf(t) === 'verified');
  const entry = list.tokens.find((t) => t.address === address);
  if (entry && tierOf(entry) === 'verified') {
    if (symbol !== undefined && symbol !== entry.symbol) {
      warnings.push(`The chain says this token's symbol is "${symbol}", but the list says "${entry.symbol}".`);
    }
    return { status: 'verified', token: entry, warnings };
  }
  const known = (list.lookalikes ?? []).find((l) => l.chain === 'koinos' && l.address === address);
  if (known) return { status: 'known-lookalike', lookalike: known, real: verifiedTokens.find((t) => t.address === known.looksLike), warnings };
  const shownSymbol = symbol ?? entry?.symbol;
  // Look-alikes from the whole chain (item 63): only when the list carries the same-names file.
  const sameName = shownSymbol !== undefined ? sameNameCheck(list, address, shownSymbol) : null;
  const extra = sameName ? { sameName } : {};
  if (shownSymbol !== undefined) {
    if (hasHiddenLetters(shownSymbol)) warnings.push('Its symbol uses letters from other alphabets or hidden characters, a common trick to copy a name.');
    if (String(shownSymbol).length > LONGEST_SYMBOL) warnings.push(`Its symbol is ${String(shownSymbol).length.toLocaleString('en-US')} characters long. Real tokens use a few letters: treat it as a fake.`);
    warnings.push(...(sameName?.warnings ?? []));
    const { key } = reading(shownSymbol);
    const real = verifiedTokens.find((t) => look(t.symbol) === key) ?? verifiedTokens.find((t) => readsLike(shownSymbol, t.symbol)) ?? sameName?.bridged ?? undefined;
    if (real) return { status: 'lookalike', real, token: entry, warnings, ...extra };
    const near = nearMiss(list, shownSymbol);
    if (near) {
      extra.near = near;
      warnings.push(`Its symbol "${shownSymbol}" is almost ${near.symbol}, but it is a different token. The real ${near.symbol} is at ${near.address}. Compare the address before you trust it.`);
    }
  }
  if (entry) return { status: 'listed', token: entry, warnings, ...extra };
  return { status: 'unknown', warnings, ...extra };
}

// Searches a list by what someone typed: an address, a symbol or part of a name.
// Returns { verified: [...], listed: [...], lookalikes: [...], disguised, verdict } where
//   verified:  verified tokens that match;
//   listed:    tokens on the list that are not verified (known-code or unreviewed) that match;
//   disguised: the text reads like a verified symbol but is not exactly it (for example "KОIN" with
//              a Cyrillic О), the trick copies use;
//   verdict:   'good'   (what was typed is a verified token),
//              'danger' (it is a known look-alike's address, or a disguised symbol),
//              'unsure' (only unverified tokens or copies use that name, or nothing was found).
// A search for a copied name ("USDT") also returns the real token it copies ("vUSDT").
export function search(list, text) {
  const raw = String(text ?? '').trim();
  const none = { verified: [], listed: [], lookalikes: [], disguised: false, verdict: 'unsure' };
  if (!raw) return none;
  const lookalikeList = list.lookalikes ?? [];
  const verifiedTokens = list.tokens.filter((t) => tierOf(t) === 'verified');
  const otherTokens = list.tokens.filter((t) => tierOf(t) !== 'verified');
  const realOf = (l) => verifiedTokens.find((t) => t.address === l.looksLike);
  const withReal = (verified, lookalikes) => {
    for (const real of lookalikes.map(realOf)) if (real && !verified.includes(real)) verified.push(real);
    return verified;
  };

  const exact = verifiedTokens.filter((t) => t.address === raw);
  if (exact.length) return { ...none, verified: exact, verdict: 'good' };
  const exactOther = otherTokens.filter((t) => t.address === raw);
  if (exactOther.length) return { ...none, listed: exactOther };
  const copyAt = lookalikeList.filter((l) => l.address.toLowerCase() === raw.toLowerCase());
  if (copyAt.length) return { ...none, verified: withReal([], copyAt), lookalikes: copyAt, verdict: 'danger' };

  const same = (symbol) => readsLike(raw, symbol) || (raw.length <= LONGEST_SYMBOL && readsLike(symbol, raw));
  const lower = raw.toLowerCase();
  const matches = (tokens) => {
    const bySymbol = tokens.filter((t) => same(t.symbol));
    const byName = !bySymbol.length && lower.length >= 3 && look(raw) ? tokens.filter((t) => String(t.name).toLowerCase().includes(lower)) : [];
    return { bySymbol, byName };
  };
  const v = matches(verifiedTokens);
  const o = matches(otherTokens);
  const verified = [...v.bySymbol, ...v.byName];
  const listed = [...o.bySymbol, ...o.byName];
  const copies = lookalikeList.filter((l) => same(l.symbol));
  const related = lookalikeList.filter((l) => !copies.includes(l) && v.bySymbol.some((t) => t.address === l.looksLike));
  const lookalikes = [...copies, ...related];
  const disguised = v.bySymbol.length > 0 && !v.bySymbol.some((t) => t.symbol.toLowerCase() === lower);
  let verdict = 'unsure';
  if (disguised) verdict = 'danger';
  else if (v.bySymbol.length || (v.byName.length && !copies.length)) verdict = 'good';
  return { verified: withReal(verified, copies), listed, lookalikes, disguised, verdict };
}

// ---------- Reading a token's symbol, name and decimals from the chain (read only) ----------

// KCS token entry points (the same numbers koilib's tokenAbi uses).
export const ENTRY_POINTS = { name: 0x82a3537f, symbol: 0xb76a7ca1, decimals: 0xee80fd2f };

function base64urlToBytes(text) {
  const b64 = String(text ?? '').replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function readVarint(bytes, at) {
  let value = 0n;
  let shift = 0n;
  for (let i = at; i < bytes.length && i < at + 10; i += 1) {
    value |= BigInt(bytes[i] & 0x7f) << shift;
    if ((bytes[i] & 0x80) === 0) return [value, i + 1];
    shift += 7n;
  }
  throw new Error('bad number in the node\'s answer');
}

// Decodes field 1 of a protobuf message: the "value" of Koinos' string_result and uint32_result.
// An empty message means the default value ('' or 0), as protobuf leaves defaults out.
export function decodeField1(bytes, type) {
  let at = 0;
  let found = type === 'string' ? '' : 0;
  while (at < bytes.length) {
    const [tag, next] = readVarint(bytes, at);
    at = next;
    const field = Number(tag >> 3n);
    const wire = Number(tag & 7n);
    if (wire === 0) {
      const [value, after] = readVarint(bytes, at);
      at = after;
      if (field === 1 && type === 'uint32') {
        if (value > 0xffffffffn) throw new Error('number too big in the node\'s answer');
        found = Number(value);
      }
    } else if (wire === 2) {
      const [len, after] = readVarint(bytes, at);
      const end = after + Number(len);
      if (end > bytes.length) throw new Error('cut-off answer from the node');
      if (field === 1 && type === 'string') found = new TextDecoder().decode(bytes.subarray(after, end));
      at = end;
    } else if (wire === 1) at += 8;
    else if (wire === 5) at += 4;
    else throw new Error('unexpected data in the node\'s answer');
  }
  return found;
}

// The only node methods this file sends: it reads, and never changes the chain.
export const READ_METHODS = Object.freeze(['chain.get_chain_id', 'chain.read_contract']);

async function rpc(url, method, params, { fetchFn = globalThis.fetch, timeoutMs = 10_000 } = {}) {
  if (!READ_METHODS.includes(method)) throw new Error(`not a read call: ${method}`);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`the node answered HTTP ${res.status}`);
    const body = await res.json();
    if (body?.error) throw new Error(`the node said: ${String(body.error.message ?? body.error.data ?? 'error').slice(0, 200)}`);
    return body?.result ?? {};
  } catch (e) {
    if (e?.name === 'AbortError') throw new Error(`no answer from the node within ${timeoutMs / 1000} seconds`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

// The node's chain id (to make sure a mainnet list is checked against mainnet).
export async function readChainId(url, options) {
  const result = await rpc(url, 'chain.get_chain_id', {}, options);
  return String(result.chain_id ?? '');
}

// Reads { symbol, name, decimals } of a token contract from a node. Read only: nothing is signed or sent.
export async function readTokenInfo(url, address, options = {}) {
  if (!KOINOS_ADDRESS.test(String(address))) throw new Error('not a Koinos address');
  const read = async (entry, type) => {
    const result = await rpc(url, 'chain.read_contract', { contract_id: address, entry_point: ENTRY_POINTS[entry], args: '' }, options);
    return decodeField1(base64urlToBytes(result.result ?? ''), type);
  };
  const [symbol, name, decimals] = await Promise.all([read('symbol', 'string'), read('name', 'string'), read('decimals', 'uint32')]);
  return { symbol, name, decimals };
}

// Compares a list entry with what the chain says. Returns the problems (empty when they agree).
// Name differences are reported separately: lists may use a clearer name than the contract does.
export function compareWithChain(entry, info) {
  const problems = [];
  const notes = [];
  if (info.symbol !== entry.symbol) problems.push(`symbol on chain is "${info.symbol}", list says "${entry.symbol}"`);
  if (entry.decimals !== undefined && info.decimals !== entry.decimals) problems.push(`decimals on chain are ${info.decimals}, list says ${entry.decimals}`);
  if (entry.name !== undefined && info.name !== entry.name) notes.push(`name on chain is "${info.name}", list says "${entry.name}"`);
  return { problems, notes };
}
