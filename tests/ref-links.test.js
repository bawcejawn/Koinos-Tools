// Every A Few Pools link on Koinos Tools carries ref=tools, so A Few Pools can count the visits it gets from here
// (roadmap item 153). Static links are tagged in the HTML; links pages build later are tagged by
// site/assets/ref-links.js, which shell.js starts on every page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tagAfp, startRefLinks, REF } from '../site/assets/ref-links.js';

const SITE = fileURLToPath(new URL('../site/', import.meta.url));
// The book keeps ref=book, site/lib is built, the frozen sign preview add-on never changes.
const SKIP = ['lib', 'book', 'sign-preview'];

function files(dir, ext) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const rel = relative(SITE, p).split('\\').join('/');
    if (SKIP.some((s) => rel === s || rel.startsWith(`${s}/`))) continue;
    if (statSync(p).isDirectory()) out.push(...files(p, ext));
    else if (p.endsWith(ext)) out.push(rel);
  }
  return out;
}

test('tagAfp adds ref=tools to A Few Pools links only', () => {
  assert.equal(REF, 'tools');
  assert.equal(tagAfp('https://afewpools.com/'), 'https://afewpools.com/?ref=tools');
  assert.equal(tagAfp('https://www.afewpools.com/swap.html?from=KOIN&to=UP'), 'https://www.afewpools.com/swap.html?from=KOIN&to=UP&ref=tools');
  assert.equal(tagAfp('https://afewpools.com/?from=a&to=b#trade'), 'https://afewpools.com/?from=a&to=b&ref=tools#trade');
});

test('tagAfp keeps a ref that is already there (the book, a link made for another site)', () => {
  for (const href of ['https://afewpools.com/liquidity.html?ref=book', 'https://afewpools.com/swap.html?ref=my-site', 'https://afewpools.com/?ref=']) {
    assert.equal(tagAfp(href), href);
  }
});

test('tagAfp leaves every other link alone, look-alikes included', () => {
  for (const href of ['../swap-links/', '#top', 'https://koindx.com/swap', 'http://afewpools.com/', 'https://afewpools.com.evil.example/',
    'https://evil.example/?u=https://afewpools.com/', 'https://user@afewpools.com/', 'https://afewpools.com:8443/', 'not a url :://', '', null]) {
    assert.equal(tagAfp(href), href);
  }
});

test('every A Few Pools link written in a page carries a ref', () => {
  const missing = [];
  let seen = 0;
  for (const file of files(SITE, '.html')) {
    const html = readFileSync(join(SITE, file), 'utf8');
    for (const [, url] of html.matchAll(/href="(https:\/\/(?:www\.)?afewpools\.com[^"]*)"/g)) {
      seen += 1;
      if (!/[?&](amp;)?ref=/.test(url)) missing.push(`${file}: ${url}`);
    }
  }
  assert.ok(seen >= 10, `found ${seen} links`);
  assert.deepEqual(missing, []);
});

// Lines in page scripts that name A Few Pools: each either carries the ref itself or is listed here with why it is fine.
const NAMED_WITHOUT_REF = {
  'assets/viewer.js': 'AFP is the base of afpUrl(), which always sets ref=tools',
  'token-grades/app.js': 'swapLink() sets ref=tools two lines down',
  'escrow/app.js': 'plain text in a sentence, not a link',
};

test('every page script that builds an A Few Pools link tags it', () => {
  const missing = [];
  for (const file of files(SITE, '.js')) {
    if (file === 'assets/ref-links.js') continue;
    const lines = readFileSync(join(SITE, file), 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (/^\s*(\/\/|\*)/.test(line) || !/https:\/\/(www\.)?afewpools\.com/.test(line)) return;
      if (/ref=|'ref'/.test(line) || NAMED_WITHOUT_REF[file]) return;
      missing.push(`${file}:${i + 1}`);
    });
  }
  assert.deepEqual(missing, []);
  const grades = readFileSync(join(SITE, 'token-grades/app.js'), 'utf8');
  assert.match(grades, /searchParams\.set\('ref', 'tools'\)/);
});

test('the site shell starts the tagger on every page', () => {
  const shell = readFileSync(join(SITE, 'assets/shell.js'), 'utf8');
  assert.match(shell, /import \{ startRefLinks \} from '\.\/ref-links\.js';/);
  assert.match(shell, /\n  startRefLinks\(\);\n  document\.body\.classList\.add\('shell-ready'\);/);
});

test('startRefLinks tags links on the page now, and links made later when they are pressed', () => {
  const anchor = (href) => ({ href, getAttribute() { return this.href; }, setAttribute(_, v) { this.href = v; }, closest() { return this; } });
  const now = [anchor('https://afewpools.com/pools.html'), anchor('../pool-depth/'), anchor('https://afewpools.com/?ref=book')];
  const listeners = {};
  const doc = {
    baseURI: 'https://bawcejawn.github.io/Koinos-Tools/pool-depth/',
    querySelectorAll: () => now,
    addEventListener(type, fn, capture) { assert.equal(capture, true); (listeners[type] ??= []).push(fn); },
  };
  globalThis.document = doc;
  try {
    startRefLinks(doc);
    assert.deepEqual(now.map((a) => a.href), ['https://afewpools.com/pools.html?ref=tools', '../pool-depth/', 'https://afewpools.com/?ref=book']);
    assert.deepEqual(Object.keys(listeners).sort(), ['auxclick', 'click', 'keydown', 'pointerdown']);
    const later = anchor('https://afewpools.com/swap.html?from=KOIN&to=UP');
    listeners.click[0]({ target: later });
    assert.equal(later.href, 'https://afewpools.com/swap.html?from=KOIN&to=UP&ref=tools');
    listeners.click[0]({ target: { closest: () => null } }); // a press that is not on a link
  } finally {
    delete globalThis.document;
  }
});
