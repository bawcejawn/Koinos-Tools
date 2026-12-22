// Writes site/egg-hunt/eggs.json: the eggs of this site's basket (BASKETS.mainnet) that hide on a page and can be
// found now, so every page can draw its egg from a file on its own site, with no node read. READ ONLY.
// A job on the owner's computer runs it before each site update; with no basket yet it writes an empty list.
//   npm run egg-hunt:eggs -- --out site/egg-hunt/eggs.json
import { renameSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createReader } from '../../kit/src/chain-read.js';
import { siteEggsFile } from './egg-hunt.js';

export async function writeEggsFile({ out, reader = createReader({ network: 'mainnet' }), basket } = {}) {
  const data = await siteEggsFile(reader, basket === undefined ? {} : { basket });
  const text = `${JSON.stringify(data, null, 2)}\n`;
  writeFileSync(`${out}.part`, text);
  renameSync(`${out}.part`, out); // never a half-written file
  return data;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const at = process.argv.indexOf('--out');
  const out = at > 0 ? process.argv[at + 1] : 'site/egg-hunt/eggs.json';
  const data = await writeEggsFile({ out });
  console.log(`${out}: ${data.eggs.length} egg${data.eggs.length === 1 ? '' : 's'} on pages (basket ${data.basket ?? 'not set up yet'})`);
}
