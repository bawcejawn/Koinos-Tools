// QR codes for anything (item 159): what goes in a plain QR code, and the page part that draws it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { qrText, utf8Binary, MAX_QR_TEXT } from '../src/qr-text.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const code = (text) => text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

test('links and plain text are accepted, trimmed, and told apart', () => {
  assert.deepEqual(qrText('  https://example.com/menu  '), { text: 'https://example.com/menu', kind: 'link', host: 'example.com', secure: true });
  assert.deepEqual(qrText('http://example.com/'), { text: 'http://example.com/', kind: 'link', host: 'example.com', secure: false });
  assert.deepEqual(qrText('Wi-Fi: Bakery\r\nPassword on the till'), { text: 'Wi-Fi: Bakery\nPassword on the till', kind: 'text' });
  assert.equal(qrText('see https://example.com').kind, 'text', 'a sentence with a link is text');
  assert.equal(qrText('é'.repeat(MAX_QR_TEXT)).text.length, MAX_QR_TEXT);
});

test('empty, too long, hidden characters and tricky links are refused in plain words', () => {
  assert.throws(() => qrText('   '), /Type a link/);
  assert.throws(() => qrText('x'.repeat(MAX_QR_TEXT + 1)), /too long/);
  assert.throws(() => qrText('pay‮gnp.exe'), /hidden characters/);
  assert.throws(() => qrText('a\u0000b'), /hidden characters/);
  assert.throws(() => qrText('https://afewpools.com@evil.example/'), /hides a name/);
  assert.throws(() => qrText('javascript://alert(1)'), /Only web links/);
  assert.throws(() => qrText('ftp://example.com/'), /Only web links/);
  assert.throws(() => qrText('https://'), /not a whole one/);
});

test('utf8Binary turns text into one character per UTF-8 byte', () => {
  assert.equal(utf8Binary('abc'), 'abc');
  assert.deepEqual([...utf8Binary('é')].map((c) => c.charCodeAt(0)), [0xc3, 0xa9]);
  assert.equal(utf8Binary('🍞').length, 4);
  for (const c of utf8Binary('Brot 🍞 für dich')) assert.ok(c.charCodeAt(0) < 256);
});

test('the page part draws on a canvas, shows text as text, and signs or stores nothing', () => {
  const part = read('site/pay-links/qr-any.js');
  const page = read('site/pay-links/index.html');
  assert.doesNotMatch(code(part), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|createSvgTag|createImgTag|createTableTag|createDataURL/);
  assert.doesNotMatch(code(part), /localStorage|sessionStorage|fetch\(|kondor|walletSigner|sendTransaction/i);
  assert.match(part, /qr\.addData\(utf8Binary\(text\), 'Byte'\)/);
  assert.match(page, /<textarea id="qr-any-text" rows="3" maxlength="1000"/);
  assert.match(page, /<a href="#make">Make a Pay me link<\/a>/);
  assert.ok(page.indexOf('id="qr-any-card"') > page.indexOf('id="pay"'), 'after the pay link tool');
});
