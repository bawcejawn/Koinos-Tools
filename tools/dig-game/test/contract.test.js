// The token contract's generated files, fingerprint and safety rules, read from its source. `npm run test:dig-game`
// runs the contract itself on a local chain.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { filesFor } from '../../../scripts/contract-codegen.js';
import * as messages from '../contract/messages.js';
import { DIG_TOKEN_ABI } from '../src/abi.js';
import { TEMPLATE } from '../src/finds.js';

const read = (p) => readFileSync(new URL(`../contract/${p}`, import.meta.url), 'utf8');
const src = read('assembly/DigToken.ts');
const body = (fn) => { const at = src.search(new RegExp(`\\n  ${fn}\\(`)); assert.ok(at > 0, fn); return src.slice(at, src.indexOf('\n  }\n', at)); };

test('generated files match messages.js (run: node scripts/contract-codegen.js tools/dig-game/contract)', () => {
  for (const [file, text] of Object.entries(filesFor(messages))) assert.equal(read(file), text, file);
  assert.ok(src.includes(`export const TEMPLATE = "${TEMPLATE}";`));
  assert.match(read('wasm.sha256'), /^[0-9a-f]{64}\n$/);
});

test('no way to sell or send: no transfer, approve or owner action, and only claim and burn change a balance', () => {
  for (const m of Object.keys(DIG_TOKEN_ABI.methods)) assert.doesNotMatch(m, /transfer|approve|allowance|mint|owner$|pause|withdraw/, m);
  assert.equal(src.split('this.balances.put(').length - 1, 2);
  for (const fn of ['claim', 'burn']) assert.equal(body(fn).split('this.balances.put(').length - 1, 1, fn);
  assert.match(body('authorize'), /authorize_result\(false\)/);
  assert.doesNotMatch(src, /System\.call\(|callContract|setContract/);
});

test('each call makes every check before its first write', () => {
  for (const fn of ['initialize', 'post', 'change_checkers', 'commit_round', 'claim', 'burn']) {
    const b = body(fn);
    const write = b.search(/\.put\(/);
    assert.ok(write > 0 && b.lastIndexOf('System.require') < write && b.lastIndexOf('_require') < write, fn);
  }
});
