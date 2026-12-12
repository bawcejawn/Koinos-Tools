// Checks the bug bounty list (no network):  npm run bug-bounty -- check
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { validateBounties } from './bug-bounty.js';

export const FILE = fileURLToPath(new URL('../../../site/bug-bounty/bounties.json', import.meta.url));

export function check(file = FILE, log = console.log) {
  const data = JSON.parse(readFileSync(file, 'utf8'));
  const problems = validateBounties(data);
  if (problems.length) throw new Error(problems.join('\n'));
  log(`${data.bounties.length} bounties check out.`);
  return data.bounties.length;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    if (process.argv[2] !== 'check') throw new Error('Use: npm run bug-bounty -- check');
    check();
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
