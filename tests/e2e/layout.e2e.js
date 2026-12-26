// Every page of the website in a real browser (Chromium), at desktop and phone width:
//  - the page never scrolls sideways (wide tables scroll inside themselves instead);
//  - the browser reports no Content-Security-Policy block and no script error;
//  - each tool page shows What it is / Why it matters / How to use it first.
// Nothing leaves this computer: every request to another site is answered "offline" (pages must
// cope with a node that does not answer). Run: npm run test:layout (needs Playwright's Chromium).
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { createSiteServer } from '../../scripts/serve.js';
import { buildSite } from '../../scripts/build-site.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SITE = join(ROOT, 'site');
const toolPages = new Set(JSON.parse(readFileSync(join(SITE, 'tools.json'), 'utf8')).tools.map((t) => t.page).filter(Boolean));
const pages = ['', ...readdirSync(SITE, { withFileTypes: true })
  .filter((d) => d.isDirectory() && !['lib', 'assets'].includes(d.name) && existsSync(join(SITE, d.name, 'index.html')))
  .map((d) => `${d.name}/`)];

const SIZES = [['desktop', 1280, 900], ['phone', 390, 844]];
let server;
let base;
let browser;

before(async () => {
  buildSite();
  server = createSiteServer(SITE);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  server?.close();
});

// Four pages at a time: most of each check is waiting for the page to settle.
describe('every page', { concurrency: 4 }, () => {
  for (const [size, width, height] of SIZES) {
    for (const path of pages) {
      test(`${path || 'hub'} at ${size} width: no sideways scroll, no blocked or broken script`, async () => {
        const context = await browser.newContext({ viewport: { width, height } });
        await context.route('**/*', (route) => (route.request().url().startsWith(base) ? route.continue() : route.abort('internetdisconnected')));
        const page = await context.newPage();
        const problems = [];
        page.on('console', (m) => { if (/Content Security Policy|Refused to/i.test(m.text())) problems.push(m.text()); });
        page.on('pageerror', (e) => problems.push(String(e)));
        try {
          await page.goto(base + path, { waitUntil: 'load' });
          // The shell moves the explaining headings: on a busy computer that can take longer than the pause below.
          if (toolPages.has(path.replace(/\/$/, ''))) await page.waitForSelector('body.shell-ready');
          await page.waitForTimeout(800);
          const { overflow, headings } = await page.evaluate(() => ({
            overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            headings: [...document.querySelectorAll('main .tool-side h2, main .tool-main h2')].filter((h) => h.closest('.tool-side') || h.textContent.trim() === 'How to use it').sort((a, b) => Boolean(b.closest('.tool-side')) - Boolean(a.closest('.tool-side'))).slice(0, 3).map((h) => h.textContent.trim()),
          }));
          assert.deepEqual(problems, []);
          assert.ok(overflow <= 1, `the page scrolls sideways by ${overflow}px`);
          // the three explaining headings stay in this order in the "How it works" strip; on a few
          // guides (local test chain) the steps are the tool itself, so they stay in the main part
          if (toolPages.has(path.replace(/\/$/, ''))) assert.deepEqual(headings, ['What it is', 'Why it matters', 'How to use it']);
        } finally {
          await context.close();
        }
      });
    }
  }
});

test('phone: a long address in a heading or a message wraps instead of pushing the page sideways', async () => {
  // Found 2026-12-16: the playground's contract heading ("KOIN · 19GYj...") and the address book's "Saved" message.
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.route('**/*', (route) => (route.request().url().startsWith(base) ? route.continue() : route.abort('internetdisconnected')));
  const page = await context.newPage();
  const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  try {
    await page.goto(`${base}contract-playground/`);
    await page.getByText('Try the KOIN contract').first().click();
    await page.waitForFunction(() => document.getElementById('contract-name')?.textContent.length > 20);
    assert.ok(await sideways() <= 1, `the playground scrolls sideways by ${await sideways()}px`);
    await page.goto(`${base}address-book/`);
    await page.evaluate(() => {
      const s = document.createElement('span');
      s.className = 'ok';
      s.textContent = `Saved "${'199cBBMxGYyJpS7Lr5wdEQpCmoPTweD8bB'.repeat(2)}".`;
      document.querySelector('main').append(s);
    });
    assert.ok(await sideways() <= 1, `the address book scrolls sideways by ${await sideways()}px`);
  } finally {
    await context.close();
  }
});

test('phone: Home shows "What do you want to do?" on the first screen, and a family\'s tabs all show', async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.route('**/*', (route) => (route.request().url().startsWith(base) ? route.continue() : route.abort('internetdisconnected')));
  const page = await context.newPage();
  try {
    await page.goto(base);
    const top = await page.evaluate(() => document.getElementById('start-title').getBoundingClientRect().top);
    assert.ok(top < 844 - 60, `"What do you want to do?" starts at ${Math.round(top)}px, below the first screen`);
    const second = await page.evaluate(() => document.querySelectorAll('a.task')[2].getBoundingClientRect().bottom);
    assert.ok(second < 844, `two rows of buttons fit on the first screen (the second ends at ${Math.round(second)}px)`);
    await page.goto(`${base}koilib-fixes/`);
    const box = await page.evaluate(() => {
      const code = [...document.querySelectorAll('.code')].find((c) => c.offsetWidth && c.querySelector('button.copy'));
      const [b, p] = [code.querySelector('button.copy'), code.querySelector('pre')].map((n) => n.getBoundingClientRect());
      return { gap: p.top - b.bottom, unused: code.getBoundingClientRect().width - p.width };
    });
    assert.ok(box.gap >= 0, 'Copy sits above the code, never on top of it');
    assert.ok(box.unused <= 1, 'the code uses the full width');
    await page.goto(`${base}pay-links/`);
    await page.waitForSelector('.family-tabs');
    const cut = await page.evaluate(() => { const t = document.querySelector('.family-tabs'); return t.scrollWidth - t.clientWidth; });
    assert.ok(cut <= 1, `the tabs hide ${cut}px past the edge`);
  } finally {
    await context.close();
  }
});

// Found in review, 2026-12-22: on a phone the example picture sat between the button and its message, so a press
// seemed to do nothing. Every page with an example beside its form is pressed here with the form as it opens.
const PRESS = {
  'gift-links': ['#send-check', '#send-status'], 'pay-links': ['#make-link', '#make-status'], 'wallet-proof': ['#connect', '#connect-status'],
  'koincity-stakes': ['#show', '#status'], 'koinos-card': ['#make-card', '#make-status'], 'liquidity-positions': ['#show', '#status'],
  'tax-report': ['#make', '#status'], 'wallet-profile': ['#check', '#status'], 'wallet-history': ['#show', '#status'],
  'mana-budget': ['#check', '#status'], 'mana-calculator': ['#show-mana', '#status'], 'tip-jar': ['#make-jar', '#make-status'],
  'split-bill': ['#calc-go', '#calc-status'], 'proof-of-when': ['#review', '#review-status'],
};
test('phone: the message of a press shows right by its button', async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.route('**/*', (route) => (route.request().url().startsWith(base) ? route.continue() : route.abort('internetdisconnected')));
  const page = await context.newPage();
  try {
    for (const [id, [button, message]] of Object.entries(PRESS)) {
      await page.goto(`${base}${id}/${id === 'proof-of-when' ? '?step=2' : ''}`);
      await page.waitForTimeout(400);
      await page.click(button);
      await page.waitForFunction((m) => document.querySelector(m).textContent.trim() !== '', message, { timeout: 15_000 })
        .catch(() => assert.fail(`${id}: no message after the press`));
      const gap = await page.evaluate(([b, m]) => {
        const [x, y] = [b, m].map((s) => document.querySelector(s).getBoundingClientRect());
        return y.height ? y.top - x.bottom : null;
      }, [button, message]);
      assert.ok(gap !== null, `${id}: the message is on screen, not in a folded part`);
      assert.ok(gap >= 0 && gap < 200, `${id}: the message is ${Math.round(gap)}px below its button`);
      // A transaction id in the message, and the picture gone (as after an answer): still no wider than the phone.
      const wide = await page.evaluate((m) => {
        document.querySelector(m).textContent = `Sent in transaction 0x1220${'ab12'.repeat(20)}.`;
        for (const s of document.querySelectorAll('.sample')) s.hidden = true;
        return document.documentElement.scrollWidth - document.documentElement.clientWidth;
      }, message);
      assert.ok(wide <= 1, `${id}: a long message makes the page ${wide}px too wide`);
    }
  } finally {
    await context.close();
  }
});

test('Copy buttons copy: the ones in the page and the ones a script makes', async () => {
  const context = await browser.newContext();
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base.slice(0, -1) });
  const page = await context.newPage();
  try {
    await page.goto(`${base}koilib-fixes/`);
    const first = page.locator('button.copy[data-copy]').first();
    const id = await first.getAttribute('data-copy');
    await first.click();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), await page.locator(`#${id}`).textContent());
    assert.equal(await first.textContent(), 'Copied ✓');
    // A button made by copyButton(): the text is kept as text, never as HTML.
    await page.evaluate(async () => {
      const { copyButton } = await import('../assets/copy.js');
      const b = copyButton('<img src=x>1AbC', 'Copy address');
      b.id = 'made';
      document.body.append(b);
    });
    await page.click('#made');
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '<img src=x>1AbC');
    assert.equal(await page.locator('img').count(), 0);
  } finally {
    await context.close();
  }
});

test('hub: the tool browser shows real tools at once, tabs switch groups, search finds tools and coming soon (Carl, 2026-12-20)', async () => {
  const registry = JSON.parse(readFileSync(join(SITE, 'tools.json'), 'utf8'));
  const live = registry.tools.filter((t) => t.status === 'live' && t.page && t.kind !== 'upgrade');
  const soon = registry.tools.filter((t) => (t.status === 'planned' || t.status === 'building') && typeof t.site !== 'string');
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  try {
    await page.goto(base);
    await page.waitForSelector('#hub-search');
    assert.equal(await page.locator('a.pocket-link[href="https://pocket-signer.pages.dev/"]').count(), 1);
    // The guides sit together at the top of Home, and not in the top bar (Carl, 2026-12-09)
    assert.equal(await page.locator('.hero-banners a.book-banner').count(), 2);
    assert.equal(await page.locator('.site-guides, a.site-guide').count(), 0);
    // Mana Station has its own spot above the tool list
    assert.equal(await page.locator('a.mana-spot[href="./mana-sponsor/"]').isVisible(), true);
    // "Most used" is open: real tool cards show with no click, Mana Station among them
    const home = page.locator('#tool-browser');
    assert.equal(await home.locator('.tb-tab[aria-selected="true"]').getAttribute('data-tab'), 'popular');
    const shown = await home.locator('.tb-panel:not([hidden]) .tb-card').evaluateAll((cards) => cards.map((c) => c.dataset.id));
    assert.ok(shown.length >= 8 && shown.includes('mana-sponsor'), shown.join());
    // a tab opens its group: only that panel shows, and every one of its cards links to a live page
    await home.locator('.tb-tab[data-tab="network"]').click();
    assert.equal(await home.locator('.tb-panel:not([hidden])').count(), 1);
    assert.equal(await home.locator('.tb-panel:not([hidden])').getAttribute('data-tab'), 'network');
    for (const href of await home.locator('.tb-panel:not([hidden]) a.tb-main').evaluateAll((as) => as.map((a) => new URL(a.href).pathname))) {
      assert.ok(live.some((t) => href.endsWith(`/${t.page}/`)), href);
    }
    // arrow keys move between tabs
    await home.locator('.tb-tab[data-tab="network"]').press('ArrowDown');
    assert.equal(await home.locator('.tb-tab[aria-selected="true"]').getAttribute('data-tab'), 'developer');
    // every live page is somewhere in the browser (its card, or a tab of its family's card)
    const all = await home.locator('.tb-panel a').evaluateAll((as) => as.map((a) => new URL(a.href).pathname));
    for (const t of live) assert.ok(all.some((p) => p.endsWith(`/${t.page}/`)), `${t.id} is on Home`);
    // search: matches replace the tabs; nothing found says so; clearing brings the tabs back
    await page.fill('#hub-search', 'mana');
    assert.ok(await home.locator('.tb-results .tb-card[data-id="mana-sponsor"]').isVisible());
    assert.ok(await home.locator('.tb-results .tb-card[data-id="mana-calculator"]').isVisible());
    assert.equal(await home.locator('.tb-wrap').isVisible(), false);
    assert.match(await page.textContent('#hub-count'), /^\d+ tools? match/);
    await page.fill('#hub-search', 'qqqq-nothing');
    assert.match(await page.textContent('#hub-count'), /No tool matches/);
    assert.equal(await home.locator('.tb-results .tb-card').count(), 0);
    await page.fill('#hub-search', '');
    assert.equal(await home.locator('.tb-wrap').isVisible(), true);
    // tools not live yet: their own tab, and a search finds them, never as a link
    if (soon.length) {
      await home.locator('.tb-tab[data-tab="soon"]').click();
      assert.equal(await home.locator('.tb-panel:not([hidden]) .tb-card.soon').count(), soon.length);
      assert.equal(await home.locator('.tb-panel:not([hidden]) .tb-card.soon a.tb-main').count(), 0);
      await page.fill('#hub-search', soon[0].name);
      assert.ok(await home.locator(`.tb-results .tb-card.soon[data-id="${soon[0].id}"]`).isVisible(), 'a search finds a tool coming soon');
      await page.fill('#hub-search', '');
    }
    // an address goes to its profile
    await page.fill('#hub-search', '199cBBMxGYyJpS7Lr5wdEQpCmoPTweD8bB');
    assert.match(await home.locator('.tb-results a.tb-main').first().getAttribute('href'), /wallet-profile\/\?address=199cBBMx/);
    // the "What do you want to do?" tiles each go to a live page or a group page
    for (const href of await page.$$eval('a.task', (links) => links.map((a) => a.getAttribute('href')))) {
      if (href.startsWith('contents/?group=')) assert.ok(registry.tools.some((t) => t.category === href.split('=')[1]), href);
      else assert.ok(live.some((t) => href === `./${t.page}/`), href);
    }
    // a search can come in the link
    await page.goto(`${base}?q=price`);
    await page.waitForSelector('#hub-search');
    assert.equal(await page.inputValue('#hub-search'), 'price');
    assert.ok((await home.locator('.tb-results .tb-card').count()) > 0);
  } finally {
    await context.close();
  }
});

// Fixes from the second whole-repo audit, checked in the real pages.
async function offlinePage() {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.route('**/*', (route) => (route.request().url().startsWith(base) ? route.continue() : route.abort('internetdisconnected')));
  return { context, page: await context.newPage() };
}

test('address book: a saved book that cannot be read is kept, offered as a download, and survives the next save', async () => {
  const { context, page } = await offlinePage();
  try {
    const newer = JSON.stringify({ standard: 'koinos-address-book/2', entries: [] });
    await page.addInitScript((text) => {
      if (!sessionStorage.getItem('seeded')) {
        localStorage.setItem('koinos-tools.address-book.v1', text);
        sessionStorage.setItem('seeded', '1');
      }
    }, newer);
    await page.goto(`${base}address-book/`);
    await page.waitForSelector('#book-problem a[download]');
    assert.match(await page.textContent('#book-problem'), /could not be read/);
    assert.ok(await page.isVisible('#target'), 'said above the check too: without the book a look-alike can be missed');
    await page.click('#jobs [data-pane="book"]');
    await page.fill('#entry-address', '15DJN4a8SgrbGhhGksSBASiSYjGnMU8dGL');
    await page.fill('#entry-label', 'x');
    await page.click('#save');
    await page.waitForFunction(() => /Saved/.test(document.getElementById('book-status').textContent));
    assert.equal(await page.evaluate(() => localStorage.getItem('koinos-tools.address-book.v1.backup')), newer);
  } finally {
    await context.close();
  }
});

test('health board: a 21st saved node is refused with a plain message, not silently dropped', async () => {
  const { context, page } = await offlinePage();
  try {
    await page.addInitScript(() => {
      localStorage.setItem('health-board:my-nodes', JSON.stringify(Array.from({ length: 20 }, (_, i) => `https://node${i}.example`)));
    });
    await page.goto(`${base}health-board/`);
    await page.waitForFunction(() => !document.getElementById('check').disabled);
    await page.fill('#my-node', 'https://one-more.example');
    await page.press('#my-node', 'Enter');
    await page.waitForFunction(() => document.getElementById('add-node-note').textContent.length > 0);
    assert.match(await page.textContent('#add-node-note'), /up to 20/);
    assert.equal((await page.evaluate(() => JSON.parse(localStorage.getItem('health-board:my-nodes')))).length, 20);
  } finally {
    await context.close();
  }
});

test('contract diff: one lookup at a time, so an older answer cannot replace a newer one', async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.route('**/*', async (route) => {
    if (route.request().url().startsWith(base)) return route.continue();
    await new Promise((r) => setTimeout(r, 600));
    return route.abort('internetdisconnected');
  });
  const page = await context.newPage();
  try {
    await page.goto(`${base}contract-diff/`);
    await page.fill('#first', '15DJN4a8SgrbGhhGksSBASiSYjGnMU8dGL');
    await page.click('#lookup button[type=submit]');
    assert.equal(await page.isDisabled('#lookup button[type=submit]'), true, 'the button waits for the answer');
    await page.waitForFunction(() => !document.querySelector('#lookup button[type=submit]').disabled, null, { timeout: 15_000 });
    assert.match(await page.textContent('#status'), /\S/);
  } finally {
    await context.close();
  }
});

test('a link that picks the test chain opens the Advanced fold, so the choice is never hidden', async () => {
  const context = await browser.newContext();
  await context.route('**/*', (route) => (route.request().url().startsWith(base) ? route.continue() : route.abort('internetdisconnected')));
  const page = await context.newPage();
  try {
    for (const path of ['allowances/', 'wallet-scanner/', 'portfolio/', 'wallet-history/', 'address-book/']) {
      await page.goto(`${base}${path}`);
      await page.waitForTimeout(300);
      assert.equal(await page.$eval('details.advanced', (d) => d.open), false, `${path}: closed on mainnet`);
      await page.goto(`${base}${path}?network=local`);
      await page.waitForTimeout(300);
      assert.equal(await page.$eval('details.advanced', (d) => d.open), true, `${path}: open for ?network=local`);
      assert.equal(await page.inputValue('#network'), 'local', path);
    }
  } finally {
    await context.close();
  }
});

test('step-by-step pages show one step at a time, with Back, Next, step buttons and links to a step', async () => {
  const context = await browser.newContext();
  await context.route('**/*', (route) => (route.request().url().startsWith(base) ? route.continue() : route.abort('internetdisconnected')));
  const page = await context.newPage();
  const shown = () => page.$$eval('section.steps-app > section.step-card', (cards) => cards.map((c, i) => (c.hidden ? null : i)).filter((i) => i !== null));
  try {
    for (const path of ['airdrop/', 'raffle/', 'cross-chain-swap/']) {
      await page.goto(`${base}${path}`);
      await page.waitForSelector('nav.wizard-nav');
      const total = await page.$$eval('section.steps-app > section.step-card', (c) => c.length);
      assert.deepEqual(await shown(), [0], `${path}: only the first step`);
      assert.match(await page.textContent('.wizard-count'), new RegExp(`^Step 1 of ${total}: `), path);
      assert.equal(await page.$$eval('.wizard-chips button', (b) => b.length), total, path);
      if (path === 'raffle/') await page.fill('#entries', 'alice\nbob\ncarol'); // Next waits for a list
      if (path === 'airdrop/') await page.click('.wizard-chips li:nth-child(2) button'); // Next waits for a checked token
      else await page.click('section.step-card:not([hidden]) .wizard-buttons button.next');
      assert.deepEqual(await shown(), [1], `${path}: Next opens step 2`);
      assert.equal(await page.$eval('nav.wizard-nav progress', (p) => p.value), 2, path);
      assert.equal(await page.$eval('.wizard-chips li:nth-child(2) button', (b) => b.getAttribute('aria-current')), 'step', path);
      assert.equal(await page.$eval('.wizard-chips li:nth-child(1) button', (b) => b.classList.contains('done')), true, path);
      await page.click('section.step-card:not([hidden]) .wizard-buttons button.secondary');
      assert.deepEqual(await shown(), [0], `${path}: Back returns to step 1`);
      await page.click(`.wizard-chips li:nth-child(${total}) button`);
      assert.deepEqual(await shown(), [total - 1], `${path}: a step button jumps there`);
      await page.goto(`${base}${path}?steps=all`);
      await page.waitForTimeout(200);
      assert.equal((await shown()).length, total, `${path}: ?steps=all shows every step`);
      assert.equal(await page.$('nav.wizard-nav'), null, path);
    }
    await page.goto(`${base}token-lock/?step=3`);
    await page.waitForSelector('nav.wizard-nav');
    assert.deepEqual(await shown(), [2], '?step=3 opens step 3');
    // A step that asks for something keeps Next in place, and says what is missing, until it is there.
    await page.goto(`${base}boss-raid/?step=1`);
    await page.waitForSelector('nav.wizard-nav');
    await page.evaluate(() => {
      const card = document.querySelector('section.step-card');
      const box = Object.assign(document.createElement('input'), { id: 'needed', type: 'text' });
      const panel = Object.assign(document.createElement('p'), { id: 'opened', hidden: true, textContent: 'Open' });
      card.append(box, panel);
      card.dataset.wizardNeeds = 'needed opened';
      card.dataset.wizardNeedsSay = 'Open a lock first.';
    });
    const nextButton = 'section.step-card:not([hidden]) .wizard-buttons button.next';
    await page.click(nextButton);
    assert.deepEqual(await shown(), [0], 'an empty box keeps the step open');
    assert.equal(await page.textContent('.wizard-missing'), 'Open a lock first.');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'needed');
    await page.fill('#needed', '1abc');
    await page.click(nextButton);
    assert.deepEqual(await shown(), [0], 'a hidden result counts as missing');
    assert.equal(await page.locator('.wizard-missing').count(), 1, 'said once');
    await page.evaluate(() => { document.getElementById('opened').hidden = false; });
    await page.click(nextButton);
    assert.deepEqual(await shown(), [1]);
    assert.equal(await page.locator('.wizard-missing').count(), 0);
    await page.goto(`${base}dao-voting/?proposal=1`);
    await page.waitForSelector('nav.wizard-nav', { state: 'attached' });
    assert.deepEqual(await shown(), [2], 'a link to a vote opens the votes step');
    assert.match(await page.textContent('.wizard-count'), /^Step 2 of 2: /, 'and picks the Vote job');
    // a page with jobs asks first, then shows only that job's steps
    await page.goto(`${base}dao-voting/`);
    await page.waitForSelector('nav.wizard-nav', { state: 'attached' });
    assert.deepEqual(await shown(), [], 'nothing until a job is picked');
    assert.equal(await page.isVisible('nav.wizard-nav'), false);
    // not on mainnet yet: the example and one button, no form that cannot work
    assert.equal(await page.isVisible('nav.jobs'), false);
    assert.equal(await page.isVisible('section.app-card .sample'), true);
    assert.match(await page.textContent('#practise-step'), /not open on Koinos mainnet yet.*Practise on a test chain/);
    await page.click('#practise');
    assert.equal(await page.inputValue('#network'), 'local');
    assert.equal(await page.isVisible('#practise'), false);
    // no test chain running: says that, with the way to start one
    await page.click('nav.jobs [data-name="vote"]');
    await page.fill('#dao-contract', '1DWpSxntZbLU9HvGDPkSqdKrVvNRoUwAis');
    await page.click('#list-daos');
    await page.waitForFunction(() => /^No test chain is answering on this computer\. Start one here, then try again\.$/.test([...document.querySelectorAll('.result.bad')].map((r) => r.textContent).join('')), null, { timeout: 60_000 });
    assert.equal(await page.getAttribute('.result.bad a', 'href'), '../local-chain/');
    for (const [name, last, picksDao] of [['vote', 2, true], ['ask', 3, true], ['make', 1, false]]) {
      await page.click(`nav.jobs [data-name="${name}"]`);
      assert.equal(await page.getAttribute(`nav.jobs [data-name="${name}"]`, 'aria-pressed'), 'true');
      assert.equal(await page.locator('nav.jobs [aria-pressed="true"]').count(), 1);
      assert.deepEqual(await shown(), [0], name);
      assert.match(await page.textContent('.wizard-count'), /^Step 1 of 2: /);
      assert.equal(await page.isVisible('#dao'), picksDao, `${name}: asks for a community only when it needs one`);
      assert.equal(await page.isVisible('#network'), true, 'which network is in sight while the contract is not on mainnet');
      assert.equal(await page.locator('.wizard-chips button:visible').count(), 2);
      await page.click('section.step-card:not([hidden]) .wizard-buttons button.next');
      if (picksDao) { // no community open: Next says so instead of showing an empty step
        assert.deepEqual(await shown(), [0], name);
        assert.match(await page.textContent('.wizard-missing'), /Open your community first/);
        await page.click('.wizard-chips li:not([hidden]):last-child button, .wizard-chips li:not([hidden]) ~ li:not([hidden]) button');
      }
      assert.deepEqual(await shown(), [last], name);
    }
    await page.goto(`${base}dao-voting/?steps=all`);
    await page.waitForTimeout(200);
    assert.equal((await shown()).length, 4, '?steps=all shows every step');
    // the other "make your own" pages: each job shows its own steps, and only what that job needs
    const JOBS = {
      'multisig/': { approve: [0, 1, 3], send: [0, 2, 3], make: [0, 4] },
      'token-lock/': { lock: [0, 1, 4], find: [0, 2, 4], stake: [0, 3, 4], make: [0, 5] },
      'token-launch/': { launch: [0, 1, 3], manage: [2], pool: [2, 3], split: [4] },
      'airdrop-claims/': { claim: [0], give: [1] },
      'community-polls/': { vote: [0, 1], ask: [0, 2], make: [0, 3] },
    };
    const ASKS = { 'multisig/': '#ms-address', 'token-lock/': '#locker', 'community-polls/': '#poll' };
    for (const [path, list] of Object.entries(JOBS)) {
      await page.goto(`${base}${path}`);
      await page.waitForSelector('nav.wizard-nav', { state: 'attached' });
      assert.deepEqual(await shown(), [], `${path}: nothing until a job is picked`);
      for (const [name, steps] of Object.entries(list)) {
        await page.click(`nav.jobs [data-name="${name}"]`);
        if (ASKS[path]) assert.equal(await page.isVisible(ASKS[path]), name !== 'make', `${path} ${name}: asks for an address only when it needs one`);
        for (const [at, k] of steps.entries()) {
          assert.deepEqual(await shown(), [k], `${path} ${name}`);
          assert.match(await page.textContent('.wizard-count'), new RegExp(`^Step ${at + 1} of ${steps.length}: `));
          // the step buttons go anywhere, also with nothing filled in (Next waits, below)
          if (at < steps.length - 1) await page.click(`.wizard-chips li:nth-child(${steps[at + 1] + 1}) button`);
        }
      }
      // "Set one up" beside the empty address box opens the set-up step, also a second time
      for (let i = 0; i < 2 && ASKS[path]; i += 1) {
        await page.click('nav.jobs button >> nth=0');
        await page.click('[data-open-box="setup-box"]');
        await page.waitForSelector('#setup-box:visible');
        assert.equal(await page.getAttribute('nav.jobs [data-name="make"]', 'aria-pressed'), 'true', path);
      }
      // a test network says so on the top line and opens the folded choice
      assert.doesNotMatch(await page.textContent('#where'), /you are on a test chain/);
      await page.goto(`${base}${path}?network=local&step=${path === 'token-launch/' ? 2 : 1}`);
      await page.waitForFunction(() => /you are on a test chain/.test(document.getElementById('where').textContent));
      assert.equal(await page.isVisible('#network'), true);
      // your own node may be on mainnet: the line never calls it a test chain
      await page.selectOption('#network', 'custom');
      assert.match(await page.textContent('#where'), /Your own node.*sends nothing through it/);
      assert.doesNotMatch(await page.textContent('#where'), /you are on a test chain/);
      await page.selectOption('#network', 'mainnet');
      assert.match(await page.textContent('#where'), /Koinos mainnet/);
      assert.doesNotMatch(await page.textContent('#where'), /you are on a test chain/);
    }
    // Next waits until the step has what the next one needs, and says what is missing; then it goes on
    const next = () => page.click('section.step-card:not([hidden]) .wizard-buttons button.next');
    const stops = async (k, says) => {
      await next();
      assert.deepEqual(await shown(), [k], `Next waits: ${says}`);
      assert.match(await page.textContent('.step-card:not([hidden]) [data-said-at]'), says);
    };
    for (const [path, job, says] of [['multisig/', 'send', /press Open first/], ['token-lock/', 'lock', /press Open first/], ['community-polls/', 'vote', /press Open first/],
      ['token-launch/', 'launch', /still needs filling in/], ['airdrop/', '', /press Check the token first/], ['raffle/', '', /Paste your entries first/]]) {
      await page.goto(`${base}${path}`);
      await page.waitForSelector('nav.wizard-nav', { state: 'attached' });
      if (job) await page.click(`nav.jobs [data-name="${job}"]`);
      await stops(0, says);
      await stops(0, says);
      assert.equal(await page.locator('[data-said-at]').count(), 1, `${path}: said once`);
    }
    await page.fill('#entries', 'alice\nbob\ncarol');
    await next();
    assert.deepEqual(await shown(), [1], 'raffle: with entries, Next goes on');
    await stops(1, /Press Lock the list first/);
    await page.goto(`${base}token-launch/`);
    await page.waitForSelector('nav.wizard-nav', { state: 'attached' });
    await page.click('nav.jobs [data-name="launch"]');
    for (const [id, v] of [['name', 'Rye Token'], ['symbol', 'RYE'], ['supply', '1000']]) await page.fill(`#${id}`, v);
    await next();
    assert.deepEqual(await shown(), [1], 'launch: with a name, symbol and supply, Next goes on');
    // a shared link never opens on the choices with its answer hidden
    for (const [link, k] of [['airdrop-claims/?id=3', 0], ['airdrop-claims/?address=1BadAddress', 0], ['multisig/?wallet=1BadAddress', 0],
      ['token-lock/?lock=1BadAddress', 0], ['community-polls/?poll=1BadAddress', 0], ['community-polls/?poll=1BadAddress&item=3', 1]]) {
      await page.goto(`${base}${link}`);
      await page.waitForSelector('nav.wizard-nav');
      assert.deepEqual(await shown(), [k], link);
    }
    // Connect Kondor and the network are in sight in every job that signs with them
    await page.goto(`${base}token-launch/`);
    await page.waitForSelector('nav.wizard-nav', { state: 'attached' });
    for (const [job, sees] of [['launch', true], ['manage', true], ['pool', true], ['split', false]]) {
      await page.click(`nav.jobs [data-name="${job}"]`);
      assert.equal(await page.isVisible('#connect'), sees, `${job}: Connect Kondor`);
      assert.equal(await page.isVisible('#where'), sees, `${job}: the mainnet line`);
    }
    await page.goto(`${base}token-launch/?token=1BadToken`);
    await page.waitForSelector('nav.wizard-nav');
    assert.deepEqual(await shown(), [2], 'a link to a token opens Manage a token');
    // a result filled in after a click opens the step that holds it
    await page.goto(`${base}token-lock/`);
    await page.click('nav.jobs [data-name="lock"]');
    await page.click('.wizard-chips li:nth-child(2) button');
    await page.$eval('#review', (box) => { box.textContent = 'You are about to: lock 5 test tokens'; });
    await page.waitForFunction(() => !document.querySelector('#review').closest('section.step-card').hidden);
    assert.deepEqual(await shown(), [4], 'the review step opens by itself');
    // an emptied review does not move anyone
    await page.click('.wizard-chips li:nth-child(2) button');
    await page.$eval('#review', (box) => box.replaceChildren());
    await page.waitForTimeout(200);
    assert.deepEqual(await shown(), [1], 'clearing the review leaves the step alone');
  } finally {
    await context.close();
  }
});

test('Connect wallet in the header: connects Kondor or MetaMask, fills the address box, or uses the page’s own button', async () => {
  const context = await browser.newContext();
  await context.route('**/*', (route) => (route.request().url().startsWith(base) ? route.continue() : route.abort('internetdisconnected')));
  const K = '1AdzuXSpC6K9qtXdCBgD5NUpDNwHjMgrc9';
  const E = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
  // stand-ins for the wallet extensions: they only share a public address
  await context.addInitScript(([k, e]) => {
    // fixed, so the real kondor-js on the page cannot replace the stand-in
    Object.defineProperty(window, 'kondor', { value: { getAccounts: async () => [{ address: k, name: 'Test' }], getSigner: () => ({}) }, writable: false });
    window.ethereum = { request: async ({ method }) => (method === 'eth_requestAccounts' ? [e] : null) };
  }, [K, E]);
  const page = await context.newPage();
  try {
    await page.goto(`${base}wallet-history/`);
    await page.click('details.wallet-bar > summary');
    assert.match(await page.textContent('.wallet-row[data-chain="evm"]'), /Ethereum, Base, BNB Chain, Arbitrum, OP, Polygon, Avalanche/);
    await page.click('.wallet-row[data-chain="koinos"] button');
    await page.waitForFunction(() => /Connected/.test(document.querySelector('.wallet-row[data-chain="koinos"] .wallet-address').textContent));
    assert.equal(await page.inputValue('#owner'), K, 'fills the empty address box');
    await page.click('.wallet-row[data-chain="evm"] button');
    await page.waitForFunction(() => /Connected: 0x1c7D…7238/.test(document.querySelector('.wallet-row[data-chain="evm"] .wallet-address').textContent));
    // the next page knows the address (remembered until Disconnect)
    await page.goto(`${base}wallet-scanner/`);
    await page.waitForFunction((k) => document.querySelector('#owner').value === k, K);
    // no wallet installed: a plain message, nothing breaks, and the remembered connection stays
    await page.evaluate(() => { delete window.ethereum; });
    await page.click('details.wallet-bar > summary');
    await page.click('.wallet-row[data-chain="evm"] button.change-account');
    await page.waitForFunction(() => /No MetaMask/.test(document.querySelector('.wallet-row[data-chain="evm"] .wallet-address').textContent));
    // a page with its own connect button is connected from memory on load, without jumping away from its step
    await page.goto(`${base}token-lock/?step=3`);
    await page.waitForSelector('nav.wizard-nav');
    await page.waitForFunction(() => /1 account shared/.test(document.getElementById('connected')?.textContent ?? ''));
    assert.equal(await page.evaluate(() => document.getElementById('connect').closest('section.step-card').hidden), true, 'still on step 3');
    // pressing the header then opens that step
    await page.evaluate(() => { window.pressed = 0; document.getElementById('connect').addEventListener('click', () => { window.pressed += 1; }); });
    await page.click('details.wallet-bar > summary');
    await page.click('.wallet-row[data-chain="koinos"] button.change-account');
    await page.waitForFunction(() => window.pressed === 1);
    await page.waitForFunction(() => !document.getElementById('connect').closest('section.step-card').hidden);
  } finally {
    await context.close();
  }
});

test('Connect wallet: flip between the wallet\'s accounts without disconnecting', async () => {
  const context = await browser.newContext();
  await context.route('**/*', (route) => (route.request().url().startsWith(base) ? route.continue() : route.abort('internetdisconnected')));
  const K1 = '1AdzuXSpC6K9qtXdCBgD5NUpDNwHjMgrc9';
  const K2 = '1BdzuXSpC6K9qtXdCBgD5NUpDNwHjMgrc9';
  await context.addInitScript(([a, b]) => { window.kondor = { getAccounts: async () => [{ address: a, name: 'Main' }, { address: b, name: 'Savings' }] }; }, [K1, K2]);
  const page = await context.newPage();
  try {
    await page.goto(`${base}wallet-scanner/`);
    await page.click('details.wallet-bar > summary');
    await page.click('.wallet-row[data-chain="koinos"] button.connect');
    await page.waitForFunction((k) => document.querySelector('#owner').value === k, K1);
    assert.match(await page.textContent('.wallet-summary'), /1AdzuX…grc9/);
    const pick = '.wallet-row[data-chain="koinos"] select.account-pick';
    assert.equal(await page.isVisible(pick), true, 'two accounts: the switch shows');
    assert.match(await page.textContent(pick), /1BdzuX…grc9/);
    await page.selectOption(pick, K2);
    await page.waitForFunction((k) => document.querySelector('#owner').value === k, K2);
    assert.match(await page.textContent('.wallet-summary'), /1BdzuX…grc9/);
    // the next page keeps the account picked, and still offers the switch
    await page.goto(`${base}wallet-history/`);
    await page.waitForFunction((k) => document.querySelector('#owner').value === k, K2);
    assert.equal(await page.inputValue(pick), K2);
    assert.match(await page.textContent('.wallet-summary'), /1BdzuX…grc9/);
  } finally {
    await context.close();
  }
});

test('website around every tool: top bar, crumbs, the tool before How it works, more tools, footer', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  try {
    await page.goto(`${base}portfolio/`);
    await page.waitForSelector('body.shell-ready');
    assert.equal(await page.locator('nav.site-bar').count(), 1);
    assert.match(await page.locator('nav.crumbs').innerText(), /Home\s*›\s*Wallet\s*›\s*Portfolio/);
    assert.equal(await page.locator('aside.tool-side details.about-box:not([open]) div.intro').count(), 1, 'How it works waits, closed');
    assert.equal(await page.locator('aside.tool-side ol.steps').count(), 1);
    assert.equal(await page.locator('#site-wallet details.wallet-bar').count(), 1, 'wallet button sits in the top bar');
    assert.ok(await page.locator('section.more-tools a.more-card').count() >= 3);
    assert.ok(await page.locator('footer .site-foot a').count() >= 10);
    // search: typing shows results, Enter goes to the first one
    await page.fill('.site-search input', 'portfolio');
    await page.keyboard.press('Enter');
    await page.waitForURL(/portfolio\//);
    // the tool comes first, at full width; "How it works" follows it, one press away
    const top = (s) => page.locator(s).first().evaluate((e) => e.getBoundingClientRect().top + scrollY);
    assert.ok(await top('.tool-main') < await top('aside.tool-side'), 'the tool before How it works');
    assert.ok(await top('p.notice.safe') < await top('aside.tool-side'), 'the safety line stays out of the strip');
    await page.click('.how-link');
    assert.equal(await page.locator('details.about-box[open]').count(), 1);
    await page.waitForFunction(() => { const r = document.querySelector('#how-it-works').getBoundingClientRect(); return r.top >= 40 && r.top < innerHeight; });
    // code for developers is one folded line outside the developer pages, and stays whole on them
    assert.equal(await page.locator('details.code-fold:not([open]) pre').count() > 0, true);
    await page.goto(`${base}code-cookbook/`);
    await page.waitForSelector('body.shell-ready');
    assert.equal(await page.locator('details.code-fold').count(), 0);
    // the example answer is labelled, and leaves as soon as the page shows a real one
    await page.goto(`${base}portfolio/`);
    await page.waitForSelector('body.shell-ready');
    assert.match(await page.textContent('.sample'), /Example, not your wallet/);
    await page.$eval('.sample', (s) => { document.getElementById(s.dataset.until).hidden = false; });
    await page.waitForFunction(() => document.querySelector('.sample').hidden);
    // the network choice sits below the button
    assert.ok(await top('details.advanced:has(#network)') > await top('#check, #show, .tool-main button[type="button"]'));
    // phones: the tool's own box is on the first screen
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${base}portfolio/`);
    await page.waitForSelector('body.shell-ready');
    assert.ok(await top('.tool-main') < 420, `the tool starts high on a phone (${await top('.tool-main')})`);
    assert.ok(await top('.tool-main') < await top('aside.tool-side'));
    // the hub keeps its own layout but gets the bar and footer
    await page.goto(base);
    await page.waitForSelector('body.shell-ready');
    assert.equal(await page.locator('nav.crumbs').count(), 0);
    assert.equal(await page.locator('nav.site-bar').count(), 1);
  } finally {
    await page.close();
  }
});

test('top bar search: plain words, the keyboard ("/", arrows, Enter, Escape), and what to do when nothing matches', async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.route('**/*', (route) => (route.request().url().startsWith(base) ? route.continue() : route.abort('internetdisconnected')));
  const page = await context.newPage();
  try {
    await page.goto(`${base}glossary/`);
    await page.waitForSelector('body.shell-ready');
    // the first Tab offers a jump past the menu, and it leaves the address alone
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.className), 'skip-link');
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => document.activeElement.classList.contains('tool-main')), true);
    assert.equal(new URL(page.url()).hash, '');
    await page.keyboard.press('/');
    assert.equal(await page.evaluate(() => document.activeElement.type), 'search');
    await page.keyboard.type('how do I revoke an approval');
    const first = page.locator('.site-search-results a').first();
    assert.match(await first.getAttribute('href'), /\/allowances\/$/);
    assert.match(await page.textContent('.site-search [role="status"]'), /tools? found/);
    await page.keyboard.press('ArrowDown');
    assert.equal(await first.evaluate((a) => a === document.activeElement), true);
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.activeElement.type), 'search');
    await page.keyboard.press('Enter');
    await page.waitForURL(/\/allowances\/$/);
    await page.waitForSelector('body.shell-ready');
    // typing "/" in a box is just a "/"
    await page.focus('#owner');
    await page.keyboard.press('/');
    assert.equal(await page.inputValue('#owner'), '/');
    await page.fill('.site-search input', 'zzzzqqqq');
    assert.match(await page.textContent('.site-search-results'), /No tool matches/);
    assert.match(await page.locator('.site-search-results a').getAttribute('href'), /contents\/$/);
  } finally {
    await context.close();
  }
});

test('table of contents: parts and sections, filter, links from the top bar, menus and the hub', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  try {
    await page.goto(`${base}contents/`);
    await page.waitForSelector('.toc-part');
    assert.match(await page.locator('.toc-part h2').first().innerText(), /^Wallet/);
    assert.ok(await page.locator('.toc-section h3', { hasText: 'Stay safe' }).count() === 1);
    assert.ok(await page.locator('.toc-section h3', { hasText: /^Mana/ }).count() === 1, 'Mana has its own section (Carl, 2026-12-20)');
    assert.match(await page.textContent('#contents-count'), /^\d+ tools in \d+ parts\.$/);
    await page.fill('#contents-filter', 'airdrop');
    assert.match(await page.textContent('#contents-count'), /^[1-9]\d* of \d+ tools match\.$/);
    assert.equal(await page.locator('.toc-list a', { hasText: 'Portfolio' }).isVisible(), false);
    assert.equal(await page.locator('#part-network').isVisible(), true, 'the part with the airdrop tools shows');
    assert.equal(await page.locator('#part-developer').isVisible(), false, 'a part with no match hides');
    await page.fill('#contents-filter', '');
    // the top bar's Contents link and a group menu's sections
    await page.goto(`${base}portfolio/`);
    await page.waitForSelector('body.shell-ready');
    assert.equal(await page.locator('.site-menu-link[href$="contents/"]').count(), 1);
    await page.click('.site-menu >> nth=0 >> summary');
    // the All tools menu opens on this page's own group (Wallet), with its sections
    assert.equal(await page.locator('.site-menu[open] .tb-tab[aria-selected="true"]').getAttribute('data-tab'), 'wallet');
    assert.ok(await page.locator('.site-menu[open] .tb-head', { hasText: 'Stay safe' }).isVisible());
    assert.ok(await page.locator('.site-menu[open] .tb-panel:not([hidden]) .tb-card[data-id="mana-sponsor"]').isVisible(), 'Mana Station is in Wallet');
    // a mouse resting on a group opens it
    await page.locator('.site-menu[open] .tb-tab[data-tab="play"]').hover();
    assert.equal(await page.locator('.site-menu[open] .tb-panel:not([hidden])').getAttribute('data-tab'), 'play');
    // one All tools menu: every live tool (or its family's tabs) is in it, so every page is two clicks away
    const inMenu = await page.$$eval('.site-menu[open] a', (links) => links.map((a) => new URL(a.href).pathname));
    for (const t of JSON.parse(readFileSync(join(SITE, 'tools.json'), 'utf8')).tools.filter((x) => x.status === 'live' && x.page)) {
      assert.ok(inMenu.some((p) => p.endsWith(`/${t.page}/`)), `${t.id} is in the All tools menu`);
    }
    assert.equal(await page.locator('.site-menu[open] a[href="https://pocket-signer.pages.dev/"]').count(), 1);
    await page.locator('.site-menu[open] .tb-tab[data-tab="wallet"]').click();
    await page.click('.site-menu[open] .tb-panel:not([hidden]) .tb-group-link');
    await page.waitForURL(/contents\/\?group=wallet$/);
    // a group's own page: only that group, its name as the title
    await page.waitForSelector('.toc-part');
    assert.match(await page.textContent('h1'), /Wallet/);
    assert.equal(await page.locator('.toc-part:visible:not(#part-more)').count(), 1);
    assert.equal(await page.locator('#part-wallet').isVisible(), true);
  } finally {
    await page.close();
  }
});

test('phones (UX fixes 22-25): the menu lists every tool at once, wide tables say swipe, Copy buttons fit a thumb', async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await page.goto(`${base}portfolio/`);
    await page.waitForSelector('body.shell-ready');
    await page.click('.site-menu-toggle');
    // every group is open: tool links show without a second tap
    assert.equal(await page.locator('details.site-menu:not([open])').count(), 0);
    assert.ok(await page.locator('.mega-panel a.tb-main:visible').count() >= 20);
    await page.click('.site-menu-toggle');
    assert.equal(await page.locator('details.site-menu[open]').count(), 0);
    // the wallet tabs wrap instead of hiding tabs off the edge
    const tabs = page.locator('nav.wallet-tabs ul');
    if (await tabs.count()) assert.ok(await tabs.evaluate((ul) => ul.scrollWidth <= ul.clientWidth + 1));
    // a table wider than the screen gets a "swipe" line, which goes when it fits
    await page.evaluate(() => {
      const t = document.createElement('table');
      t.id = 'wide';
      t.innerHTML = `<tr>${'<td>a very wide cell of text</td>'.repeat(12)}</tr>`;
      document.querySelector('main').append(t);
    });
    await page.waitForFunction(() => document.getElementById('wide').previousElementSibling?.classList.contains('swipe-hint'));
    await page.evaluate(() => { document.getElementById('wide').innerHTML = '<tr><td>small</td></tr>'; });
    await page.waitForFunction(() => !document.getElementById('wide').previousElementSibling?.classList.contains('swipe-hint'));
    await page.goto(`${base}token-launch/`);
    await page.waitForSelector('body.shell-ready');
    // Read the rule, not the drawn box: a Copy button inside a folded panel has no height to measure.
    const mins = await page.$$eval('button.copy', (bs) => bs.map((x) => parseFloat(getComputedStyle(x).minHeight)));
    assert.ok(mins.length > 0 && mins.every((h) => h >= 44), `every Copy button is at least 44px tall: ${mins}`);
  } finally {
    await page.close();
  }
});

test('small things on forms and the About panel: boxes keep their size, link buttons fit their words, "How to use it" is never empty', async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.route('**/*', (route) => (route.request().url().startsWith(base) ? route.continue() : route.abort('internetdisconnected')));
  const page = await context.newPage();
  try {
    await page.goto(`${base}health-board/`);
    assert.ok((await page.locator('#watch').boundingBox()).width < 30, 'the Keep watching box is a small box');
    await page.goto(`${base}bug-bounty/`);
    assert.ok((await page.locator('#post').boundingBox()).width < 220, 'Post a bounty is as wide as its words');
    for (const id of ['local-chain', 'koilib-fixes', 'fast-tx-research']) {
      await page.goto(`${base}${id}/`);
      await page.waitForSelector('.about-box', { state: 'attached' });
      const lonely = await page.evaluate(() => [...document.querySelectorAll('.about-box > h2')].some((h) => /^How to use it/.test(h.textContent) && !h.nextElementSibling?.matches('ol.steps')));
      assert.equal(lonely, false, `${id}: the panel has no heading without its steps`);
    }
    await page.goto(`${base}token-report-card/`);
    assert.match(await page.textContent('.try-line'), /^Just looking\?/);
    await page.goto(`${base}wallet-profile/`);
    assert.match(await page.textContent('.try-line'), /^No wallet handy\?/);
  } finally {
    await context.close();
  }
});

test('a jump inside a page stops below the top bar; the footer is one row of groups on a computer', async () => {
  for (const [width, height] of [[390, 844], [1280, 900]]) {
    const context = await browser.newContext({ viewport: { width, height } });
    await context.route('**/*', (route) => (route.request().url().startsWith(base) ? route.continue() : route.abort('internetdisconnected')));
    const page = await context.newPage();
    try {
      await page.goto(`${base}multisig/?steps=all`);
      await page.waitForSelector('.site-foot', { state: 'attached' });
      const { bar, top } = await page.evaluate(() => {
        const fold = document.querySelector('#setup-box h3');
        fold.scrollIntoView({ block: 'start' });
        return { bar: document.querySelector('.site-bar').getBoundingClientRect().bottom, top: fold.getBoundingClientRect().top };
      });
      assert.ok(top >= bar, `at ${width}px the heading lands at ${Math.round(top)}px, under the bar that ends at ${Math.round(bar)}px`);
      const rows = await page.evaluate(() => new Set([...document.querySelectorAll('.site-foot-col')].map((c) => Math.round(c.getBoundingClientRect().top))).size);
      if (width > 1100) assert.equal(rows, 1, 'all seven footer columns side by side');
    } finally {
      await context.close();
    }
  }
});
