// Measures what common actions cost in Mana on mainnet, from the receipts of the newest blocks, and
// writes site/mana-calculator/data/costs.json for the page. Run by .github/workflows/pages.yml with
// the site (every 30 minutes), and by anyone:
//   npm run mana-costs -- --out site/mana-calculator/data [--previous <costs.json URL or file>]
//                         [--blocks 3000] [--node https://api.koinos.io]
// READ ONLY: it only reads public blocks; nothing is signed or sent.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { DEFAULT_NODES } from './chain.js';
import { COSTS_FORMAT, validateCostsFile } from './costs.js';
import { MAX_BLOCKS, measure } from './measure.js';

export { measure };

// The previous file: from the published site (https only) or a file. Missing or broken: start again.
export async function loadPrevious(source, { fetchImpl = globalThis.fetch, log = console.log } = {}) {
  if (!source) return null;
  try {
    let file;
    if (/^https:\/\//.test(source)) {
      const res = await fetchImpl(source, { signal: AbortSignal.timeout(15_000) });
      if (res.status === 404) {
        log('No earlier costs were published yet: starting fresh.');
        return null;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      file = await res.json();
    } else {
      file = JSON.parse(readFileSync(source, 'utf8'));
    }
    const problems = validateCostsFile(file);
    if (problems.length) throw new Error(problems.slice(0, 3).join('; '));
    return file;
  } catch (e) {
    log(`WARNING: could not use the earlier costs (${e.message}); starting fresh.`);
    return null;
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      out: { type: 'string' },
      previous: { type: 'string' },
      blocks: { type: 'string', default: '3000' },
      node: { type: 'string', multiple: true },
    },
  });
  const blocks = Number(values.blocks);
  if (!Number.isInteger(blocks) || blocks < 1 || blocks > MAX_BLOCKS) throw new Error(`--blocks must be a whole number from 1 to ${MAX_BLOCKS}`);
  const previous = await loadPrevious(values.previous);
  const file = await measure({ nodes: values.node?.length ? values.node : DEFAULT_NODES, previous, blocks });
  for (const c of file.costs) {
    const show = (rc) => (rc === null ? '–' : `${(rc / 1e8).toFixed(4)} Mana`);
    console.log(`${c.name.padEnd(34)} ${String(c.count).padStart(4)} seen   typical ${show(c.median)}   high ${show(c.high)}`);
  }
  if (values.out) {
    mkdirSync(values.out, { recursive: true });
    writeFileSync(join(values.out, 'costs.json'), `${JSON.stringify(file)}\n`);
    console.log(`Wrote ${join(values.out, 'costs.json')} (${COSTS_FORMAT}).`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
}
