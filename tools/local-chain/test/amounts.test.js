import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { Signer } from 'koilib';
import { MAX_GRANT, TX_RC_CAP, assertAddress, isAddress, rcLimitFor, toSatoshi } from '../src/local-chain.js';

test('whole-token amounts become satoshi (8 decimals)', () => {
  assert.equal(toSatoshi('1'), '100000000');
  assert.equal(toSatoshi('12.5'), '1250000000');
  assert.equal(toSatoshi('0.00000001'), '1');
  assert.equal(toSatoshi('0'), '0');
  assert.equal(toSatoshi(1000), '100000000000');
  assert.equal(toSatoshi(0.1), '10000000'); // numbers from JSON
  assert.throws(() => toSatoshi(1e-8), /plain positive number/); // String(1e-8) is "1e-8"
  assert.throws(() => toSatoshi(-1), /plain positive number/);
  assert.equal(toSatoshi(String(MAX_GRANT)), (MAX_GRANT * 100000000n).toString());
});

test('bad amounts are refused', () => {
  for (const bad of ['-1', '1e3', 'abc', '', ' ', '1.2.3', '0x10', 'Infinity', 'NaN', '1,000']) {
    assert.throws(() => toSatoshi(bad), /plain positive number/, bad);
  }
  assert.throws(() => toSatoshi('0.000000001'), /decimal places/);
  assert.throws(() => toSatoshi(String(MAX_GRANT + 1n)), /limit/);
  assert.throws(() => toSatoshi('99999999999999999'), /plain positive number|limit/);
});

test('addresses are checked, checksum included', () => {
  const good = new Signer({ privateKey: randomBytes(32) }).getAddress();
  assert.ok(isAddress(good));
  const flipped = good.slice(0, -1) + (good.endsWith('a') ? 'b' : 'a');
  for (const bad of [flipped, '', 'nope', 42, null, undefined, `${good} `, '0'.repeat(34), good + good]) {
    assert.equal(isAddress(bad), false, String(bad));
  }
  assert.throws(() => assertAddress(flipped), /valid Koinos address/);
});

test('each transaction asks for at most 2,000 Mana or 95% of what the payer has', () => {
  assert.equal(rcLimitFor('100'), '95');
  assert.equal(rcLimitFor('0'), '0');
  assert.equal(rcLimitFor((TX_RC_CAP * 10n).toString()), TX_RC_CAP.toString());
});
