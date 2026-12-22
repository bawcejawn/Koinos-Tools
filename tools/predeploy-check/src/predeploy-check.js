// Pre-deploy checklist (item 76): checks a Koinos contract BEFORE it is uploaded, for the traps this repo
// found the hard way. Runs in Node.js 22+ and in the browser.
//
//  - checkSource(files): reads AssemblyScript source text (the Koinos AssemblyScript SDK) and lists findings.
//    These are HINTS from patterns in the text, never an audit: each finding says what to look at, how to fix
//    it, and the file in this repo where we learned it.
//  - readWasm(bytes): checks the built .wasm file (header, what it imports and exports) and its size.
//  - uploadCost(size, prices): about how much Mana (in KOIN) the upload takes.
//  - readAccount(reader, address): the uploading account's Mana and the chain's prices now, READ ONLY,
//    through the starter kit's client (tools/kit/src/chain-read.js), which refuses anything that writes.
//
// Nothing here runs the contract, compiles it or sends anything anywhere.

import { addressBytes, ChainError } from '../../kit/src/chain-read.js';

export const OLD_KOIN = '15DJN4a8SgrbGhhGksSBASiSYjGnMU8dGL';
export const LIVE_KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
export const LIVE_VHP = '12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq';
export const MAX_SOURCE = 2_000_000; // characters, all files together
export const MAX_WASM = 4 * 1024 * 1024; // bytes we agree to read
// Mainnet prices on 2026-12-07 (rc per byte), used until the page reads today's: the 64,350-byte BUN token
// took 47.28 KOIN of Mana with these.
export const REFERENCE_PRICES = Object.freeze({ disk: 61374n, network: 9287n, date: '2026-12-07' });
const SAFETY = 104n; // percent: the upload transaction itself, and a small cushion

export const LEVELS = ['danger', 'warn', 'info', 'good'];
const REPO = 'https://github.com/bawcejawn/Koinos-Tools/blob/main/';

// Every rule: what it looks for, and the plain words shown. `learned` is a file in this repo that shows or
// tests the lesson, or null (the unit test checks each file exists).
export const RULES = Object.freeze({
  'old-koin': {
    level: 'danger',
    title: 'Uses the OLD KOIN address',
    says: `${OLD_KOIN} is the old genesis KOIN. It still answers with the name KOIN, but it is not the live coin.`,
    fix: `Use the live KOIN, ${LIVE_KOIN} (or read it with System.getContractAddress("koin")).`,
    learned: 'site/token-list/mainnet.json',
  },
  'authorize-always-yes': {
    level: 'danger',
    title: 'authorize() says yes to everything',
    says: 'This function decides who may act for the contract and replace its code. Answering true always lets ANYONE do that.',
    fix: 'Answer true only for a signature you check (System.checkAuthority / checkAccountAuthority), or false always to seal it.',
    learned: 'tools/book-rewards/contract/assembly/RewardToken.ts',
  },
  'authorize-switches': {
    level: 'warn',
    title: 'Has authorize(): upload with the "authorizes" switches on',
    says: 'The chain only asks authorize() if the upload turns on authorizes_call_contract, authorizes_transaction_application and authorizes_upload_contract. Left off, the address key keeps full power over the contract.',
    fix: 'Turn all three switches on when uploading, and check them in initialize with System.getContractMetadata.',
    learned: 'tools/multisig/contract/assembly/Multisig.ts',
  },
  'authorize-switches-checked': {
    level: 'good',
    title: 'Has authorize(), and checks the "authorizes" switches itself',
    says: 'The code reads its own upload switches, so a wrong upload is caught at set-up.',
    fix: 'Still turn all three switches on when uploading.',
    learned: 'tools/multisig/contract/assembly/Multisig.ts',
  },
  'no-authorize': {
    level: 'info',
    title: 'No authorize(): the address key stays in charge',
    says: 'Without authorize(), whoever holds the key of the contract address can upload new code over it at any time.',
    fix: 'Fine while testing. For a contract people trust with coins, add authorize() and seal it, or say plainly who holds the key.',
    learned: 'tools/book-rewards/contract/assembly/RewardToken.ts',
  },
  'authority-without-caller': {
    level: 'warn',
    title: 'Checks a signature but never who called',
    says: 'A signature on a transaction passes requireAuthority in EVERY contract that transaction calls, so another contract the owner signs for can act as the owner here.',
    fix: 'For owner-only actions also check System.getCaller().caller is empty (called directly) or the owner.',
    learned: 'tools/multisig/contract/assembly/Multisig.ts',
  },
  'sdk-buffer': {
    level: 'warn',
    title: 'Big answers, but the system buffer is still 1 KB',
    says: 'The AssemblyScript SDK reads system call answers into a 1024-byte buffer, so a bigger answer (a transaction, a block, a list, another contract\'s reply) fails.',
    fix: 'Call System.setSystemBufferSize(16384) once at the top of index.ts.',
    learned: 'tools/airdrop-claims/contract/assembly/index.ts',
  },
  'get-transaction': {
    level: 'info',
    title: 'Reads the whole transaction',
    says: 'System.getTransaction() fails on a transaction too big for the system buffer (an upload, a long list), so this code path refuses those.',
    fix: 'Read single fields with System.getTransactionField where you can, and make sure a refusal here is a safe "no".',
    learned: 'tools/book-sponsor/contract/assembly/BookSponsor.ts',
  },
  'nested-call': {
    level: 'info',
    title: 'Calls other contracts',
    says: 'If the other contract fails, the WHOLE transaction fails: you cannot catch it and carry on.',
    fix: 'Check what you can before the call (balances, allowances), and never rely on going on after a failed call.',
    learned: 'tools/book-sponsor/contract/assembly/BookSponsor.ts',
  },
  'token-missing': {
    level: 'warn',
    title: 'Looks like a token, but misses standard functions',
    says: 'Wallets and apps read tokens through the KCS-4 functions. A missing one shows up as a broken or blank token.',
    fix: 'Add the missing functions (see the Koinos Box token, MIT, which our templates follow).',
    learned: 'tools/book-rewards/contract/assembly/RewardToken.ts',
  },
  'token-no-events': {
    level: 'warn',
    title: 'Looks like a token, but sends no events',
    says: 'Wallets, explorers and alerts see transfers, mints and burns only through events.',
    fix: 'Send token.transfer_event / mint_event / burn_event with System.event for every move.',
    learned: 'tools/book-rewards/contract/assembly/RewardToken.ts',
  },
  'clean-start': {
    level: 'info',
    title: 'Has initialize(): check it starts clean',
    says: 'Code uploaded to the same address before could have written storage (fake balances, an owner).',
    fix: 'In initialize, refuse unless every storage space you use is empty, and allow it only once.',
    learned: 'tools/book-rewards/contract/assembly/RewardToken.ts',
  },
  'unchecked-math': {
    level: 'info',
    title: 'Adds or multiplies u64 numbers: check none can wrap',
    says: 'u64 sums wrap around silently: a balance can jump from huge to tiny. This code does not use SafeMath.',
    fix: 'Use SafeMath.add / SafeMath.mul from the SDK, or check each sum against a cap before adding (as our token lock does).',
    learned: 'tools/token-lock/contract/assembly/TokenLock.ts',
  },
  'debug-log': {
    level: 'info',
    title: 'System.log left in',
    says: 'Logs cost Mana on every call and show up in every receipt.',
    fix: 'Remove debug logs before uploading.',
    learned: null,
  },
  'addresses-in-code': {
    level: 'info',
    title: 'Addresses written into the code',
    says: 'They can never change after the upload. Check each one is right, and on the network you upload to.',
    fix: 'Check each address below on the contract finder.',
    learned: 'site/token-list/mainnet.json',
  },
  'allowances-survive-sealing': {
    level: 'warn',
    title: 'Before you upload: the address must have no allowances',
    says: 'Allowances the address key gave BEFORE it became a contract keep working afterwards, even after sealing.',
    fix: 'Upload to a fresh address, and check it on the allowance checker first.',
    learned: 'tools/allowances/README.md',
  },
  'koin-stuck': {
    level: 'warn',
    title: 'KOIN on a sealed contract address is stuck',
    says: 'The upload Mana comes from KOIN on the address. Once sealed, nobody can move that KOIN out again.',
    fix: 'Send only a little more KOIN than the upload needs (see the cost below).',
    learned: 'docs/research/chain-memory.md',
  },
});

const TOKEN_FUNCTIONS = ['name', 'symbol', 'decimals', 'total_supply', 'balance_of', 'transfer', 'allowance', 'approve'];

// The text without comments (strings kept), same length so positions and line numbers stay right.
export function withoutComments(text) {
  let out = '';
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    const d = text[i + 1];
    if (c === '/' && d === '/') {
      while (i < n && text[i] !== '\n') { out += ' '; i += 1; }
    } else if (c === '/' && d === '*') {
      out += '  ';
      i += 2;
      while (i < n && !(text[i] === '*' && text[i + 1] === '/')) { out += text[i] === '\n' ? '\n' : ' '; i += 1; }
      if (i < n) { out += '  '; i += 2; }
    } else if (c === '"' || c === "'" || c === '`') {
      out += c;
      i += 1;
      while (i < n && text[i] !== c && text[i] !== '\n') {
        if (text[i] === '\\' && i + 1 < n) { out += text[i] + text[i + 1]; i += 2; continue; }
        out += text[i];
        i += 1;
      }
      if (i < n) { out += text[i]; i += 1; }
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
}

const lineAt = (text, index) => text.slice(0, index).split('\n').length;

function firstMatch(files, re) {
  for (const f of files) {
    const m = re.exec(f.code);
    re.lastIndex = 0;
    if (m) return { file: f.name, line: lineAt(f.code, m.index) };
  }
  return null;
}

// The body of a method named `name` (from its "{" to the matching "}"), or null.
function methodBody(code, name) {
  const re = new RegExp(`(^|[^\\w.])${name}\\s*\\([^)]*\\)\\s*(:\\s*[\\w.<>\\[\\]| ]+)?\\s*\\{`, 'm');
  const m = re.exec(code);
  if (!m) return null;
  let depth = 0;
  for (let i = m.index + m[0].length - 1; i < code.length; i += 1) {
    if (code[i] === '{') depth += 1;
    else if (code[i] === '}') {
      depth -= 1;
      if (depth === 0) return { body: code.slice(m.index + m[0].length, i), index: m.index + m[1].length };
    }
  }
  return null;
}

/**
 * Checks contract source. files: [{ name, text }] (or one string). Returns
 * { findings: [{ id, level, title, says, fix, learned, at: {file, line} | null, list? }], counts, files, lines }.
 */
export function checkSource(files) {
  const list = (typeof files === 'string' ? [{ name: 'contract.ts', text: files }] : [...(files ?? [])])
    .filter((f) => f && typeof f.text === 'string')
    .map((f) => ({ name: String(f.name ?? 'contract.ts').slice(0, 120), text: f.text }));
  if (list.length === 0 || list.every((f) => f.text.trim() === '')) throw new Error('Paste your contract\'s code first (the .ts files).');
  const total = list.reduce((s, f) => s + f.text.length, 0);
  if (total > MAX_SOURCE) throw new Error('That is more code than this page reads at once (2 MB). Check the contract\'s own files only.');
  for (const f of list) f.code = withoutComments(f.text);
  const all = list.map((f) => f.code).join('\n');
  if (!/@koinos\/sdk-as|System\.|\bexport\s+class\b/.test(all)) {
    throw new Error('This does not look like a Koinos AssemblyScript contract (no System calls or @koinos/sdk-as import).');
  }
  const findings = [];
  const add = (id, at, extra = {}) => findings.push({ id, ...RULES[id], at, ...extra });
  const has = (re) => re.test(all);

  // The old genesis KOIN, anywhere (strings too).
  const oldKoin = firstMatch(list, new RegExp(OLD_KOIN));
  if (oldKoin) add('old-koin', oldKoin);

  // authorize(): sealed, guarded, or open to anyone.
  let authorizeAt = null;
  for (const f of list) {
    const m = methodBody(f.code, 'authorize');
    if (!m) continue;
    authorizeAt = { file: f.name, line: lineAt(f.code, m.index) };
    const body = m.body;
    const saysYes = /authorize_result\s*\(\s*true\s*\)|\.value\s*=\s*true|return\s+true\b/.test(body);
    const checks = /check(Account)?Authority|requireAuthority|isSignedBy|recoverPublicKey|\bif\s*\(|\?/.test(body);
    if (saysYes && !checks) add('authorize-always-yes', authorizeAt);
    break;
  }
  if (authorizeAt) add(has(/authorizes_upload_contract/) && has(/authorizes_call_contract/) ? 'authorize-switches-checked' : 'authorize-switches', authorizeAt);
  else add('no-authorize', null);

  // Signature checks without a caller check.
  const authority = firstMatch(list, /System\.(requireAuthority|checkAuthority|checkAccountAuthority)\s*\(/);
  if (authority && !has(/System\.getCaller\s*\(/)) add('authority-without-caller', authority);

  // Big answers with the default 1 KB buffer.
  const big = firstMatch(list, /System\.(getTransaction|getBlock|call|getNextObject|getPrevObject)\s*\(/);
  if (big && !has(/System\.setSystemBufferSize\s*\(/)) add('sdk-buffer', big);

  const tx = firstMatch(list, /System\.getTransaction\s*\(/);
  if (tx) add('get-transaction', tx);

  const call = firstMatch(list, /System\.call\s*\(/);
  if (call) add('nested-call', call);

  // Token shape: has transfer and balance_of.
  const defined = (name) => list.some((f) => methodBody(f.code, name) !== null);
  if (defined('transfer') && defined('balance_of')) {
    const missing = TOKEN_FUNCTIONS.filter((fn) => !defined(fn));
    if (missing.length) add('token-missing', null, { list: missing });
    if (!has(/System\.event\s*\(/)) add('token-no-events', firstMatch(list, /(^|[^\w.])transfer\s*\(/m));
  }

  let initAt = null;
  for (const f of list) {
    const m = methodBody(f.code, 'initialize');
    if (m) { initAt = { file: f.name, line: lineAt(f.code, m.index) }; break; }
  }
  if (initAt) add('clean-start', initAt);

  if (has(/\bu64\b/) && !has(/SafeMath/)) {
    const math = firstMatch(list, /\b[a-z_][\w.]*\s*(\+|\*)=?\s*[a-z_(][\w.]*/i);
    if (math) add('unchecked-math', math);
  }

  const log = firstMatch(list, /System\.log\s*\(/);
  if (log) add('debug-log', log);

  // Addresses written as text: Base58 strings that look like Koinos addresses.
  const addresses = [];
  for (const f of list) {
    for (const m of f.code.matchAll(/["'`](1[1-9A-HJ-NP-Za-km-z]{25,34})["'`]/g)) {
      if (!addresses.some((a) => a.address === m[1])) addresses.push({ address: m[1], file: f.name, line: lineAt(f.code, m.index) });
    }
  }
  if (addresses.length) {
    const known = { [LIVE_KOIN]: 'live KOIN', [LIVE_VHP]: 'live VHP', [OLD_KOIN]: 'OLD genesis KOIN: do not use' };
    add('addresses-in-code', addresses[0], { list: addresses.slice(0, 50).map((a) => (known[a.address] ? `${a.address} (${known[a.address]})` : a.address)) });
  }

  // Always: the two account traps.
  add('allowances-survive-sealing', null);
  add('koin-stuck', null);

  findings.sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level));
  const counts = Object.fromEntries(LEVELS.map((l) => [l, findings.filter((x) => x.level === l).length]));
  return { findings, counts, files: list.length, lines: list.reduce((s, f) => s + f.text.split('\n').length, 0) };
}

// --- .wasm ---------------------------------------------------------------------------------------------

function leb(bytes, at) {
  let result = 0;
  let shift = 0;
  for (let i = 0; i < 5; i += 1) {
    if (at.i >= bytes.length) throw new Error('The .wasm file ends too early: it is damaged.');
    const b = bytes[at.i];
    at.i += 1;
    result |= (b & 0x7f) << shift;
    if (!(b & 0x80)) return result >>> 0;
    shift += 7;
  }
  throw new Error('The .wasm file has a bad number in it: it is damaged.');
}

function name(bytes, at) {
  const len = leb(bytes, at);
  if (at.i + len > bytes.length) throw new Error('The .wasm file ends too early: it is damaged.');
  const s = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(at.i, at.i + len));
  at.i += len;
  return s.slice(0, 200);
}

const KINDS = ['function', 'table', 'memory', 'global', 'tag'];

/**
 * Reads a built contract. Returns { size, imports: [{module, name, kind}], exports: [{name, kind}],
 * findings: [{ id, level, title, says }] }. Throws for a file that is not WebAssembly.
 */
export function readWasm(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length > MAX_WASM) throw new Error('That file is bigger than 4 MB: not a Koinos contract.');
  if (bytes.length < 8 || bytes[0] !== 0 || bytes[1] !== 0x61 || bytes[2] !== 0x73 || bytes[3] !== 0x6d) {
    throw new Error('That is not a .wasm file (it does not start with the WebAssembly header). Pick the built contract, e.g. build/release/contract.wasm.');
  }
  if (bytes[4] !== 1 || bytes[5] !== 0 || bytes[6] !== 0 || bytes[7] !== 0) throw new Error('That .wasm file is an unknown WebAssembly version.');
  const imports = [];
  const exports = [];
  let bulkMemory = false;
  const at = { i: 8 };
  while (at.i < bytes.length) {
    const id = bytes[at.i];
    at.i += 1;
    const size = leb(bytes, at);
    const end = at.i + size;
    if (end > bytes.length) throw new Error('The .wasm file ends too early: it is damaged.');
    if (id === 2) {
      const count = leb(bytes, at);
      for (let k = 0; k < count && at.i < end; k += 1) {
        const module = name(bytes, at);
        const field = name(bytes, at);
        const kind = bytes[at.i];
        at.i += 1;
        imports.push({ module, name: field, kind: KINDS[kind] ?? 'unknown' });
        if (kind === 0) leb(bytes, at);
        else if (kind === 1) { at.i += 1; const f = leb(bytes, at); leb(bytes, at); if (f & 1) leb(bytes, at); }
        else if (kind === 2) { const f = leb(bytes, at); leb(bytes, at); if (f & 1) leb(bytes, at); }
        else if (kind === 3) at.i += 2;
        else break;
      }
    } else if (id === 7) {
      const count = leb(bytes, at);
      for (let k = 0; k < count && at.i < end; k += 1) {
        const n = name(bytes, at);
        const kind = bytes[at.i];
        at.i += 1;
        leb(bytes, at);
        exports.push({ name: n, kind: KINDS[kind] ?? 'unknown' });
      }
    } else if (id === 12) bulkMemory = true; // the "data count" section, written only for bulk memory
    at.i = end;
  }
  const findings = [];
  const say = (id, level, title, says) => findings.push({ id, level, title, says });
  if (!exports.some((e) => e.name === '_start' && e.kind === 'function')) {
    say('no-start', 'danger', 'No _start function', 'Koinos runs a contract through its _start export. Put "exportStart": "_start" under options in asconfig.json, then build again.');
  } else {
    say('start', 'good', 'Has _start', 'The chain can run it.');
  }
  if (bulkMemory) {
    say('bulk-memory', 'danger', 'Built with bulk memory, which the chain cannot read',
      'The upload would be refused ("could not parse fizzy module … section 12"). Put "disable": ["sign-extension", "bulk-memory"] under options in asconfig.json, then build again.');
  }
  const isAbort = (i) => i.module === 'env' && i.name === 'abort';
  const odd = imports.filter((i) => !isAbort(i) && !(i.module === 'env' && (i.name === 'invoke_system_call' || i.kind === 'memory')));
  if (odd.length) {
    say('odd-imports', 'danger', 'Asks for things the chain does not give',
      `Koinos gives a contract only env.invoke_system_call. This file also wants: ${odd.slice(0, 5).map((i) => `${i.module}.${i.name}`).join(', ')}. The upload would be refused or every call would fail.`);
  }
  if (imports.some(isAbort)) {
    say('abort', 'warn', 'Imports env.abort', 'Koinos gives a contract only env.invoke_system_call. Build with "use": ["abort="] in asconfig.json (as the Koinos SDK and our templates do) so it is left out.');
  }
  if (!odd.length && !imports.some(isAbort) && imports.some((i) => i.name === 'invoke_system_call')) {
    say('imports', 'good', 'Imports only invoke_system_call', 'That is the one door Koinos gives a contract.');
  }
  return { size: bytes.length, imports, exports, findings };
}

/** About how much Mana, in satoshi of KOIN (BigInt), uploading `size` bytes takes at `prices` (rc per byte). */
export function uploadCost(size, prices = REFERENCE_PRICES) {
  if (!Number.isSafeInteger(size) || size < 0) throw new Error('size must be a whole number of bytes');
  const per = BigInt(prices.disk) + BigInt(prices.network);
  return (BigInt(size) * per * SAFETY + 99n) / 100n;
}

/**
 * The uploading account and today's prices, READ ONLY. reader: createReader(...) from the kit.
 * Returns { address, mana (BigInt satoshi), prices: { disk, network } (BigInt rc per byte) }.
 */
export async function readAccount(reader, address) {
  await addressBytes(address); // a plain-words error for a typo, before any request
  const [mana, limits] = await Promise.all([reader.accountRc(address), reader.call('chain.get_resource_limits')]);
  const data = limits?.resource_limit_data ?? {};
  const num = (v) => (/^\d{1,15}$/.test(String(v ?? '')) ? BigInt(v) : null);
  const disk = num(data.disk_storage_cost);
  const network = num(data.network_bandwidth_cost);
  if (disk === null || network === null) throw new ChainError('The node sent back prices this page does not understand.', 'bad-answer');
  return { address: String(address).trim(), mana, prices: { disk, network } };
}

/** A link to the file in this repo where a lesson was learned. */
export const learnedUrl = (path) => REPO + path;
