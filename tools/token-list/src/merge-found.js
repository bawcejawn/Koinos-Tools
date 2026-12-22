// Adds the tokens a discovery report found (discover.js) to a token list, in neutral tiers:
//   - a token whose code is exactly one of the list's codeTemplates -> tier "known-code";
//   - any other token that answered as a token                       -> tier "unreviewed";
//   - a token whose symbol reads like a verified token's             -> a look-alike, never a token;
//   - an address that did not answer as a token                      -> left out, and reported.
// Verified entries are never changed, except that their code fingerprint is added when found.
// Pure function plus a small CLI:
//   node tools/token-list/src/merge-found.js found-tokens.json   (rewrites site/token-list/mainnet.json)

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { KOINOS_ADDRESS, look, readsLike, tierOf, validateList } from './token-list.js';

const SOURCE_LINKS = {
  'koindx-pools': (f) => ({ name: `KoinDX pool${f.pools === 1 ? '' : 's'} (${f.pools})`, url: 'https://koindx.com' }),
  'koincity-stakes': (f) => ({ name: `KoinCity stake pool${f.stakePools === 1 ? '' : 's'} (${f.stakePools})`, url: 'https://koinos-tools.pages.dev/koincity-stakes/' }),
};
const CONTROL = /\p{C}/gu;

export function mergeFound(list, report, { date = String(report.readAt ?? '').slice(0, 10) } = {}) {
  const out = structuredClone(list);
  const skipped = [];
  const templates = new Set((out.codeTemplates ?? []).map((c) => c.codeSha256));
  const byAddress = new Map(out.tokens.map((t) => [t.address, t]));
  const lookalikeAt = new Set((out.lookalikes ?? []).map((l) => l.address));
  const verified = out.tokens.filter((t) => tierOf(t) === 'verified');
  out.lookalikes ??= [];

  for (const found of report.tokens ?? []) {
    const address = String(found.address ?? '');
    if (!KOINOS_ADDRESS.test(address)) continue;
    const listed = byAddress.get(address);
    if (listed) {
      if (found.codeSha256 && !listed.codeSha256) listed.codeSha256 = found.codeSha256;
      continue;
    }
    if (lookalikeAt.has(address)) continue;
    if (found.error) { skipped.push(`${address}: did not answer as a token (${found.error})`); continue; }
    const symbol = String(found.symbol ?? '').replace(CONTROL, '').trim().slice(0, 32);
    const name = String(found.name ?? '').replace(CONTROL, '').trim().slice(0, 64) || symbol;
    if (!symbol) { skipped.push(`${address}: empty symbol`); continue; }
    if (!Number.isInteger(found.decimals) || found.decimals < 0 || found.decimals > 18) { skipped.push(`${address}: decimals ${found.decimals}`); continue; }
    const sources = (found.foundIn ?? []).map((f) => SOURCE_LINKS[f.source]?.(f)).filter(Boolean);
    if (!sources.length) { skipped.push(`${address}: no known source`); continue; }
    const real = verified.find((t) => look(t.symbol) === look(symbol)) ?? verified.find((t) => readsLike(symbol, t.symbol));
    if (real) {
      out.lookalikes.push({
        chain: 'koinos', address, symbol, looksLike: real.address,
        reason: `Uses a name that reads like ${real.symbol}, at a different address. Found on chain; not the verified ${real.symbol}.`,
        sources, checked: date,
      });
      lookalikeAt.add(address);
      continue;
    }
    const entry = { address, symbol, name, decimals: found.decimals, tier: templates.has(found.codeSha256) ? 'known-code' : 'unreviewed' };
    if (found.codeSha256) entry.codeSha256 = found.codeSha256;
    if (/-LP$/i.test(symbol)) entry.note = 'A pool share (LP) token: it stands for a share of a liquidity pool.';
    entry.sources = sources;
    entry.checked = date;
    out.tokens.push(entry);
    byAddress.set(address, entry);
  }
  return { list: out, skipped, problems: validateList(out) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const listPath = fileURLToPath(new URL('../../../site/token-list/mainnet.json', import.meta.url));
  const report = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  const { list, skipped, problems } = mergeFound(JSON.parse(readFileSync(listPath, 'utf8')), report);
  for (const s of skipped) console.log(`skipped ${s}`);
  if (problems.length) {
    for (const p of problems) console.error(`PROBLEM: ${p}`);
    process.exitCode = 1;
  } else {
    writeFileSync(listPath, JSON.stringify(list, null, 2) + '\n');
    console.log(`List now has ${list.tokens.length} tokens and ${list.lookalikes.length} look-alikes.`);
  }
}
