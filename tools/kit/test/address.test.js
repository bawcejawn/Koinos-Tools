import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAddressTypo, isKoinosAddress } from '../src/address.js';

const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';

test('AB-133: isKoinosAddress checks the base58 checksum, not just the letters', () => {
  assert.equal(isKoinosAddress(KOIN), true);
  const typo = `${KOIN.slice(0, -1)}z`;
  assert.equal(isKoinosAddress(typo), false);
  assert.equal(isAddressTypo(typo), true);
  for (const bad of ['', 'hello', '0xabc', null, undefined, `${KOIN}0`]) {
    assert.equal(isKoinosAddress(bad), false);
    assert.equal(isAddressTypo(bad), false);
  }
});
