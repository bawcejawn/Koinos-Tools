// Static checks for scan.ps1, the one-paste Windows contract scan. The real runs are in the
// Windows CI job (installer-windows), against a small fake node.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { lines } from '../../../scripts/installer-pin.js';

const text = readFileSync(fileURLToPath(new URL('../scan.ps1', import.meta.url)), 'utf8');
const README = readFileSync(fileURLToPath(new URL('../README.md', import.meta.url)), 'utf8');
export const LINE = lines().scan;

test('scan.ps1 is plain ASCII (Windows PowerShell 5.1 misreads other characters)', () => {
  assert.doesNotMatch(text, /[^\x00-\x7F]/);
});

test('scan.ps1 only reads from the node, downloads only this repo and never changes policy', () => {
  for (const url of [...text.matchAll(/https?:\/\/[^\s'")`]+/g)].map((m) => m[0])) {
    assert.match(url, /^(https:\/\/(gitlab\.com\/bawcejawn-group\/koinos-tools\/|gitlab\.com\/api\/v4\/projects\/90164035\/repository\/archive\.zip\?sha=\$Commit$|nodejs\.org$)|http:\/\/(127\.0\.0\.1:|192\.168\.1\.20:|<address>:<port>$))/, url);
  }
  assert.deepEqual([...text.matchAll(/Invoke-WebRequest -Uri (\S+)/g)].map((m) => m[1]), ['$ZipUrl']);
  // The only node calls this script makes itself: two read methods, through one guarded function.
  assert.deepEqual([...text.matchAll(/Invoke-RestMethod -Uri (\S+)/g)].map((m) => m[1]), ['$NodeUrl']);
  assert.match(text, /\[ValidateSet\('chain\.get_chain_id', 'chain\.get_head_info'\)\]/);
  const methods = [...text.matchAll(/Ask-Node '([^']+)'/g)].map((m) => m[1]).sort();
  assert.deepEqual([...new Set(methods)], ['chain.get_chain_id', 'chain.get_head_info']);
  assert.doesNotMatch(text, /Set-ExecutionPolicy|&\s*'?docker|Quiet 'docker'|Read-Host|private.?key|seed phrase|password/i);
  assert.match(text, /--ignore-scripts/);
  assert.match(text, /\$Npm = 'npm\.cmd'/);
  assert.match(text, /if \(\$chain -ne \$Mainnet\)/, 'stops unless the node is mainnet');
  assert.match(text, /Rename-Item -LiteralPath \$InstallDir/, 'replaces only its own folder, rename first');
  assert.match(text, /'Koinos-Tools-Scan-Data'/, 'progress lives outside the code folder, so a rerun carries on');
  assert.match(text, /& node @scanArgs/, 'runs node.exe directly so Ctrl+C stops cleanly');
});

test('the README shows the pinned line, and the script header points to it', () => {
  assert.match(text, /Paste the one line from tools\/token-list\/README\.md/);
  assert.ok(README.includes(LINE), 'tools/token-list/README.md');
});
