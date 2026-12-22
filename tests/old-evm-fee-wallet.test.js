// Carl, 2026-12-16 (A Few Pools audit): the EVM fee wallet 0x4E89...1BfF is not one of his wallets, so it is named
// nowhere in this repo, and neither is the first Base escrow (0xeE97...08a7), whose fee wallet is fixed to it. The
// fee wallet an EVM escrow must pay is EVM_FEE_WALLET (tools/escrow/src/evm-escrow.js). The two addresses are glued
// from halves here, so this file does not name them either.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const GONE = [`${'4e898b4dbbb48360'}${'a1a9ffa3eb9d9f167f891bff'}`, `${'ee974e00e1bc9cf3'}${'8bb6315c801076a9183e08a7'}`];

// Every file git knows or would add; in a copy without .git (the starter kit's test makes one), every file there is.
function repoFiles() {
  try {
    return execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\0').filter(Boolean);
  } catch {
    const walk = (dir) => readdirSync(join(ROOT, dir), { withFileTypes: true }).filter((e) => !['node_modules', '.git', 'test-results'].includes(e.name))
      .flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
    return walk('');
  }
}

test('the old EVM fee wallet and the old Base escrow are named in no file', () => {
  const files = repoFiles();
  assert.ok(files.length > 500, `only ${files.length} files found`);
  const bad = [];
  for (const f of files) {
    let text;
    try { text = readFileSync(join(ROOT, f), 'utf8').toLowerCase(); } catch { continue; }
    for (const g of GONE) if (text.includes(g)) bad.push(`${f}: 0x${g.slice(0, 6)}…`);
  }
  assert.deepEqual(bad, []);
});

test('the guard sees an address in any case', () => {
  const planted = `feeTo: '0x${'4E898B4dBBB48360'}${'a1A9fFa3Eb9d9f167F891BfF'}'`.toLowerCase();
  assert.ok(GONE.some((g) => planted.includes(g)));
});
