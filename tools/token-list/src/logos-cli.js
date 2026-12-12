// Writes the open token logo list from the signed token profiles (no network):
//   npm run token-logos            writes site/token-list/logos.json and site/token-list/logos/<address>.<png|jpg|webp>
//   npm run token-logos -- --check fails when the files on disk are not what the profiles give
// `npm run token-profile -- add` runs it for you after adding a profile.

import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildLogos } from './logos.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
export const PROFILES = join(ROOT, 'site', 'token-profile', 'profiles.json');
export const OUT = join(ROOT, 'site', 'token-list');

const indexText = (index) => `${JSON.stringify(index, null, 1)}\n`;

export async function writeLogos({ profiles = PROFILES, out = OUT, check = false, log = console.log } = {}) {
  const { index, files } = await buildLogos(JSON.parse(readFileSync(profiles, 'utf8')));
  const dir = join(out, 'logos');
  const want = new Map(files.map((f) => [f.name, f.bytes]));
  const have = existsSync(dir) ? readdirSync(dir).filter((n) => n !== '.gitkeep') : [];
  if (check) {
    const problems = [];
    const indexFile = join(out, 'logos.json');
    if (!existsSync(indexFile) || readFileSync(indexFile, 'utf8') !== indexText(index)) problems.push('logos.json');
    for (const [name, bytes] of want) {
      if (!have.includes(name) || !Buffer.from(bytes).equals(readFileSync(join(dir, name)))) problems.push(`logos/${name}`);
    }
    for (const name of have) if (!want.has(name)) problems.push(`logos/${name} (not in any signed profile)`);
    if (problems.length) throw new Error(`The logo list is out of date (${problems.join(', ')}). Run: npm run token-logos`);
    log(`${index.logos.length} logos, up to date.`);
    return index.logos.length;
  }
  mkdirSync(dir, { recursive: true });
  for (const name of have) if (!want.has(name)) unlinkSync(join(dir, name));
  for (const [name, bytes] of want) writeFileSync(join(dir, name), bytes);
  writeFileSync(join(out, 'logos.json'), indexText(index));
  log(`${index.logos.length} logos written.`);
  return index.logos.length;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  writeLogos({ check: process.argv.includes('--check') }).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
