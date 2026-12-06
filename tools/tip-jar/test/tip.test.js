// Tip jar: jar links round-trip and refuse damage, every tip is its own Pay me request, snippets are escaped.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_AMOUNTS, buttonSnippet, buttonText, checkJar, jarLink, markdownSnippet, readAmounts, readJarLink, tipPayLink, tipRequest,
} from '../src/tip.js';
import { KOIN, readRequestLink } from '../../pay-links/src/request.js';
import { addressFrom } from '../../token-report-card/test/fixtures.js';

const SAM = addressFrom('tip-sam');
const TOKEN = addressFrom('tip-token');

test('readAmounts: plain numbers, default 1 5 10, no doubles, at most 4', () => {
  assert.deepEqual(readAmounts(''), DEFAULT_AMOUNTS);
  assert.deepEqual(readAmounts('2, 5;  20 2.50'), ['2', '5', '20', '2.5']);
  assert.deepEqual(readAmounts('5 5.0 5'), ['5']);
  assert.deepEqual(readAmounts('010 10 0.50 1 2'), ['10', '0.5', '1', '2'], 'one way to write each amount; doubles removed before counting');
  assert.deepEqual(readAmounts('1 1 1 1 1 2'), ['1', '2']);
  assert.throws(() => readAmounts('1 2 3 4 5'), /at most 4/);
  assert.throws(() => readAmounts('0'), /not an amount/);
  assert.throws(() => readAmounts('-1'), /not an amount/);
  assert.throws(() => readAmounts('1e3'), /not an amount/);
});

test('a jar link round-trips and keeps only what differs from the defaults', async () => {
  const jar = await checkJar({ to: SAM, name: 'sam-bakery', title: 'Buy Sam a coffee', amounts: '2,5,10' });
  const link = jarLink(jar);
  assert.ok(link.startsWith('https://bawcejawn.github.io/Koinos-Tools/tip-jar/?'));
  assert.deepEqual(await readJarLink(new URL(link).search), jar);
  const plain = await checkJar({ to: SAM });
  assert.equal(jarLink(plain), `https://bawcejawn.github.io/Koinos-Tools/tip-jar/?to=${SAM}`);
  assert.deepEqual(plain.amounts, ['1', '5', '10']);
  const other = await checkJar({ to: SAM, token: TOKEN });
  assert.equal(new URL(jarLink(other)).searchParams.get('token'), TOKEN);
  assert.equal(await readJarLink('?title=x'), null);
});

test('damaged jar links are refused with a plain message', async () => {
  await assert.rejects(readJarLink(`?to=${SAM}&to=${TOKEN}`), /appears twice/);
  await assert.rejects(readJarLink(`?to=${SAM.slice(0, -1)}x`), /typo|not a Koinos address/);
  await assert.rejects(readJarLink(`?to=${SAM}&name=-bad-`), /not a valid name/);
  await assert.rejects(readJarLink(`?to=${SAM}&amounts=1,abc`), /not an amount/);
  await assert.rejects(readJarLink(`?to=${SAM}&title=${'x'.repeat(200)}`), /too long/);
  const odd = await readJarLink(`?to=${SAM}&title=${encodeURIComponent('Hi‮ <b>there</b>')}`);
  assert.equal(odd.title, 'Hi <b>there</b>', 'invisible characters removed; shown as text by the page');
});

test('each tip is a fresh Pay me request to the jar, with the title as its note', async () => {
  const jar = await checkJar({ to: SAM, name: 'sam-bakery', title: 'Buy Sam a coffee' });
  const a = await tipRequest(jar, '5');
  const b = await tipRequest(jar, '5');
  assert.notEqual(a.id, b.id, 'a new request number every time');
  assert.deepEqual({ ...a, id: '' }, { to: SAM, name: 'sam-bakery', token: KOIN, amount: '5', note: 'Tip: Buy Sam a coffee', id: '' });
  const back = await readRequestLink(new URL(tipPayLink(a)).search);
  assert.deepEqual(back, a);
  assert.ok(tipPayLink(a).startsWith('https://bawcejawn.github.io/Koinos-Tools/pay-links/?'));
  assert.equal((await tipRequest(await checkJar({ to: SAM }), '1')).note, 'Tip from the tip jar');
  await assert.rejects(tipRequest(jar, '0'), /Type the tip/);
  await assert.rejects(tipRequest(jar, 'lots'), /Type the tip/);
});

test('the snippet is one line, a plain link with no script, and everything in it is escaped', async () => {
  const jar = await checkJar({ to: SAM, title: '"><script>alert(1)</script>' });
  const html = buttonSnippet(jar);
  assert.doesNotMatch(html, /\n/);
  assert.doesNotMatch(html, /<script/i);
  assert.match(html, /^<a href="https:\/\/bawcejawn\.github\.io\/Koinos-Tools\/tip-jar\/\?to=[^"]+" target="_blank" rel="noopener noreferrer" style="[^"<>]+">🫙 &quot;&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt;<\/a>$/);
  assert.equal([...html.matchAll(/<a /g)].length, 1);
  const md = markdownSnippet(jar);
  assert.doesNotMatch(md, /[<>]script/);
  assert.match(md, /^\[🫙 [^\]]+\]\(https:\/\/bawcejawn\.github\.io\/Koinos-Tools\/tip-jar\/\?to=\S+\)$/);
  assert.equal(buttonText(await checkJar({ to: SAM, name: 'sam-bakery' })), 'Tip @sam-bakery in KOIN');
  assert.equal(buttonText(await checkJar({ to: SAM })), 'Tip me in KOIN');
  const amp = buttonSnippet(await checkJar({ to: SAM, name: 'sam-bakery', title: 'Tea & cake' }));
  assert.match(amp, /\?to=[^"&]+&amp;name=sam-bakery&amp;title=Tea\+%26\+cake"/, 'the link\'s & are escaped in the attribute');
});
