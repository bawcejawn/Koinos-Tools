// The shared "Connect wallet" spot (site/assets/wallet.js, Carl 2026-12-06): on every page, with a
// plain line on which wallet is for which chain, covering every chain the cross-chain swap supports.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EVM_CHAINS, KOINOS_ADDRESS, EVM_ADDRESS, short, remembered, rememberedAccounts, cleanAccounts, pickAccount } from '../site/assets/wallet.js';
import { CHAINS } from '../tools/cross-chain-swap/src/chains.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');
const code = read('site/assets/wallet.js');
// a page that only forwards to another page has no scripts at all
const MOVED = ['rpc-nodes'];

test('every page loads the wallet bar once', () => {
  assert.equal((read('site/index.html').match(/<script type="module" src="assets\/wallet\.js"><\/script>/g) ?? []).length, 1, 'hub');
  for (const id of readdirSync(join(root, 'site'))) {
    const file = join('site', id, 'index.html');
    if (!existsSync(join(root, file)) || MOVED.includes(id)) continue;
    assert.equal((read(file).match(/<script type="module" src="\.\.\/assets\/wallet\.js"><\/script>/g) ?? []).length, 1, file);
  }
});

test('the EVM line names every EVM chain the cross-chain swap supports', () => {
  for (const c of Object.values(CHAINS)) {
    if (c.kind !== 'evm' || [31337, 31338].includes(c.chainId)) continue; // the local test chains are not public chains
    assert.ok(EVM_CHAINS.some((name) => c.label.startsWith(name)), `${c.label} is missing from EVM_CHAINS`);
  }
  assert.match(code, /Only for cross-chain swaps/);
});

test('text only, public addresses only, and no key handling', () => {
  assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function|localStorage/);
  assert.doesNotMatch(code, /signTransaction|sendTransaction|privateKey|eth_sign|personal_sign|getSigner/);
  assert.match(code, /never sees your key or seed phrase/);
  // kondor is loaded from this site only
  assert.match(code, /new URL\('\.\.\/lib\/kondor-js\/kondor\.min\.js', import\.meta\.url\)/);
});

test('remembered: only a valid address of the right chain comes back', () => {
  const store = (v) => ({ getItem: () => v });
  const k = '1AdzuXSpC6K9qtXdCBgD5NUpDNwHjMgrc9';
  const e = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
  assert.ok(KOINOS_ADDRESS.test(k) && EVM_ADDRESS.test(e));
  assert.equal(remembered('koinos', store(k)), k);
  assert.equal(remembered('koinos', store(e)), '');
  assert.equal(remembered('evm', store(e)), e);
  assert.equal(remembered('koinos', store('<img src=x>')), '');
  assert.equal(remembered('koinos', { getItem: () => { throw new Error('blocked'); } }), '');
  assert.equal(remembered('koinos', undefined), '');
  assert.equal(short(k), '1AdzuX…grc9');
});

test('address boxes the bar may fill exist and are Koinos address boxes', () => {
  for (const [id, box] of Object.entries({ 'wallet-history': 'owner', 'wallet-scanner': 'owner', portfolio: 'owners', 'mana-calculator': 'who', 'burn-rewards': 'who', 'local-chain': 'fund-address', allowances: 'owner', 'airdrop-claims': 'address' })) {
    assert.match(read(`site/${id}/index.html`), new RegExp(`id="${box}"[^>]*data-wallet-fill="koinos"`), id);
  }
});

test('the header button never replaces a # that carries data (a gift link holds its key there)', () => {
  const code = readFileSync(new URL('../site/assets/wallet.js', import.meta.url), 'utf8');
  assert.match(code, /if \(location\.hash\.includes\('='\)\) own\.scrollIntoView\(\{ block: 'center' \}\);\s*else if \(location\.hash !== `#\$\{own\.id\}`\) location\.hash = own\.id;/);
});

test('account switcher: only real public addresses, no repeats, at most 20, and the earlier pick is kept', () => {
  const K1 = '1AdzuXSpC6K9qtXdCBgD5NUpDNwHjMgrc9';
  const K2 = '1BdzuXSpC6K9qtXdCBgD5NUpDNwHjMgrc9';
  assert.deepEqual(cleanAccounts('koinos', [{ address: K1, name: 'Main' }, { address: K1 }, { address: 'nope' }, null, { address: K2, name: 7 }]),
    [{ address: K1, name: 'Main' }, { address: K2, name: '' }]);
  assert.deepEqual(cleanAccounts('koinos', 'not a list'), []);
  assert.equal(cleanAccounts('koinos', [{ address: K1, name: 'x'.repeat(99) }])[0].name.length, 40);
  const many = Array.from({ length: 30 }, (_, i) => `0x${i.toString(16).padStart(40, '0')}`);
  assert.equal(cleanAccounts('evm', many).length, 20);
  assert.deepEqual(cleanAccounts('evm', [K1]), [], 'a Koinos address is not an EVM account');
  const accounts = cleanAccounts('koinos', [{ address: K1 }, { address: K2 }]);
  assert.equal(pickAccount(accounts, K2), K2);
  assert.equal(pickAccount(accounts, ''), K1);
  assert.equal(pickAccount([], K1), '');
  const store = (v) => ({ getItem: () => v });
  assert.deepEqual(rememberedAccounts('koinos', store(JSON.stringify([{ address: K2 }, { address: '<b>' }]))), [{ address: K2, name: '' }]);
  assert.deepEqual(rememberedAccounts('koinos', store('{broken')), []);
  assert.doesNotMatch(code, /innerHTML/);
});
