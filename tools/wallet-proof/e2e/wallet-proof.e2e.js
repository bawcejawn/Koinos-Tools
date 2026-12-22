// Prove I own this wallet, in a real browser (Chromium). No chain: a stand-in Kondor signs messages with
// a key made for this run (never a real wallet), using koilib's own signMessage, as Kondor does.
// Not part of "npm test". Run it with:  npm run test:wallet-proof  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Signer } from 'koilib';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { proofLink, proofMessage, readChallengeLink, readProofLink, readProofMessage, signProof } from '../src/proof.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));

test('wallet proof page', { timeout: 5 * 60_000 }, async (t) => {
  const { chromium } = await import('playwright');
  buildSite();
  const server = createSiteServer(SITE);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    server.close();
  });
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}/wallet-proof/`;
  const key = randomBytes(32).toString('hex');
  const me = new Signer({ privateKey: key }).getAddress();

  // signWith: 'me' signs with the connected key; 'other' with another key; 'no' refuses.
  async function open(url, { signWith = 'me' } = {}) {
    const page = await browser.newPage();
    const errors = [];
    const dialogs = [];
    const asked = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss(); });
    await page.exposeFunction('reportAsked', (m) => asked.push(m));
    const signKey = signWith === 'other' ? randomBytes(32).toString('hex') : key;
    await page.route('**/*', (route) => {
      const u = route.request().url();
      if (u.endsWith('/lib/kondor-js/kondor.min.js')) {
        return route.fulfill({
          contentType: 'text/javascript',
          body: `window.kondor = {
            getAccounts: async () => [{ address: ${JSON.stringify(me)} }],
            getSigner: (address) => ({
              signMessage: async (m) => {
                window.reportAsked(m);
                await new Promise((r) => setTimeout(r, 1_100)); // a person reads Kondor first: the clock moves on meanwhile
                if (${JSON.stringify(signWith)} === 'no') throw new Error('Request rejected by the user');
                return new Signer({ privateKey: ${JSON.stringify(signKey)} }).signMessage(m);
              },
            }),
          };`,
        });
      }
      return u.startsWith(`http://127.0.0.1:${port}`) ? route.continue() : route.abort('internetdisconnected');
    });
    await page.goto(url);
    return { page, errors, dialogs, asked };
  }

  let challengeUrl;
  let code;

  await t.test('ask: a challenge link with a fresh code', async () => {
    const { page, errors } = await open(base);
    await page.click('#tab-ask');
    await page.fill('#ask-wallet', me);
    await page.click('#make-challenge');
    // AB-140: no link without the asker's name (it goes in the proof)
    assert.match(await page.textContent('#ask-status'), /Type your name first/);
    await page.fill('#ask-name', 'Bob');
    await page.click('#make-challenge');
    await page.waitForSelector('#challenge-made:not([hidden])');
    code = await page.textContent('#challenge-code');
    challengeUrl = await page.textContent('#challenge-link');
    assert.deepEqual(readChallengeLink(new URL(challengeUrl).search), { challenge: code, wallet: me, asker: 'Bob' });
    assert.deepEqual(errors, []);
    await page.close();
  });

  let proofUrl;

  await t.test('prove: the message is shown, the wallet signs only it, the proof link checks out', async () => {
    const { page, errors, dialogs, asked } = await open(challengeUrl);
    assert.match(await page.textContent('#asked'), new RegExp(`"Bob" asked you to prove that ${me} is yours`));
    assert.equal(await page.inputValue('#challenge'), code);
    assert.ok(await page.locator('#challenge').isVisible(), 'the code they gave is on screen');
    assert.equal(await page.inputValue('#for'), 'Bob');
    await page.click('#connect');
    await page.waitForSelector('#sign:not([disabled])');
    await page.fill('#note', 'Bake-off <b>prize</b>');
    const shown = await page.textContent('#message');
    assert.match(shown, new RegExp(`^Koinos wallet proof\\nWallet: ${me}\\nFor: Bob\\nNote: Bake-off <b>prize</b>\\nChallenge: ${code}\\nSigned: `));
    assert.equal(await page.locator('#message b').count(), 0, 'the note is shown as text');
    await page.click('#sign');
    await page.waitForSelector('#proved:not([hidden])');
    assert.equal(asked.length, 1);
    assert.equal(asked[0], await page.textContent('#message'), 'the wallet signed exactly the message shown');
    proofUrl = await page.textContent('#proof-link');
    const proof = readProofLink(new URL(proofUrl).search);
    assert.equal(readProofMessage(proof.message).address, me);
    assert.deepEqual(errors, []);
    assert.deepEqual(dialogs, []);
    await page.close();
  });

  await t.test('check: amber until the asker types their code, then green; a wrong code is red', async () => {
    const { page, errors } = await open(proofUrl);
    await page.waitForFunction(() => document.querySelector('#verdict').textContent.length > 0);
    assert.match(await page.textContent('#verdict'), /Signed by this wallet, but not yet proof it was made for you/);
    assert.equal(await page.getAttribute('#verdict', 'class'), 'answer unsure', 'never green without your code: it could be a copy');
    assert.match(await page.innerText('#verdict'), new RegExp(`Wallet: ${me}`), 'which wallet stays in sight');
    assert.ok(await page.locator('#findings .level-warning').first().isVisible(), 'warnings are never folded');
    assert.equal(await page.isVisible('#tabs'), false);
    assert.ok((await page.locator('#details li').allTextContents()).includes(`Challenge code: ${code}`));
    assert.match(await page.innerText('#verdict'), /Made for "Bob", .*Their note: “Bake-off <b>prize<\/b>”/, 'for whom and the note stay in sight');
    assert.equal(await page.locator('#verdict b').count(), 0, 'the note is text');
    // The code alone is not enough: it could have been passed on to the real owner under another name.
    await page.fill('#expect', code);
    await page.click('#recheck');
    await page.waitForFunction(() => /Type your name below/.test(document.querySelector('#verdict').textContent));
    assert.equal(await page.getAttribute('#verdict', 'class'), 'answer unsure', 'never green without your name');
    await page.fill('#expect-name', 'Bob');
    await page.click('#recheck');
    await page.waitForFunction(() => /has your challenge code/.test(document.querySelector('#checked').textContent));
    assert.match(await page.textContent('#verdict'), /✅ Proven/);
    assert.equal(await page.locator('#findings li').count(), 0, 'nothing to watch out for: only the big line');
    await page.fill('#expect-name', 'Bo');
    assert.match(await page.textContent('#verdict'), /Press Check again/, 'green does not stay for other words');
    assert.equal(await page.locator('#checked li').count(), 0, 'nor do its ticks');
    await page.fill('#expect-name', 'Bob');
    // A slow check must not turn green for words changed while it ran.
    await page.evaluate(() => {
      const real = crypto.subtle.digest.bind(crypto.subtle);
      window.digests = 0;
      crypto.subtle.digest = async (...a) => { await new Promise((r) => setTimeout(r, 300)); const d = await real(...a); window.digests += 1; return d; };
    });
    await page.click('#recheck');
    await page.fill('#expect-name', 'Eve');
    await page.waitForFunction(() => window.digests > 0);
    await page.waitForTimeout(300);
    assert.equal(await page.getAttribute('#verdict', 'class'), 'answer unsure');
    await page.fill('#expect-name', 'Bob');
    await page.fill('#expect', code === 'Zz9yXw8v' ? 'Yy8xWv7u' : 'Zz9yXw8v');
    await page.click('#recheck');
    await page.waitForFunction(() => /Do not trust/.test(document.querySelector('#verdict').textContent));
    // AB-140: the right code, but the proof was made for someone else (a relayed request): red too.
    await page.fill('#expect', code);
    await page.fill('#expect-name', 'Carol');
    await page.click('#recheck');
    await page.waitForFunction(() => /made for "Bob", not for "Carol"/.test(document.querySelector('#findings').textContent));
    assert.ok(await page.locator('#findings .level-danger').first().isVisible());
    assert.match(await page.textContent('#verdict'), /Do not trust/);
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('tampered or foreign proofs are red', async () => {
    const proof = readProofLink(new URL(proofUrl).search);
    // The note edited after signing.
    const edited = proofLink({ message: proof.message.replace('Bake-off', 'Bake-on'), signature: proof.signature }, base);
    let { page } = await open(edited);
    await page.waitForFunction(() => /Do not trust/.test(document.querySelector('#verdict').textContent));
    await page.close();
    // A proof naming my wallet, signed by someone else.
    const mallory = new Signer({ privateKey: randomBytes(32).toString('hex') });
    const claim = proofMessage({ address: me, note: 'mine', date: new Date() });
    ({ page } = await open(proofLink({ message: claim, signature: await signProof(mallory, claim) }, base)));
    await page.waitForFunction(() => /Signed by another wallet/.test(document.querySelector('#findings').textContent));
    await page.close();
    // A damaged link.
    ({ page } = await open(`${base}?m=x&m=y&sig=z`));
    await page.waitForFunction(() => /appears twice/.test(document.querySelector('#verdict').textContent));
    await page.close();
  });

  await t.test('a wallet that signs with another account, or says no: no proof is handed out', async () => {
    let { page, asked } = await open(base, { signWith: 'other' });
    await page.click('#connect');
    await page.waitForSelector('#sign:not([disabled])');
    await page.click('#sign');
    await page.waitForSelector('#prove-status.bad');
    assert.match(await page.textContent('#prove-status'), /another account/);
    assert.equal(await page.isVisible('#proved'), false);
    assert.equal(asked.length, 1);
    await page.close();
    ({ page } = await open(base, { signWith: 'no' }));
    await page.click('#connect');
    await page.waitForSelector('#sign:not([disabled])');
    await page.click('#sign');
    await page.waitForSelector('#prove-status.bad');
    assert.match(await page.textContent('#prove-status'), /said no in Kondor/);
    await page.close();
  });
});
