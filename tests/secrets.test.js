import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { isWif, scanRepo, scanText } from '../scripts/check-secrets.js';

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const sha256 = (b) => createHash('sha256').update(b).digest();

// Builds a throwaway WIF at test time, so no key-shaped text lives in this file.
function makeWif(compressed) {
  const body = Buffer.concat([Buffer.from([0x80]), randomBytes(32), compressed ? Buffer.from([1]) : Buffer.alloc(0)]);
  const full = Buffer.concat([body, sha256(sha256(body)).subarray(0, 4)]);
  let n = BigInt('0x' + full.toString('hex'));
  let out = '';
  while (n > 0n) {
    out = BASE58[Number(n % 58n)] + out;
    n /= 58n;
  }
  return out;
}

test('the repository contains no secrets', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const findings = scanRepo(root);
  assert.deepEqual(findings, [], `Possible secrets: ${JSON.stringify(findings, null, 2)}`);
});

test('detects real WIF keys, compressed and uncompressed', () => {
  for (const compressed of [false, true]) {
    const wif = makeWif(compressed);
    assert.ok(isWif(wif));
    assert.deepEqual(scanText(`const key = "${wif}";`).map((f) => f.rule), ['WIF private key']);
  }
});

test('ignores WIF-shaped text with a bad checksum', () => {
  const wif = makeWif(true);
  const last = wif.at(-1) === '2' ? '3' : '2';
  const broken = wif.slice(0, -1) + last;
  assert.equal(isWif(broken), false);
  assert.deepEqual(scanText(broken), []);
});

test('ignores Koinos addresses', () => {
  // The KOIN token contract address on mainnet: public, not a secret.
  assert.deepEqual(scanText('15DJN4a8SgrbGhhGksSBASiSYjGnMU8dGL'), []);
});

test('detects PEM private keys', () => {
  const pem = ['-----BEGIN', 'EC PRIVATE', 'KEY-----'].join(' ');
  assert.equal(scanText(pem)[0].rule, 'PEM private key');
});

test('detects labelled hex private keys but not transaction ids', () => {
  const hex = randomBytes(32).toString('hex');
  assert.equal(scanText(`private_key = "${hex}"`).length, 1);
  assert.deepEqual(scanText(`tx_id: "0x1220${hex}"`), []);
});

test('detects GitHub tokens', () => {
  const token = 'gh' + 'p_' + 'a'.repeat(36);
  assert.equal(scanText(token)[0].rule, 'GitHub token');
});

test('detects quoted 12 and 24 word phrases but not normal sentences', () => {
  const words = (n) => Array.from({ length: n }, (_, i) => ['apple', 'river', 'stone', 'cloud'][i % 4]).join(' ');
  assert.equal(scanText(`"${words(12)}"`)[0].rule, 'possible seed phrase');
  assert.equal(scanText(`'${words(24)}'`)[0].rule, 'possible seed phrase');
  assert.deepEqual(scanText(`"${words(11)}"`), []);
  assert.deepEqual(scanText('"Hello, this is a normal sentence with Capitals and punctuation."'), []);
});

test('reports the line number', () => {
  const pem = ['-----BEGIN', 'PRIVATE', 'KEY-----'].join(' ');
  assert.equal(scanText(`a\nb\n${pem}`)[0].line, 3);
});
