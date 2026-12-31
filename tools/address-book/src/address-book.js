// Address book and "is this address safe?": your own list of Koinos addresses with names you give
// them, kept only in your browser, plus a check of any address (or @name) before you send to it.
//
// The check, in plain words:
//  - is the address typed right (its checksum), and is it in your book (under what name);
//  - does it LOOK like one of your saved addresses, or a known app or token, without being it
//    (address poisoning: same first and last letters, different middle);
//  - is it a plain wallet or a contract, a known app, a verified or copied token, verified code, and
//    who may change its code (the wallet scanner's lookups);
//  - has it ever been used (an address nobody used is often a typo);
//  - the @names it has (Koinos Nicknames, mainnet);
//  - for a deal with a stranger (item 73): how old the wallet is and when it was last active (trust.js).
//
// READ ONLY. Nothing here signs or sends anything, and no key is ever used or asked for. Every node
// call goes through the read-only helpers of the other tools. No dependencies: Node 22+ and browser.
// The book holds only public addresses and the person's own labels: never a key.
//
// Everything read from the chain or a book file is data: pages show it with textContent only.

import {
  KNOWN_APPS, MAINNET_CHAIN_ID, buildKnowledge, checkFiles, lookUpContract, readActivity, contractStanding, NodeSaid, readSymbol,
} from '../../wallet-scanner/src/scanner.js';
import { checkToken, tierOf } from '../../token-list/src/token-list.js';
import { NICKNAMES_MAINNET, cleanName, lookupName, nameWarnings, namesOf } from '../../names/src/names.js';
import { addressBytes } from '../../upgrade-transparency/src/upgrades.js';
import { isMainnetChainId } from '../../kit/src/chain-id.js';
import { reportLine, sameCodeLine, sameCodeReport } from '../../report-scam/src/report-scam.js';
import { ageFindings, readAge } from '../../address-book/src/trust.js';
import { plainText } from '../../kit/src/text.js';

export { MAINNET_CHAIN_ID };

export const STANDARD = 'koinos-address-book/1';
export const STORAGE_KEY = 'koinos-tools.address-book.v1';

export const LIMITS = Object.freeze({
  entries: 500,
  label: 60,
  note: 200,
  fileBytes: 256 * 1024,
  watch: 20, // addresses on the watch list
});

const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const LEVELS = ['danger', 'warning', 'info', 'ok'];
const rank = (level) => LEVELS.indexOf(level);

// Labels and notes: plain text, one line, no control or invisible characters, trimmed and capped.
export function cleanText(text, max) {
  return plainText(text).slice(0, max); // AB-145: every control, bidi and invisible character
}

// ---- the book ----

export function emptyBook() {
  return { standard: STANDARD, entries: [] };
}

/**
 * Reads a book (from storage or a file) and keeps only what is valid. Never throws on bad entries:
 * they are skipped and counted. Returns { book, skipped, problem } (problem: the whole file is not a book).
 */
export async function readBook(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || data.standard !== STANDARD || !Array.isArray(data.entries)) {
    return { book: emptyBook(), skipped: 0, problem: 'This is not an address book file (koinos-address-book/1).' };
  }
  const book = emptyBook();
  let skipped = 0;
  for (const e of data.entries.slice(0, LIMITS.entries * 2)) {
    const entry = await cleanEntry(e);
    if (!entry || book.entries.some((x) => x.address === entry.address) || book.entries.length >= LIMITS.entries) {
      skipped += 1;
      continue;
    }
    book.entries.push(entry);
  }
  return { book, skipped, problem: null };
}

async function cleanEntry(e) {
  if (!e || typeof e !== 'object' || !ADDRESS.test(String(e.address ?? ''))) return null;
  try {
    await addressBytes(e.address);
  } catch {
    return null;
  }
  const label = cleanText(e.label, LIMITS.label);
  if (!label) return null;
  const out = { address: e.address, label };
  const note = cleanText(e.note, LIMITS.note);
  if (note) out.note = note;
  if (e.watch === true) out.watch = true;
  if (typeof e.added === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(e.added)) out.added = e.added;
  return out;
}

/** Adds or updates one entry. Returns a new book. Throws a plain message when it cannot. */
export async function saveEntry(book, { address, label, note = '', watch = false }, today = new Date().toISOString().slice(0, 10)) {
  const a = String(address ?? '').trim();
  try {
    await addressBytes(a);
  } catch {
    throw new Error('That is not a valid Koinos address (check for a typo).');
  }
  const l = cleanText(label, LIMITS.label);
  if (!l) throw new Error('Give the address a name, like "Mom" or "My savings".');
  const entries = book.entries.filter((e) => e.address !== a);
  const old = book.entries.find((e) => e.address === a);
  if (!old && entries.length >= LIMITS.entries) throw new Error(`The book is full (${LIMITS.entries} addresses).`);
  if (watch && !old?.watch && entries.filter((e) => e.watch).length >= LIMITS.watch) throw new Error(`At most ${LIMITS.watch} addresses on the watch list.`);
  const entry = { address: a, label: l };
  const n = cleanText(note, LIMITS.note);
  if (n) entry.note = n;
  if (watch) entry.watch = true;
  entry.added = old?.added ?? today;
  const next = old ? book.entries.map((e) => (e.address === a ? entry : e)) : [...book.entries, entry];
  return { standard: STANDARD, entries: next };
}

export function removeEntry(book, address) {
  return { standard: STANDARD, entries: book.entries.filter((e) => e.address !== address) };
}

/** Adds a file's entries to a book. Entries already in the book keep the book's name. */
export async function mergeBooks(book, fileText) {
  if (String(fileText ?? '').length > LIMITS.fileBytes) return { book, added: 0, skipped: 0, problem: 'That file is too big to be an address book.' };
  let data;
  try {
    data = JSON.parse(fileText);
  } catch {
    return { book, added: 0, skipped: 0, problem: 'That file is not an address book (it is not JSON).' };
  }
  const read = await readBook(data);
  if (read.problem) return { book, added: 0, skipped: 0, problem: read.problem };
  const entries = [...book.entries];
  let added = 0;
  let skipped = read.skipped;
  for (const e of read.book.entries) {
    if (entries.some((x) => x.address === e.address) || entries.length >= LIMITS.entries) {
      skipped += 1;
      continue;
    }
    entries.push(e);
    added += 1;
  }
  return { book: { standard: STANDARD, entries }, added, skipped, problem: null };
}

export function bookFile(book) {
  return `${JSON.stringify({ standard: STANDARD, saved: new Date().toISOString(), entries: book.entries }, null, 2)}\n`;
}

/** Where a saved book that could not be read in full is copied before anything new is written. */
export const BACKUP_KEY = `${STORAGE_KEY}.backup`;

// Keeps the original text before the page writes over it, in up to 3 slots. Older copies are
// never replaced; the same text is kept only once.
const BACKUP_SLOTS = [BACKUP_KEY, `${BACKUP_KEY}.2`, `${BACKUP_KEY}.3`];
function keepBackup(storage, text) {
  try {
    const kept = BACKUP_SLOTS.map((k) => storage.getItem(k));
    const free = kept.indexOf(null);
    if (!kept.includes(text) && free !== -1) storage.setItem(BACKUP_SLOTS[free], text);
  } catch {
    // The download link on the page still has the text.
  }
  return text;
}

/**
 * The book from storage (localStorage in a page; any { getItem, setItem } in tests). When the saved
 * book cannot be read in full, its original text is copied to BACKUP_KEY and returned as `backup`
 * so the page can offer it as a download before the next save writes over it.
 */
export async function loadBook(storage) {
  let text = null;
  try {
    text = storage?.getItem(STORAGE_KEY) ?? null;
  } catch {
    return { book: emptyBook(), problem: 'This browser does not let the page keep data (private mode?). The book will not be kept.' };
  }
  if (!text) return { book: emptyBook(), problem: null };
  const damaged = 'The saved book could not be read. A copy was kept: download it below, then load a saved file to get your addresses back.';
  try {
    const read = await readBook(JSON.parse(text));
    if (read.problem) return { book: emptyBook(), problem: damaged, backup: keepBackup(storage, text) };
    if (read.skipped) {
      const n = read.skipped;
      return {
        book: read.book,
        problem: `${n} saved address${n === 1 ? '' : 'es'} could not be read and ${n === 1 ? 'was' : 'were'} left out. A copy of the original was kept: download it below.`,
        backup: keepBackup(storage, text),
      };
    }
    return { book: read.book, problem: null };
  } catch {
    return { book: emptyBook(), problem: damaged, backup: keepBackup(storage, text) };
  }
}

export function storeBook(storage, book) {
  storage.setItem(STORAGE_KEY, JSON.stringify({ standard: STANDARD, entries: book.entries }));
}

// ---- look-alike addresses (address poisoning) ----

// Two different addresses that start and end the same way: people check only the ends. Look-alike
// addresses made to trick people match about 4 letters at each end ("1AbC…xYz9"); two random
// addresses do that about once in 10^12 times.
export function looksAlike(a, b) {
  if (!ADDRESS.test(a) || !ADDRESS.test(b) || a === b) return false;
  const start = (n) => a.slice(0, n) === b.slice(0, n);
  const end = (n) => a.slice(-n) === b.slice(-n);
  return (start(4) && end(3)) || (start(3) && end(4));
}

/** Saved or known addresses that `address` looks like without being: [{ address, name, mine }]. */
export function lookAlikes(address, { book = emptyBook(), knowledge = null } = {}) {
  const out = [];
  for (const e of book.entries) if (looksAlike(address, e.address)) out.push({ address: e.address, name: e.label, mine: true });
  for (const [a, name] of knowledge?.names ?? []) if (looksAlike(address, a)) out.push({ address: a, name, mine: false });
  for (const t of knowledge?.tokenList?.tokens ?? []) {
    if (tierOf(t) === 'verified' && looksAlike(address, t.address) && !out.some((x) => x.address === t.address)) out.push({ address: t.address, name: `${t.symbol} token`, mine: false });
  }
  return out;
}

// ---- the check ----

export function makeKnowledge({ chainId = MAINNET_CHAIN_ID, files = {}, notes = [] } = {}) {
  const checked = checkFiles(files);
  return buildKnowledge({ chainId, ...checked.files, apps: KNOWN_APPS, notes: [...notes, ...checked.notes] });
}

/**
 * What a person typed into "check an address": an address, or an @name (looked up on mainnet).
 * Returns { address, name?, nameWarnings? } or throws a plain message.
 */
export async function resolveInput(text, { url, chainId, fetchFn = globalThis.fetch, timeoutMs = 15_000 } = {}) {
  const raw = String(text ?? '').trim();
  if (ADDRESS.test(raw)) {
    try {
      await addressBytes(raw);
    } catch {
      throw new Error('This address has a typo: its last letters do not match the rest. Copy it again from the source.');
    }
    return { address: raw };
  }
  if (/^@?[a-zA-Z][a-zA-Z0-9.-]{1,40}$/.test(raw)) {
    if (!isMainnetChainId(chainId)) throw new Error('@names are looked up on Koinos mainnet only. Paste an address instead.');
    const found = await lookupName(url, raw, { contract: NICKNAMES_MAINNET, fetchImpl: fetchFn, timeoutMs });
    if (found.problem) throw new Error(`@${cleanName(raw)}: ${found.problem}`);
    if (!found.address) throw new Error(`Nobody has the name @${found.name}.`);
    return { address: found.address, name: found.name, nameWarnings: nameWarnings(found.name) };
  }
  throw new Error('Paste a Koinos address (it starts with 1) or an @name.');
}

/** { real } (the verified token whose name this contract copies, or null), or { failed: true } when the node did not answer. */
async function realNameCopied(url, address, k, opts) {
  if (!k.tokenList) return { real: null };
  try {
    const check = checkToken(k.tokenList, { address, symbol: await readSymbol(url, address, opts) });
    return { real: check.status === 'lookalike' ? check.real : null };
  } catch (error) {
    return error instanceof NodeSaid ? { real: null } : { failed: true }; // the node said no: not a token
  }
}

/**
 * Everything we can say about one address before you send to it.
 * Returns { address, label, findings: [{ level, text }], verdict: { level, text }, facts }.
 */
export async function checkAddress(address, { url, chainId = MAINNET_CHAIN_ID, book = emptyBook(), knowledge, name = null, nameWarnings: nw = [], fetchFn = globalThis.fetch, timeoutMs = 15_000, now = Date.now() } = {}) {
  await addressBytes(address);
  const opts = { fetchFn, timeoutMs };
  const k = knowledge ?? makeKnowledge({ chainId });
  const findings = [];
  const add = (level, text) => findings.push({ level, text });
  const facts = { address };
  const saved = book.entries.find((e) => e.address === address) ?? null;
  facts.label = saved?.label ?? null;

  if (name) {
    add('info', `@${name} points to this address. A name can be created by anyone: check the address itself.`);
    for (const w of nw) add('warning', w.text);
  }
  // AB-019: the book lives in this browser's storage, which other pages of this web address could change, so
  // being in it is a note, never an "ok" by itself.
  if (saved) add('info', `Saved in your address book on this browser as "${saved.label}". The book is only a note: it does not prove this is the right address.`);

  // A checked scam report (item 71, site/report-scam/reports.json).
  const report = k.reports?.get(address) ?? null;
  facts.report = report;
  facts.reportsMissing = Boolean(k.scamListMissing);
  if (k.scamListMissing) add('warning', 'The list of reported scams did not load, so a warning may be missing. Reload the page in a minute.');
  else if (k.listProblems?.length) add('warning', 'Some of our lists did not load, so a warning may be missing. Reload the page in a minute.');
  if (report) add('danger', `${reportLine(report)} Do not send anything here.`);

  for (const x of lookAlikes(address, { book, knowledge: k })) {
    add('danger', x.mine
      ? `It looks like "${x.name}" in your address book (${x.address}), but it is a DIFFERENT address. This is a common trick: a look-alike address is sent to you so it shows up in your history. Do not send here unless you are sure.`
      : `It looks like ${x.name} (${x.address}), but it is a DIFFERENT address. Do not send here unless you are sure.`);
  }

  // The token list: a real token, or a known copy.
  const listed = k.tokenList?.tokens.find((t) => t.address === address) ?? null;
  const copy = k.tokenList?.lookalikes?.find((t) => t.address === address) ?? null;
  facts.token = listed ? { symbol: listed.symbol, tier: tierOf(listed) } : null;
  if (copy) add('danger', `This is a known copy of a real token (${copy.symbol}): ${copy.reason ?? 'not the real one'}.`);
  else if (listed) add(tierOf(listed) === 'verified' ? 'ok' : 'info', `This is the ${listed.symbol} token contract (${tierOf(listed) === 'verified' ? 'verified' : `on the token list, ${tierOf(listed)}`}). Tokens are not wallets: sending tokens to a token's own address usually loses them.`);

  // Contract or plain wallet, who may change it.
  const c = await lookUpContract(url, address, k, opts);
  facts.contract = c;
  if (c.error) {
    add('warning', `Could not check whether this is a contract (${c.error}).`);
  } else if (c.isContract) {
    const what = c.name ?? c.verified?.name ?? null;
    const standing = contractStanding(c);
    const scam = report || standing === 'known' ? null : sameCodeReport(k.scamCodes, c.audit, address);
    if (scam) add('danger', `${sameCodeLine(scam)} Do not send anything here.`);
    if (!listed && !copy) {
      const { real, failed } = await realNameCopied(url, address, k, opts);
      if (failed) add('warning', 'Its name did not load, so we could not compare it with the real tokens. Check again in a minute.');
      if (real) add('danger', `This token's name reads like ${real.symbol}, but it is a different token. The real ${real.symbol} is at ${real.address}.`);
    }
    if (what && standing === 'known' && !listed) add('ok', `This is a contract: ${what}.`);
    else if (standing === 'copy' && !listed) add('warning', `This contract runs the same code as ${what}, but this address is on none of our lists: anyone can upload a copy. Only send to it if the app you trust told you to.`);
    else if (!listed) add('warning', 'This is a contract that is not on any list here. Only send to it if the app you trust told you to.');
    if (c.state?.system) add('info', 'It is a system contract (part of Koinos itself).');
    else if (c.rule?.level === 'one-key') add('info', 'Whoever holds its key can replace its code at any time, with no notice.');
    if (c.newSystemCode) add('info', 'Block producers voted in new code for it, and we have not read that code yet.');
    if (c.changedSinceVerified) add('warning', 'It runs different code now than the code that was verified.');
    if (c.changedSinceChecked) add('warning', 'It changed its code since it was last checked, with no notice we know of.');
  } else {
    add('info', 'This is a plain wallet (not a contract): whoever holds its key controls what is sent to it.');
  }

  // Has it ever been used?
  const a = await readActivity(url, address, { maxEntries: 20, pageSize: 20, ...opts });
  facts.activity = { scanned: a.scanned, complete: a.complete, available: a.available };
  if (!a.available) add('info', 'This node keeps no account history, so we cannot say whether this address was ever used.');
  else if (a.error) add('warning', `Could not read its history (${a.error}).`);
  else if (a.scanned === 0 && !c.isContract) add('warning', 'Nobody has ever used this address. If you expected an active wallet, it may be a typo: check every letter.');
  else if (a.scanned > 0) add('info', `It has been used (${a.complete ? a.scanned : `${a.scanned}+`} entries in its history).`);
  // How old it is and when it was last active (item 73), only when it has a history to read.
  if (a.available && !a.error && a.scanned > 0) {
    facts.age = await readAge(url, address, opts);
    if (facts.age.error) add('warning', `Could not read how old it is (${facts.age.error}).`);
    for (const x of ageFindings(facts.age, { isContract: Boolean(c.isContract), now })) add(x.level, x.text);
  } else if (a.available && !a.error) {
    facts.age = { entries: 0, first: null, last: null };
  }

  // Its @names (mainnet only).
  if (isMainnetChainId(chainId)) {
    try {
      const n = await namesOf(url, address, { contract: NICKNAMES_MAINNET, fetchImpl: fetchFn, timeoutMs, limit: 10 });
      facts.names = n;
      if (n.main || n.names.length) add('info', `Its @names: ${[n.main, ...n.names.filter((x) => x !== n.main)].filter(Boolean).slice(0, 5).map((x) => `@${x}`).join(', ')}.`);
    } catch {
      // names are extra; a failure here changes nothing else
    }
  }

  findings.sort((x, y) => rank(x.level) - rank(y.level));
  return { address, label: facts.label, findings, verdict: verdictOf(findings), facts };
}

export function verdictOf(findings) {
  const worst = findings.reduce((w, f) => (rank(f.level) < rank(w) ? f.level : w), 'ok');
  if (worst === 'danger') return { level: 'danger', text: 'Stop: read the red warning before you send anything here.' };
  if (worst === 'warning') return { level: 'warning', text: 'Check the amber note first.' };
  return { level: 'ok', text: 'Nothing worrying found. Still compare the whole address with where you got it.' };
}
