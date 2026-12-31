// Contract audit from chain memory: turns the code of every code family (fetched by fetch-code.js in
// a GitHub Action) into one open file, site/known-contracts/code-audit.json (koinos-code-audit/1):
// for each code fingerprint, a plain name and kind, how sure that name is, where its public source
// is, every function the code answers (and any its own ABI hides), what it calls on other contracts,
// and its powers in plain words (mint, owner, pause, block, fees, take out, upgrade).
//
// Nothing here talks to a node. Node 22+, no dependencies.
//
//   npm run contract-audit -- build --code <folder from the Action's artifact>
//   npm run contract-audit -- check
//   npm run contract-audit -- add --wasm <built.wasm> --abi <abi.json>   (a contract newer than chain memory)

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadMemory } from '../../chain-memory/src/memory.js';
import { hasFingerprint } from '../../chain-memory/src/summary.js';
import { entryPointId, namesIn, parseWasm } from './wasm.js';
import { TOKEN_BASICS, WATCH_NAMES, levelOf, powerNames, powersOf } from './powers.js';
import { loadLists, namesFromLists } from './names.js';
import { STANDARD, sealedFile, validateAudit } from './lookup.js';

export { STANDARD, validateAudit };

export const SITE_FILE = fileURLToPath(new URL('../../../site/known-contracts/code-audit.json', import.meta.url));

// The audit and, next to it, the short list of sealed codes made from it: always written together.
function writeAudit(file, out = SITE_FILE) {
  writeFileSync(out, `${JSON.stringify(file, null, 1)}\n`);
  writeFileSync(join(dirname(out), 'sealed-codes.json'), `${JSON.stringify(sealedFile(file), null, 1)}\n`);
}
export const ABI_DIR = fileURLToPath(new URL('../data/mainnet/abis/', import.meta.url));
export const NOTES_FILE = fileURLToPath(new URL('../data/notes.json', import.meta.url));
// Families put on mainnet after the last whole-chain read, whose code we built ourselves from verified source
// (`add` below). They stay in the file until chain memory reaches them; then the chain's own record wins.
export const LATER_FILE = fileURLToPath(new URL('../data/later.json', import.meta.url));
export const BUILDS_FILE = fileURLToPath(new URL('../data/public-builds.json', import.meta.url));
export const KOINDX_LP_SYMBOL = 'KOINDX-LP';

// Names worth looking for in every code: every function any uploaded ABI or public build names,
// the power words, and the usual token and NFT functions.
export const EXTRA_NAMES = Object.freeze([
  ...TOKEN_BASICS, 'owner_of', 'get_approved', 'is_approved_for_all', 'set_approval_for_all', 'royalties', 'set_royalties',
  'get_tokens', 'authorize', 'swap', 'add_liquidity', 'remove_liquidity', 'get_reserves', 'initialize', 'stake', 'unstake',
  'claim', 'register', 'deposit', 'create_pair', 'get_pair', 'swap_exact_tokens_for_tokens', 'skim', 'sync',
]);

// The entry point numbers an ABI gives its functions: Map name -> number (when it gives one).
export function abiEntryPoints(abiText) {
  const out = new Map();
  try {
    const abi = JSON.parse(abiText);
    for (const [name, m] of Object.entries(abi?.methods ?? {})) {
      const v = m?.['entry-point'] ?? m?.entry_point ?? m?.entryPoint;
      const n = typeof v === 'string' ? Number.parseInt(v, v.startsWith('0x') ? 16 : 10) : v;
      if (Number.isInteger(n) && n >= 0 && n <= 0xffffffff && /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name)) out.set(name, n);
    }
  } catch { /* not JSON: no numbers */ }
  return out;
}

export function abiMethods(abiText) {
  if (typeof abiText !== 'string' || !abiText) return null;
  try {
    const abi = JSON.parse(abiText);
    const methods = abi?.methods && typeof abi.methods === 'object' ? Object.keys(abi.methods) : null;
    return methods ? methods.filter((m) => /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(m)).sort() : null;
  } catch {
    return null;
  }
}

// The two codes every KoinDX pool share runs (664 pairs, all made by the KoinDX periphery). A token that
// only calls itself KOINDX-LP is not a pair: the symbol alone proves nothing.
export const KOINDX_PAIR_CODES = Object.freeze([
  'a3ca71ad5ca801080265aeec7842a1d51c1d220e6461c72a98344f49b8e5a532',
  '09c684b19b06752e430fa7ee6ac06bd3ee4932dc608cb0d608ba4245e6a554e8',
]);

function kindFromCode({ methods, tokens, codeSha256, switches }) {
  const has = (n) => methods.includes(n);
  if (KOINDX_PAIR_CODES.includes(codeSha256) && tokens.length && tokens.every((t) => t.symbol === KOINDX_LP_SYMBOL)) return 'pair';
  if (has('owner_of') || has('get_approved')) return 'nft';
  if (has('stake') && has('unstake')) return has('authorize') ? 'pool' : 'staking';
  if (tokens.length || (has('transfer') && has('balance_of') && has('decimals'))) return 'token';
  if (switches.authorizesCallContract || switches.authorizesTransactionApplication || has('authorize')) return 'smart-wallet';
  if (has('swap') || has('add_liquidity')) return 'dex';
  return 'contract';
}

function likelyName(kind, members) {
  const many = members > 1 ? ` (same code as ${members - 1} other contract${members > 2 ? 's' : ''})` : '';
  return {
    pair: 'KoinDX pool share (LP) token',
    'smart-wallet': 'Smart wallet',
    nft: 'NFT collection',
    token: 'Token',
    dex: 'Swap pool',
    staking: 'Staking contract',
    pool: 'KOIN staking pool',
    contract: 'Unnamed contract',
  }[kind] + many;
}

// One family record. `notes` (hand-written, checked) win over what the code suggests.
export async function auditFamily({ codeSha256, contracts, fetched, wasm, names: given0, builds = [], note: given = null, knownIds = null }) {
  const names = given0 instanceof Map ? given0 : new Map([...(given0 ?? [])].map((n) => [n, []]));
  let note = given;
  if (note?.byAddress && contracts.length > 1) {
    note = { ...note, name: `Same code as ${note.name} (${contracts.length} contracts)`.slice(0, 80) };
  }
  if (note) note = { ...note };
  const tokens = contracts.filter((c) => c.token).map((c) => ({ address: c.address, symbol: c.token.symbol }));
  const upgraded = contracts.filter((c) => c.uploads > 1).length;
  const base = {
    codeSha256,
    members: contracts.length,
    addresses: contracts.map((c) => c.address),
    tokens: tokens.length,
    symbols: [...new Set(tokens.map((t) => t.symbol))].slice(0, 12),
    upgraded,
  };
  const source = builds.filter((b) => b.codeSha256 === codeSha256).map(({ source, where, version, file, url }) => ({ source, where, version, file, url }));
  if (!wasm || !fetched) {
    const kind = note?.kind ?? (KOINDX_PAIR_CODES.includes(codeSha256) ? 'pair' : tokens.length ? 'token' : 'contract');
    return {
      ...base,
      name: note?.name ?? likelyName(kind, contracts.length),
      kind,
      confidence: note ? (note.confidence ?? 'known') : (kind === 'contract' ? 'unknown' : 'likely'),
      namedBy: note?.byAddress ? 'address' : 'code',
      ...(note?.project ? { project: note.project } : {}),
      source: [...(note?.source ? [note.source] : []), ...source].slice(0, 6),
      codeRead: false,
      ...(note?.summary ? { summary: note.summary } : {}),
    };
  }
  let parsed;
  try {
    parsed = parseWasm(wasm);
  } catch (e) {
    return { ...base, name: note?.name ?? likelyName('contract', contracts.length), kind: note?.kind ?? 'contract', confidence: note ? (note.confidence ?? 'known') : 'unknown', namedBy: note?.byAddress ? 'address' : 'code', source: [...(note?.source ? [note.source] : []), ...source].slice(0, 6), codeRead: false, ...(note?.summary ? { summary: note.summary } : {}) };
  }
  // Only this family's own ABI may give extra entry point numbers: one uploader's ABI never changes
  // what other codes are said to answer.
  const own = new Map(names);
  const ownIds = abiEntryPoints(fetched.abi);
  for (const [m, id] of ownIds) own.set(m, [id]);
  const { methods, uses } = await namesIn(parsed, own);
  const known = new Set(knownIds ?? await idsOf(names));
  for (const id of ownIds.values()) known.add(id);
  // Compared numbers that look like function numbers (not small values) but match no name we know.
  const unnamed = [...parsed.compared].filter((v) => v >= 0x1000000 && v <= 0xff000000 && !known.has(v)).length;
  const listed = abiMethods(fetched.abi);
  // A contract with the authorize switches approves calls for itself and compares the function numbers of
  // the calls it approves: those are checks, not functions. authorize itself is called by the chain and
  // is often left out of ABIs on purpose. Watch-power names stay hidden findings either way.
  const approves = Boolean(fetched.authorizesCallContract || fetched.authorizesTransactionApplication);
  const notListed = listed ? methods.filter((m) => !listed.includes(m) && m !== 'authorize') : [];
  const checks = approves ? notListed.filter((m) => !WATCH_NAMES.includes(m)) : [];
  const hidden = notListed.filter((m) => !checks.includes(m));
  const unanswered = listed ? listed.filter((m) => !methods.includes(m)) : [];
  const answered = methods.filter((m) => !checks.includes(m));
  // Powers from what the code answers plus what its own ABI lists (the reader can miss some layouts).
  const forPowers = [...new Set([...answered, ...(listed ?? [])])];
  const switches = {
    authorizesCallContract: Boolean(fetched.authorizesCallContract),
    authorizesTransactionApplication: Boolean(fetched.authorizesTransactionApplication),
    authorizesUploadContract: Boolean(fetched.authorizesUploadContract),
  };
  const isToken = tokens.length > 0 || (forPowers.includes('transfer') && forPowers.includes('balance_of'));
  const kind = note?.kind ?? kindFromCode({ methods: forPowers, tokens, codeSha256, switches });
  const facts = note?.facts ?? {};
  const { powers, guards } = powersOf({ methods: forPowers, isToken, switches, upgraded, members: contracts.length, texts: parsed.texts, system: kind === 'system', kind, facts, answered });
  const confidence = note ? (note.confidence ?? 'known') : (kind === 'contract' ? 'unknown' : 'likely');
  const readable = answered.length > 0;
  return {
    ...base,
    name: note?.name ?? likelyName(kind, contracts.length),
    kind,
    confidence,
    namedBy: note?.byAddress ? 'address' : 'code',
    ...(note?.project ? { project: note.project } : {}),
    source: [...(note?.source ? [note.source] : []), ...source].slice(0, 6),
    codeRead: true,
    size: parsed.size,
    abi: listed ? `abis/${codeSha256}.json` : null,
    methods: answered,
    uses,
    abiMethods: listed,
    hidden,
    ...(checks.length ? { checks } : {}),
    unanswered,
    unnamed,
    switches,
    powers,
    guards,
    level: levelOf({ powers, hidden, unnamed: approves ? 0 : unnamed, readable }),
    ...(note?.summary ? { summary: note.summary } : {}),
    ...(note?.facts ? { facts: note.facts } : {}),
  };
}

/**
 * Powers and level again from what a family entry already holds (no wasm needed): used when the rules in
 * powers.js or the hand-checked facts in notes.json change between whole-chain reads. Keeps guards.
 */
export function repowerFamily(f, note = null) {
  if (!f.codeRead) return f;
  const facts = note?.facts ?? f.facts ?? {};
  const answered = f.methods ?? [];
  const forPowers = [...new Set([...answered, ...(f.abiMethods ?? [])])];
  const isToken = f.tokens > 0 || (forPowers.includes('transfer') && forPowers.includes('balance_of'));
  const approves = Boolean(f.switches?.authorizesCallContract || f.switches?.authorizesTransactionApplication);
  const { powers } = powersOf({ methods: forPowers, isToken, switches: f.switches ?? {}, upgraded: f.upgraded, members: f.members, system: f.kind === 'system', kind: f.kind, facts, answered });
  const out = { ...f, powers, level: levelOf({ powers, hidden: f.hidden ?? [], unnamed: approves ? 0 : (f.unnamed ?? 0), readable: answered.length > 0 }) };
  if (note?.summary) out.summary = note.summary;
  if (note?.name && !note.byAddress) out.name = note.name;
  if (note?.facts) out.facts = note.facts;
  return out;
}

async function idsOf(names) {
  const ids = [];
  for (const n of names.keys()) ids.push(await entryPointId(n));
  return ids;
}

export function readCodeDir(dir) {
  const out = new Map();
  if (!dir || !existsSync(dir)) return out;
  for (const f of readdirSync(dir)) {
    const m = /^([0-9a-f]{64})\.json$/.exec(f);
    if (!m) continue;
    const info = JSON.parse(readFileSync(join(dir, f), 'utf8'));
    if (info.codeSha256 !== m[1]) throw new Error(`${f}: fingerprint does not match its name`);
    const wasmFile = join(dir, `${m[1]}.wasm`);
    out.set(m[1], { info, wasm: existsSync(wasmFile) ? readFileSync(wasmFile) : null });
  }
  return out;
}

export function loadNotes(file = NOTES_FILE) {
  const notes = JSON.parse(readFileSync(file, 'utf8'));
  return new Map(Object.entries(notes.families ?? {}));
}

export function loadLater(file = LATER_FILE) {
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).families : [];
}

/**
 * The later families chain memory does not hold yet: neither their code nor any of their addresses. An upgrade
 * (a contract memory knows with its old code) carries seenAt, the block it was read at: it stays until memory
 * has read past that block.
 */
export function stillLater(later, index) {
  const shas = new Set(index.contracts.map((c) => c.codeSha256));
  const addresses = new Set(index.contracts.map((c) => c.address));
  return later.filter((f) => !shas.has(f.codeSha256) && (f.seenAt > index.scannedTo || !f.addresses.some((a) => addresses.has(a))));
}

/** The families with the later ones added; an upgraded address leaves the family of its old code. */
export function withLater(families, later) {
  const shas = new Set(later.map((f) => f.codeSha256));
  const moved = new Set(later.flatMap((f) => f.addresses));
  const kept = families.filter((f) => !shas.has(f.codeSha256)).map((f) => {
    const addresses = f.addresses.filter((a) => !moved.has(a));
    return addresses.length === f.addresses.length ? f : { ...f, addresses, members: addresses.length };
  }).filter((f) => f.members > 0); // no contract runs that code any more
  return [...kept, ...later].sort((a, b) => b.members - a.members || a.codeSha256.localeCompare(b.codeSha256));
}

/**
 * One later family from a wasm we built: its fingerprint must be a source verification record's, and that
 * record's mainnet address must be on the watch list with the same fingerprint (that is where the upload
 * switches come from, read from the chain by a person). seenAt (the block that read was made at) is needed for
 * an upgrade: a contract chain memory (`memory`, its index) already holds with older code.
 */
export async function laterFamily({ wasm, abi, sourceIndex, watchlist, tokenList, note, seenAt = null, memory = null }) {
  const codeSha256 = createHash('sha256').update(wasm).digest('hex');
  const record = sourceIndex.records.find((r) => r.codeSha256 === codeSha256);
  const addresses = (record?.deployments ?? []).filter((d) => d.network === 'mainnet').map((d) => d.address);
  if (!addresses.length) throw new Error(`${codeSha256} has no source verification record with a mainnet address`);
  const watched = addresses.map((a) => watchlist.contracts.find((c) => c.address === a));
  if (watched.some((w) => w?.known?.codeSha256 !== codeSha256)) throw new Error('its address is not on the watch list with this fingerprint');
  const before = new Map((memory?.contracts ?? []).filter((c) => addresses.includes(c.address)).map((c) => [c.address, c]));
  if (before.size && !(Number.isInteger(seenAt) && seenAt > memory.scannedTo)) throw new Error('chain memory has this contract with older code: give --at <block> it was read at');
  const { flags } = watched[0].known;
  const contracts = addresses.map((address) => {
    const t = tokenList.tokens.find((x) => x.address === address);
    return { address, uploads: (before.get(address)?.uploads ?? 0) + 1, codeSha256, ...(t ? { token: { symbol: t.symbol } } : {}) };
  });
  const names = new Map([...EXTRA_NAMES, ...powerNames(), ...(abiMethods(abi) ?? [])].map((n) => [n, []]));
  const fetched = { abi, authorizesCallContract: flags.call, authorizesTransactionApplication: flags.transaction, authorizesUploadContract: flags.upload };
  const family = await auditFamily({ codeSha256, contracts, fetched, wasm, names, note });
  return before.size ? { ...family, seenAt } : family;
}

export async function buildAudit({ later = loadLater(), memory = loadMemory(), code = new Map(), builds = [], notes = new Map(), date = new Date().toISOString().slice(0, 10) } = {}) {
  const families = new Map();
  // a contract whose fingerprint a refresh could not read is in no family until it is read
  for (const c of memory.index.contracts.filter(hasFingerprint)) families.set(c.codeSha256, [...(families.get(c.codeSha256) ?? []), c]);
  const names = new Map([...EXTRA_NAMES, ...powerNames()].map((n) => [n, []]));
  for (const { info } of code.values()) for (const m of abiMethods(info.abi) ?? []) if (!names.has(m)) names.set(m, []);
  const knownIds = await idsOf(names);
  let list = [];
  for (const [codeSha256, contracts] of families) {
    const got = code.get(codeSha256);
    list.push(await auditFamily({ codeSha256, contracts, fetched: got?.info, wasm: got?.wasm, names, builds, note: notes.get(codeSha256) ?? null, knownIds }));
  }
  list = withLater(list, stillLater(later, memory.index).map((f) => repowerFamily(f, notes.get(f.codeSha256) ?? null)));
  return {
    standard: STANDARD,
    network: 'mainnet',
    chainId: memory.index.chainId,
    scannedTo: memory.index.scannedTo,
    updated: date,
    about: 'One entry per code fingerprint on Koinos mainnet: what the code is, where its source is, every function it answers and its powers in plain words. Made by tools/contract-audit from chain memory. Names marked "likely" come from the functions in the code, not from the project.',
    families: list,
  };
}

function writeOutputs(audit, code, out = SITE_FILE, abiDir = ABI_DIR) {
  mkdirSync(abiDir, { recursive: true });
  for (const f of audit.families) {
    if (!f.abi || !code.has(f.codeSha256)) continue; // a later family's ABI is already saved by `add`
    const abi = JSON.parse(code.get(f.codeSha256).info.abi);
    writeFileSync(join(abiDir, `${f.codeSha256}.json`), `${JSON.stringify(abi, null, 1)}\n`);
  }
  writeAudit(audit, out);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [cmd] = process.argv.slice(2);
  const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
  if (cmd === 'build') {
    const code = readCodeDir(arg('--code'));
    const builds = existsSync(BUILDS_FILE) ? JSON.parse(readFileSync(BUILDS_FILE, 'utf8')) : [];
    const memory = loadMemory();
    const notes = namesFromLists({ index: memory.index, lists: loadLists(), notes: loadNotes(), builds });
    const audit = await buildAudit({ memory, code, builds, notes });
    const problems = validateAudit(audit);
    if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
    writeOutputs(audit, code);
    const read = audit.families.filter((f) => f.codeRead).length;
    console.log(`${audit.families.length} code families written, code read for ${read}.`);
  } else if (cmd === 'add') {
    const lists = loadLists();
    const wasm = readFileSync(arg('--wasm'));
    const abi = readFileSync(arg('--abi'), 'utf8');
    const f = await laterFamily({ wasm, abi, ...lists, note: loadNotes().get(createHash('sha256').update(wasm).digest('hex')) ?? null, seenAt: Number(arg('--at')) || null, memory: loadMemory().index });
    const file = JSON.parse(readFileSync(SITE_FILE, 'utf8'));
    file.families = withLater(file.families, [f]);
    const problems = validateAudit(file);
    if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
    writeFileSync(join(ABI_DIR, `${f.codeSha256}.json`), `${JSON.stringify(JSON.parse(abi), null, 1)}\n`);
    writeFileSync(LATER_FILE, `${JSON.stringify({ about: 'Code families put on mainnet after the last whole-chain read, from code we built from verified source (npm run contract-audit -- add).', families: withLater(loadLater(), [f]) }, null, 1)}\n`);
    writeAudit(file);
    console.log(`${f.name}: added.`);
  } else if (cmd === 'repower') {
    // New power rules or hand-checked facts, without reading every code again (no network).
    const memory = loadMemory();
    const notes = namesFromLists({ index: memory.index, lists: loadLists(), notes: loadNotes(), builds: [] });
    const file = JSON.parse(readFileSync(SITE_FILE, 'utf8'));
    file.families = file.families.map((f) => repowerFamily(f, notes.get(f.codeSha256) ?? null));
    const problems = validateAudit(file);
    if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
    writeAudit(file);
    console.log(`${file.families.length} code families: powers written again.`);
  } else if (cmd === 'check') {
    const problems = validateAudit(JSON.parse(readFileSync(SITE_FILE, 'utf8')));
    console.log(problems.length ? problems.join('\n') : 'code-audit.json is valid.');
    process.exitCode = problems.length ? 1 : 0;
  } else {
    console.log('usage: npm run contract-audit -- build --code <folder> | add --wasm <file> --abi <file> [--at <block>] | repower | check');
  }
}
