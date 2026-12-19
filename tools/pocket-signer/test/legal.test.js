// Pocket Signer's Terms of Use, Privacy Policy and Legal notices (Carl, 2026-12-19). The legal page is plain text
// next to the key page: it runs no script, so it can never touch a key. What it promises must stay true of the code:
// the hosts it names are the page's CSP hosts, the fingerprint lock asks for no attestation, and the key page links
// to it in a NEW tab (leaving the key tab would wipe the open key).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { APP_FILES, NOT_FOUND_HTML } from '../src/export.js';

const read = (f) => readFileSync(fileURLToPath(new URL(`../${f}`, import.meta.url)), 'utf8');
const legal = read('app/legal.html');
const index = read('app/index.html');
const app = read('app/app.js');
const lock = read('src/lock.js');

test('the legal page is exported and runs no script', () => {
  assert.ok(APP_FILES.includes('legal.html'));
  assert.doesNotMatch(legal, /<script/i, 'no script at all');
  assert.doesNotMatch(legal, /\son[a-z]+\s*=/i, 'no inline handlers');
  assert.doesNotMatch(legal, /<(form|input|textarea|iframe|object|embed)\b/i, 'no boxes, forms or frames');
  const csp = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(legal)?.[1] ?? '';
  assert.match(csp, /default-src 'none'/);
  assert.doesNotMatch(csp, /script-src/, 'the CSP allows no script');
  assert.match(csp, /base-uri 'none'/);
  assert.match(csp, /form-action 'none'/);
  for (const m of legal.matchAll(/(?:href|src)="([^"]+)"/g)) {
    const url = m[1];
    if (url.startsWith('#') || url === './' || /^[\w./-]+(#[\w-]+)?$/.test(url)) continue;
    assert.match(url, /^https:\/\//, `${url}: outside links are https only`);
  }
  for (const m of legal.matchAll(/<a [^>]*href="https:[^"]+"[^>]*>/g)) {
    assert.match(m[0], /target="_blank"/, m[0]);
    assert.match(m[0], /rel="noopener noreferrer"/, m[0]);
  }
});

test('the legal page has Terms, Privacy, the fingerprint explanation and Legal notices, dated', () => {
  for (const id of ['terms', 'privacy', 'fingerprint', 'notices']) assert.match(legal, new RegExp(`<section[^>]+id="${id}"`), id);
  assert.match(legal, /Last updated: <time datetime="\d{4}-\d{2}-\d{2}">/);
  for (const words of [
    /never sees, receives or stores your fingerprint/i,
    /We collect no personal information/,
    /no cookies/i,
    /"as is"/,
    /cannot be cancelled or reversed/,
    /Nothing in Pocket Signer is financial, investment, tax or legal advice/,
    /never ask for (?:a|your) key/i,
    /MIT/,
    /laws of the State of South Carolina/,
    /courts in South Carolina/,
  ]) assert.match(legal, words);
});

test('every node the key page can talk to is named in the Privacy Policy', () => {
  const csp = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(index)[1];
  const connect = /connect-src ([^;]+)/.exec(csp)[1].split(/\s+/).filter((s) => s.startsWith('https://'));
  assert.ok(connect.length >= 1);
  const nodes = /export const NODES = \[([^\]]+)\]/.exec(app)[1].match(/https:\/\/[^']+/g);
  assert.deepEqual([...nodes].sort(), [...connect].sort(), 'the CSP and the page\'s node list agree');
  for (const url of connect) assert.ok(legal.includes(new URL(url).host), `${url} is named in the Privacy Policy`);
});

test('the key page links to Terms, Privacy and Legal notices in a new tab, and says what it saves truthfully', () => {
  for (const part of ['terms', 'privacy', 'notices', 'fingerprint']) {
    const link = new RegExp(`<a href="legal\\.html#${part}" target="_blank" rel="noopener noreferrer">`);
    assert.match(index, link, `legal.html#${part} opens in a new tab (leaving this tab wipes the key)`);
  }
  const links = [...index.matchAll(/<a [^>]*href="legal\.html[^"]*"[^>]*>/g)].map((m) => m[0]);
  assert.ok(links.length >= 5);
  for (const a of links) {
    assert.match(a, /target="_blank"/, `${a}: a same-tab link would wipe the open key`);
    assert.match(a, /rel="noopener noreferrer"/, a);
  }
  assert.doesNotMatch(index, /Nothing is saved in this browser/, 'the fingerprint lock does save a locked copy: say so');
  assert.match(index, /never sees or stores your fingerprint/);
  assert.match(NOT_FOUND_HTML, /href="\/legal\.html"/);
});

test('the fingerprint lock asks for no attestation (nothing about the phone or the person comes back)', () => {
  assert.match(lock, /attestation: 'none'/);
  assert.doesNotMatch(lock, /attestation: '(direct|indirect|enterprise)'/);
});
