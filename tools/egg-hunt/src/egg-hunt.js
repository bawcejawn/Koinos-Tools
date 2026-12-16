// Easter egg hunt: read one egg basket contract (koinos-tools-egg-hunt/2) and put it in plain words. Runs in Node.js
// 22+ and in the browser. READ ONLY: every read goes through the starter kit's client (tools/kit/src/chain-read.js),
// which refuses anything that writes, and every answer is decoded with fixed code here (no ABI from the chain).
//
// A basket holds eggs. Each egg pays one token to every wallet that finds it, once per wallet; its owner refills it
// and sets the reward rules. Building and sending (signed in the person's own wallet) is in ./send.js.

import { addressBytes, base58Encode, bytesField, concatBytes, formatUnits, readFields, uint64Field } from '../../kit/src/chain-read.js';
import { ENTRY } from './abi.js';
import { describeUpgrade, readUpgradeWith } from '../../kit/src/upgrade.js';
import { isMainnetChainId } from '../../kit/src/chain-id.js';

export const TEMPLATE = 'koinos-tools-egg-hunt/2';
// SHA-256 of every egg hunt build this repo published -> template name (the newest = contract/wasm.sha256).
export const TEMPLATE_CODE = Object.freeze({
  // /2 (Carl, 2026-12-16): the shared upgrade rule (tools/kit/src/upgrade.js). The site's own basket gets an upgrade
  // wallet (2-day notice before new code); every basket other people make is sealed for good. /1 (93274de4…) was
  // never on mainnet, so it is dropped.
  '3665d17f6ebfcf0e125f1d9d401d7f7bfc6ad2a902542a90103549c153e1a550': TEMPLATE,
});
export const TEMPLATE_SHA256 = Object.keys(TEMPLATE_CODE).at(-1);

// This site's own egg basket on each network. Mainnet: none yet (it waits for its two contract audits; Carl puts it on
// the chain himself, then a reviewed PR sets it here). Only this basket's eggs are drawn on the site's pages.
export const BASKETS = Object.freeze({ mainnet: null });

export const MODES = Object.freeze({ fixed: 0, shrinking: 1, share: 2 });
export const MODE_NAMES = Object.freeze(['fixed', 'shrinking', 'share']);
export const MAX_RATE_PPM = 100_000;
export const MAX_FINDS = 1_000_000;
export const PPM = 1_000_000n;
export const LIMITS = Object.freeze({ title: 40, clue: 120, page: 80, code: 64, name: 40 });
const U64_MAX = 2n ** 64n - 1n;

// KCS-4 reads for a token's name, symbol and decimals (the first 4 bytes of sha256 of the name).
export const TOKEN_ENTRY = Object.freeze({ name: 0x82a3537f, symbol: 0xb76a7ca1, decimals: 0xee80fd2f });

const big = (f, n) => (typeof f[n]?.[0] === 'bigint' ? f[n][0] : 0n);
const text = (f, n) => (f[n]?.[0] instanceof Uint8Array ? new TextDecoder().decode(f[n][0]) : '');
const bytes = (f, n) => (f[n]?.[0] instanceof Uint8Array ? f[n][0] : new Uint8Array(0));
const addr = (f, n) => {
  const b = f[n]?.[0];
  if (!(b instanceof Uint8Array) || b.length === 0) return '';
  if (b.length !== 25) throw new Error('The node sent back an address this tool cannot read.');
  return base58Encode(b);
};
const hexOf = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
/** Text from the chain made safe to show: plain characters only, cut to max. */
export const plain = (s, max = 60) => String(s ?? '').replace(/[^\x20-\x7e]/g, '?').slice(0, max);

// ---------- decoding (fixed code, field numbers from contract/messages.js) ----------

export function decodeSettings(b) {
  const f = readFields(b);
  return { name: text(f, 1), owner: addr(f, 2), pendingOwner: addr(f, 3), template: text(f, 4), eggs: big(f, 5), sealed: big(f, 6) !== 0n };
}

export function decodeEgg(b) {
  const f = readFields(b);
  return {
    id: big(f, 1), token: addr(f, 2), title: text(f, 3), clue: text(f, 4), page: text(f, 5),
    mode: Number(big(f, 6)), amount: big(f, 7), step: big(f, 8), floor: big(f, 9), ratePpm: Number(big(f, 10)),
    maxFinds: Number(big(f, 11)), finds: Number(big(f, 12)), budget: big(f, 13), paid: big(f, 14),
    ends: Number(big(f, 15)), paused: big(f, 16) !== 0n, codeHash: hexOf(bytes(f, 17)), created: Number(big(f, 18)),
  };
}

export function decodeEggList(b) {
  return (readFields(b)[1] ?? []).map(decodeEgg);
}

export function decodeFind(b) {
  const f = readFields(b);
  return { egg: f[1]?.[0] instanceof Uint8Array ? decodeEgg(f[1][0]) : null, found: big(f, 2) !== 0n, got: big(f, 3), next: big(f, 4) };
}

export function decodeTokenInfo(b) {
  const f = readFields(b);
  return { token: addr(f, 1), balance: big(f, 2), owed: big(f, 3), free: big(f, 4) };
}

// ---------- the reward rule (the same math as the contract's nextReward) ----------

/** What the next find pays now (BigInt), or 0n. now: chain time in ms. */
export function nextReward(egg, now) {
  if (egg.paused || (egg.ends !== 0 && now >= egg.ends)) return 0n;
  if (egg.maxFinds !== 0 && egg.finds >= egg.maxFinds) return 0n;
  let r = 0n;
  if (egg.mode === MODES.fixed) r = egg.amount;
  else if (egg.mode === MODES.shrinking) {
    const less = egg.step * BigInt(egg.finds);
    r = less < egg.amount ? egg.amount - less : 0n;
    if (r < egg.floor) r = egg.floor;
  } else if (egg.mode === MODES.share) {
    r = (egg.budget * BigInt(egg.ratePpm)) / PPM;
    if (r < egg.floor) r = egg.floor;
  }
  return r === 0n || r > egg.budget ? 0n : r;
}

/** The rewards of the next n finds if nobody refills or changes the egg (for the owner's preview). */
export function previewRewards(egg, now, n = 5) {
  const e = { ...egg };
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const r = nextReward(e, now);
    if (r === 0n) break;
    out.push(r);
    e.finds += 1;
    e.budget -= r;
  }
  return out;
}

/** Why an egg can't be found now, in plain words, or '' if it can. */
export function whyNot(egg, now) {
  if (egg.paused) return 'This egg is paused.';
  if (egg.ends !== 0 && now >= egg.ends) return 'This egg\'s hunt has ended.';
  if (egg.maxFinds !== 0 && egg.finds >= egg.maxFinds) return 'Every find of this egg has been made.';
  if (egg.mode === MODES.shrinking && egg.floor === 0n && egg.step * BigInt(egg.finds) >= egg.amount) return 'This egg\'s rewards have run out (each find got less, down to nothing).';
  if (nextReward(egg, now) === 0n) return 'This egg is empty for now: it is waiting for a refill.';
  return '';
}

// ---------- reading ----------

/**
 * Checks the address runs an egg hunt build published here, put on the chain with its key locked out, and set up;
 * reads its settings and its upgrade rule (sealed for good, or upgradeable by an upgrade wallet after a 2-day notice).
 * Returns { ok: true, settings, codeSha256, upgrade, upgradeText, upgradeLevel } or { ok: false, reason }.
 */
export async function readBasket(reader, address) {
  await addressBytes(address);
  const code = await reader.contractCode(address);
  if (!code.exists) return { ok: false, reason: 'No egg basket at this address on this network.' };
  if (!TEMPLATE_CODE[code.codeSha256]) return { ok: false, codeSha256: code.codeSha256, reason: 'This contract is not an egg hunt build published by Koinos Tools.' };
  const s = code.switches;
  if (!s.authorizesCallContract || !s.authorizesTransactionApplication || !s.authorizesUploadContract) {
    return { ok: false, codeSha256: code.codeSha256, reason: 'This basket was not put on the chain the sealed way: its key could still change it. Don\'t trust it.' };
  }
  const settings = decodeSettings(await reader.readContract(address, ENTRY.get_settings));
  if (!settings.owner) return { ok: false, codeSha256: code.codeSha256, reason: 'This basket was never set up.' };
  const upgrade = await readUpgradeWith(reader, address);
  const [head, chainId] = await Promise.all([reader.headInfo(), reader.chainId()]);
  const said = describeUpgrade(upgrade, { now: head.time || Date.now(), codes: TEMPLATE_CODE, mainnet: isMainnetChainId(chainId) });
  if (said.level === 'danger') return { ok: false, codeSha256: code.codeSha256, settings, upgrade, reason: said.text };
  return { ok: true, codeSha256: code.codeSha256, settings, upgrade, upgradeText: said.text, upgradeLevel: said.level };
}

export async function readEgg(reader, basket, id) {
  return decodeEgg(await reader.readContract(basket, ENTRY.get_egg, uint64Field(1, BigInt(id))));
}

/** Every egg of a basket (50 per read). */
export async function readEggs(reader, basket, { max = 500 } = {}) {
  const out = [];
  let after = 0n;
  while (out.length < max) {
    const page = decodeEggList(await reader.readContract(basket, ENTRY.get_eggs, concatBytes(uint64Field(1, after), uint64Field(2, 50n))));
    if (!page.length) break;
    out.push(...page);
    after = page.at(-1).id;
    if (page.length < 50) break;
  }
  return out;
}

export async function readFind(reader, basket, id, finder) {
  const f = await addressBytes(finder);
  return decodeFind(await reader.readContract(basket, ENTRY.get_find, concatBytes(uint64Field(1, BigInt(id)), bytesField(2, f))));
}

export async function readTokenInfo(reader, basket, token) {
  const t = await addressBytes(token);
  return decodeTokenInfo(await reader.readContract(basket, ENTRY.get_token, bytesField(1, t)));
}

/**
 * A token's symbol and decimals (KCS-4), read with fixed code. An unknown symbol shows as '?'. Decimals are read
 * strictly (audit AB-134): an empty answer is 0 (protobuf leaves a 0 out), a failed read or a value above 18 throws,
 * so amounts are never shown 10^8 times too small.
 */
export async function readTokenMeta(reader, token) {
  let s = {};
  try { s = readFields(await reader.readContract(token, TOKEN_ENTRY.symbol)); } catch { s = {}; }
  let d;
  try {
    d = readFields(await reader.readContract(token, TOKEN_ENTRY.decimals));
  } catch {
    throw new Error('Could not read how many decimals this token has. Try again in a minute. Nothing was sent.');
  }
  const raw = d[1] === undefined ? 0n : big(d, 1);
  if (typeof d[1]?.[0] !== 'undefined' && typeof d[1][0] !== 'bigint') throw new Error('This token gave a strange decimals answer. Nothing was sent.');
  if (raw > 18n) throw new Error(`This token says it has ${raw} decimals (at most 18 make sense). Nothing was sent.`);
  return { symbol: plain(text(s, 1), 12) || '?', decimals: Number(raw) };
}

// ---------- where eggs hide (site/egg-hunt/eggs.json) ----------

/** The eggs a page should show: on a page, findable now. -> [{ id, page, title }] (plain text, for the site file). */
export function hiddenEggs(eggs, now) {
  return eggs
    .filter((e) => /^\/[A-Za-z0-9\-_./?=&]{0,79}$/.test(e.page) && !whyNot(e, now))
    .map((e) => ({ id: String(e.id), page: e.page.split('?')[0], title: plain(e.title, 40) }));
}

/** The site file: { basket, network, updated, eggs }. */
export async function siteEggsFile(reader, { basket = BASKETS.mainnet, network = 'mainnet', now } = {}) {
  if (!basket) return { basket: null, network, updated: null, eggs: [] };
  const b = await readBasket(reader, basket);
  if (!b.ok) throw new Error(b.reason);
  const time = now ?? Number((await reader.headInfo()).time || Date.now());
  return { basket, network, updated: new Date(time).toISOString(), eggs: hiddenEggs(await readEggs(reader, basket), time) };
}

// ---------- forms ----------

/** The magic word as the contract sees it: trimmed, lower case. '' = none. */
export const normalizeWord = (w) => String(w ?? '').trim().toLowerCase();

/** sha256 of the normalized word, as hex (what the contract stores). */
export async function wordHash(word) {
  const w = normalizeWord(word);
  if (!w) return '';
  const d = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(w));
  return hexOf(new Uint8Array(d));
}

function units(v, decimals, what, problems, { allowZero = false } = {}) {
  const s = String(v ?? '').trim();
  if (s === '' && allowZero) return 0n;
  const m = /^(\d{1,20})(?:\.(\d+))?$/.exec(s);
  if (!m || (m[2] && m[2].length > decimals)) {
    problems.push(`${what}: a number with at most ${decimals} digits after the dot.`);
    return 0n;
  }
  const n = BigInt(m[1] + (m[2] ?? '').padEnd(decimals, '0'));
  if (n > U64_MAX) { problems.push(`${what}: too large.`); return 0n; }
  if (n === 0n && !allowZero) problems.push(`${what}: more than 0.`);
  return n;
}

/**
 * The add or change egg form -> { args, problems } (args ready for egg_args, except code_hash, which send.js adds).
 * form: { token, title, clue, page, mode: 'fixed'|'shrinking'|'share', amount, step, floor, sharePercent, maxFinds,
 *   endsAt (ms or ''), paused, word (new magic word), keepWord (keep the old one) }; decimals: the token's decimals.
 */
export function readEggForm(form = {}, decimals = 8) {
  const problems = [];
  const title = String(form.title ?? '').trim();
  const clue = String(form.clue ?? '').trim();
  const page = String(form.page ?? '').trim();
  if (!/^[\x20-\x7e]{1,40}$/.test(title)) problems.push('Name: 1 to 40 plain letters, numbers, spaces or signs.');
  if (!/^[\x20-\x7e]{0,120}$/.test(clue)) problems.push('Clue: at most 120 plain letters, numbers, spaces or signs.');
  if (page && !/^\/[A-Za-z0-9\-_./?=&]{0,79}$/.test(page)) problems.push('Page: empty, or a site path like /mana-calculator/.');
  const mode = MODES[form.mode];
  if (mode === undefined) problems.push('Pick how the reward works.');
  let amount = 0n; let step = 0n; let floor = 0n; let ratePpm = 0;
  if (mode === MODES.fixed) amount = units(form.amount, decimals, 'Reward per find', problems);
  if (mode === MODES.shrinking) {
    amount = units(form.amount, decimals, 'First reward', problems);
    step = units(form.step, decimals, 'Less each find', problems);
    floor = units(form.floor, decimals, 'Lowest reward', problems, { allowZero: true });
    if (floor > amount) problems.push('Lowest reward: not more than the first reward.');
  }
  if (mode === MODES.share) {
    const p = String(form.sharePercent ?? '').trim();
    const m = /^(\d{1,2})(?:\.(\d{1,4}))?$/.exec(p);
    ratePpm = m ? Number(m[1]) * 10_000 + Number((m[2] ?? '').padEnd(4, '0')) : 0;
    if (!m || ratePpm < 1 || ratePpm > MAX_RATE_PPM) problems.push('Share: 0.0001% to 10% of what the egg holds.');
    floor = units(form.floor, decimals, 'Lowest reward', problems, { allowZero: true });
  }
  const mf = String(form.maxFinds ?? '').trim();
  const maxFinds = mf === '' ? 0 : Number(mf);
  if (!Number.isInteger(maxFinds) || maxFinds < 0 || maxFinds > MAX_FINDS) problems.push('Most finds: a whole number up to 1,000,000 (empty = no limit).');
  const ends = form.endsAt === '' || form.endsAt === undefined || form.endsAt === null ? 0 : Number(form.endsAt);
  if (!Number.isFinite(ends) || ends < 0) problems.push('End: a date, or empty for never.');
  const word = normalizeWord(form.word);
  if (word && !/^[\x20-\x7e]{1,64}$/.test(word)) problems.push('Magic word: 1 to 64 plain letters, numbers, spaces or signs.');
  return {
    args: {
      id: '0', token: String(form.token ?? '').trim(), title, clue, page, mode: mode ?? 0,
      amount: String(amount), step: String(step), floor: String(floor), rate_ppm: ratePpm,
      max_finds: maxFinds, ends: String(Math.floor(ends)), paused: Boolean(form.paused),
    },
    word,
    keepWord: Boolean(form.keepWord),
    problems,
  };
}

// ---------- plain words ----------

/** The reward rule of an egg in plain words. meta: { symbol, decimals }. */
export function describeRule(egg, meta = { symbol: '?', decimals: 8 }) {
  const u = (v) => `${formatUnits(v, meta.decimals)} ${meta.symbol}`;
  let rule;
  if (egg.mode === MODES.fixed) rule = `Every find gets ${u(egg.amount)}.`;
  else if (egg.mode === MODES.shrinking) rule = `The first find gets ${u(egg.amount)}, each next one ${u(egg.step)} less${egg.floor > 0n ? `, never below ${u(egg.floor)}` : ', down to nothing'}.`;
  else rule = `Each find gets ${(egg.ratePpm / 10_000).toString()}% of what the egg holds${egg.floor > 0n ? `, never below ${u(egg.floor)}` : ''}.`;
  const limits = [];
  limits.push(egg.maxFinds ? `${egg.finds} of ${egg.maxFinds} finds made` : `${egg.finds} find${egg.finds === 1 ? '' : 's'} so far`);
  if (egg.ends) limits.push(`ends ${new Date(egg.ends).toISOString().slice(0, 16).replace('T', ' ')} UTC`);
  if (egg.codeHash) limits.push('needs a magic word');
  return `${rule} Once per wallet. ${limits.join(', ')}.`;
}

/** What a finder will sign, in plain lines for the "Check before you sign" box. */
export function describeFind({ basket, egg, finder, reward, meta, word }) {
  return [
    `Wallet: ${finder} (it signs and pays the Mana)`,
    `Egg #${egg.id}: ${plain(egg.title, 40)} in basket ${basket}`,
    `You get: ${formatUnits(reward, meta.decimals)} ${meta.symbol} (or nothing at all: if someone finds it first and the reward drops, the find is refused)`,
    word ? `Magic word: "${plain(word, 64)}" (it becomes public on the chain once sent)` : 'No magic word.',
    'Nothing leaves your wallet but the Mana. Each wallet can find each egg once.',
  ];
}

/** What an owner action will do, in plain lines. kind: refill | fund | unfund | withdraw. amount: BigInt. */
export function describeMove({ kind, basket, owner, egg, token, amount, meta }) {
  const u = `${formatUnits(amount, meta.decimals)} ${meta.symbol}`;
  const lines = [`Wallet: ${owner} (the basket's owner; it signs and pays the Mana)`];
  if (kind === 'refill') lines.push(`Sends ${u} from your wallet to the basket ${basket}, and puts it in egg #${egg.id} (${plain(egg.title, 40)}), in one transaction.`);
  if (kind === 'fund') lines.push(`Puts ${u} of the basket's free tokens into egg #${egg.id} (${plain(egg.title, 40)}). Nothing leaves your wallet.`);
  if (kind === 'unfund') lines.push(`Takes ${u} out of egg #${egg.id} (${plain(egg.title, 40)}); it stays in the basket as free tokens until you withdraw it.`);
  if (kind === 'withdraw') lines.push(`Sends ${u} of the basket's free tokens (${token}) back to your wallet. Tokens in eggs stay where they are.`);
  if (egg) lines.push(`The egg holds ${formatUnits(egg.budget, meta.decimals)} ${meta.symbol} now.`);
  return lines;
}

/** What an egg save will do, in plain lines. egg: the egg now (null for a new one). */
export function describeEggSave({ basket, owner, egg, args, meta, word, keepWord }) {
  const rule = describeRule({
    mode: args.mode, amount: BigInt(args.amount), step: BigInt(args.step), floor: BigInt(args.floor), ratePpm: args.rate_ppm,
    maxFinds: args.max_finds, finds: egg?.finds ?? 0, ends: Number(args.ends), codeHash: word || (keepWord && egg?.codeHash) ? 'yes' : '',
  }, meta);
  return [
    `Wallet: ${owner} (the basket's owner; it signs and pays the Mana)`,
    egg ? `Changes egg #${egg.id} in basket ${basket}. Its token stays ${egg.token}.` : `Makes a new egg in basket ${basket} for the token ${args.token}. It starts empty: refill it next.`,
    `Name: ${plain(args.title, 40)}. ${args.clue ? `Clue: ${plain(args.clue, 120)}. ` : ''}${args.page ? `Hides on: ${args.page}` : 'Hides on no page (people find it on the egg hunt page)'}.`,
    `Reward: ${rule}`,
    args.paused ? 'Paused: nobody can find it until you unpause it.' : 'Open for finds.',
    word ? `New magic word: "${plain(word, 64)}" (only its fingerprint is stored; it becomes public once someone uses it).` : (keepWord && egg?.codeHash ? 'Keeps its magic word.' : 'No magic word.'),
  ];
}

export { ENTRY };
