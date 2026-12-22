// Found in search, nice when shared: preview tags, sitemap and feeds. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  SITE_URL, START, END, shorten, pagesOf, metaBlock, applyMeta, sitemap, newOnKoinosFeed, thisWeekFeed, mondayOf, urlOf,
} from '../src/search-previews.js';
import { planned } from '../scripts/build.js';

const root = new URL('../../../', import.meta.url);
const registry = JSON.parse(readFileSync(new URL('site/tools.json', root), 'utf8'));
const A = '1CcbVwFrj4X7zTgKdNLYRgi8Vt7BtcrJJa';

test('shorten keeps short text and cuts long text at a word', () => {
  assert.equal(shorten('  a  plain   line '), 'a plain line');
  const long = shorten('word '.repeat(80));
  assert.ok(long.length <= 200 && long.endsWith('…') && !long.includes('wor…'), long);
});

test('every live page with its own folder is listed once; upgrades and planned items are not', () => {
  const pages = pagesOf(registry);
  const paths = pages.map((p) => p.path);
  assert.deepEqual(paths.slice(0, 2), ['', 'contents']);
  assert.equal(new Set(paths).size, paths.length);
  for (const t of registry.tools) {
    if (t.status === 'live' && t.page && t.kind !== 'upgrade') assert.ok(paths.includes(t.page), t.id);
  }
  for (const p of pages) assert.ok(p.title && p.description.length <= 200, p.path);
  assert.throws(() => pagesOf({ tools: [{ status: 'live', page: '../x', name: 'x', summary: 'x' }] }), /odd page folder/);
});

test('the tags escape every value and point at the published site', () => {
  const block = metaBlock({ path: 'x', title: 'A "b" <c>', description: 'd & e' });
  assert.ok(block.includes(START) && block.includes(END));
  assert.match(block, /og:title" content="A &quot;b&quot; &lt;c&gt;"/);
  assert.match(block, /og:description" content="d &amp; e"/);
  assert.match(block, /<meta name="description" content="d &amp; e">/);
  assert.match(block, /og:url" content="https:\/\/koinos-tools\.pages\.dev\/x\/"/);
  assert.match(block, /og:image" content="https:\/\/koinos-tools\.pages\.dev\/assets\/share-card\.png"/);
  assert.equal(urlOf(''), SITE_URL);
});

test('applyMeta goes after <title>, uses the page\'s own description, and running it twice changes nothing', () => {
  const html = '<head>\n  <title>T</title>\n  <meta name="description" content="Own &amp; plain">\n</head>';
  const once = applyMeta(html, { path: 'p', title: 'T', description: 'from the list' });
  assert.equal(applyMeta(once, { path: 'p', title: 'T', description: 'from the list' }), once);
  assert.ok(once.indexOf(START) > once.indexOf('</title>'));
  assert.match(once, /og:description" content="Own &amp; plain"/);
  assert.equal(once.match(/name="description"/g).length, 1, 'no second description');
  const none = applyMeta('<title>T</title>', { path: 'p', title: 'T', description: 'from the list' });
  assert.match(none, /<meta name="description" content="from the list">/);
  assert.throws(() => applyMeta('<head></head>', { path: 'p', title: 'T', description: 'd' }), /no <title>/);
});

test('every page in the repo has up-to-date tags and the sitemap lists every page (npm run search-previews)', () => {
  for (const [file, text] of planned()) assert.equal(readFileSync(file, 'utf8'), text, `${file}: run npm run search-previews`);
  const map = readFileSync(new URL('site/sitemap.xml', root), 'utf8');
  assert.equal(map, sitemap(pagesOf(registry)));
  assert.match(map, /<loc>https:\/\/koinos-tools\.pages\.dev\/token-report-card\/<\/loc>/);
});

test('the share picture is a 1200 x 630 PNG', () => {
  const png = readFileSync(new URL('site/assets/share-card.png', root));
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 630);
});

test('New on Koinos feed: newest first, escaped, bad entries dropped, tokens link to the report card', () => {
  const xml = newOnKoinosFeed({ standard: 'koinos-new-on-chain/1', items: [
    { kind: 'contract', address: A, height: 10, time: Date.UTC(2026, 11, 1), title: 'Old', flags: ['busy-maker'] },
    { kind: 'token', address: A, height: 20, time: Date.UTC(2026, 11, 2), symbol: '<script>&', flags: ['x'] },
    { kind: 'token', address: 'not an address', height: 30, title: 'bad' },
    { kind: 'token', address: A, height: 'x', title: 'bad height' },
  ] });
  assert.doesNotMatch(xml, /<script>/);
  assert.match(xml, /<title>New token: &lt;script&gt;&amp;<\/title>/);
  assert.ok(xml.indexOf('New token') < xml.indexOf('New contract: Old'));
  assert.match(xml, /token-report-card\/\?token=1Ccb/);
  assert.match(xml, /chain-memory\/\?address=1Ccb/);
  assert.equal(xml.match(/Warning signs: 1\./g).length, 1, 'a maker with many contracts is a fact, not a warning');
  assert.equal(xml.match(/<item>/g).length, 2);
  assert.throws(() => newOnKoinosFeed({ items: [] }), /koinos-new-on-chain\/1/);
});

test('New on Koinos feed from the repo\'s list is well formed', () => {
  const xml = newOnKoinosFeed(JSON.parse(readFileSync(new URL('site/new-on-koinos/new.json', root), 'utf8')));
  assert.ok(xml.match(/<item>/g).length <= 50);
  assert.match(xml, /<atom:link href="https:\/\/koinos-tools\.pages\.dev\/new-on-koinos\/feed\.xml"/);
});

test('This week feed: one entry per calendar week, with the numbers', () => {
  assert.equal(mondayOf(Date.UTC(2026, 11, 9, 10)), '2026-12-07');
  assert.equal(mondayOf(Date.UTC(2026, 11, 7, 0)), '2026-12-07');
  assert.equal(mondayOf(Date.UTC(2026, 11, 13, 23)), '2026-12-07');
  const xml = thisWeekFeed({ to: '2026-12-09T10:00:00Z', tx: 12345, wallets: 67 });
  assert.match(xml, /<guid isPermaLink="false">this-week-2026-12-07<\/guid>/);
  assert.match(xml, /12,345 transactions from 67 wallets/);
  assert.equal(thisWeekFeed(null).match(/<item>/g), null, 'no week yet: an empty feed');
});

test('AB-146: characters XML forbids (U+FFFE, lone surrogates, controls) are dropped so feed.xml still parses', async () => {
  const { escapeAttr } = await import('../src/search-previews.js');
  assert.equal(escapeAttr(`X${String.fromCharCode(0xfffe)}Y${String.fromCharCode(0xd800)}Z\u0001😀<`), 'XYZ😀&lt;');
});
