// New on Koinos (roadmap item 65). Browser-safe: no network, no Node modules.
//
// Chain memory knows every contract upload on Koinos mainnet, and the site job adds the newest blocks
// before each publish. This file turns the last 30 days of uploads into a plain list (site/new-on-koinos/new.json):
// what each new thing is (token, contract, pool share or upgrade), its name where we know it, who paid for it
// and how much else that wallet made, its grade when it is a token, and warning signs (a copied name, code
// nobody else runs, a brand-new maker). The page reads only that file.

import { auditFamilies, hasFingerprint } from '../../chain-memory/src/summary.js';
import { sameNameGroup } from '../../token-list/src/same-names.js';

export const NEW_STANDARD = 'koinos-new-on-chain/1';
export const DAYS = 30;
export const MAX_ITEMS = 500;
export const BLOCK_MS = 3000; // a Koinos block every 3 seconds or so: used only to estimate old upload times
export const KINDS = Object.freeze(['token', 'contract', 'pool', 'upgrade']);
export const FLAGS = Object.freeze({
  'copied-name': 'Another token already uses this name',
  'famous-name': 'Uses the name of a coin from another chain',
  'new-code': 'Code no other contract runs, and nobody has checked it',
  'new-maker': 'The wallet that made it never made anything before',
  'busy-maker': 'Its maker made 10 or more contracts',
});
// Plain facts, not warnings: known makers like Veive have many contracts too. The card's "has made N contracts" says it.
const FACTS = new Set(['busy-maker']);
/** The warning signs of an item: its flags without the plain facts. */
export const warningsOf = (x) => (x.flags ?? []).filter((f) => !FACTS.has(f));
const risky = (x) => warningsOf(x).length > 0 || x.grade === 'D' || x.grade === 'F';
const LP_SYMBOL = 'KOINDX-LP';
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const LETTERS = new Set(['A', 'B', 'C', 'D', 'F']);
const DAY = 86_400_000;

/** Text from the chain made safe to show and to put in an email: printable, no markup characters, short. */
export function plainText(value, max = 80) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f<>`[\]|*_#\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

const isTime = (t) => Number.isSafeInteger(t) && t > 1_640_000_000_000 && t < 4_102_444_800_000;

/**
 * When each upload happened. Uploads the refresh added carry their block's time; older ones are estimated
 * from the nearest upload with a real time (or the scan's own time), at one block every 3 seconds.
 * Returns (upload) => { time, about }.
 */
export function timeKeeper(index, uploads) {
  const exact = uploads.filter((u) => isTime(u.time)).sort((a, b) => a.height - b.height);
  const fallback = Date.parse(index.generatedAt ?? '');
  return (u) => {
    if (isTime(u.time)) return { time: u.time, about: false };
    let ref = null;
    for (const e of exact) {
      if (!ref || Math.abs(e.height - u.height) < Math.abs(ref.height - u.height)) ref = e;
    }
    if (ref) return { time: ref.time - (ref.height - u.height) * BLOCK_MS, about: true };
    if (isTime(fallback)) return { time: fallback - (index.scannedTo - u.height) * BLOCK_MS, about: true };
    return { time: null, about: true };
  };
}

function sameNameFlags(sameNames, address, symbol) {
  const group = sameNameGroup(sameNames?.names ?? [], symbol);
  if (!group) return [];
  const flags = [];
  if (group.tokens.some((a) => a !== address) && group.verified !== address) flags.push('copied-name');
  if (group.famous && group.verified !== address) flags.push('famous-name');
  return flags;
}

/**
 * The list. index/uploads: chain memory; labels: knownLabels(); audit: the contract audit file;
 * sameNames: site/token-list/same-names.json; grades: site/token-grades/grades.json. All but index and
 * uploads may be null (then that part is left out).
 */
export function buildNewList({ index, uploads, labels = new Map(), audit = null, sameNames = null, grades = null, days = DAYS, max = MAX_ITEMS }) {
  const when = timeKeeper(index, uploads);
  const byAddress = new Map(index.contracts.map((c) => [c.address, c]));
  const families = auditFamilies(audit);
  const sameCode = new Map();
  for (const c of index.contracts) if (hasFingerprint(c)) sameCode.set(c.codeSha256, (sameCode.get(c.codeSha256) ?? 0) + 1);
  const made = new Map(); // payer -> first uploads paid, oldest first: [height]
  for (const u of uploads) {
    const c = byAddress.get(u.contract);
    if (!u.payer || !c || c.firstUpload?.tx !== u.tx) continue;
    made.set(u.payer, [...(made.get(u.payer) ?? []), u.height]);
  }
  const graded = new Map((grades?.tokens ?? []).filter((t) => LETTERS.has(t.letter)).map((t) => [t.address, t.letter]));
  const asOf = when({ height: index.scannedTo }).time;
  const since = asOf - days * DAY;

  const items = [];
  for (const u of [...uploads].sort((a, b) => b.height - a.height || String(a.tx).localeCompare(String(b.tx)))) {
    const c = byAddress.get(u.contract);
    if (!c) continue;
    const t = when(u);
    if (t.time === null || t.time < since) break;
    const first = c.firstUpload?.tx === u.tx;
    const lp = c.token?.symbol === LP_SYMBOL;
    const kind = !first ? 'upgrade' : lp ? 'pool' : c.token ? 'token' : 'contract';
    const family = families.get(c.codeSha256) ?? null;
    const label = labels.get(c.address)?.name ?? null;
    const others = (sameCode.get(c.codeSha256) ?? 1) - 1;
    let title;
    if (label) title = label;
    else if (c.token && !lp) title = `${plainText(c.token.name, 40) || 'A token'} (${plainText(c.token.symbol, 16) || '?'})`;
    else if (lp) title = 'A KoinDX pool share';
    else if (family && family.confidence !== 'unknown') title = `${family.confidence === 'likely' ? 'Likely: ' : ''}${family.name}`;
    else if (!hasFingerprint(c)) title = 'Unnamed contract (code not read yet)';
    else title = others > 0 ? `Unnamed contract, same code as ${others} other${others === 1 ? '' : 's'}` : 'Unnamed contract: we don\'t know what it does yet';
    const flags = [];
    if (c.token && !lp) flags.push(...sameNameFlags(sameNames, c.address, c.token.symbol));
    if (first && hasFingerprint(c) && others === 0 && (!family || family.confidence === 'unknown') && !label) flags.push('new-code');
    const paid = u.payer ? (made.get(u.payer) ?? []) : [];
    if (first && u.payer && paid.length === 1) flags.push('new-maker');
    if (u.payer && paid.length >= 10) flags.push('busy-maker');
    items.push({
      kind,
      address: c.address,
      height: u.height,
      time: t.time,
      ...(t.about ? { about: true } : {}),
      title: plainText(title),
      ...(c.token && !lp ? { symbol: plainText(c.token.symbol, 16) } : {}),
      ...(graded.has(c.address) ? { grade: graded.get(c.address) } : {}),
      ...(u.payer ? { maker: u.payer, makerMade: paid.length } : {}),
      ...(kind === 'upgrade' ? { uploads: c.uploads } : {}),
      sameCode: others,
      ...(hasFingerprint(c) ? { code: c.codeSha256.replace(/^0x/, '').slice(0, 16) } : {}),
      flags,
    });
    if (items.length >= max) break;
  }
  return { standard: NEW_STANDARD, chainId: index.chainId, scannedTo: index.scannedTo, asOf, days, items };
}

/**
 * One card for many uploads of the same contract on the same day (the newest, `more` = how many more there were), and one
 * for the very same code uploaded again by the same wallet that day (`also` = the other addresses). Never by title: two
 * programs nobody knows share a title and nothing else, and each has its own warning. Older lists have no `code`: no folding.
 */
export function foldUpgrades(items) {
  const out = [];
  const seen = new Map();
  for (const x of items) {
    const key = `${x.address} ${new Date(x.time).toDateString()}`;
    const kept = x.kind === 'upgrade' ? seen.get(key) : null;
    const like = x.kind === 'contract' && x.maker && x.code ? `${x.maker} ${x.code} ${warningsOf(x)} ${new Date(x.time).toDateString()}` : null;
    const twin = like && seen.get(like);
    if (twin) {
      twin.also = [...(twin.also ?? []), x.address];
      continue;
    }
    if (kept) {
      kept.more = (kept.more ?? 0) + 1;
      continue;
    }
    const copy = { ...x };
    if (x.kind === 'upgrade') seen.set(key, copy);
    if (like) seen.set(like, copy);
    out.push(copy);
  }
  return out;
}

/** Problems with a new.json file (empty = fine). The page and the email recipe use only a file that passes. */
export function validateNewList(file) {
  if (file?.standard !== NEW_STANDARD) return [`not a ${NEW_STANDARD} file`];
  if (!Array.isArray(file.items) || file.items.length > MAX_ITEMS) return ['no items list'];
  if (!isTime(file.asOf)) return ['no time it was made'];
  const errors = [];
  for (const [i, x] of file.items.entries()) {
    const at = `items[${i}]`;
    if (!KINDS.includes(x.kind)) errors.push(`${at}: bad kind`);
    if (!ADDRESS.test(String(x.address))) errors.push(`${at}: bad address`);
    if (!isTime(x.time)) errors.push(`${at}: bad time`);
    if (typeof x.title !== 'string' || x.title !== plainText(x.title)) errors.push(`${at}: bad title`);
    if (x.symbol !== undefined && (typeof x.symbol !== 'string' || x.symbol !== plainText(x.symbol, 16))) errors.push(`${at}: bad symbol`);
    if (x.grade !== undefined && !LETTERS.has(x.grade)) errors.push(`${at}: bad grade`);
    if (x.maker !== undefined && (!ADDRESS.test(String(x.maker)) || !Number.isInteger(x.makerMade))) errors.push(`${at}: bad maker`);
    if (x.code !== undefined && !/^[0-9a-f]{16}$/.test(String(x.code))) errors.push(`${at}: bad code`);
    if (!Array.isArray(x.flags) || x.flags.some((f) => !FLAGS[f])) errors.push(`${at}: bad flags`);
    if (errors.length > 20) break;
  }
  return errors;
}

// ---- what the page does with the list (pure) ----

/** The items to show: kind ('all' | a kind), hours back from the list's time, only those with warning signs. */
export function pickItems(file, { kind = 'all', hours = 24 * 7, warnings = false } = {}) {
  const since = file.asOf - hours * 3_600_000;
  return file.items.filter((x) => x.time >= since && (kind === 'all' || x.kind === kind) && (!warnings || risky(x)));
}

/** How many of each kind: { token, contract, pool, upgrade, warnings }. */
export function countKinds(items) {
  const out = { token: 0, contract: 0, pool: 0, upgrade: 0, warnings: 0 };
  for (const x of items) {
    out[x.kind] += 1;
    if (risky(x)) out.warnings += 1;
  }
  return out;
}

/** The day heading for a time: "Today", "Yesterday" or a date, in the reader's time zone. */
export function dayLabel(time, now, { locale = 'en-US', timeZone } = {}) {
  const key = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone });
  if (key(time) === key(now)) return 'Today';
  if (key(time) === key(now - DAY)) return 'Yesterday';
  return new Date(time).toLocaleDateString(locale, { weekday: 'long', month: 'short', day: 'numeric', timeZone });
}

/** Items grouped by day, newest first: [{ day, items }]. */
export function byDay(items, now, options = {}) {
  const groups = [];
  for (const x of items) {
    const day = dayLabel(x.time, now, options);
    if (groups.at(-1)?.day !== day) groups.push({ day, items: [] });
    groups.at(-1).items.push(x);
  }
  return groups;
}
