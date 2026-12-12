// Pocket Signer's fingerprint lock and password-locked backup in a real browser (Chromium), with Chrome's
// virtual authenticator standing in for the phone's fingerprint reader (with the WebAuthn "prf" extension) and a
// pretend node. Keys are made at run time. The page runs on http://localhost (WebAuthn needs a host name, not an
// IP address). Checks: save with fingerprint, the stored copy is not the key, one touch opens the same wallet,
// a phone without prf gets a plain message, Forget removes it, a locked backup file opens only with its password.
// Run it with:  npm run test:pocket-signer  (needs Playwright's Chromium)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Signer, utils } from 'koilib';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode } from '../../kit/testing/pretend-node.js';
import { exportSite } from '../src/export.js';
import { MAINNET_CHAIN_ID, KOIN_MAINNET } from '../src/pocket.js';
import { STORE_KEY } from '../src/lock.js';

function uint64Message(value) {
  const bytes = [0x08];
  let v = BigInt(value);
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v) b |= 0x80;
    bytes.push(b);
  } while (v);
  return utils.encodeBase64(new Uint8Array(bytes));
}

test('Pocket Signer fingerprint lock and locked backup', { timeout: 5 * 60_000 }, async (t) => {
  const { chromium } = await import('playwright');
  buildSite();
  const out = mkdtempSync(join(tmpdir(), 'pocket-fp-site-'));
  const files = mkdtempSync(join(tmpdir(), 'pocket-fp-files-'));
  exportSite({ out });
  const server = createSiteServer(out);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    server.close();
    rmSync(out, { recursive: true, force: true });
    rmSync(files, { recursive: true, force: true });
  });
  const site = `http://localhost:${server.address().port}`;

  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, acceptDownloads: true });
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('dialog', (d) => { problems.push(`dialog: ${d.message()}`); d.dismiss(); });
  await pretendNode(page, {
    site,
    answers: {
      'chain.get_chain_id': { chain_id: MAINNET_CHAIN_ID },
      'chain.get_account_rc': { rc: '300000000' },
      'chain.read_contract': ({ contract_id: id }) => {
        if (id === KOIN_MAINNET) return { result: uint64Message(2_500_000_000n) };
        throw new Error('pretend node: unknown read');
      },
    },
  });
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const reader = async (hasPrf) => (await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, hasPrf, automaticPresenceSimulation: true },
  })).authenticatorId;
  let authenticatorId = await reader(true);
  await page.goto(`${site}/`);

  const signer = new Signer({ privateKey: globalThis.crypto.getRandomValues(new Uint8Array(32)) });
  const wif = signer.getPrivateKey('wif');
  const stored = () => page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + document.cookie);
  const openWith = async (key) => {
    await page.fill('#key-input', key);
    await page.click('#open-key');
    await page.waitForSelector('#wallet-card:not([hidden])');
  };

  await t.test('save with fingerprint: easy to find, and only a locked copy is stored, never the key', async () => {
    assert.equal(await page.isVisible('#saved-box'), false, 'nothing saved yet');
    assert.equal(await page.isVisible('#fingerprint-tip'), true, 'the open card tells people about one-touch sign-in');
    await openWith(wif);
    assert.equal(await page.isVisible('#save-fingerprint'), true, 'the button is in plain view, not folded away');
    await page.click('#save-fingerprint');
    await page.waitForSelector('#fingerprint-saved:not([hidden])');
    assert.equal(await page.isVisible('#save-fingerprint'), false, 'no second save of the same key');
    const s = await stored();
    assert.ok(s.includes(STORE_KEY));
    assert.ok(s.includes(signer.getAddress()), 'the address (public) is kept to show which wallet is saved');
    assert.ok(!s.includes(wif), 'the key is never stored in the clear');
    const hex = [...signer.privateKey].map((b) => b.toString(16).padStart(2, '0')).join('');
    assert.ok(!s.toLowerCase().includes(hex), 'not even as hex');
  });

  await t.test('after Disconnect, one touch opens the same wallet', async () => {
    await page.click('#disconnect');
    await page.waitForSelector('#open-card:not([hidden])');
    assert.equal(await page.textContent('#saved-address'), signer.getAddress());
    assert.equal(await page.isVisible('#fingerprint-tip'), false, 'no tip once a key is saved: the Open with fingerprint button is there');
    await page.click('#open-fingerprint');
    await page.waitForSelector('#wallet-card:not([hidden])');
    assert.equal(await page.textContent('#address'), signer.getAddress());
  });

  await t.test('saving another wallet over the saved one takes a second press, for that exact wallet', async () => {
    const before = await stored();
    const other = () => new Signer({ privateKey: globalThis.crypto.getRandomValues(new Uint8Array(32)) }).getPrivateKey('wif');
    await page.click('#disconnect');
    await openWith(other());
    assert.equal(await page.isVisible('#save-fingerprint'), true, 'another wallet can be saved');
    assert.equal(await page.isVisible('#fingerprint-saved'), false, 'and is not called saved');
    await page.click('#save-fingerprint');
    assert.match(await page.textContent('#fingerprint-status'), /replaces the key saved before/);
    assert.equal(await stored(), before, 'one press replaces nothing');
    // The warning does not carry over to another wallet opened later.
    await page.click('#disconnect');
    await openWith(other());
    await page.click('#save-fingerprint');
    assert.match(await page.textContent('#fingerprint-status'), /replaces the key saved before/);
    assert.equal(await stored(), before);
    await page.click('#disconnect');
    await page.click('#open-fingerprint');
    await page.waitForSelector('#wallet-card:not([hidden])');
    assert.equal(await page.textContent('#address'), signer.getAddress(), 'the first saved wallet still opens');
  });

  await t.test('a reload still offers the saved key, and a new passkey reader cannot open it', async () => {
    await page.reload();
    await page.waitForSelector('#saved-box:not([hidden])');
    await cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId });
    authenticatorId = await reader(true); // a different phone's reader: it has no matching passkey
    await page.click('#open-fingerprint');
    await page.waitForFunction(() => /did not match|cancelled/.test(document.querySelector('#open-status').textContent), null, { timeout: 30_000 });
    assert.equal(await page.isVisible('#wallet-card'), false);
  });

  await t.test('a reader without prf gets a plain message and nothing changes', async () => {
    await cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId });
    authenticatorId = await reader(false);
    const before = await stored();
    await openWith(new Signer({ privateKey: globalThis.crypto.getRandomValues(new Uint8Array(32)) }).getPrivateKey('wif'));
    await page.click('#save-fingerprint'); // first press: the replace warning
    await page.click('#save-fingerprint');
    await page.waitForFunction(() => /cannot lock a key with a fingerprint/.test(document.querySelector('#fingerprint-status').textContent));
    assert.equal(await stored(), before, 'the saved copy is untouched');
    await page.click('#disconnect');
    await openWith(wif); // the backup tests below use the first wallet
  });

  await t.test('locked backup file: the key is not in it, and it opens only with its password', async () => {
    await page.evaluate(() => { document.querySelector('#backup-box').open = true; });
    await page.fill('#backup-password', 'short');
    await page.fill('#backup-password2', 'short');
    await page.click('#save-locked-backup');
    assert.match(await page.textContent('#backup-status'), /at least 10/);
    await page.fill('#backup-password', 'a long test password');
    await page.fill('#backup-password2', 'a long test passwordX');
    await page.click('#save-locked-backup');
    assert.match(await page.textContent('#backup-status'), /not the same/);
    await page.fill('#backup-password2', 'a long test password');
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), page.click('#save-locked-backup')]);
    const file = join(files, 'locked.txt');
    await download.saveAs(file);
    const text = readFileSync(file, 'utf8');
    assert.ok(!text.includes(wif));
    assert.match(text, /locked with a password/);
    assert.equal(await page.inputValue('#backup-password'), '', 'the password boxes are emptied');

    await page.click('#disconnect');
    await page.setInputFiles('#key-file', file);
    await page.waitForSelector('#unlock-box:not([hidden])');
    await page.fill('#unlock-password', 'wrong password here');
    await page.click('#unlock-open');
    await page.waitForFunction(() => /Wrong password/.test(document.querySelector('#open-status').textContent), null, { timeout: 60_000 });
    assert.equal(await page.inputValue('#unlock-password'), '', 'the password box is emptied after each try');
    await page.fill('#unlock-password', 'a long test password');
    await page.click('#unlock-open');
    await page.waitForSelector('#wallet-card:not([hidden])', { timeout: 60_000 });
    assert.equal(await page.textContent('#address'), signer.getAddress());
    assert.equal(await page.isVisible('#unlock-box'), false);
  });

  await t.test('the plain backup is still there, under Advanced, behind its check box', async () => {
    assert.equal(await page.isDisabled('#save-backup'), true);
    await page.click('#backup-box details summary');
    await page.check('#backup-ok');
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#save-backup')]);
    const file = join(files, 'plain.txt');
    await download.saveAs(file);
    assert.ok(readFileSync(file, 'utf8').includes(wif));
    writeFileSync(file, ''); // no key left on disk after the check
  });

  await t.test('Forget removes the saved key from this phone', async () => {
    await page.click('#disconnect');
    await page.click('#saved-box details summary');
    await page.click('#forget-saved');
    assert.equal(await page.isVisible('#saved-box'), false);
    assert.ok(!(await stored()).includes(STORE_KEY));
    assert.equal(await page.isVisible('#fingerprint-tip'), true, 'the one-touch tip is back');
  });

  await t.test('a browser with no passkeys gets no fingerprint tip or offer', async () => {
    await page.addInitScript(() => { delete window.PublicKeyCredential; });
    await page.reload();
    assert.equal(await page.isVisible('#fingerprint-tip'), false);
    await openWith(wif);
    assert.equal(await page.isVisible('#fingerprint-box'), false);
    assert.equal(await page.isVisible('#backup-box'), true, 'the backup is still offered');
    assert.deepEqual(problems, []);
  });
});
