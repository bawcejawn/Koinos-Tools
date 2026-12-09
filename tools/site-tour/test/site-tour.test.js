// Guided tour: the stops, their links, the reading time and ?stop= links.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AFP_URL, BOOK_URL, STOPS, linkOf, readingTime, stopFromLink } from '../src/site-tour.js';

const tools = JSON.parse(readFileSync(new URL('../../../site/tools.json', import.meta.url), 'utf8')).tools;

test('eight stops with unique ids, every field filled, one Connect stop', () => {
  assert.equal(STOPS.length, 8);
  assert.equal(new Set(STOPS.map((s) => s.id)).size, STOPS.length);
  for (const s of STOPS) {
    for (const f of ['id', 'icon', 'title', 'says', 'look']) assert.ok(String(s[f] ?? '').trim(), `${s.id}.${f}`);
    assert.ok(s.tries.length >= 1 && s.tries.length <= 3, s.id);
    for (const t of s.tries) assert.ok(t.label?.trim(), s.id);
  }
  assert.deepEqual(STOPS.filter((s) => s.action === 'connect').map((s) => s.id), ['connect']);
  assert.ok(Object.isFrozen(STOPS));
});

test('the tour covers what Carl asked: pick, make and connect a wallet, what to look out for', () => {
  const ids = STOPS.map((s) => s.id);
  for (const id of ['pick', 'make', 'connect', 'safe']) assert.ok(ids.includes(id), id);
  assert.ok(ids.indexOf('pick') < ids.indexOf('make') && ids.indexOf('make') < ids.indexOf('connect'));
});

test('every link goes to a live tool or an https site; the book and A Few Pools are linked', () => {
  const hrefs = [];
  for (const s of STOPS) for (const t of s.tries) hrefs.push(linkOf(t, tools).href);
  assert.ok(hrefs.includes(BOOK_URL));
  assert.ok(hrefs.includes(AFP_URL));
  assert.ok(hrefs.includes('../which-wallet/'));
  for (const h of hrefs) assert.match(h, /^(https:\/\/|\.\.\/[a-z0-9-]+\/$)/, h);
});

test('linkOf refuses tools that are not live and links that are not https', () => {
  const planned = tools.find((t) => t.status === 'planned');
  if (planned) assert.throws(() => linkOf({ tool: planned.id }, tools), /not live/);
  assert.throws(() => linkOf({ tool: 'no-such-tool' }, tools), /not live/);
  assert.throws(() => linkOf({ href: 'http://example.com/' }, tools), /https/);
  assert.throws(() => linkOf({ href: 'javascript:alert(1)' }, tools), /https/);
  assert.throws(() => linkOf({ href: 'https://user:pw@example.com/' }, tools), /https/);
  assert.throws(() => linkOf({ page: '../x' }, tools), /Bad page/);
  assert.deepEqual(linkOf({ tool: 'portfolio' }, [{ id: 'portfolio', page: 'portfolio' }]), { href: '../portfolio/', outside: false });
});

test('reading time stays inside Carl\'s 3 to 5 minutes', () => {
  const m = readingTime();
  assert.ok(m >= 3 && m <= 5, `${m} minutes`);
  assert.equal(readingTime([{ title: 'a', says: 'b', look: 'c', tries: [] }]), 1);
});

test('?stop= links: a number from 1, an id, anything else opens the first stop', () => {
  assert.equal(stopFromLink('1'), 0);
  assert.equal(stopFromLink('4'), 3);
  assert.equal(stopFromLink('connect'), STOPS.findIndex((s) => s.id === 'connect'));
  for (const bad of [null, '', '0', '9', '99', '-1', '2.5', 'nope', '<b>']) assert.equal(stopFromLink(bad), 0, String(bad));
});
