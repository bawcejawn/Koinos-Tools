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

export const STANDARD = 'koinos-code-audit/1';
export const SITE_FILE = fileURLToPath(new URL('../../../site/known-contracts/code-audit.json', import.meta.url));
export const ABI_DIR = fileURLToPath(new URL('../data/mainnet/abis/', import.meta.url));
export const NOTES_FILE = fileURLToPath(new URL('../data/notes.json', import.meta.url));
export const BUILDS_FILE = fileURLToPath(new URL('../data/public-builds.json', import.meta.url));
export const KINDS = Object.freeze(['system', 'token', 'pair', 'nft', 'name-service', 'dex', 'pool', 'staking', 'smart-wallet', 'wallet-module', 'mana', 'game', 'contract']);
export const CONFIDENCE = Object.freeze(['known', 'likely', 'unknown']);
export const KOINDX_LP_SYMBOL = 'KOINDX-LP';
const SHA = /^[0-9a-f]{64}$/;

// Names worth looking for in every code: every function any uploaded ABI or public build names,
// the power words, and the usual token and NFT functions.
export const EXTRA_NAMES = Object.freeze([
  ...TOKEN_BASICS, 'owner_of', 'get_approved', 'is_approved_for_all', 'set_approval_for_all', 'royalties', 'set_royalties',
  'get_tokens', 'authorize', 'swap', 'add_liquidity', 'remove_liquidity', 'get_reserves', 'initialize', 'stake', 'unstake',
  'claim', 'register', 'deposit', 'create_pair', 'get_pair', 'swap_exact_tokens_for_tokens', 'skim', 'sync',
]);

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

function kindFromCode({ methods, tokens, members, switches }) {
  const has = (n) => methods.includes(n);
  if (tokens.length && tokens.every((t) => t.symbol === KOINDX_LP_SYMBOL)) return 'pair';
  if (switches.authorizesCallContract || switches.authorizesTransactionApplication || (has('authorize') && !has('transfer'))) return 'smart-wallet';
  if (has('owner_of') || has('get_approved')) return 'nft';
  if (tokens.length || (has('transfer') && has('balance_of'))) return 'token';
  if (has('swap') || has('add_liquidity')) return 'dex';
  if (has('stake') || has('unstake')) return 'staking';
  return members ? 'contract' : 'contract';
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
    contract: 'Unnamed contract',
  }[kind] + many;
}

// One family record. `notes` (hand-written, checked) win over what the code suggests.
export async function auditFamily({ codeSha256, contracts, fetched, wasm, names, builds = [], note = null }) {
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
  const hidden = listed ? methods.filter((m) => !listed.includes(m)) : [];
  const unanswered = listed ? listed.filter((m) => !methods.includes(m)) : [];
  const switches = {
    authorizesCallContract: Boolean(fetched.authorizesCallContract),
    authorizesTransactionApplication: Boolean(fetched.authorizesTransactionApplication),
    authorizesUploadContract: Boolean(fetched.authorizesUploadContract),
  };
  const isToken = tokens.length > 0 || (methods.includes('transfer') && methods.includes('balance_of'));
  const { powers, guards } = powersOf({ methods, isToken, switches, upgraded, members: contracts.length, texts: parsed.texts });
  const kind = note?.kind ?? kindFromCode({ methods, tokens, members: contracts.length, switches });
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
  const names = new Set([...EXTRA_NAMES, ...powerNames()]);
  for (const { info } of code.values()) for (const m of abiMethods(info.abi) ?? []) names.add(m);
  for (const b of builds) for (const m of b.methods ?? []) names.add(m);
  const list = [];
  for (const [codeSha256, contracts] of families) {
    const got = code.get(codeSha256);
    list.push(await auditFamily({ codeSha256, contracts, fetched: got?.info, wasm: got?.wasm, names: [...names], builds, note: notes.get(codeSha256) ?? null }));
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

// Checks a code-audit file (also used by tests and by pages before they trust it).
export function validateAudit(file) {
  const problems = [];
  if (file?.standard !== STANDARD) problems.push('wrong standard');
  if (!Array.isArray(file?.families)) return [...problems, 'no families'];
  const seen = new Set(); const addresses = new Set();
  for (const f of file.families) {
    const id = String(f?.codeSha256 ?? '').slice(0, 12);
    if (!SHA.test(String(f?.codeSha256))) problems.push(`${id}: bad fingerprint`);
    if (seen.has(f.codeSha256)) problems.push(`${id}: listed twice`);
    seen.add(f.codeSha256);
    if (!KINDS.includes(f.kind)) problems.push(`${id}: unknown kind ${f.kind}`);
    if (!CONFIDENCE.includes(f.confidence)) problems.push(`${id}: unknown confidence`);
    if (typeof f.name !== 'string' || !f.name || f.name.length > 80) problems.push(`${id}: bad name`);
    if (!Array.isArray(f.addresses) || f.addresses.length !== f.members) problems.push(`${id}: members and addresses differ`);
    for (const a of f.addresses ?? []) {
      if (addresses.has(a)) problems.push(`${a} is in two families`);
      addresses.add(a);
    }
    for (const s of f.source ?? []) if (!/^https:\/\//.test(String(s?.url))) problems.push(`${id}: source link is not https`);
    if (f.codeRead && !['watch', 'note'].includes(f.level)) problems.push(`${id}: bad level`);
  }
  return problems;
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
    const audit = await buildAudit({ code, builds, notes: loadNotes() });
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
