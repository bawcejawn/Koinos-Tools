// Chain memory: turns a whole-chain contract scan (contract-index.json, standard
// koinos-contract-index/1, made by tools/token-list/src/chain-scan.js) into small, plain files that
// people, apps and AI assistants can read: every contract, the code families they share, their
// tokens and their upgrade history, labelled with what this repo already knows (the token list
// and the source verification records).
//
// No network, no dependencies. Same input, same output (no clock), so a test can check that the
// published files match their source.
//
//   node tools/chain-memory/src/build.js            # rebuild site/chain-memory/ from its contract-index.json
//   node tools/chain-memory/src/build.js <file>     # import a new scan (.json or .json.gz), then rebuild

import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

export const MEMORY_STANDARD = 'koinos-chain-memory/1';
export const INDEX_STANDARD = 'koinos-contract-index/1';
export const MAINNET_CHAIN_ID = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const HASH = /^[0-9a-f]{64}$/;
const OVERRIDES = ['call_contract', 'transaction_application', 'upload_contract'];

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
export const SITE_DIR = join(ROOT, 'site/chain-memory');
export const INDEX_FILE = join(SITE_DIR, 'contract-index.json');

// Checks a scan before anything is built from it. Returns a list of problems (empty = fine).
export function validateIndex(index) {
  const problems = [];
  if (!index || typeof index !== 'object') return ['not a JSON object'];
  if (index.standard !== INDEX_STANDARD) problems.push(`standard must be ${INDEX_STANDARD}`);
  if (index.chainId !== MAINNET_CHAIN_ID) problems.push('chainId is not Koinos mainnet');
  if (!Number.isSafeInteger(index.scannedTo) || index.scannedTo < 1) problems.push('scannedTo must be a block height');
  if (!Array.isArray(index.contracts)) return [...problems, 'contracts must be a list'];
  const seen = new Set();
  index.contracts.forEach((c, i) => {
    const at = `contracts[${i}]`;
    if (typeof c?.address !== 'string' || !ADDRESS.test(c.address)) { problems.push(`${at}.address is not a Koinos address`); return; }
    if (seen.has(c.address)) problems.push(`${at}: ${c.address} is listed twice`);
    seen.add(c.address);
    if (!Number.isSafeInteger(c.firstUpload?.height) || c.firstUpload.height > index.scannedTo) problems.push(`${at}.firstUpload.height is wrong`);
    if (c.codeSha256 != null && !HASH.test(c.codeSha256)) problems.push(`${at}.codeSha256 is not a sha256`);
    if (c.token != null) {
      if (typeof c.token.symbol !== 'string' || typeof c.token.name !== 'string' || !Number.isInteger(c.token.decimals)) problems.push(`${at}.token is malformed`);
    }
    for (const [j, h] of (c.history ?? []).entries()) {
      if (!Number.isSafeInteger(h?.height) || typeof h?.tx !== 'string') problems.push(`${at}.history[${j}] is malformed`);
      if (h?.codeSha256 != null && !HASH.test(h.codeSha256)) problems.push(`${at}.history[${j}].codeSha256 is not a sha256`);
      if (h?.overrides != null && (!Array.isArray(h.overrides) || h.overrides.some((o) => !OVERRIDES.includes(o)))) problems.push(`${at}.history[${j}].overrides is malformed`);
    }
  });
  return problems;
}

// What this repo already knows about each code fingerprint and address.
export function knowledge({ tokenList = { tokens: [], lookalikes: [], codeTemplates: [] }, records = [] } = {}) {
  const codeNames = new Map();
  for (const t of tokenList.codeTemplates ?? []) codeNames.set(t.codeSha256, { name: t.name, from: 'token list code template' });
  for (const r of records) codeNames.set(r.codeSha256, { name: r.name, from: 'source verification', verified: true });
  const addresses = new Map();
  for (const t of tokenList.tokens ?? []) {
    addresses.set(t.address, { tier: t.tier ?? 'verified', symbol: t.symbol, name: t.name, website: t.website ?? null });
  }
  for (const l of tokenList.lookalikes ?? []) {
    if (l.chain === 'koinos' || ADDRESS.test(l.address)) addresses.set(l.address, { tier: 'lookalike', symbol: l.symbol, looksLike: l.looksLike, reason: l.reason });
  }
  return { codeNames, addresses };
}

// Builds every published file from one scan. Pure: same input, same output.
export function buildMemory(index, { tokenList, records } = {}) {
  const problems = validateIndex(index);
  if (problems.length) throw new Error(`the scan is not valid:\n- ${problems.slice(0, 20).join('\n- ')}`);
  const { codeNames, addresses } = knowledge({ tokenList, records });

  // Code families: contracts running exactly the same code right now.
  const families = new Map();
  for (const c of index.contracts) {
    if (!c.codeSha256) continue;
    const f = families.get(c.codeSha256) ?? { codeSha256: c.codeSha256, contracts: [], tokens: 0 };
    f.contracts.push(c.address);
    if (c.token) f.tokens += 1;
    families.set(c.codeSha256, f);
  }

  const contracts = index.contracts.map((c) => {
    const history = c.history ?? [];
    const codes = [...new Set(history.map((h) => h.codeSha256).filter(Boolean))];
    const latest = history.at(-1) ?? null;
    const known = addresses.get(c.address) ?? null;
    const code = c.codeSha256 ? codeNames.get(c.codeSha256) ?? null : null;
    return {
      address: c.address,
      label: known?.name ?? c.token?.name ?? code?.name ?? null,
      firstUpload: c.firstUpload,
      uploads: c.uploads ?? history.length,
      // Code changed after the first upload (only known when the scan kept each upload's fingerprint).
      upgraded: codes.length > 1 ? true : history.length > 0 && history.every((h) => h.codeSha256) ? false : null,
      codeSha256: c.codeSha256 ?? null,
      codeFamily: c.codeSha256 ? { size: families.get(c.codeSha256).contracts.length, name: code?.name ?? null, sourceVerified: Boolean(code?.verified) } : null,
      token: c.token ?? null,
      tokenList: known ? { tier: known.tier, ...(known.looksLike ? { looksLike: known.looksLike } : {}) } : null,
      // Permission overrides of the newest upload: each lets the contract's own code decide that thing.
      overrides: latest?.overrides ?? null,
      abiOnChain: latest?.abi ?? null,
      history,
    };
  });

  const familyList = [...families.values()]
    .map((f) => ({
      codeSha256: f.codeSha256,
      name: codeNames.get(f.codeSha256)?.name ?? null,
      sourceVerified: Boolean(codeNames.get(f.codeSha256)?.verified),
      size: f.contracts.length,
      tokens: f.tokens,
      contracts: f.contracts,
    }))
    .sort((a, b) => b.size - a.size || a.codeSha256.localeCompare(b.codeSha256));

  const tokens = contracts.filter((c) => c.token);
  const perMillion = {};
  const summary = {
    standard: MEMORY_STANDARD,
    chainId: index.chainId,
    scannedTo: index.scannedTo,
    scanGeneratedAt: index.generatedAt ?? null,
    counts: {
      contracts: contracts.length,
      tokens: tokens.length,
      tokensInTokenList: tokens.filter((c) => c.tokenList && c.tokenList.tier !== 'lookalike').length,
      tokensNotInTokenList: tokens.filter((c) => !c.tokenList).length,
      codeFamilies: familyList.length,
      sharedCodeFamilies: familyList.filter((f) => f.size > 1).length,
      contractsInSharedFamilies: familyList.filter((f) => f.size > 1).reduce((n, f) => n + f.size, 0),
      uploadedMoreThanOnce: contracts.filter((c) => c.uploads > 1).length,
      codeChanged: contracts.filter((c) => c.upgraded === true).length,
      approveOwnUpgrades: contracts.filter((c) => c.overrides?.includes('upload_contract')).length,
      sourceVerified: contracts.filter((c) => c.codeFamily?.sourceVerified).length,
      noCodeNow: contracts.filter((c) => !c.codeSha256).length,
    },
    largestFamilies: familyList.slice(0, 10).map(({ contracts: _, ...f }) => f),
    files: {
      'contracts.json': 'every contract, with label, code family, token, token list tier, overrides and upload history',
      'families.json': 'contracts grouped by the exact code they run now (largest first)',
      'tokens.csv': 'every contract that answers like a token, for spreadsheets',
      'contract-index.json': 'the raw scan this was built from (koinos-contract-index/1)',
    },
  };
  for (const c of contracts) {
    for (const h of c.history) {
      // Bucketed by block height, not date, so the result does not depend on any clock.
      // (Koinos makes a block about every 3 seconds: 1 million blocks is about 35 days.)
      const bucket = `${Math.floor(h.height / 1_000_000)}M`;
      perMillion[bucket] = (perMillion[bucket] ?? 0) + 1;
    }
  }
  summary.uploadsPerMillionBlocks = Object.fromEntries(Object.entries(perMillion).sort((a, b) => parseInt(a[0], 10) - parseInt(b[0], 10)));

  const csvCell = (v) => {
    const s = v == null ? '' : String(v);
    // Quote everything, and stop spreadsheet formulas (a token name is anyone's text).
    return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replaceAll('"', '""')}"`;
  };
  const csv = [['address', 'symbol', 'name', 'decimals', 'token_list_tier', 'code_family_size', 'code_family_name', 'first_upload_block', 'uploads', 'code_sha256'].join(',')]
    .concat(tokens.map((c) => [c.address, c.token.symbol, c.token.name, c.token.decimals, c.tokenList?.tier ?? 'not listed', c.codeFamily?.size ?? '', c.codeFamily?.name ?? '', c.firstUpload.height, c.uploads, c.codeSha256 ?? ''].map(csvCell).join(',')))
    .join('\n') + '\n';

  const meta = { standard: MEMORY_STANDARD, chainId: index.chainId, scannedTo: index.scannedTo };
  return {
    'summary.json': json(summary),
    'contracts.json': json({ ...meta, contracts }),
    'families.json': json({ ...meta, families: familyList }),
    'tokens.csv': csv,
  };
}

function json(value) { return `${JSON.stringify(value, null, 1)}\n`; }

export function readIndexFile(path) {
  const raw = readFileSync(path);
  const text = raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw).toString('utf8') : raw.toString('utf8');
  return JSON.parse(text);
}

// The repo's current knowledge: the token list and the source verification records.
export function loadKnowledge(root = ROOT) {
  const tokenList = JSON.parse(readFileSync(join(root, 'site/token-list/mainnet.json'), 'utf8'));
  const dir = join(root, 'site/source-verification/records');
  const records = existsSync(dir)
    ? readdirSync(dir).filter((f) => /^[0-9a-f]{64}\.json$/.test(f)).sort().map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')))
    : [];
  return { tokenList, records };
}

// Rebuilds site/chain-memory/ from its contract-index.json. Returns the file names written.
export function rebuild({ dir = SITE_DIR, root = ROOT } = {}) {
  const index = readIndexFile(join(dir, 'contract-index.json'));
  const files = buildMemory(index, loadKnowledge(root));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return Object.keys(files);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const source = process.argv[2];
    if (source) {
      const index = readIndexFile(source);
      const problems = validateIndex(index);
      if (problems.length) throw new Error(`the scan is not valid:\n- ${problems.slice(0, 20).join('\n- ')}`);
      writeFileSync(INDEX_FILE, json(index));
      console.log(`Imported ${index.contracts.length} contracts, scanned to block ${index.scannedTo}.`);
    }
    if (!existsSync(INDEX_FILE)) throw new Error(`no scan yet: ${INDEX_FILE} is missing. Give a scan file to import.`);
    console.log(`Wrote ${rebuild().join(', ')} in site/chain-memory/`);
  } catch (e) {
    console.error(`Error: ${e.message}`);
    process.exitCode = 1;
  }
}
