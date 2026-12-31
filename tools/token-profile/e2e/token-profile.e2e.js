// Token profile page in a real browser (Chromium). No chain: a stand-in Kondor signs with a key made for this run
// (never a real wallet), using koilib's own signMessage, as Kondor does. The "token" is that key's address.
// Not part of "npm test". Run it with:  npm run test:token-profile  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Signer } from 'koilib';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { FORMAT, makeLogo, profileLink, profileMessage, readProfileLink, readProfileMessage, signProfile } from '../src/token-profile.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
// A real 1x1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test('token profile page', { timeout: 5 * 60_000 }, async (t) => {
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
  const base = `http://127.0.0.1:${port}/token-profile/`;
  const key = randomBytes(32).toString('hex');
  const token = new Signer({ privateKey: key }).getAddress();
  const listedKey = new Signer({ privateKey: randomBytes(32).toString('hex') });
  const logo = await makeLogo(new Uint8Array(PNG));
  const listedMsg = profileMessage({ token: listedKey.getAddress(), name: 'Listed <b>Coin</b>', about: 'We bake.', links: ['https://example.com', 'https://t.me/listed'], logoSha: logo.sha });
  const listed = { message: listedMsg, signature: await signProfile(listedKey, listedMsg), logo: { type: logo.type, data: logo.data } };

  async function open(url, { accounts = [token], profiles = [listed] } = {}) {
    const page = await browser.newPage();
    const errors = [];
    const dialogs = [];
    const asked = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss(); });
    await page.exposeFunction('reportAsked', (m) => asked.push(m));
    await page.route('**/*', (route) => {
      const u = route.request().url();
      if (u.endsWith('/lib/kondor-js/kondor.min.js')) {
        return route.fulfill({
          contentType: 'text/javascript',
          body: `window.kondor = {
            getAccounts: async () => ${JSON.stringify(accounts)}.map((address) => ({ address })),
            getSigner: (address) => ({
              signMessage: async (m) => {
                window.reportAsked(m);
                return new Signer({ privateKey: ${JSON.stringify(key)} }).signMessage(m);
              },
            }),
          };`,
        });
      }
      if (u.endsWith('/token-profile/profiles.json')) return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ format: FORMAT, profiles }) });
      return u.startsWith(`http://127.0.0.1:${port}`) ? route.continue() : route.abort('internetdisconnected');
    });
    await page.goto(url);
    return { page, errors, dialogs, asked };
  }

  await t.test('a listed profile: checked in the browser, logo as a picture, names as text, links open safely', async () => {
    const { page, errors } = await open(base);
    await page.waitForSelector('#listed .card');
    assert.match(await page.textContent('#directory-note'), /1 profile, each checked just now/);
    await page.click('#listed .card a');
    await page.waitForSelector('#profile .profile-card');
    const card = page.locator('#profile .profile-card');
    assert.match(await card.textContent(), /Listed <b>Coin<\/b>.*Signed by the token's own address.*We bake\./s);
    assert.equal(await page.locator('#profile b').count(), 0, 'shown as text');
    await page.waitForFunction(() => document.querySelector('#profile canvas.profile-logo')?.getContext('2d').getImageData(32, 32, 1, 1).data[3] > 0);
    assert.equal(await page.locator('#profile img').count(), 0, 'no img made from a profile');
    const tg = card.locator('a', { hasText: 'Telegram' });
    assert.equal(await tg.getAttribute('href'), 'https://t.me/listed');
    assert.equal(await tg.getAttribute('rel'), 'noopener noreferrer');
    assert.match(await card.locator('a', { hasText: 'Report card' }).getAttribute('href'), new RegExp(`token=${listedKey.getAddress()}`));
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('a token with no profile, and a listed profile that was tampered with', async () => {
    const tampered = { ...listed, message: listed.message.replace('We bake.', 'Send us KOIN.') };
    const { page, errors } = await open(`${base}?token=${token}`, { profiles: [tampered] });
    await page.waitForSelector('#profile:not([hidden])');
    assert.match(await page.textContent('#profile'), /No profile for this token yet/);
    assert.match(await page.textContent('#directory-note'), /No profiles are listed yet.*$|1 did not check out/);
    assert.equal(await page.locator('#listed .card').count(), 0);
    assert.deepEqual(errors, []);
    await page.close();
  });

  let made;

  await t.test('make: the message is shown, Kondor signs only it with the token\'s own account, the link checks out', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'profile-logo-'));
    writeFileSync(join(dir, 'logo.png'), PNG);
    writeFileSync(join(dir, 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
    const { page, errors, dialogs, asked } = await open(base);
    assert.ok(await page.isDisabled('#make-sign'));
    assert.equal(await page.textContent('#make-status'), '', 'an empty form is not an error');
    await page.click('[data-job-for="make"]');
    await page.fill('#make-token', token);
    await page.fill('#make-name', 'My Bun');
    await page.fill('#make-about', 'Fresh <script>bread</script>.');
    await page.fill('#make-links', 'https://example.org\nhttp://insecure.example');
    assert.match(await page.textContent('#make-status'), /must start with https/);
    assert.ok(await page.isDisabled('#make-sign'));
    await page.fill('#make-links', 'https://example.org');
    await page.setInputFiles('#make-logo', join(dir, 'logo.svg'));
    await page.waitForFunction(() => /PNG, JPEG or WebP/.test(document.querySelector('#make-status').textContent));
    await page.setInputFiles('#make-logo', join(dir, 'logo.png'));
    await page.waitForFunction(() => /Logo: sha256:/.test(document.querySelector('#make-message').textContent));
    const shown = await page.textContent('#make-message');
    await page.click('#make-sign');
    await page.waitForSelector('#made:not([hidden])');
    assert.equal(asked.length, 1);
    // Sign makes the message again with a fresh time and shows it before Kondor opens,
    // so compare with what the page shows now; before the click it can differ only in that time.
    assert.equal(asked[0], await page.textContent('#make-message'), 'Kondor was asked to sign exactly the message shown');
    const noTime = (m) => m.replace(/^Signed:.*$/m, '');
    assert.equal(noTime(asked[0]), noTime(shown), 'only the time changed since the preview');
    made = await page.textContent('#made-link');
    const entry = readProfileLink(new URL(made).hash);
    assert.equal(readProfileMessage(entry.message).token, token);
    assert.match(await page.textContent('#make-status'), /Nothing was sent/);
    assert.deepEqual(errors, []);
    assert.deepEqual(dialogs, []);
    await page.close();
  });

  await t.test('the shared link opens the profile; a link signed by someone else is refused', async () => {
    const { page, errors } = await open(made);
    await page.waitForSelector('#profile .profile-card');
    assert.match(await page.textContent('#profile'), /My Bun.*From a shared link: not listed on this site yet.*Fresh <script>bread<\/script>\./s);
    assert.equal(await page.locator('#profile script').count(), 0);
    await page.close();
    const other = new Signer({ privateKey: randomBytes(32).toString('hex') });
    const msg = profileMessage({ token: listed.message.match(/Token: (\S+)/)[1], name: 'Fake', links: ['https://phish.example'] });
    const fake = { message: msg, signature: await signProfile(other, msg), logo: null };
    const r = await open(profileLink(fake, base));
    await r.page.waitForSelector('#profile .danger');
    assert.match(await r.page.textContent('#profile'), /does not check out.*not by the token's own address/s);
    assert.equal(await r.page.locator('#profile a[href="https://phish.example"]').count(), 0);
    assert.deepEqual([...errors, ...r.errors], []);
    await r.page.close();
  });

  await t.test('Kondor shares another account: refused before anything is signed', async () => {
    const { page, asked } = await open(base, { accounts: [listedKey.getAddress()] });
    await page.click('[data-job-for="make"]');
    await page.fill('#make-token', token);
    await page.fill('#make-name', 'My Bun');
    await page.click('#make-sign');
    await page.waitForFunction(() => /token's own address/.test(document.querySelector('#make-status').textContent));
    assert.equal(asked.length, 0);
    assert.ok(await page.locator('#made').isHidden());
    await page.close();
  });
});
