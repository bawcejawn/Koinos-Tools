// The cross-chain swaps page: text only, no key fields, signs only in the person's wallets, links carry no nodes,
// and the site build ships what it imports.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/cross-chain-swap/index.html');
const app = read('site/cross-chain-swap/app.js');
const libs = ['swap.js', 'evm.js', 'koinos.js', 'chains.js', 'keccak.js'].map((f) => read(`tools/cross-chain-swap/src/${f}`));

test('chain, link and person data are shown as text only, and there are no key or seed fields', () => {
  for (const code of [app, ...libs]) {
    assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
    assert.doesNotMatch(code, /privateKey|sessionStorage|eth_sign\b|personal_sign|signTypedData/i);
  }
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
  const fields = [...page.matchAll(/<(input|textarea)\b[^>]*>/g)].map((m) => m[0]);
  assert.ok(fields.length >= 10);
  for (const f of fields) assert.doesNotMatch(f, /seed|phrase|password|mnemonic|secret|wif|private/i, f);
  assert.match(page, /never asks for a\s+private key or seed phrase/);
});

test('the swap secret and the offer made are kept only in this browser; the maker trusts them, not a reply link', () => {
  assert.deepEqual([...new Set([...app.matchAll(/localStorage\.(\w+)\b/g)].map((m) => m[1]))].sort(), ['getItem', 'key', 'length', 'setItem']);
  assert.match(app, /localStorage\.setItem\(SECRET_KEY\(hashlock\), JSON\.stringify\(made\)\)/);
  assert.match(app, /const SECRET_PREFIX = 'koinos-tools:cross-chain-swap:secret:';/);
  assert.doesNotMatch(app, /searchParams\.set\('(secret|s)'/);
  // saved before the wallet opens, so a lost page still has the secret
  assert.ok(app.indexOf('saveMade(hashlock, { secret, offer: terms })') < app.indexOf('await lockOn(f.give'));
  assert.match(app, /if \(isMaker && !sameTerms\(made\.offer, offer\)\) \{\s*throw/);
});

test('the taker locks only for one of their own wallets, and unknown tokens need a ticked warning', () => {
  assert.match(app, /if \(!isMine\(s\.give, s\.offer\.takerReceive\)\)/);
  assert.match(app, /'Lock my side', 'take', async \(\) => \{\s*riskAccepted\(\);/);
  assert.match(app, /'Claim', 'claim-want', async \(\) => \{\s*riskAccepted\(\);/);
  assert.match(page, /id="risk-box" hidden/);
});

test('links carry the offer only: never a node, so nobody can point the page at a node that lies', () => {
  const sets = [...app.matchAll(/searchParams\.set\('([^']+)'/g)].map((m) => m[1]).sort();
  assert.deepEqual(sets, ['offer', 'taker']);
  const gets = [...app.matchAll(/(?:searchParams|params)\.get\('([^']+)'\)/g)].map((m) => m[1]);
  for (const g of gets) assert.ok(['offer', 'taker'].includes(g), g);
});

test('signing: Kondor for Koinos, the EIP-1193 wallet for EVM; reads never go through the wallet', () => {
  assert.match(app, /window\.kondor\.getSigner\(/);
  assert.match(app, /sendEvmTx\(\{ wallet: window\.ethereum,/);
  assert.doesNotMatch(app, /submit_transaction|eth_sendRawTransaction/);
  assert.doesNotMatch(app, /ethereum\.request\(\{ method: 'eth_(call|getBalance|getCode)'/);
  // EVM approvals are for the exact amount, never unlimited
  assert.match(app, /buildEvmApprove\(token, contract, amount\)/);
  assert.doesNotMatch(app, /MaxUint|2n \*\* 256n|ffffffffffffffff/i);
});

test('every swap contract is checked by its code fingerprint before use', () => {
  assert.match(app, /readEvmHtlc\(/);
  assert.match(app, /readKoinosHtlc\(/);
  const koinos = libs[2];
  assert.match(koinos, /TEMPLATE_CODE\[/);
  assert.match(libs[1], /RUNTIME_CODE\[/);
});

test('scripts: pinned bundles from this site, the koilib import map, no inline code except the hashed import map', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../lib/long/index.js', '../lib/koilib/koinos.min.js', '../lib/kondor-js/kondor.min.js', '../assets/copy.js', 'app.js', '../assets/wizard.js', '../assets/wallet.js']);
  const csp = page.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /default-src 'none'/);
  assert.doesNotMatch(csp, /unsafe-inline/);
  assert.match(csp, /'sha256-AVX2gRJQGtKH3HeqtHLA\/bOSHL2xzMBpOeHg27Bjj7M='/);
});

test('every element the script uses is on the page', () => {
  const ids = new Set([...page.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  for (const [, id] of app.matchAll(/\$\('([^']+)'\)/g)) assert.ok(ids.has(id), id);
});

test('the site build copies the library and everything it imports', () => {
  for (const code of libs) {
    for (const [, dir] of code.matchAll(/from '\.\.\/\.\.\/([^/]+)\/src\/[^']+'/g)) assert.ok(TOOL_SOURCES.includes(`tools/${dir}/src`), dir);
  }
  for (const [, dir] of app.matchAll(/from '\.\.\/lib\/(tools\/[^/]+\/src)\//g)) assert.ok(TOOL_SOURCES.includes(dir), dir);
});

test('deploy: the published builds come from this site; the Koinos one is checked against its fingerprint first', async () => {
  const { BUILT_CODE } = await import('../../../scripts/build-site.js');
  assert.match(app, /fetch\('\.\.\/lib\/cross-chain-swap\/htlc\.wasm'\)/);
  assert.match(app, /if \(sha !== TEMPLATE_SHA256\) throw/);
  assert.match(app, /fetch\('\.\.\/lib\/cross-chain-swap\/HtlcSwap\.json'\)/);
  assert.ok(BUILT_CODE.some(([from, to]) => from === 'tools/cross-chain-swap/contract/build/htlc.wasm' && to === 'cross-chain-swap/htlc.wasm'));
  assert.ok(BUILT_CODE.some(([from, to]) => from === 'tools/cross-chain-swap/evm/build/HtlcSwap.json' && to === 'cross-chain-swap/HtlcSwap.json'));
  assert.match(app, /Pick a NEW account, not your own wallet/);
  const pages = read('.github/workflows/pages.yml');
  assert.ok(pages.indexOf('npm run build:htlc-contract') < pages.indexOf('npm run build:site'));
  assert.ok(pages.indexOf('npm run build:htlc-evm') < pages.indexOf('npm run build:site'));
});

test('the maker records a claim attempt before sending, so a failed claim can be retried', () => {
  const at = app.indexOf("saveMade(offer.hashlock, { ...saved, claimTried: true })");
  assert.ok(at > 0 && at < app.indexOf('await claimOrRefund(s.want, offer.want.contract, s.takerLock.id, s.secret'));
  assert.match(app, /checkTakerLock\(offer, s\.takerLock, s\.wantNow, \{ retry: s\.claimTried \}\)/);
});
