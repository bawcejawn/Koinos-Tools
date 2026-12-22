// The set-up box: what it says when the upload was refused by its block, or when nobody could read the result.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describeError } from '../../escrow/src/escrow.js';
import { deployClaims } from '../src/deploy.js';

const app = readFileSync(new URL('../../../site/airdrop-claims/app.js', import.meta.url), 'utf8');
const body = app.slice(app.indexOf('function setupError('), app.indexOf("// The upgrade wallet's box"));
const setupError = new Function('isNetworkError', 'OFFLINE', 'describeError', `${body}\nreturn setupError;`)(() => false, 'offline', describeError);

test('a refused upload says so, never "it was sent, it may have worked"', () => {
  const e = Object.assign(new Error('It failed on chain, so nothing changed (the Mana it used is still spent): no rc'), { revertedInBlock: true });
  assert.match(setupError(e, 'wait'), /failed on chain, so nothing changed/);
  assert.doesNotMatch(setupError(e, 'wait'), /if it shows a contract/);
});

test('an unread result says look first and never invites a second upload', () => {
  assert.match(readFileSync(new URL('../src/deploy.js', import.meta.url), 'utf8'), /retryNote: 'Look the NEW account up[^']*Do not upload again\.'/);
  const e = Object.assign(new Error('It was sent (transaction 0x12), but the result is not confirmed. Look the NEW account up. Do not upload again.'), { unconfirmed: true });
  assert.equal(setupError(e, 'send'), e.message);
  assert.doesNotMatch(setupError(e, 'send'), /trying again/);
  assert.equal(typeof deployClaims, 'function');
});
