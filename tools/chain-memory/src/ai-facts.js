// Koinos facts for AI helpers (item 66, an upgrade of the chain memory).
// One machine-readable pack (koinos-facts.json, standard koinos-ai-facts/1) and the same facts as plain
// Markdown (koinos-facts.md) that a person can paste into Claude or any other AI helper, so it answers
// Koinos questions with the real addresses, numbers and gotchas instead of guessing.
//
// Everything comes from this site's own checked files: the chain memory (numbers), the upgrade watch list
// (system contracts), the verified token list, the known contracts list, the contract audit (code family
// names), the ABI registry and the hand-checked lessons in ../facts/gotchas.json. No network.
//
// npm run ai-facts -- [--memory <dir>] [--out <dir>]   (the Pages build runs it after each refresh)
// Writes next to the memory it read (--memory), else into site/lib/chain-memory/mainnet/ (git-ignored).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadMemory } from './memory.js';
import { auditFamilies, KOINOS_ADDRESS, SITE_DATA, summarize, topFamilies } from './summary.js';

export const STANDARD = 'koinos-ai-facts/1';
export const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
export const SITE = 'https://koinos-tools.pages.dev/';
export const REPO = 'https://github.com/bawcejawn/Koinos-Tools/blob/main/';
export const FACT_ID = /^[a-z0-9-]{3,40}$/;
export const TOPICS = ['tokens', 'json-rpc', 'mana', 'transactions', 'contracts', 'security', 'wallets', 'apps'];
const MAX_TEXT = 600;

// Text in the pack is shown to people and pasted into AI helpers: one line, no control characters, no
// Markdown or HTML markup that could hide instructions, and a bounded length.
export function cleanText(value, max = MAX_TEXT) {
  const text = String(value ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ').replace(/[<>`]/g, '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Reads the hand-checked lessons and refuses anything malformed or without a real source in this repo. */
export function checkGotchas(gotchas, { root = ROOT } = {}) {
  const facts = gotchas?.facts;
  if (!Array.isArray(facts) || facts.length === 0) throw new Error('gotchas.json has no facts');
  const ids = new Set();
  return facts.map((f, i) => {
    if (!FACT_ID.test(String(f.id))) throw new Error(`fact ${i}: bad id`);
    if (ids.has(f.id)) throw new Error(`fact ${f.id}: id used twice`);
    ids.add(f.id);
    if (!TOPICS.includes(f.topic)) throw new Error(`fact ${f.id}: unknown topic ${f.topic}`);
    if (typeof f.fact !== 'string' || f.fact.length < 20 || f.fact.length > MAX_TEXT) throw new Error(`fact ${f.id}: fact must be 20 to ${MAX_TEXT} characters`);
    if (/[<>`]/.test(f.fact)) throw new Error(`fact ${f.id}: no markup in facts`);
    const source = String(f.source ?? '');
    if (!/^[a-zA-Z0-9_./-]+$/.test(source) || source.includes('..') || source.startsWith('/')) throw new Error(`fact ${f.id}: bad source path`);
    if (!existsSync(join(root, source))) throw new Error(`fact ${f.id}: source ${source} is not in the repo`);
    return { id: f.id, topic: f.topic, fact: f.fact, source: `${REPO}${source}` };
  });
}

function address(a) {
  return KOINOS_ADDRESS.test(String(a)) ? String(a) : null;
}

/**
 * Builds the pack. Every input is a parsed file of this site; missing optional files give empty sections.
 * memory = { index, uploads, progress } (loadMemory or readMemoryDir).
 */
export function buildFacts({ memory, watchlist = null, tokenList = null, known = null, audit = null, registry = null, gotchas, root = ROOT }) {
  if (!memory?.index?.contracts) throw new Error('no chain memory');
  const numbers = summarize(memory.index, memory.uploads);
  const families = auditFamilies(audit);
  const systemContracts = (watchlist?.contracts ?? [])
    .filter((c) => c.group === 'system' && address(c.address))
    .map((c) => ({ name: cleanText(c.name, 80), address: c.address, systemName: c.systemName ? cleanText(c.systemName, 40) : null }));
  // Only tokens a person checked. The list also holds tokens with a `tier` (known-code, unreviewed): they exist, but nobody
  // vouches for them, so they must never appear under "verified".
  const tokens = (tokenList?.tokens ?? [])
    .filter((t) => !t.tier && address(t.address) && Number.isInteger(t.decimals))
    .map((t) => ({ symbol: cleanText(t.symbol, 20), name: cleanText(t.name, 60), address: t.address, decimals: t.decimals }));
  const apps = (known?.contracts ?? [])
    .filter((c) => address(c.address))
    .map((c) => ({ name: cleanText(c.name, 80), project: cleanText(c.project, 40), kind: cleanText(c.kind, 30), address: c.address }));
  const abis = (registry?.contracts ?? [])
    .filter((c) => address(c.address) && /^[a-z0-9-]+$/.test(String(c.abi)))
    .map((c) => ({ name: cleanText(c.name, 80), address: c.address, abi: `${SITE}abi-registry/abis/${c.abi}.json` }));
  const codeFamilies = topFamilies(memory.index, new Map(), 15, families).map((f) => ({
    codeSha256: f.codeSha256,
    contracts: f.count,
    name: f.family?.name && f.family.confidence !== 'unknown' ? cleanText(f.family.name, 120) : null,
    confidence: f.family?.confidence ?? 'unknown',
    example: f.example,
  }));
  return {
    standard: STANDARD,
    name: 'Koinos facts for AI helpers',
    about: 'Checked facts about the Koinos blockchain (mainnet) from Koinos Tools: system contracts, verified tokens, the whole-chain contract memory and lessons learned building on it. Public data only. Each lesson links to the file that shows it.',
    network: 'mainnet',
    chainId: cleanText(memory.index.chainId ?? '', 60),
    scannedTo: numbers.scannedTo,
    numbers: {
      contracts: numbers.contracts,
      uploads: numbers.uploads,
      upgraded: numbers.upgraded,
      codeFamilies: numbers.codeFamilies,
      tokens: numbers.tokens,
      koindxPairs: numbers.koindxPairs,
      otherTokens: numbers.otherTokens,
    },
    systemContracts,
    tokens,
    apps,
    abis,
    codeFamilies,
    lessons: checkGotchas(gotchas, { root }),
    files: {
      contractIndex: `${SITE_DATA}contract-index.json`,
      uploads: `${SITE_DATA}uploads.jsonl`,
      tokenListIncludingUnreviewed: `${SITE}token-list/mainnet.json`,
      knownContracts: `${SITE}known-contracts/mainnet.json`,
      abiRegistry: `${SITE}abi-registry/registry.json`,
      codeAudit: `${SITE}known-contracts/code-audit.json`,
    },
    build: {
      starterApp: `${SITE}starter-app/`,
      codeRecipes: `${SITE}code-cookbook/recipes.json`,
      connectButton: `${SITE}connect-button-kit/`,
      localTestChain: `${SITE}local-chain/`,
      manaStation: `${SITE}mana-sponsor/`,
      preDeployChecklist: `${SITE}predeploy-check/`,
    },
    tools: `${SITE}assets/site-map.js`,
  };
}

const TOPIC_TITLES = {
  tokens: 'Tokens', 'json-rpc': 'Reading the chain (JSON-RPC)', mana: 'Mana', transactions: 'Transactions',
  contracts: 'Smart contracts', security: 'Security', wallets: 'Wallets', apps: 'Apps',
};

const n = (x) => Number(x).toLocaleString('en-US');

/** The same pack as plain Markdown, written for pasting into an AI helper. */
export function factsMarkdown(facts) {
  const lines = [
    '# Koinos facts for AI helpers',
    '',
    `Checked facts about Koinos mainnet from Koinos Tools (${SITE}), made from the site's own files at block ${n(facts.scannedTo)}.`,
    'Use these instead of guessing. Never ask anyone for a private key or seed phrase.',
    '',
    '## The chain at a glance',
    '',
    `- Chain id: ${facts.chainId}`,
    `- Contracts ever uploaded: ${n(facts.numbers.contracts)} (${n(facts.numbers.upgraded)} upgraded at least once, ${n(facts.numbers.uploads)} uploads in all)`,
    `- Code families (same code): ${n(facts.numbers.codeFamilies)}`,
    `- Token-like contracts: ${n(facts.numbers.tokens)} (${n(facts.numbers.koindxPairs)} KoinDX pool share tokens, ${n(facts.numbers.otherTokens)} others)`,
    '',
    '## System contracts',
    '',
    ...facts.systemContracts.map((c) => `- ${c.name}: ${c.address}${c.systemName ? ` (system name "${c.systemName}")` : ''}`),
    '',
    '## Verified tokens',
    '',
    'For these names, only these addresses are the real tokens. Other contracts can use the same name or symbol. A token that is not here is not checked: say so.',
    '',
    ...facts.tokens.map((t) => `- ${t.symbol} (${t.name}): ${t.address}, ${t.decimals} decimals`),
    '',
    '## Known apps',
    '',
    ...facts.apps.map((c) => `- ${c.name} (${c.project}, ${c.kind}): ${c.address}`),
    '',
    '## Biggest code families',
    '',
    ...facts.codeFamilies.map((f) => `- ${n(f.contracts)} contracts: ${f.name ?? 'no name yet'} (${f.confidence}), e.g. ${f.example}`),
    '',
    '## ABIs you can trust',
    '',
    ...facts.abis.map((a) => `- ${a.name} (${a.address}): ${a.abi}`),
    '',
    '## Lessons learned',
    '',
  ];
  for (const topic of TOPICS) {
    const list = facts.lessons.filter((l) => l.topic === topic);
    if (!list.length) continue;
    lines.push(`### ${TOPIC_TITLES[topic]}`, '', ...list.map((l) => `- ${l.fact} (source: ${l.source})`), '');
  }
  lines.push('## Open files', '', ...Object.entries(facts.files).map(([k, v]) => `- ${k}: ${v}`), '', '## Building something', '', ...Object.entries(facts.build).map(([k, v]) => `- ${k}: ${v}`), '', `Every free tool, as data: ${facts.tools}`, '');
  return lines.join('\n');
}

function readJson(file) {
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
}

/** Reads every input from the repo (or a refreshed memory folder) and builds the pack. */
export function factsFromRepo({ root = ROOT, memoryDir = join(root, 'tools/chain-memory/data/mainnet') } = {}) {
  const memory = loadMemory(memoryDir);
  return buildFacts({
    memory,
    watchlist: readJson(join(root, 'site/upgrade-transparency/watchlist.json')),
    tokenList: readJson(join(root, 'site/token-list/mainnet.json')),
    known: readJson(join(root, 'site/known-contracts/mainnet.json')),
    audit: readJson(join(root, 'site/known-contracts/code-audit.json')),
    registry: readJson(join(root, 'site/abi-registry/registry.json')),
    gotchas: readJson(join(root, 'tools/chain-memory/facts/gotchas.json')),
    root,
  });
}

export function writeFacts(dir, facts) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'koinos-facts.json'), `${JSON.stringify(facts, null, 2)}\n`);
  writeFileSync(join(dir, 'koinos-facts.md'), factsMarkdown(facts));
}

export function parseArgs(argv) {
  const out = { memory: null, out: null };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--memory' || a === '--out') {
      const v = argv[i + 1];
      if (!v || v.startsWith('--')) throw new Error(`${a} needs a folder`);
      out[a.slice(2)] = v;
      i += 1;
    } else throw new Error(`Unknown option: ${a}`);
  }
  return out;
}

export function main(argv, { log = console.log } = {}) {
  const args = parseArgs(argv);
  const memoryDir = args.memory ?? join(ROOT, 'tools/chain-memory/data/mainnet');
  const facts = factsFromRepo({ memoryDir });
  const outDir = args.out ?? (args.memory ?? join(ROOT, 'site/lib/chain-memory/mainnet'));
  writeFacts(outDir, facts);
  log(`Koinos facts for AI helpers: ${facts.lessons.length} lessons, ${facts.systemContracts.length} system contracts, ${facts.tokens.length} tokens, block ${facts.scannedTo}, written to ${outDir}`);
  return facts;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
