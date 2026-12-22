#!/usr/bin/env node
// Puts the mainnet addresses of Koinos Tools' own upgradeable contracts into the site, after Carl uploaded them and
// Claude checked each one on chain (code fingerprint, the three "authorizes" switches, the set-up proof, upgrade
// wallet = UPGRADERS.mainnet). One command, one pull request:
//
//   node scripts/contracts-go-live.js --claims 1... --gifts 1... --eggs 1... [--date 2026-12-22] [--dry-run]
//
// Any of the three may be left out (only those given are changed). Each edit is an exact text swap: if the text it
// expects is not there (already live, or the file changed), it stops before writing anything.

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isKoinosAddress } from '../tools/kit/src/address.js';
import { UPGRADERS } from '../tools/kit/src/upgrade.js';
import { CLAIMS_SHA256 } from '../tools/airdrop-claims/src/claims.js';
import { TEMPLATE_SHA256 as GIFTS_SHA256 } from '../tools/gift-links/src/gifts.js';
import { TEMPLATE_SHA256 as EGGS_SHA256 } from '../tools/egg-hunt/src/egg-hunt.js';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

// Wallets that must never be given as a contract address.
const WALLETS = ['17Ufp79MpoKSppwg6aieg119jQdTSnCgPY', '199cBBMxGYyJpS7Lr5wdEQpCmoPTweD8bB'];

export const CONTRACTS = {
  claims: {
    name: 'Koinos Tools airdrop claims', page: 'airdrop-claims', sha: CLAIMS_SHA256, keysRow: 'Airdrop claims', readinessTool: 'airdrop-claims',
    swaps: (a) => [
      ['tools/airdrop-claims/src/claims.js', "export const CLAIMS_CONTRACTS = Object.freeze({ mainnet: '' });", `export const CLAIMS_CONTRACTS = Object.freeze({ mainnet: '${a}' });`],
    ],
  },
  gifts: {
    name: 'Koinos Tools gift links', page: 'gift-links', sha: GIFTS_SHA256, keysRow: 'Gift links', readinessTool: 'gift-links',
    swaps: (a) => [
      ['tools/gift-links/src/gifts.js', 'export const DEPLOYMENTS = Object.freeze({ mainnet: null });', `export const DEPLOYMENTS = Object.freeze({ mainnet: '${a}' });`],
    ],
  },
  eggs: {
    name: 'Koinos Tools egg basket', page: 'egg-hunt', sha: EGGS_SHA256, keysRow: 'The site\'s egg basket', readinessTool: 'egg-hunt',
    swaps: (a) => [
      ['tools/egg-hunt/src/egg-hunt.js', 'export const BASKETS = Object.freeze({ mainnet: null });', `export const BASKETS = Object.freeze({ mainnet: '${a}' });`],
      ['site/egg-hunt/eggs.json', '"basket": null,', `"basket": "${a}",`],
    ],
  },
};

/** The planned edits for { claims, gifts, eggs } (addresses) -> [{ file, from, to }] plus watchlist entries. */
export function plan(addresses, { date = new Date().toISOString().slice(0, 10) } = {}) {
  const given = Object.entries(addresses).filter(([, a]) => a);
  if (!given.length) throw new Error('Give at least one of --claims, --gifts, --eggs.');
  if (!UPGRADERS.mainnet) throw new Error('UPGRADERS.mainnet is not set: the contracts would read as "danger" on mainnet.');
  const seen = new Set();
  for (const [kind, a] of given) {
    if (!CONTRACTS[kind]) throw new Error(`Unknown contract "${kind}".`);
    if (!isKoinosAddress(a)) throw new Error(`${kind}: ${a} is not a Koinos address (check letters).`);
    if (a === UPGRADERS.mainnet || WALLETS.includes(a)) throw new Error(`${kind}: ${a} is one of Carl's wallets, not a contract.`);
    if (seen.has(a)) throw new Error(`${a} is given twice: each contract has its own address.`);
    seen.add(a);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('--date: YYYY-MM-DD.');
  const edits = [];
  const watch = [];
  for (const [kind, a] of given) {
    const c = CONTRACTS[kind];
    for (const [file, from, to] of c.swaps(a)) edits.push({ file, from, to });
    edits.push({
      file: 'docs/ops/keys-and-addresses.md',
      from: new RegExp(`^\\| ${c.keysRow.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\| after upload \\| (.*) \\| waiting for your upload \\|$`, 'm'),
      to: `| ${c.keysRow} | \`${a}\` | $1 | live since ${date} |`,
    });
    edits.push({
      file: 'docs/mainnet-readiness.md',
      from: new RegExp(`^(\\| \`tools/${c.readinessTool}\` \\([^)]*\\) \\| \`[0-9a-f]{8}…\` \\|) no \\| .* \\|$`, 'm'),
      to: `$1 **live** at \`${a}\` since ${date} | none: only its upgrade wallet \`${UPGRADERS.mainnet}\` can change it, after a 2-day public notice |`,
    });
    watch.push({
      address: a, name: c.name, group: 'app',
      app: { url: `https://koinos-tools.pages.dev/${c.page}/`, site: 'https://koinos-tools.pages.dev/' },
      known: { codeSha256: c.sha, system: false, flags: { call: true, transaction: true, upload: true }, checked: date },
    });
  }
  return { edits, watch };
}

/** Applies a plan to the files under root. Checks every edit first; writes nothing if one does not fit. */
export function apply({ edits, watch }, { root = ROOT, dryRun = false } = {}) {
  const files = new Map();
  const text = (f) => { if (!files.has(f)) files.set(f, readFileSync(new URL(f, `file://${root.endsWith('/') ? root : `${root}/`}`), 'utf8')); return files.get(f); };
  for (const e of edits) {
    const t = text(e.file);
    const hits = typeof e.from === 'string' ? t.split(e.from).length - 1 : (t.match(new RegExp(e.from.source, `${e.from.flags}g`)) ?? []).length;
    if (hits !== 1) throw new Error(`${e.file}: expected the text to change exactly once, found it ${hits} times (${String(e.from).slice(0, 80)}). Nothing was written.`);
    files.set(e.file, t.replace(e.from, e.to));
  }
  const wl = 'site/upgrade-transparency/watchlist.json';
  const list = JSON.parse(text(wl));
  for (const w of watch) {
    if (list.contracts.some((c) => c.address === w.address)) throw new Error(`${wl}: ${w.address} is already watched. Nothing was written.`);
    list.contracts.push(w);
  }
  if (watch.length) files.set(wl, `${JSON.stringify(list, null, 2)}\n`);
  if (!dryRun) for (const [f, t] of files) writeFileSync(new URL(f, `file://${root.endsWith('/') ? root : `${root}/`}`), t);
  return [...files.keys()];
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
  try {
    const p = plan({ claims: arg('claims'), gifts: arg('gifts'), eggs: arg('eggs') }, arg('date') ? { date: arg('date') } : {});
    const changed = apply(p, { dryRun: process.argv.includes('--dry-run') });
    console.log(`${process.argv.includes('--dry-run') ? 'Would change' : 'Changed'}: ${changed.join(', ')}`);
    console.log('Next: node scripts/site-map.js is not needed (tools.json unchanged); run npm test.');
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
