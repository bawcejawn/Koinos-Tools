// Carl's rule for every tool page (CLAUDE.md, "Tool pages"): it opens with three short sections,
// in this order: What it is, Why it matters, How to use it. And every command box has a Copy button.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { escapeHtml } from '../site/assets/registry.js';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const { tools } = JSON.parse(read('site/tools.json'));
// A live upgrade shares the page of the tool it upgrades: that page is checked once, as that tool's.
const pages = tools.filter((t) => t.page && t.kind !== 'upgrade');

const SECTIONS = ['What it is', 'Why it matters', 'How to use it'];

// The text of an HTML fragment, without tags.
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

test('there are tool pages to check', () => {
  assert.ok(pages.length >= 4);
});

for (const tool of pages) {
  test(`${tool.page}: opens with What it is, Why it matters, How to use it`, () => {
    const file = `site/${tool.page}/index.html`;
    assert.ok(existsSync(new URL(file, root)), file);
    const html = read(file);
    const main = html.slice(html.indexOf('<main'), html.indexOf('</main>'));
    const headings = [...main.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/g)];
    assert.deepEqual(headings.slice(0, 3).map((m) => text(m[1])), SECTIONS, `${file}: the first three headings`);
    // Nothing but a short intro may come before the first section.
    assert.ok(text(main.slice(0, headings[0].index)).length < 400, `${file}: too much before "What it is"`);
    // Each section says something, and stays short (Carl: plain and short).
    for (let i = 0; i < 3; i += 1) {
      const start = headings[i].index + headings[i][0].length;
      let end = headings[i + 1]?.index ?? main.length;
      // What it is and Why it matters are cards: each ends with its own </section>.
      if (i < 2) end = Math.min(end, main.indexOf('</section>', start));
      const body = text(main.slice(start, end));
      assert.ok(body.length >= 40, `${file}: "${SECTIONS[i]}" is empty`);
      if (i < 2) assert.ok(body.length <= 520, `${file}: "${SECTIONS[i]}" is too long (${body.length} characters): keep it to a few short sentences`);
    }
  });

  test(`${tool.page}: every command box has a Copy button`, () => {
    const html = read(`site/${tool.page}/index.html`);
    assert.doesNotMatch(html, /<pre>/, 'a <pre> without an id cannot be copied');
    for (const m of html.matchAll(/<pre id="([^"]+)">/g)) {
      assert.match(html, new RegExp(`data-copy="${m[1]}">Copy</button><pre id="${m[1]}">`), m[1]);
    }
  });

  test(`${tool.page}: no command hidden in running text without a Copy button`, () => {
    const html = read(`site/${tool.page}/index.html`);
    const inline = [...html.matchAll(/<code>((?:docker|npm run|npx|git clone|node) [^<]*)<\/code>/g)].map((m) => m[1]);
    assert.deepEqual(inline, [], 'put each command in a <pre> with its own Copy button');
  });

  test(`${tool.page}: ends with the shared footer (source link and license)`, () => {
    const html = read(`site/${tool.page}/index.html`);
    assert.match(html, /<\/main>\s*<footer>[\s\S]*github\.com\/bawcejawn\/Koinos-Tools[\s\S]*MIT[\s\S]*<\/footer>/);
  });
}

// The simple, visual layout (Carl, 2026-12-05: "too many words", "too plain"): icon and name, one plain
// line, a few quick facts; What it is and Why it matters as two short cards, with a plain-words example;
// numbered steps; choices most people never change (like the network) folded under Advanced.
for (const tool of pages) {
  const file = `site/${tool.page}/index.html`;
  const html = read(file);
  const header = html.slice(html.indexOf('<header>'), html.indexOf('</header>'));
  const main = html.slice(html.indexOf('<main'), html.indexOf('</main>'));

  test(`${tool.page}: header shows the tool's icon, a one-line tagline and quick facts`, () => {
    assert.match(header, /<a class="back" href="\.\.\/">← All tools<\/a>/);
    assert.ok(header.includes(`<div class="title-row"><span class="tool-icon" aria-hidden="true">${tool.icon}</span><h1>`), `${file}: icon from site/tools.json`);
    // A tagline ending in ? or ! needs no full stop after it (one is still accepted).
    const tagline = `<p class="tagline">${escapeHtml(tool.tagline).replaceAll('&#39;', "'")}`;
    assert.ok(header.includes(`${tagline}.</p>`) || (/[?!]$/.test(tool.tagline) && header.includes(`${tagline}</p>`)), `${file}: tagline from site/tools.json`);
    const facts = header.match(/<ul class="facts" aria-label="At a glance">([\s\S]*?)<\/ul>/);
    assert.ok(facts, `${file}: quick facts`);
    const items = [...facts[1].matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => text(m[1]));
    assert.ok(items.length >= 2 && items.length <= 4, `${file}: 2 to 4 quick facts`);
    for (const item of items) assert.ok(item.length <= 40, `${file}: quick fact "${item}" is too long`);
  });

  test(`${tool.page}: What it is and Why it matters are two cards, with a plain-words example`, () => {
    assert.match(main, /<div class="intro">\s*<section class="what">\s*<h2>What it is<\/h2>[\s\S]*?<\/section>\s*<section class="why">\s*<h2>Why it matters<\/h2>/);
    const why = main.slice(main.indexOf('<section class="why">'), main.indexOf('</section>', main.indexOf('<section class="why">')));
    const example = why.match(/<p class="example"><strong>Example:<\/strong>([\s\S]*?)<\/p>/);
    assert.ok(example, `${file}: an "Example:" in Why it matters`);
    assert.ok(text(example[1]).length >= 40 && text(example[1]).length <= 260, `${file}: the example is one or two short sentences`);
  });

  test(`${tool.page}: How to use it is numbered steps, short ones`, () => {
    const how = main.slice(main.indexOf('<h2>How to use it</h2>'));
    const list = how.match(/<ol class="(?:steps|clicks)">([\s\S]*?)<\/ol>/); // clicks: steps inside tabs
    assert.ok(list, `${file}: <ol class="steps"> under How to use it`);
    const next = how.indexOf('<h2', 5);
    assert.ok(next === -1 || how.indexOf(list[0]) < next, `${file}: the steps are in How to use it`);
    const steps = list[1].split(/<li>/).slice(1);
    assert.ok(steps.length >= 2 && steps.length <= 7, `${file}: 2 to 7 steps (${steps.length})`);
  });

  // Pages that send transactions keep the network in sight: picking the test chain is a real choice there.
  const SENDS = ['airdrop', 'airdrop-claims', 'names', 'twap-price', 'cross-chain-swap'];
  test(`${tool.page}: a network picker on a read-only page sits under Advanced, and opens when a link picks another`, () => {
    // An app page may fold the network away only when a plain status line (#where) always says where it runs.
    if (html.includes('id="where"')) {
      assert.match(html, /<details class="advanced">[\s\S]*<select id="network">/);
      return;
    }
    // The raffle is in "Make your own" but only reads blocks, so it follows the read-only rule.
    if (!html.includes('<select id="network">') || (tool.category === 'create' && tool.page !== 'raffle') || SENDS.includes(tool.page)) {
      assert.doesNotMatch(html, /class="advanced"[\s\S]*id="network"/, `${file}: keep the network visible here`);
      return;
    }
    assert.match(html, /<details class="advanced">\s*<summary>Advanced: network \(default: Koinos mainnet\)<\/summary>\s*<label for="network">Network<\/label>\s*<select id="network">/);
    const app = read(`site/${tool.page}/app.js`);
    if (/get\('network'\)/.test(app)) assert.match(app, /network\.closest\('details'\)\?\.setAttribute\('open', ''\)/, `${file}: a link that picks another network opens Advanced`);
  });
}

// Pages where people act (send, sign, make, draw) are an app: one app card, one card per step, and a
// line saying where it runs (Carl, 2026-12-06: "a real functional UI ... all of them need this").
const ACTION_PAGES = ['escrow', 'airdrop', 'airdrop-claims', 'token-launch', 'token-lock', 'multisig', 'dao-voting', 'community-polls', 'raffle', 'cross-chain-swap', 'egg-hunt', 'boss-raid', 'proof-of-when', 'mana-sponsor', 'dao-wallet'];
for (const page of ACTION_PAGES) {
  test(`${page}: the tool is one app card that says where it runs`, () => {
    const html = read(`site/${page}/index.html`);
    assert.match(html, /<section class="app-card[^"]*"/, 'section.app-card');
    assert.match(html, /class="where[^"]*"/, 'a plain line saying which network it runs on');
    if (page !== 'escrow') {
      const cards = html.match(/<section class="step-card"[^>]*>/g) ?? [];
      assert.ok(cards.length >= 1, 'one card per step');
      assert.equal(cards.length, (html.match(/<section class="step-card"[^>]*>[\s\S]*?<\/section>/g) ?? []).length);
      // two or more steps: shown one at a time by the shared step guide
      assert.equal(html.includes('<script type="module" src="../assets/wizard.js"></script>'), cards.length >= 2, 'pages with 2+ steps load ../assets/wizard.js');
      assert.match(html, /<section class="app-card steps-app"/, 'the step guide looks for section.steps-app');
    }
  });
}

test('CLAUDE.md has the rule', () => {
  const rules = read('CLAUDE.md');
  assert.match(rules, /What it is, Why it matters, How to use it/);
});

test('UX fix 15: every page where people sign explains Mana in one plain line, with the KOIN needed and the calculator', () => {
  const SIGNING = ['allowances', 'pay-links', 'tip-jar', 'split-bill', 'gift-links', 'names', 'koincity-stakes', 'escrow', 'airdrop', 'airdrop-claims', 'token-lock', 'multisig', 'dao-voting', 'community-polls'];
  for (const page of SIGNING) {
    const html = readFileSync(new URL(`../site/${page}/index.html`, import.meta.url), 'utf8');
    const line = html.match(/<p class="mana-line">[\s\S]*?<\/p>/)?.[0] ?? '';
    assert.match(line, /1 KOIN gives up to 1 Mana/, page);
    assert.match(line, /You will need about|free test run tells you/, page);
    assert.match(line, /href="\.\.\/mana-calculator\/"/, page);
  }
  const airdrop = readFileSync(new URL('../site/airdrop/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(airdrop, /0\.013 Mana/, 'no practice-chain Mana figure presented as the cost');
});

test('UX fix 17: read-only pages say in their body that they never ask for a key; Portfolio never shows a bare "?"', () => {
  for (const page of ['token-list', 'twap-price', 'swap-quote', 'upgrade-transparency', 'abi-registry']) {
    const html = readFileSync(new URL(`../site/${page}/index.html`, import.meta.url), 'utf8');
    assert.match(html, /<p class="notice safe">[^<]*never asks for a (private )?key/, page);
  }
  const portfolio = readFileSync(new URL('../site/portfolio/app.js', import.meta.url), 'utf8');
  assert.match(portfolio, /'Not a token, ignored'/);
  assert.doesNotMatch(portfolio, /r\.symbol \?\? '\?'/);
});

test('UX fix 30: outside links that went dead stay replaced', () => {
  for (const f of ['README.md', 'site/local-chain/index.html', 'site/burn-rewards/index.html', 'tools/local-chain/README.md']) {
    const text = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(text, /github\.com\/roaminro\/local-koinos|docs\.koinos\.io\/quickstart\/block-production/, f);
  }
});
