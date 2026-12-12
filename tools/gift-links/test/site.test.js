// The Gift links page: text only, no key fields, the gift key only in memory and in the link's #, the wallet
// signs every transaction, scripts and contract code from this site only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BUILT_CODE, TOOL_SOURCES } from '../../../scripts/build-site.js';
import { DEFAULTS } from '../../local-chain/src/local-chain.js';
import { NETWORKS } from '../src/gifts.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/gift-links/index.html');
const app = read('site/gift-links/app.js');
const lib = read('tools/gift-links/src/gifts.js');
const code = (text) => text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

test('everything from a link, the chain or a person is shown as text', () => {
  for (const c of [app, lib]) assert.doesNotMatch(code(c), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
  assert.doesNotMatch(code(app), /createSvgTag|createImgTag|createTableTag|createDataURL/, 'the QR library\'s HTML helpers are never used');
});

test('no key or seed fields; the wallet\'s key is never asked for; transactions are signed only in Kondor', () => {
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
  for (const m of page.matchAll(/<(input|textarea|label)\b[^>]*>([^<]*)/g)) assert.doesNotMatch(m[0], /seed|phrase|password|mnemonic|secret|wif|private/i, m[0]);
  assert.match(page, /never asks for your wallet's key or seed phrase/);
  assert.match(app, /walletSigner\(/);
  assert.match(app, /sendTransaction\(\) \{\s*throw new Error/);
  assert.doesNotMatch(code(app), /\.send\(|submit_transaction|privateKey|fromWif|fromSeed/);
  assert.doesNotMatch(code(lib), /fromWif|fromSeed|signTransaction\(/);
  // The one transaction this file signs itself: a free claim, signed by the gift's throwaway key, paid by the gift.
  const free = code(lib.slice(lib.indexOf('export async function claimGiftFree'), lib.indexOf('/** Takes a gift back to its giver')));
  const rest = code(lib.replace(lib.slice(lib.indexOf('export async function claimGiftFree'), lib.indexOf('/** Takes a gift back to its giver')), ''));
  assert.doesNotMatch(rest, /\.send\(|transaction\.sign\(/, 'no other transaction is signed or sent here');
  assert.match(free, /new Signer\(\{ privateKey: toHex\(link\.key\), provider, chainId \}\)/);
  assert.match(free, /options: \{ chainId, payer: link\.contract, payee: link\.address, nonce, rcLimit: String\(rcLimit\) \}/);
  assert.match(free, /h\.payer !== link\.contract \|\| h\.payee !== link\.address \|\| h\.nonce !== nonce \|\| String\(h\.rc_limit\) !== String\(rcLimit\) \|\| transaction\.transaction\.operations\.length !== 1/);
  assert.ok(free.indexOf('h.payer !== link.contract') < free.indexOf('transaction.sign()'), 'the header is checked before signing');
  assert.ok(free.indexOf('not the gift you were shown') < free.indexOf('signClaim('));
  assert.ok(free.indexOf('unverifiedTokens([gift.token], network, verified)') < free.indexOf('signClaim('));
});

test('the gift key: made with getRandomValues, used only to sign a claim, kept in memory and only after the # of the link', () => {
  assert.match(lib, /globalThis\.crypto\.getRandomValues\(new Uint8Array\(n\)\)/);
  assert.equal([...code(lib).matchAll(/new Signer\(/g)].length, 5, 'make, address, sign the gift, sign a claim, sign a free claim');
  assert.equal([...code(lib).matchAll(/\.signHash\(/g)].length, 2);
  assert.match(lib, /\.signHash\(await createDigest\(what\)\)/);
  assert.match(lib, /\.signHash\(await claimDigest\(/);
  assert.doesNotMatch(code(lib), /localStorage|sessionStorage|indexedDB|document\.cookie/);
  // the page reads the address book (like Pay me links) and stores nothing itself: never the gift key
  assert.doesNotMatch(code(app), /sessionStorage|indexedDB|document\.cookie|setItem|storeBook|saveEntry/);
  assert.deepEqual([...code(app).matchAll(/localStorage/g)].length, 1, 'only bookStorage() touches it');
  assert.match(app, /function bookStorage\(\) \{\s*try \{\s*return window\.localStorage;/);
  assert.match(lib, /url\.search = '';\s*url\.hash = `gift=/);
  assert.match(page, /<meta name="referrer" content="no-referrer">/);
});

test('scripts and the contract code come from this site, checked against the pinned fingerprint', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../lib/long/index.js', '../lib/koilib/koinos.min.js', '../lib/kondor-js/kondor.min.js', '../assets/copy.js', 'app.js', '../assets/wallet.js']);
  const csp = page.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /default-src 'none'/);
  assert.doesNotMatch(csp, /unsafe-inline/);
  assert.match(app, /fetch\('\.\.\/lib\/gift-links\/gifts\.wasm'\)/);
  assert.match(app, /await sha256Hex\(bytes\) !== TEMPLATE_SHA256/);
  assert.ok(BUILT_CODE.some(([from, to]) => from === 'tools/gift-links/contract/build/gifts.wasm' && to === 'gift-links/gifts.wasm'));
  const imports = [...lib.matchAll(/from '\.\.\/\.\.\/([^/]+)\/src\/[^']+'/g)].map((m) => `tools/${m[1]}/src`);
  for (const dir of ['tools/gift-links/src', ...imports]) assert.ok(TOOL_SOURCES.includes(dir), dir);
});

test('nodes: mainnet is the official node, local is the kit; outside links open safely', () => {
  assert.equal(NETWORKS.mainnet.rpc, 'https://api.koinos.io');
  assert.equal(NETWORKS.local.rpc, `http://127.0.0.1:${DEFAULTS.rpcPort}`);
  for (const m of page.matchAll(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>/g)) {
    if (!m[1].startsWith('https://gitlab.com/bawcejawn-group/')) assert.match(m[0], /rel="noopener noreferrer"/, m[0]);
  }
});

test('the page is an app: where line, wallet on top, send a gift, gifts I got, then gift links folded away; tied to Pay me links', () => {
  assert.match(page, /<section class="app-card">[\s\S]*id="where"[\s\S]*id="connect"[\s\S]*id="send" class="panel"[\s\S]*id="got" class="panel"[\s\S]*<details id="link-gift">[\s\S]*id="make"[\s\S]*<\/details>[\s\S]*id="open" class="panel" hidden/);
  for (const id of ['send-to', 'send-amount', 'send-token-pick', 'send-note', 'send-check', 'send-preview', 'send-now', 'got-address', 'got-show', 'got-list', 'amount', 'token-pick', 'days', 'note', 'make-gift', 'made-link', 'qr', 'mine', 'claim-to', 'claim', 'deploy']) assert.match(page, new RegExp(`id="${id}"`), id);
  assert.match(page, /The gift contract is not on Koinos mainnet yet, so gift links work only on the local test chain/);
  assert.match(app, /\$\('link-where'\)\.hidden = !\(main && !has\)/);
  assert.match(page, /href="\.\.\/pay-links\/"/);
});

test('claiming and making: exactly the gift shown, and on mainnet unverified tokens only after the person accepts the risk', () => {
  const claim = lib.slice(lib.indexOf('export async function claimGift'), lib.indexOf('export async function takeBackGift'));
  assert.ok(claim.indexOf('not the gift you were shown') < claim.indexOf('signClaim('));
  assert.ok(claim.indexOf('unverifiedTokens([gift.token], network, verified)') < claim.indexOf('signClaim('));
  const create = lib.slice(lib.indexOf('export async function createGift'), lib.indexOf('export async function claimGift'));
  assert.ok(create.indexOf('unverifiedTokens([args.token], network, verified)') < create.indexOf('signAndSend('));
  assert.match(lib, /me !== gift\.giver && unverifiedTokens\(\[gift\.token\], network, verified\)\.length/);
  assert.match(app, /expect: state\.gift, verified: await verifiedList\(\), allowUnverified: \$\('risk-ok'\)\.checked/);
  // contract audit 2026-12-08: a fake token runs inside the claimer's own signed transaction and could take the
  // wallet's KOIN, so on mainnet an unverified token is never claimed with the wallet, risk box or not
  const walletClaim = lib.slice(lib.indexOf('export async function claimGift('), lib.indexOf('export async function claimGiftFree'));
  assert.doesNotMatch(walletClaim, /allowUnverified/, 'the wallet-signed claim has no way to accept an unverified token');
  assert.match(walletClaim, /if \(risky\.length\) throw new Error/);
  assert.match(create, /if \(risky\.length && BigInt\(args\.mana_koin\) <= 0n\) throw new Error/, 'an unverified gift must be free to claim');
  assert.match(app, /\$\('use-kondor'\)\.hidden = !\(words\?\.free && state\.free\.ok && !state\.useKondor && !state\.risky\)/);
  assert.match(app, /\(free \|\| \(state\.connected && !state\.risky\)\)/, 'no Kondor claim button for an unverified token');
  assert.match(app, /free \? await claimGiftFree\(common\) : await claimGift\(\{ \.\.\.common, signer: kondorSigner\(state\.connected\) \}\)/);
  assert.match(page, /id="pay-mana" type="checkbox" checked/, 'free to claim is on by default (Carl: the sender pays)');
  assert.match(app, /fetch\('\.\.\/token-list\/mainnet\.json'\)/);
  assert.match(app, /Token: \$\{gift\.token\}/, 'the token address is always shown');
  assert.match(app, /history\.replaceState\(null, '', `\$\{location\.pathname\}\$\{location\.search\}`\)/, 'the key leaves the address bar once claimed');
});

test('"Gifts I got": sender and note shown as claims, tokens warned on every network, tiny amounts with notes flagged (AB-044)', () => {
  const got = app.slice(app.indexOf('async function showGot('), app.indexOf("$('got-show').addEventListener"));
  assert.match(got, /const unverified = mainnet \? !verified\.has\(g\.token\) : true;/);
  assert.match(got, /` sent by \$\{g\.from\}`/);
  assert.match(got, /Note written by the sender \(anyone can write anything\)/);
  assert.match(got, /const dust = !unverified && m && g\.note && g\.arrived \* 100n < 10n \*\* BigInt\(m\.decimals\);/);
  assert.match(got, /A tiny amount with a note: a common trick/);
  assert.doesNotMatch(got, /innerHTML/);
});
