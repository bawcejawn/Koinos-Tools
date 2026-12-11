// Lists token profiles on this site (no network):
//   npm run token-profile -- add "<profile link>"   checks the profile, then adds it to site/token-profile/profiles.json
//   npm run token-profile -- check                  checks every listed profile
// A profile goes in only when the token's own address signed it and its logo matches; the page checks again.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FORMAT, addListed, readListed, readProfileLink } from './token-profile.js';
import { writeLogos } from '../../token-list/src/logos-cli.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
export const FILE = join(ROOT, 'site', 'token-profile', 'profiles.json');

export async function run(args, { file = FILE, log = console.log } = {}) {
  const data = JSON.parse(readFileSync(file, 'utf8'));
  if (args[0] === 'check') {
    const { profiles, dropped } = await readListed(data);
    if (data.format !== FORMAT || dropped) throw new Error(`${dropped} listed profile(s) do not check out.`);
    log(`${profiles.length} profiles check out.`);
    return profiles.length;
  }
  if (args[0] === 'add' && args[1]) {
    const hash = args[1].includes('#') ? args[1].slice(args[1].indexOf('#')) : args[1];
    const entry = readProfileLink(hash);
    if (!entry) throw new Error('That is not a profile link (it needs the part after #p=).');
    const out = await addListed(data, entry);
    writeFileSync(file, `${JSON.stringify(out, null, 1)}\n`);
    log(`Added. ${out.profiles.length} profiles listed.`);
    if (file === FILE) await writeLogos({ log });
    return out.profiles.length;
  }
  throw new Error('Use: add "<profile link>", or check');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  run(process.argv.slice(2)).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
