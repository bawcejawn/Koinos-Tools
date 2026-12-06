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

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadMemory } from '../../chain-memory/src/memory.js';
import { namesIn, parseWasm } from './wasm.js';
import { TOKEN_BASICS, levelOf, powerNames, powersOf } from './powers.js';
import { loadLists, namesFromLists } from './names.js';
import { STANDARD, validateAudit } from './lookup.js';

export { STANDARD, validateAudit };

export const SITE_FILE = fileURLToPath(new URL('../../../site/known-contracts/code-audit.json', import.meta.url));
export const ABI_DIR = fileURLToPath(new URL('../data/mainnet/abis/', import.meta.url));
export const NOTES_FILE = fileURLToPath(new URL('../data/notes.json', import.meta.url));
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

function kindFromCode({ methods, tokens, switches }) {
  const has = (n) => methods.includes(n);
  if (tokens.length && tokens.every((t) => t.symbol === KOINDX_LP_SYMBOL)) return 'pair';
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
export async function auditFamily({ codeSha256, contracts, fetched, wasm, names, builds = [], note: given = null }) {
  let note = given;
  if (note?.byAddress && contracts.length > 1) {
    note = { ...note, name: `Same code as ${note.name} (${contracts.length} contracts)`.slice(0, 80) };
  }
  if (note) delete (note = { ...note }).byAddress;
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
    const kind = note?.kind ?? (tokens.length ? (tokens.every((t) => t.symbol === KOINDX_LP_SYMBOL) ? 'pair' : 'token') : 'contract');
    return {
      ...base,
      name: note?.name ?? likelyName(kind, contracts.length),
      kind,
      confidence: note ? 'known' : (kind === 'contract' ? 'unknown' : 'likely'),
      ...(note?.project ? { project: note.project } : {}),
      source: [...(note?.source ? [note.source] : []), ...source].slice(0, 6),
      codeRead: false,
      ...(note?.summary ? { summary: note.summary } : {}),
    };
  }
  const parsed = parseWasm(wasm);
  const { methods, uses } = await namesIn(parsed, names);
  const listed = abiMethods(fetched.abi);
  const switches0 = Boolean(fetched.authorizesCallContract || fetched.authorizesTransactionApplication);
  // A contract that approves calls for itself (authorize) compares the function numbers of the calls it
  // approves, so those are checks, not hidden functions. authorize itself is called by the chain and is
  // often left out of ABIs on purpose.
  const approves = switches0 || methods.includes('authorize');
  const notListed = listed ? methods.filter((m) => !listed.includes(m) && m !== 'authorize') : [];
  const hidden = approves ? [] : notListed;
  const checks = approves ? notListed : [];
  const unanswered = listed ? listed.filter((m) => !methods.includes(m)) : [];
  const switches = {
    authorizesCallContract: Boolean(fetched.authorizesCallContract),
    authorizesTransactionApplication: Boolean(fetched.authorizesTransactionApplication),
    authorizesUploadContract: Boolean(fetched.authorizesUploadContract),
  };
  const isToken = tokens.length > 0 || (methods.includes('transfer') && methods.includes('balance_of'));
  const kind = note?.kind ?? kindFromCode({ methods, tokens, members: contracts.length, switches });
  const { powers, guards } = powersOf({ methods, isToken, switches, upgraded, members: contracts.length, texts: parsed.texts, system: kind === 'system', kind });
  const confidence = note ? 'known' : (kind === 'contract' ? 'unknown' : 'likely');
  return {
    ...base,
    name: note?.name ?? likelyName(kind, contracts.length),
    kind,
    confidence,
    ...(note?.project ? { project: note.project } : {}),
    source: [...(note?.source ? [note.source] : []), ...source].slice(0, 6),
    codeRead: true,
    size: parsed.size,
    abi: listed ? `abis/${codeSha256}.json` : null,
    methods,
    uses,
    abiMethods: listed,
    hidden,
    ...(checks.length ? { checks } : {}),
    unanswered,
    switches,
    powers,
    guards,
    level: levelOf({ powers, hidden }),
    ...(note?.summary ? { summary: note.summary } : {}),
  };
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

export async function buildAudit({ memory = loadMemory(), code = new Map(), builds = [], notes = new Map(), date = new Date().toISOString().slice(0, 10) } = {}) {
  const families = new Map();
  for (const c of memory.index.contracts) families.set(c.codeSha256, [...(families.get(c.codeSha256) ?? []), c]);
  const names = new Map([...EXTRA_NAMES, ...powerNames()].map((n) => [n, []]));
  for (const { info } of code.values()) {
    for (const m of abiMethods(info.abi) ?? []) if (!names.has(m)) names.set(m, []);
    for (const [m, id] of abiEntryPoints(info.abi)) if (!names.get(m).includes(id)) names.get(m).push(id);
  }
  const list = [];
  for (const [codeSha256, contracts] of families) {
    const got = code.get(codeSha256);
    list.push(await auditFamily({ codeSha256, contracts, fetched: got?.info, wasm: got?.wasm, names, builds, note: notes.get(codeSha256) ?? null }));
  }
  list.sort((a, b) => b.members - a.members || a.codeSha256.localeCompare(b.codeSha256));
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
    if (!f.abi) continue;
    const abi = JSON.parse(code.get(f.codeSha256).info.abi);
    writeFileSync(join(abiDir, `${f.codeSha256}.json`), `${JSON.stringify(abi, null, 1)}\n`);
  }
  writeFileSync(out, `${JSON.stringify(audit, null, 1)}\n`);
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
  } else if (cmd === 'check') {
    const problems = validateAudit(JSON.parse(readFileSync(SITE_FILE, 'utf8')));
    console.log(problems.length ? problems.join('\n') : 'code-audit.json is valid.');
    process.exitCode = problems.length ? 1 : 0;
  } else {
    console.log('usage: npm run contract-audit -- build --code <folder> | check');
  }
}
