// Giveaway picker (item 157): the entry list packed into the check link.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { packList, unpackList, linkWithList, listFromHash, MAX_LINK } from '../src/share.js';
import { hashEntries } from '../src/draw.js';

const LINK = 'https://bawcejawn.github.io/Koinos-Tools/raffle/?hash=' + 'a'.repeat(64) + '&start=123&winners=1';

test('a list goes into the link and comes back exactly, names in any language included', async () => {
  const { canonical } = await hashEntries(['zoë', 'Ali', '@sam', 'Brot 🍞', 'viewer_42']);
  const link = await linkWithList(LINK, canonical);
  assert.ok(link.startsWith(`${LINK}#list=`));
  assert.equal(await unpackList(listFromHash(new URL(link).hash)), canonical);
});

test('a class or stream sized list fits in a chat-sized link; a huge one does not', async () => {
  const names = (n) => hashEntries(Array.from({ length: n }, (_, i) => `viewer_${i}`)).then((h) => h.canonical);
  const small = await linkWithList(LINK, await names(500));
  assert.ok(small && small.length <= MAX_LINK, `${small?.length}`);
  const random = Array.from({ length: 3000 }, (_, i) => `${i}-${Math.random().toString(36).slice(2)}`);
  assert.equal(await linkWithList(LINK, (await hashEntries(random)).canonical), null);
});

test('a damaged, odd or oversized list is refused in plain words', async () => {
  await assert.rejects(unpackList('AAAA'), /damaged/);
  await assert.rejects(unpackList('not base64!'), /damaged/);
  await assert.rejects(unpackList(''), /damaged/);
  const bomb = await packList('x'.repeat(6 * 1024 * 1024));
  await assert.rejects(unpackList(bomb), /too big/);
  const raw = new Uint8Array(await new Response(new Blob([new Uint8Array([0xff, 0xfe])]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
  const notUtf8 = Buffer.from(raw).toString('base64url');
  await assert.rejects(unpackList(notUtf8), /damaged/, 'not UTF-8');
});

test('only a "#list=" part with base64url letters is read', () => {
  assert.equal(listFromHash('#list=abc_-1'), 'abc_-1');
  for (const h of ['', '#', '#list=', '#list=a b', '#other=abc', '#list=abc&x=1', null]) assert.equal(listFromHash(h), null);
});

test('the page fills the list as text and keeps the node rules', () => {
  const app = readFileSync(new URL('../../../site/raffle/app.js', import.meta.url), 'utf8');
  assert.match(app, /\$\('entries'\)\.value = text;/);
  assert.match(app, /link: withList \?\? plain/);
});
