// The picture book in a real browser (Chromium). A reader walks every page at desktop and phone width
// and does every "Your turn" step inside the book, on the practice chain: no sideways scroll, no script
// error, Next waits for each step, and the book never talks to another site. Also: the guest wallet is
// kept and can be backed up, a damaged wallet is not trusted, quizzes give stars, toys play, Sam moves,
// and the real-tool links go to live pages.
// Run: npm run test:layout (needs Playwright's Chromium).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { createSiteServer } from '../../scripts/serve.js';
import { CHAPTERS } from '../../site/book/chapters.js';
import { CHAPTER_BONUS } from '../../site/book/ledger.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SITE = join(ROOT, 'site');
const tools = JSON.parse(readFileSync(join(SITE, 'tools.json'), 'utf8')).tools;
const storyPages = CHAPTERS.flatMap((c) => c.pages);
const TOTAL = storyPages.length + 3; // cover, story, coming soon, the end
const actionPages = storyPages.filter((p) => p.action);

let server;
let base;
let browser;

before(async () => {
  // the guest wallet needs koilib in site/lib/ (git-ignored, copied by build:site). test:layout runs the
  // files one at a time, because layout.e2e.js rebuilds site/lib/ too.
  execFileSync(process.execPath, ['scripts/build-site.js'], { cwd: ROOT, stdio: 'ignore' });
  server = createSiteServer(SITE);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  server?.close();
});

// unlocked: start as a reader who already went through every step (all marked skipped), so a test can open any
// chapter. Only when nothing is saved yet, so a test can still change the saved progress and reload.
const ALL_STEPS = storyPages.filter((p) => p.action).map((p) => p.id);
async function open(width, height, hash = '', { unlocked = false } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, acceptDownloads: true });
  if (unlocked) {
    await context.addInitScript((skipped) => {
      if (!localStorage.getItem('koinos-tools.book.v1')) localStorage.setItem('koinos-tools.book.v1', JSON.stringify({ stars: [], skipped, last: null }));
    }, ALL_STEPS);
  }
  const outside = [];
  await context.route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith(base) || url.startsWith('blob:') || url.startsWith('data:')) return route.continue();
    outside.push(url);
    return route.abort('internetdisconnected');
  });
  // The Koinos node: the wallet bar reads the guest wallet's real BUN and FLOUR (read only). A pretend node answers
  // 0 for every read and refuses anything else; a test that needs other answers routes the node itself.
  const nodeAsked = [];
  await context.route('https://api.koinos.io/**', async (route) => {
    const body = JSON.parse(route.request().postData() ?? '{}');
    nodeAsked.push(body.method);
    const result = body.method === 'chain.read_contract' ? { result: '' } : {};
    await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ jsonrpc: '2.0', id: body.id, result }) });
  });
  const page = await context.newPage();
  const problems = [];
  page.on('console', (m) => { if (m.type() === 'error' || /Content Security Policy|Refused to/i.test(m.text())) problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push(String(e)));
  await page.goto(`${base}book/${hash}`);
  await page.waitForSelector('.spread');
  return { context, page, problems, outside, nodeAsked };
}

const B = (page, text) => page.click(`.action button:has-text("${text}")`);
const sign = async (page, mana = /PRACTICE: only in this book/) => {
  await page.waitForSelector('.preview');
  assert.match(await page.textContent('.preview'), mana);
  await page.click('.preview .go');
  await page.waitForSelector('.preview', { state: 'detached' });
};

// "Show my key" asks two safety questions first; the key shows only when both are ticked.
async function showKey(p) {
  await B(p, 'Show my key');
  const ready = p.locator('.key-check button:has-text("I am ready")');
  assert.equal(await ready.isDisabled(), true);
  const boxes = p.locator('.key-check input[type=checkbox]');
  await boxes.nth(0).check();
  assert.equal(await ready.isDisabled(), true, 'both boxes are needed');
  await boxes.nth(1).check();
  await ready.click();
  await p.waitForSelector('.key-box code');
}

// How a reader does each "Your turn" step.
const DO = {
  'make-wallet': async (p) => B(p, 'Make my wallet'),
  backup: async (p) => { await showKey(p); await B(p, 'I wrote it down'); },
  'claim-welcome': async (p) => { await B(p, 'Claim it'); await sign(p); },
  history: async () => {},
  portfolio: async () => {},
  name: async (p) => { await p.fill('.act-field input', '@reader'); await B(p, 'Make my name'); await sign(p); },
  contacts: async (p) => {
    await B(p, '@m1a');
    assert.match(await p.textContent('.action'), /That is a copy/);
    await p.click('.act-btn:text-is("@mia")');
  },
  scan: async (p) => B(p, 'Scan my wallet'),
  revoke: async (p) => { await B(p, 'Cancel it'); await sign(p); },
  'fake-coin': async (p) => p.click('.act-btn:text-is("K0IN")'),
  'claim-flour': async (p) => { await B(p, 'Claim it'); await sign(p); },
  'pay-link': async (p) => { await B(p, 'Scan and pay'); await sign(p); },
  'gift-link': async (p) => { await B(p, 'Send the gift'); await sign(p); },
  'split-bill': async (p) => {
    assert.match(await p.textContent('.act-table'), /You.*Not paid yet/);
    await B(p, 'Pay my share');
    await sign(p);
  },
  'tip-jar': async (p) => { await B(p, '2 practice FLOUR'); await sign(p); },
  'wallet-proof': async (p) => {
    assert.match(await p.textContent('.action'), /Koinos wallet proof/);
    await B(p, 'Sign the note');
    await sign(p, /No Mana: nothing is sent to the chain/);
  },
  'early-bird': async (p) => {
    assert.match(await p.textContent('.act-table'), /#4.*You/);
    await B(p, 'Claim it');
    await sign(p);
    assert.match(await p.textContent('.action'), /You claimed 25 practice FLOUR as claim number 4/);
  },
  'pool-share': async (p) => {
    assert.match(await p.textContent('.act-table'), /If you had just kept it/);
    await B(p, 'Practice only: shoppers swap');
    await B(p, 'Got it');
  },
  'look-up': async (p) => {
    await B(p, 'Try: a stranger');
    await B(p, 'Look it up');
    assert.match(await p.textContent('.action'), /Not on the list/);
    await B(p, 'Try: the A Few Pools one');
    await B(p, 'Look it up');
    assert.match(await p.textContent('.action'), /Known: A Few Pools/);
  },
  poll: async (p) => {
    await B(p, 'Which bun should the bakery bake next');
    await sign(p);
    await B(p, 'Vote yes');
    await sign(p);
    assert.match(await p.textContent('.action'), /One wallet, one vote/);
  },
  swap: async (p) => { await B(p, 'Swap'); await sign(p); },
  'add-liquidity': async (p) => {
    // the pool holds about 10 FLOUR per BUN: 20 FLOUR goes with about 2 BUN, never 200 (Carl, 2026-12-08)
    const want = await p.textContent('.action .act-big');
    const m = want.match(/about ([\d.,]+) practice BUN \(the pool keeps ([\d.]+) practice FLOUR for each practice BUN\)/);
    assert.ok(m, want);
    assert.ok(Number(m[1].replace(/,/g, '')) < 5 && Number(m[2]) > 5, want);
    await B(p, 'Add to the pool');
    assert.match(await p.textContent('.preview'), /Put 20 practice FLOUR and about [12]\.\d+ practice BUN/);
    await sign(p);
  },
  'remove-liquidity': async (p) => { await B(p, 'Take out 50%'); await sign(p); },
  kondor: async (p) => p.click('.act-skip'),
  'claim-holders': async (p) => { await B(p, 'Claim it'); await sign(p); },
  'create-token': async (p) => { await B(p, 'Launch'); await sign(p); },
  'airdrop-send': async (p) => { await B(p, 'Send the airdrop'); await sign(p); },
  lock: async (p) => { await B(p, 'Lock them'); await sign(p); },
  stake: async (p) => {
    await B(p, 'Make it'); await sign(p);
    await B(p, 'Stake 20 practice FLOUR'); await sign(p);
    await B(p, 'skip a week');
    await B(p, 'Collect'); await sign(p);
  },
  dao: async (p) => { await B(p, 'Open the bakery on Sundays'); await sign(p); },
  vote: async (p) => {
    await B(p, 'Vote yes'); await sign(p);
    assert.equal(await p.isDisabled('#next'), true, 'the vote must be counted first');
    await B(p, 'End the vote');
    assert.match(await p.textContent('.action'), /did not pass|passed/);
  },
};

const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

for (const [size, width, height] of [['desktop', 1280, 900], ['phone', 390, 844]]) {
  test(`book at ${size} width: a reader does every step inside the book, never scrolls sideways, never leaves the site`, async () => {
    const { context, page, problems, outside } = await open(width, height);
    try {
      assert.match(await page.textContent('#page-count'), new RegExp(`Page 1 of ${TOTAL}`));
      assert.equal(await page.isDisabled('#prev'), true);
      assert.match(await page.textContent('#wallet-strip'), /No wallet yet/);
      for (let i = 0; i < TOTAL; i++) {
        const state = await page.evaluate(() => ({
          svg: document.querySelectorAll('.art svg.scene').length,
          words: document.querySelector('.words').textContent.trim().length,
          hash: location.hash,
        }));
        assert.ok((await overflow(page)) <= 1, `page ${i + 1} scrolls sideways`);
        assert.equal(state.svg, 1, `page ${i + 1} has a picture`);
        assert.ok(state.words > 10, `page ${i + 1} has words`);
        if (i >= 1 && i <= storyPages.length) {
          const sp = storyPages[i - 1];
          assert.equal(state.hash, `#${sp.id}`);
          assert.ok((await page.textContent('.story')).includes(sp.text));
          if (sp.action) {
            assert.ok(DO[sp.action], `the test knows how to do ${sp.action}`);
            const waits = await page.isDisabled('#next');
            if (waits) assert.match(await page.textContent('#next-hint'), /Do the step above/);
            await DO[sp.action](page);
            assert.ok((await overflow(page)) <= 1, `${sp.id} scrolls sideways after its step`);
            assert.equal(await page.isDisabled('#next'), false, `${sp.id}: Next opens once the step is done`);
          }
        }
        const sameTab = await page.$$eval('a[href]:not([download])', (as) => as.filter((a) => a.target !== '_blank').map((a) => a.href));
        assert.deepEqual(sameTab, [], `page ${i + 1}: every link opens a new tab`);
        if (i < TOTAL - 1) await page.click('#next');
      }
      assert.equal(await page.isDisabled('#next'), true);
      const end = await page.textContent('.words');
      assert.match(end, /The end/);
      assert.match(end, new RegExp(`You did ${actionPages.length - 1} of ${actionPages.length} steps and got 0 of`)); // Kondor skipped
      const strip = await page.textContent('#wallet-strip');
      for (const s of ['@reader', 'FLOUR', 'BUN', 'Story steps are practice']) assert.ok(strip.includes(s), `wallet strip shows ${s}: ${strip}`);
      await page.waitForFunction(() => /Real on Koinos \(demo coins\):\s*BUN 0\s*FLOUR 0/.test(document.getElementById('wallet-strip').textContent));
      assert.match(await page.textContent('.ws-warn'), /Kondor/, 'the guest warning stays until Kondor is connected');
      // every chapter is done: each chapter bonus waits in the list, and one claim works once
      await page.click('#contents summary');
      assert.equal(await page.locator('#contents-list .toc-bonus').count(), Object.keys(CHAPTER_BONUS).length);
      assert.match(await page.textContent('.toc-progress'), /Your story: (\d+) of \1 steps done/);
      await page.locator('#contents-list .toc-bonus').first().click();
      await page.click('.action.bonus button:has-text("Claim my bonus")');
      await sign(page);
      assert.match(await page.textContent('.action.bonus'), /You claimed/);
      await page.click('#contents summary');
      assert.equal(await page.locator('#contents-list .toc-bonus').count(), Object.keys(CHAPTER_BONUS).length - 1);
      assert.deepEqual(problems, []);
      assert.deepEqual(outside, [], 'the book never calls another site');
    } finally {
      await context.close();
    }
  });
}

test('the guest wallet is kept, can be backed up as a file, and the practice can start over', async () => {
  const { context, page, problems } = await open(1280, 900, '#make-wallet');
  try {
    assert.equal(await page.isDisabled('#next'), true);
    await B(page, 'Make my wallet');
    const address = await page.textContent('.act-addr');
    assert.match(address, /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/);
    assert.match(await page.textContent('.ws-warn'), /not backed up/i);
    await page.reload();
    await page.waitForSelector('.spread');
    assert.equal(await page.textContent('.act-addr'), address, 'the wallet is kept in this browser');

    await page.goto(`${base}book/#backup`);
    await page.waitForSelector('.action');
    await showKey(page);
    assert.match(await page.textContent('.key-box'), /Secret!/);
    assert.match(await page.textContent('.key-box code'), /^[5KL][1-9A-HJ-NP-Za-km-z]{50,51}$/);
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
    await B(page, 'Copy key');
    await page.waitForFunction(() => /Copied/.test(document.querySelector('.key-box')?.textContent ?? ''));
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), await page.textContent('.key-box code'));
    await B(page, 'Hide');
    assert.equal(await page.locator('.key-box').count(), 0);
    await page.click('.ws-copy');
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), address, 'the wallet bar copies the address');
    const [download] = await Promise.all([page.waitForEvent('download'), B(page, 'Download backup')]);
    assert.match(download.suggestedFilename(), /^koinos-guest-wallet-1\w{5}\.txt$/);
    const text = readFileSync(await download.path(), 'utf8');
    assert.ok(text.includes(address));
    assert.match(text, /NEVER share this/);
    assert.match(text, /\b[5KL][1-9A-HJ-NP-Za-km-z]{50,51}\b/);
    await page.waitForSelector('.action .act-say.good');
    assert.doesNotMatch(await page.textContent('.ws-warn'), /not backed up/i);

    // a cancelled step changes nothing
    await page.goto(`${base}book/#claim-welcome`);
    await page.waitForSelector('.action');
    await B(page, 'Claim it');
    await page.click('.preview button:has-text("Cancel")');
    assert.match(await page.textContent('.action'), /Cancelled. Nothing happened/);
    assert.equal(await page.isDisabled('#next'), true);
    await B(page, 'Claim it');
    await sign(page);
    assert.match(await page.textContent('#wallet-strip'), /FLOUR 100/);

    // start the practice over: two presses, the wallet stays, coins go
    await page.click('#contents summary');
    await page.click('button.reset');
    assert.match(await page.textContent('button.reset'), /Press again/);
    await page.click('button.reset');
    assert.match(await page.textContent('#page-count'), /Page 1 of/);
    const strip = await page.textContent('#wallet-strip');
    assert.ok(strip.includes(address.slice(0, 5)), strip);
    assert.doesNotMatch(strip, /FLOUR 100/);
    assert.deepEqual(problems, []);
  } finally {
    await context.close();
  }
});

test('back with a wallet, the book picks up where you left off; old stars do not overcount', async () => {
  const { context, page, problems } = await open(1280, 900, '#make-wallet', { unlocked: true });
  try {
    await B(page, 'Make my wallet');
    await page.goto(`${base}book/#claim-welcome`);
    await page.waitForSelector('.action');
    await page.evaluate(() => localStorage.setItem('koinos-tools.book.v1', JSON.stringify({
      ...JSON.parse(localStorage.getItem('koinos-tools.book.v1')),
      stars: ['old-quiz-1', 'old-quiz-2', 'old-quiz-3', 'secret-words'],
    })));
    await page.goto(`${base}book/`);
    await page.waitForSelector('.spread');
    assert.equal(await page.evaluate(() => location.hash), '#claim-welcome');
    assert.match(await page.textContent('#stars'), /⭐ 1 of/);
    await page.click('#prev');
    await page.goto(`${base}book/#start`);
    await page.waitForSelector('.spread');
    assert.match(await page.textContent('.words'), /Continue on page/);
    assert.deepEqual(problems, []);
  } finally {
    await context.close();
  }
});

test('a damaged saved wallet is not trusted; steps that need an earlier step say so', async () => {
  const { context, page, problems } = await open(1280, 900, '#swap', { unlocked: true });
  try {
    assert.match(await page.textContent('.action'), /You need a wallet first/);
    await page.click('.action button:has-text("Go make my wallet")');
    assert.equal(await page.evaluate(() => location.hash), '#make-wallet');
    await B(page, 'Make my wallet');
    await page.goto(`${base}book/#lock`);
    await page.waitForSelector('.action');
    assert.match(await page.textContent('.action'), /Make your own coin first/);
    await page.goto(`${base}book/#airdrop-send`);
    await page.waitForSelector('.action');
    assert.match(await page.textContent('.action'), /Make your own coin first/);

    // someone edits the saved wallet: the key no longer gives the address, or there is markup in it
    await page.evaluate(() => {
      const w = JSON.parse(localStorage.getItem('koinos-tools.book.guest.v1'));
      w.address = '<img src=x onerror=alert(1)>';
      localStorage.setItem('koinos-tools.book.guest.v1', JSON.stringify(w));
    });
    await page.reload();
    await page.waitForSelector('.spread');
    assert.match(await page.textContent('#wallet-strip'), /No wallet yet/);
    assert.equal(await page.locator('img').count(), 0);
    assert.deepEqual(problems, []);
  } finally {
    await context.close();
  }
});

test('tapping Sam plays a move each time: sometimes the same again, then something new', async () => {
  const { context, page } = await open(390, 844, '#meet-sam');
  try {
    const seen = new Set();
    for (let i = 0; i < 14; i++) {
      await page.click('.art');
      const move = await page.$eval('.art', (a) => [...a.classList].find((c) => c.startsWith('move-')));
      assert.ok(move, 'a move plays on every tap');
      seen.add(move);
    }
    assert.ok(seen.size >= 3, [...seen].join());
    await page.focus('.art');
    await page.keyboard.press('Enter');
    assert.ok(await page.$eval('.art', (a) => [...a.classList].some((c) => c.startsWith('move-'))));
  } finally {
    await context.close();
  }
});

test('a link opens its page; arrow keys and the chapter list turn pages, but not past an undone step', async () => {
  const { context, page } = await open(1280, 900, '#escrow', { unlocked: true });
  try {
    const at = storyPages.findIndex((p) => p.id === 'escrow');
    assert.match(await page.textContent('.story'), /escrow/i);
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.evaluate(() => location.hash), `#${storyPages[at + 1].id}`);
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    assert.equal(await page.evaluate(() => location.hash), `#${storyPages[at - 1].id}`);
    await page.click('#contents summary');
    await page.click(`#contents-list button:has-text("${CHAPTERS.at(-1).title}")`);
    assert.equal(await page.evaluate(() => location.hash), `#${CHAPTERS.at(-1).pages[0].id}`);
    assert.ok(await page.locator('#contents-list button[aria-current]').count() >= 1);
    await page.goto(`${base}book/#no-such-page`);
    await page.waitForSelector('.spread');
    assert.match(await page.textContent('#page-count'), /Page 1 of/);
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`${base}book/#%E0%A4%A`);
    await page.waitForSelector('.spread');
    assert.match(await page.textContent('#page-count'), /Page 1 of/);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
  // a new reader: Next waits for the step on this page
  const fresh = await open(1280, 900, '#make-wallet');
  try {
    await fresh.page.keyboard.press('ArrowRight');
    assert.equal(await fresh.page.evaluate(() => location.hash), '#make-wallet', 'the step is not done yet');
  } finally {
    await fresh.context.close();
  }
});

test('chapters open one by one: a later chapter is locked until the steps before it are done, and the list shows it', async () => {
  const { context, page, problems } = await open(390, 844, '#swap');
  try {
    // a link into a closed chapter brings a new reader to their next step, and says why
    assert.equal(await page.evaluate(() => location.hash), '#make-wallet');
    assert.match(await page.textContent('.lock-note'), /opens when you finish the chapters before it/);
    await page.click('#contents summary');
    assert.match(await page.textContent('.toc-progress'), /Your story: 0 of \d+ steps done/);
    const rows = page.locator('#contents-list li.toc-row');
    assert.equal(await rows.count(), CHAPTERS.length);
    assert.match(await rows.nth(0).textContent(), /🔓/);
    assert.match(await rows.nth(2).textContent(), /🔒/);
    assert.equal(await rows.nth(2).locator('button').first().isDisabled(), true);
    assert.match(await page.textContent('#contents-list'), /Extra chapters \(open when you finish the story\)/);
    // doing the first chapter's steps opens the next chapter
    await B(page, 'Make my wallet');
    await page.click('#next');
    await showKey(page);
    await B(page, 'I wrote it down');
    assert.match(await rows.nth(0).textContent(), /✅/);
    assert.match(await rows.nth(1).textContent(), /🔓/);
    assert.match(await rows.nth(2).textContent(), /🔒/);
    assert.equal(await rows.nth(1).locator('button').first().isDisabled(), false);
    assert.deepEqual(problems, []);
  } finally {
    await context.close();
  }
});

test('quiz: a wrong answer asks to try again; the right one gives a star that is kept', async () => {
  const quizPage = storyPages.find((p) => p.quiz);
  const { context, page } = await open(1280, 900, `#${quizPage.id}`);
  try {
    assert.match(await page.textContent('#stars'), /⭐ 0 of/);
    const wrong = quizPage.quiz.answer === 0 ? 1 : 0;
    await page.locator('.quiz-btn', { hasText: quizPage.quiz.options[wrong] }).click();
    assert.match(await page.textContent('.quiz-say'), /Hint:/);
    await page.locator('.quiz-btn', { hasText: quizPage.quiz.options[quizPage.quiz.answer] }).click();
    assert.match(await page.textContent('.quiz-say'), /star/);
    assert.match(await page.textContent('#stars'), /⭐ 1 of/);
    await page.reload();
    await page.waitForSelector('.spread');
    assert.match(await page.textContent('#stars'), /⭐ 1 of/, 'stars are kept');
  } finally {
    await context.close();
  }
});

test('every toy plays', async () => {
  const at = (toy) => `#${storyPages.find((p) => p.toy === toy).id}`;
  const { context, page, problems } = await open(390, 844, at('notebook'), { unlocked: true });
  const go = async (toy) => { await page.goto(`${base}book/${at(toy)}`); await page.waitForSelector('.toy'); };
  const said = () => page.textContent('.toy-say');
  try {
    await page.click('text=Erase a line');
    assert.match(await said(), /Write a line first/);
    await page.click('text=Write a line');
    await page.click('text=Erase a line');
    assert.match(await said(), /Nobody can erase a line/);

    await go('mana');
    await page.click('text=Swap (−35)');
    await page.click('text=Swap (−35)');
    assert.match(await said(), /Not enough Mana/);
    await page.click('text=Wait an hour');
    assert.match(await page.textContent('.toy-big'), /50 of 100/);

    await go('escrow');
    await page.click('text=Sam puts in');
    await page.click('text=Lee puts in');
    assert.match(await said(), /swap happened/);
    await page.click('text=Start again');
    await page.click('text=Sam puts in');
    await page.click('text=Time runs out');
    assert.match(await said(), /got back/);

    await go('multisig');
    await page.click('text=Sam agrees');
    assert.match(await said(), /One more needed/);
    await page.click('text=Lee agrees');
    assert.match(await said(), /2 of 3 agreed, so 50 KOIN was sent/);
    assert.equal(await page.isDisabled('text=Ana agrees'), true);

    await go('raffle');
    await page.click('text=Wait for the next block');
    const text = await said();
    const m = text.match(/= (\d+)\. \d+ ÷ 5 leaves (\d), so number \d wins: (\w+)/);
    assert.ok(m, text);
    assert.equal(Number(m[1]) % 5, Number(m[2]));
    assert.equal(['Ana', 'Lee', 'Mia', 'Jo', 'Kim'][Number(m[2])], m[3]);
    assert.equal(await page.locator('.toy-entries li.win').count(), 1);
    assert.deepEqual(problems, []);
  } finally {
    await context.close();
  }
});

test('the real-tool links go to live tool pages; tools not live are listed as coming soon', async () => {
  const { context, page } = await open(1280, 900, '', { unlocked: true });
  try {
    const live = new Map(tools.filter((t) => t.status === 'live' && t.kind !== 'upgrade').map((t) => [t.id, t])); // an upgrade shares its tool's page
    const seen = new Set();
    for (const p of storyPages) {
      await page.goto(`${base}book/#${p.id}`);
      await page.waitForFunction((id) => location.hash === `#${id}` && document.querySelector('.spread'), p.id);
      const hrefs = await page.$$eval('.real-tools a.real-tool', (as) => as.map((a) => a.getAttribute('href')));
      const expected = (p.tools ?? []).filter((id) => live.has(id)).map((id) => `../${live.get(id).page}/`);
      assert.deepEqual(hrefs, expected, p.id);
      for (const h of hrefs) seen.add(h);
    }
    const named = new Set(storyPages.flatMap((p) => p.tools ?? []));
    assert.equal(seen.size, named.size, 'every tool the book names has a link');
    for (const href of seen) {
      const response = await page.goto(new URL(href, `${base}book/`).href);
      assert.equal(response.status(), 200, href);
    }
    await page.goto(`${base}book/#coming-soon`);
    await page.waitForSelector('.spread');
    // Coming soon is a few short cards, one per group; their counts add up to every tool not live yet.
    const soon = tools.filter((x) => (x.status === 'planned' || x.status === 'building') && typeof x.site !== 'string');
    const counts = await page.$$eval('.soon-cards li strong', (els) => els.map((e) => Number(/\((\d+)\)/.exec(e.textContent)?.[1] ?? 0)));
    assert.equal(counts.reduce((a, b) => a + b, 0), soon.length);
    assert.ok(counts.length <= 6, 'a few cards, not a wall');
    if (soon.length) assert.ok((await page.textContent('.words')).includes(soon[0].name), soon[0].id);
    else assert.equal(counts.length, 0, 'nothing planned (Carl scrapped it, 2026-12-12): no cards');
  } finally {
    await context.close();
  }
});

test('the hub has a way into the book', async () => {
  const { context, page } = await open(390, 844);
  try {
    await page.goto(base);
    await page.click('a.book-banner');
    await page.waitForSelector('.spread');
    assert.match(page.url(), /\/book\/$/);
  } finally {
    await context.close();
  }
});

test('a hidden airdrop link opens its claim box; the real claim only reads from the Koinos node when already claimed', async () => {
  const koilib = await import('koilib');
  const { TOKEN_ABI, MAINNET } = await import('../../site/book/real.js');
  const ser = new koilib.Serializer(TOKEN_ABI.koilib_types);
  const answer = {
    [TOKEN_ABI.methods.has_claimed.entry_point]: koilib.utils.encodeBase64url(await ser.serialize({ value: true }, 'token.boole')),
    [TOKEN_ABI.methods.balance_of.entry_point]: koilib.utils.encodeBase64url(await ser.serialize({ value: '2000000000' }, 'token.uint64')),
  };
  const { context, page, problems, outside } = await open(1200, 900, '', { unlocked: true });
  const asked = [];
  await context.route(`${MAINNET.nodeUrl}/**`, async (route) => {
    const body = JSON.parse(route.request().postData() ?? '{}');
    asked.push(body.method);
    const result = body.method === 'chain.read_contract' ? { result: answer[body.params.entry_point] } : {};
    await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ jsonrpc: '2.0', id: body.id, result }) });
  });
  try {
    // an unknown code shows nothing
    await page.goto(`${base}book/?egg=nope`);
    await page.waitForSelector('.spread');
    assert.equal(await page.locator('.egg').count(), 0);
    await page.goto(`${base}book/?egg=warm-oven`);
    await page.waitForSelector('.action.egg');
    assert.match(await page.textContent('.action.egg'), /hidden airdrop/);
    await page.click('.action.egg button:has-text("Go make my wallet")');
    await B(page, 'Make my wallet');
    await page.goto(`${base}book/?egg=warm-oven`);
    await page.waitForSelector('.action.egg');
    await page.click('.action.egg button:has-text("Claim it")');
    await sign(page);
    assert.match(await page.textContent('.action.egg'), /You claimed 20 practice BUN/);
    // The real claim: this wallet already has it on chain (pretend node), so nothing is signed or sent.
    await page.click('.action.egg button:has-text("Get the real BUN on Koinos")');
    await page.waitForSelector('.action.egg .preview');
    await page.click('.action.egg .preview .go');
    await page.waitForFunction(() => /already have this one/.test(document.querySelector('.action.egg .real')?.textContent ?? ''));
    assert.ok(asked.length > 0 && asked.every((m) => m === 'chain.read_contract'), `only reads: ${asked}`);
    // the box is on the page the link opened only
    await page.click('#next');
    assert.equal(await page.locator('.action.egg').count(), 0);
    assert.deepEqual(problems, []);
    assert.deepEqual(outside, [], 'nothing but the book and the Koinos node');
  } finally {
    await context.close();
  }
});

test('every step can be skipped: a reader who skips them all reaches the end (Carl, 2026-12-08)', async () => {
  const { context, page, problems, outside } = await open(1200, 900);
  try {
    let skips = 0;
    for (let i = 0; i < TOTAL + actionPages.length && !(await page.textContent('.words')).includes('The end'); i++) {
      if (await page.isDisabled('#next')) {
        assert.equal(await page.locator('.act-skip').count(), 1, `a Skip button where Next waits (${await page.textContent('.action-title')})`);
        await page.click('.act-skip');
        skips++;
      }
      await page.click('#next');
    }
    assert.match(await page.textContent('.words'), /The end/);
    assert.ok(skips >= actionPages.length - 3, `skipped ${skips} steps`);
    assert.deepEqual(problems, []);
    assert.deepEqual(outside, []);
  } finally {
    await context.close();
  }
});

test('the old-address warning starts folded and opens with one press', async () => {
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 800 } });
    await page.goto(`${base}book/`);
    const warning = page.locator('#moved p');
    assert.equal(await warning.isVisible(), false, `folded at ${width}px`);
    await page.click('#moved summary');
    assert.equal(await warning.isVisible(), true, `open at ${width}px`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
    await page.close();
  }
});
