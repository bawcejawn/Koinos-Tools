// The shared "Connect wallet" spot (site/assets/wallet.js, Carl 2026-12-06): on every page, with a
// plain line on which wallet is for which chain, covering every chain the cross-chain swap supports.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EVM_CHAINS, KOINOS_ADDRESS, EVM_ADDRESS, KONDOR_SLOW, STORE_KEY, cachedName, evmProblem, forget, onPhone, remember, rememberedList, short, remembered } from '../site/assets/wallet.js';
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
  assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function|sessionStorage/);
  // localStorage holds only the three wallet keys (public addresses and a public @name), never anything else
  const keys = [...code.matchAll(/setItem\(([^,]+),/g)].map((m) => m[1].trim());
  assert.ok(keys.length >= 2 && keys.every((k) => /^STORE_KEY(\[chain\]|\.name|\.via)$/.test(k)), keys.join(', '));
  assert.deepEqual(Object.values(STORE_KEY), ['koinos-tools.wallet.koinos', 'koinos-tools.wallet.evm', 'koinos-tools.wallet.name', 'koinos-tools.wallet.koinos-via']);
  // "via" holds only the word "pocket" (which wallet), never anything else
  assert.deepEqual([...code.matchAll(/setItem\(STORE_KEY\.via, ([^)]+)\)/g)].map((m) => m[1]), ["'pocket'"]);
  // wallet.js signs nothing itself: it only hands pages the wallet's own signer (Kondor's, or Pocket Signer's link)
  assert.doesNotMatch(code, /signTransaction|sendTransaction|privateKey|eth_sign|personal_sign/);
  assert.deepEqual(code.match(/getSigner\([^)]*\)/g), ['getSigner(address)']);
  assert.match(code, /return stoppable\(window\.kondor\.getSigner\(address\)\);/);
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

const memStore = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
};

test('remember / rememberedList / forget: only public addresses of the right chain, kept until Disconnect', () => {
  const s = memStore();
  const k1 = '1AdzuXSpC6K9qtXdCBgD5NUpDNwHjMgrc9';
  const k2 = '1KD9Es7LBBjA1FY3ViCgQJ7e6WH1ipKbhz';
  const e = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
  assert.deepEqual(remember('koinos', [k1, 'not an address', k2, k1, e, '<img src=x>', null], s), [k1, k2]);
  assert.deepEqual(rememberedList('koinos', s), [k1, k2]);
  assert.equal(remembered('koinos', s), k1);
  assert.deepEqual(remember('evm', [e, k1], s), [e]);
  // nothing valid: nothing is written over what is kept
  assert.deepEqual(remember('koinos', ['junk'], s), []);
  assert.deepEqual(rememberedList('koinos', s), [k1, k2]);
  // a tampered store gives back only valid addresses
  s.setItem(STORE_KEY.koinos, JSON.stringify([k2, '<b>', 5, { a: 1 }]));
  assert.deepEqual(rememberedList('koinos', s), [k2]);
  s.setItem(STORE_KEY.koinos, '{bad json');
  assert.deepEqual(rememberedList('koinos', s), []);
  // the old one-address format still reads
  s.setItem(STORE_KEY.koinos, k1);
  assert.equal(remembered('koinos', s), k1);
  s.setItem(STORE_KEY.name, JSON.stringify({ address: k1, name: 'carl', at: 1000 }));
  forget('koinos', s);
  assert.equal(remembered('koinos', s), '');
  assert.equal(s.getItem(STORE_KEY.name), null);
  assert.equal(remembered('evm', s), e);
  forget('evm', s);
  assert.equal(remembered('evm', s), '');
});

test('cachedName: only a fresh, plain @name for this very address is shown', () => {
  const s = memStore();
  const k = '1AdzuXSpC6K9qtXdCBgD5NUpDNwHjMgrc9';
  s.setItem(STORE_KEY.name, JSON.stringify({ address: k, name: 'carl', at: 1000 }));
  assert.equal(cachedName(k, s, 2000), 'carl');
  assert.equal(cachedName('1KD9Es7LBBjA1FY3ViCgQJ7e6WH1ipKbhz', s, 2000), '');
  assert.equal(cachedName(k, s, 1000 + 25 * 3600_000), '', 'older than a day');
  s.setItem(STORE_KEY.name, JSON.stringify({ address: k, name: '<img src=x onerror=alert(1)>', at: 1000 }));
  assert.equal(cachedName(k, s, 2000), '');
  s.setItem(STORE_KEY.name, 'nope');
  assert.equal(cachedName(k, s, 2000), '');
});

test('every page with its own Connect button asks through the shared wallet (one connection for the whole site)', () => {
  for (const id of readdirSync(join(root, 'site'))) {
    const file = join('site', id, 'app.js');
    if (!existsSync(join(root, file))) continue;
    const app = read(file);
    assert.doesNotMatch(app, /kondor\.getAccounts\(|method: 'eth_requestAccounts'/, `${file} must use kondorAccounts() / evmAccounts() from assets/wallet.js`);
    if (/kondorAccounts\(\)|evmAccounts\(\)/.test(app)) assert.match(app, /from '\.\.\/assets\/wallet\.js'/, file);
  }
});

test('the header shows the connection and offers an account switcher, Copy, Share other accounts and Disconnect; a restore is not a click', () => {
  assert.match(code, /'Connect wallet'/);
  assert.match(code, /class: 'wallet-dot'/);
  for (const label of ["'Copy'", "'Share other accounts'", "'Disconnect'", "class: 'account-pick'"]) assert.ok(code.includes(label), label);
  assert.match(code, /event\.walletRestore = true/);
  assert.match(read('site/assets/wizard.js'), /if \(!e\.walletRestore\) clickedAt/);
  // another tab connecting or disconnecting is followed
  assert.match(code, /addEventListener\('storage'/);
});

test('the account switcher picks in the page\'s own "your wallet" list too', () => {
  for (const [page, id] of [['escrow', 'wallet'], ['multisig', 'me'], ['cross-chain-swap', 'koinos-wallet'], ['token-launch', 'owner'], ['dao-voting', 'wallet'], ['token-lock', 'wallet'], ['community-polls', 'wallet']]) {
    assert.match(read(`site/${page}/index.html`), new RegExp(`<select[^>]*id="${id}"`), `${page} #${id}`);
  }
  assert.match(code, /export function switchTo\(chain, address\)/);
  assert.match(code, /if \(!list\.includes\(address\)\) return false;/);
});

test('pages never fill a receive address from memory by themselves (review finding, 2026-12-06)', () => {
  for (const [page, field] of [['pay-links', "\\$\\('to'\\)\\.value = address"], ['gift-links', "\\$\\('claim-to'\\)\\.value = address"]]) {
    const app = read(`site/${page}/app.js`);
    assert.match(app, /const remembered = lastAnswerFromMemory\(\);/, page);
    assert.match(app, new RegExp(`if \\(remembered\\) \\{[\\s\\S]{0,300}\\} else \\{[\\s\\S]{0,120}${field}`), page);
  }
  // the quiet flag lives only for the press it was set for, and no "owner" field is ever picked for the person
  assert.match(code, /button\.dispatchEvent\(event\);[\s\S]{0,200}quiet\[chain\] = false;/);
  assert.doesNotMatch(code, /PAGE_PICKERS = Object\.freeze\(\[[^\]]*'owner'/);
  assert.doesNotMatch(code, /location\.reload\(\)/);
});

test('the @name look-up never leaves a local preview or a local test chain page', () => {
  assert.match(code, /if \(\/\^\(localhost\|127\\\.0\\\.0\\\.1\|\\\[::1\\\]\)\$\/\.test\(location\.hostname\) \|\| new URLSearchParams\(location\.search\)\.get\('network'\) === 'local'\) return false;/);
  assert.match(code, /async function lookUpName\(address\) \{\n  if \(nameAsked === address \|\| !pageMayRead\(\)\) return;/);
});

test('a reconnect from memory never replaces an address that came from a link or was typed', () => {
  assert.match(read('site/airdrop-claims/app.js'), /if \(!\(lastAnswerFromMemory\(\) && \$\('address'\)\.value\.trim\(\)\)\) \$\('address'\)\.value = a;/);
  assert.match(read('site/allowances/app.js'), /if \(!\(lastAnswerFromMemory\(\) && el\.owner\.value\.trim\(\)\)\) el\.owner\.value = address;/);
  // claims are signed and paid by the account Kondor names, never a remembered one
  assert.match(read('site/airdrop-claims/app.js'), /async function connectedAddress\(\) \{[\s\S]{0,400}await kondorAccounts\(\);/);
  assert.doesNotMatch(read('site/airdrop-claims/app.js'), /remembered\('koinos'\)/);
});

test('Connect gives up after 10 seconds and offers Cancel and Install Kondor, without overriding a page\'s busy rule', () => {
  assert.match(code, /export const CONNECT_WAIT_MS = 10_000/);
  assert.match(code, /id: 'kondor-cancel'/);
  assert.match(code, /'Install Kondor'/);
  assert.match(code, /href: KONDOR_URL/);
  assert.doesNotMatch(code, /el\.disabled = false/, 'never re-enable what a busy page greyed');
  assert.match(code, /if \(event\.walletRestore \|\| pocketAsked\(\)\) return/);
  assert.match(code, /Cancelled waiting for Kondor\. Nothing was signed\./);
});

test('phones: Kondor is a desktop extension, so Pocket Signer is offered next to every Connect button', () => {
  const ua = (userAgent, more = {}) => ({ userAgent, ...more });
  assert.equal(onPhone(ua('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 Safari/604.1')), true);
  assert.equal(onPhone(ua('Mozilla/5.0 (Linux; Android 15) Chrome/131 Mobile Safari/537.36')), true);
  assert.equal(onPhone(ua('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', { platform: 'MacIntel', maxTouchPoints: 5 })), true, 'an iPad says it is a Mac');
  assert.equal(onPhone(ua('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', { platform: 'MacIntel', maxTouchPoints: 0 })), false);
  assert.equal(onPhone(ua('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131', { platform: 'Win32', maxTouchPoints: 10 })), false, 'a Windows touch screen runs Kondor');
  assert.equal(onPhone(null), false);
  assert.match(code, /id: 'kondor-pocket'/);
  assert.match(KONDOR_SLOW, /Use Pocket Signer/);
});

test('MetaMask errors in plain words', () => {
  assert.match(evmProblem({ code: 4001, message: 'MetaMask Tx Signature: User denied.' }), /You said no in your wallet/);
  assert.match(evmProblem({ code: -32002, message: 'Request of type wallet_requestPermissions already pending' }), /already asking you something/);
  assert.equal(evmProblem(new Error('Locked')), 'Locked');
  assert.match(evmProblem(undefined), /did not answer/);
});

test('the website shell stays: wallet.js loads it and mounts the bar in its top bar', () => {
  assert.match(code, /^import '\.\/shell\.js';/m);
  assert.match(code, /\(document\.getElementById\('site-wallet'\) \?\? header\)\.append\(bar\);/);
});

test('every page that signs asks the wallet the person chose (Kondor or Pocket Signer), never Kondor directly', () => {
  const pages = readdirSync(new URL('../site/', import.meta.url), { withFileTypes: true })
    .filter((d) => d.isDirectory() && !['lib', 'assets', 'sign-preview', 'book'].includes(d.name))
    .map((d) => d.name)
    .filter((id) => existsSync(new URL(`../site/${id}/app.js`, import.meta.url)));
  let signing = 0;
  for (const id of pages) {
    // Code only: a comment may name walletSigner (the starter kit's app template tells the builder to use it).
    const app = readFileSync(new URL(`../site/${id}/app.js`, import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    if (id === 'wallet-proof') continue; // signs a message, not a transaction; Pocket Signer has its own proof card
    assert.doesNotMatch(app, /kondor\.getSigner/, `${id} must use walletSigner() from wallet.js`);
    if (/walletSigner\(/.test(app)) {
      signing += 1;
      assert.match(app, /import \{[^}]*\bwalletSigner\b[^}]*\} from '\.\.\/assets\/wallet\.js';/, id);
    }
  }
  assert.ok(signing >= 15, `pages that sign: ${signing}`);
});

// Audit AB-039: a box that says where coins go is never filled from a remembered (possibly planted) address.
test('money-receiving boxes are filled only by a fresh connect, never from memory on load', async () => {
  const { fillPage } = await import('../site/assets/wallet.js');
  const RECEIVER_LABEL = /(who gets|gets the tips|gets paid|pay(s)? (to|me)|receive|goes to|claim to|the wallet that gets)/i;
  for (const dir of readdirSync(new URL('../site/', import.meta.url), { withFileTypes: true })) {
    if (!dir.isDirectory() || ['lib', 'book'].includes(dir.name) || !existsSync(join(root, `site/${dir.name}/index.html`))) continue;
    const html = read(`site/${dir.name}/index.html`);
    if (/id="connect(-kondor)?"/.test(html)) continue; // pages with their own button check lastAnswerFromMemory()
    for (const m of html.matchAll(/<input[^>]*data-wallet-fill="koinos"[^>]*>/g)) {
      const id = /id="([^"]+)"/.exec(m[0])?.[1];
      const label = new RegExp(`<label[^>]*for="${id}"[^>]*>([^<]*)<`).exec(html)?.[1] ?? '';
      assert.doesNotMatch(label, RECEIVER_LABEL, `${dir.name}#${id} receives coins: use data-wallet-fill="koinos-receiver"`);
    }
  }
  for (const id of ['tip-jar', 'split-bill']) assert.match(read(`site/${id}/index.html`), /id="to"[^>]*data-wallet-fill="koinos-receiver"/, id);
  assert.match(read('site/assets/wallet.js'), /if \(known && !pageButton\('koinos'\)\) fillPage\(known, \{ fromMemory: true \}\);/);
  // fillPage itself: from memory skips the receiver box; a fresh connect fills both
  const box = (kind) => ({ value: '', dataset: {}, kind, dispatchEvent() {} });
  const viewer = box('koinos');
  const receiver = box('koinos-receiver');
  const saved = globalThis.document;
  globalThis.document = {
    querySelectorAll: (sel) => [viewer, receiver].filter((b) => sel.includes(`"${b.kind}"`)),
    dispatchEvent() {},
    getElementById: () => null,
  };
  globalThis.CustomEvent ??= class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
  try {
    const planted = '1AdzuXSpC6K9qtXdCBgD5NUpDNwHjMgrc9';
    fillPage(planted, { fromMemory: true });
    assert.equal(viewer.value, planted);
    assert.equal(receiver.value, '', 'a remembered address never becomes where coins go');
    fillPage(planted, { replace: true });
    assert.equal(receiver.value, planted, 'a fresh connect fills it');
  } finally {
    globalThis.document = saved;
  }
});

test('Carl 2026-12-09: a page that reads a wallet shows it as soon as a wallet is connected (no extra press)', () => {
  for (const [id, box] of Object.entries({ allowances: 'owner', 'mana-calculator': 'who', 'wallet-scanner': 'owner', 'wallet-history': 'owner', portfolio: 'owners', 'why-wont-it-send': 'address', 'mana-budget': 'address' })) {
    const html = read(`site/${id}/index.html`);
    const run = html.match(new RegExp(`id="${box}"[^>]*data-wallet-run="([^"]+)"`))?.[1];
    assert.ok(run, `${id}: #${box} has data-wallet-run`);
    assert.match(html, new RegExp(`id="${run}"`), `${id}: the run button #${run} exists`);
  }
  // every run button, and every box a run needs, exists on its page
  for (const dir of readdirSync(join(root, 'site'))) {
    const file = join(root, 'site', dir, 'index.html');
    if (!existsSync(file)) continue;
    const html = readFileSync(file, 'utf8');
    for (const [, ids] of html.matchAll(/data-wallet-run(?:-needs)?="([^"]+)"/g)) {
      for (const id of ids.split(/\s+/)) assert.match(html, new RegExp(`id="${id}"`), `${dir}: #${id}`);
    }
  }
});
