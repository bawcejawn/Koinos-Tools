import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8').replace(/\r\n/g, '\n');
const patch = read('docs/upstream/koilib/provider-timeout.patch');

// koilib's published package ships its TypeScript source; the patch is made against it.
const require = createRequire(import.meta.url);
const koilibDir = dirname(require.resolve('koilib/package.json'));
const providerTs = readFileSync(join(koilibDir, 'src', 'Provider.ts'), 'utf8').replace(/\r\n/g, '\n');

function files(text) {
  return [...text.matchAll(/^diff --git a\/(\S+) b\/\S+$/gm)].map((m) => m[1]);
}

test('the upstream patch touches only Provider.ts and adds its test', () => {
  assert.deepEqual(files(patch), ['src/Provider.ts', 'tests/provider.spec.ts']);
});

test('every line the patch removes or keeps as context is in koilib 10.0.0 Provider.ts, in order', () => {
  const section = patch.split(/^diff --git /m).find((s) => s.startsWith('a/src/Provider.ts'));
  const hunks = section.split(/^@@ .* @@.*$/m).slice(1);
  assert.ok(hunks.length > 0);
  let from = 0;
  for (const hunk of hunks) {
    const old = hunk.replace(/\n$/, '').split('\n').filter((l) => l.startsWith(' ') || l.startsWith('-') || l === '')
      .map((l) => l.slice(1)).join('\n');
    const at = providerTs.indexOf(old.replace(/^\n/, ''), from);
    assert.ok(at >= 0, `hunk does not match koilib source:\n${old.slice(0, 200)}`);
    from = at;
  }
});

test('the patch keeps the old behaviour by default and adds the promised pieces', () => {
  assert.match(patch, /^\+ {2}constructor\(rpcNodes: string \| string\[\], options\?: ProviderOptions\)/m);
  assert.match(patch, /^\+export class NodeError extends Error/m);
  assert.match(patch, /^\+ {2}async getReservedAccountRc\(account: string\)/m);
  assert.match(patch, /"mempool\.get_reserved_account_rc"/);
  assert.match(patch, /if \(isSubmit\) throw e;/);
  assert.doesNotMatch(patch, /^\+.*(private key|seed|mnemonic)/im);
});

test('the proposal names the koilib commit the patch was made against and says nothing was posted', () => {
  const doc = read('docs/upstream/koilib-proposal.md');
  assert.match(doc, /cae4d65/);
  assert.match(doc, /nothing here has been posted to koilib/i);
  assert.match(doc, /\(koilib\/provider-timeout\.patch\)/);
  assert.equal(JSON.parse(read('package.json')).dependencies.koilib, '10.0.0');
});
