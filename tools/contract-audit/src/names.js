// Plain names for code families, from what this repo already knows, strongest source first:
//   1. hand-written notes (tools/contract-audit/data/notes.json), each with a source link;
//   2. source verification records (site/source-verification/records/index.json);
//   3. Koinos Tools templates (tools/contract-diff/src/templates.js);
//   4. the upgrade watch list and the known contracts list (by address, then that address's code);
//   5. the token list's code templates (before 4), and verified tokens (by address);
// A name found by address, on a code many contracts share, reads "Same code as <name>".
//   6. a published build with the same fingerprint (npm package or GitHub file).
// Anything else gets a "likely" name from the functions in its code (audit.js), never a guessed project.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { templateOf } from '../../contract-diff/src/templates.js';

const site = (p) => fileURLToPath(new URL(`../../../site/${p}`, import.meta.url));
const SITE_BASE = 'https://bawcejawn.github.io/Koinos-Tools/';
const REPO = 'https://github.com/bawcejawn/Koinos-Tools/blob/main/';

const KNOWN_KIND = { pools: 'dex', baskets: 'dex', router: 'dex', 'order-book': 'dex', staking: 'staking', locks: 'lock' };

// GitHub owners whose published builds name a code (the Koinos core team and Koinos Box).
export const TRUSTED_GITHUB_OWNERS = Object.freeze(['koinos', 'joticajulian']);

const GENERIC = new Set(['contract', 'index', 'main', 'release', 'build', 'debug', 'out', 'dist', 'prebuilt']);

// A readable name for a published build: its file (or folder, when the file is generic), version on npm.
export function buildName(b) {
  const parts = String(b.file).replace(/\.wasm$/, '').split('/');
  let base = parts.pop();
  while (GENERIC.has(base) && parts.length) base = parts.pop();
  const version = b.source === 'npm' ? ` ${b.version}` : '';
  return `${base}${version} (${b.where})`.slice(0, 80);
}

export function loadLists() {
  const read = (p) => JSON.parse(readFileSync(site(p), 'utf8'));
  return {
    sourceIndex: read('source-verification/records/index.json'),
    watchlist: read('upgrade-transparency/watchlist.json'),
    knownContracts: read('known-contracts/mainnet.json'),
    tokenList: read('token-list/mainnet.json'),
  };
}

// The first source names a family; later ones only fill in what it left out (kind, project, summary).
function setOnce(map, sha, entry) {
  if (!sha) return;
  const had = map.get(sha);
  if (!had) { map.set(sha, entry); return; }
  for (const key of ['kind', 'project', 'summary']) if (had[key] === undefined && entry[key] !== undefined) had[key] = entry[key];
}

// sha256 -> { name, kind?, project?, source?: { name, url }, summary? }
export function namesFromLists({ index, lists, notes = new Map(), builds = [] }) {
  const out = new Map();
  const shaOf = new Map(index.contracts.map((c) => [c.address, c.codeSha256]));
  for (const [sha, n] of notes) setOnce(out, sha, { ...n });
  for (const r of lists.sourceIndex?.records ?? []) {
    setOnce(out, r.codeSha256, { name: r.name, source: { name: 'Koinos Tools source verification', url: `${SITE_BASE}source-verification/?sha=${r.codeSha256}` } });
  }
  for (const sha of new Set(index.contracts.map((c) => c.codeSha256))) {
    const t = templateOf(sha);
    if (t) setOnce(out, sha, { name: t.name, kind: t.template.includes('lock') ? 'lock' : 'token', project: 'Koinos Tools', source: { name: 'Koinos Tools template', url: `${REPO}tools/${t.template.includes('lock') ? 'token-lock' : 'token-launch'}/` }, summary: t.options.join(' ') });
  }
  for (const t of lists.tokenList?.codeTemplates ?? []) {
    setOnce(out, t.codeSha256, { name: t.name, kind: 'token', ...(t.sources?.[0] ? { source: { name: t.sources[0].name, url: t.sources[0].url } } : {}), summary: t.note });
  }
  for (const c of lists.watchlist?.contracts ?? []) {
    const sha = shaOf.get(c.address);
    if (!sha) continue;
    const kind = c.group === 'system' ? 'system' : (/token/i.test(c.name) ? 'token' : undefined);
    setOnce(out, sha, { byAddress: c.address, name: c.name, ...(kind ? { kind } : {}), ...(c.group === 'system' ? { project: 'Koinos' } : {}), source: { name: 'Koinos Tools upgrade watch list', url: `${SITE_BASE}upgrade-transparency/?address=${c.address}` } });
  }
  for (const c of lists.knownContracts?.contracts ?? []) {
    const sha = shaOf.get(c.address);
    if (!sha) continue;
    setOnce(out, sha, { byAddress: c.address, name: c.name, ...(KNOWN_KIND[c.kind] ? { kind: KNOWN_KIND[c.kind] } : {}), project: c.project, source: { name: 'Koinos Tools known contracts', url: `${SITE_BASE}known-contracts/` }, ...(c.note ? { summary: c.note } : {}) });
  }
  for (const t of lists.tokenList?.tokens ?? []) {
    if (t.chain && t.chain !== 'koinos') continue;
    if ((t.tier ?? 'verified') !== 'verified') continue;
    const sha = shaOf.get(t.address);
    setOnce(out, sha, { byAddress: t.address, name: `${t.symbol} token`, kind: 'token', source: { name: 'Koinos Tools verified token list', url: `${SITE_BASE}token-list/?q=${t.address}` } });
  }
  // npm packages on our fixed list and GitHub repos of trusted owners give a known name; any other repo
  // (anyone can publish one) only shows that the code matches a build there.
  for (const b of builds) {
    const trusted = b.source === 'npm' || TRUSTED_GITHUB_OWNERS.includes(String(b.where).split('/')[0]);
    setOnce(out, b.codeSha256, {
      name: trusted ? buildName(b) : `Same code as a build in ${b.where}`.slice(0, 80),
      ...(trusted ? {} : { confidence: 'likely' }),
      source: { name: `${b.where} ${b.version}`, url: b.url },
    });
  }
  return out;
}
