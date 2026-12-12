// My Koinos card: the link format, every check, the on-chain @name read and the Pay me link.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createReader, bytesToBase64url } from '../../kit/src/chain-read.js';
import { NICKNAMES_MAINNET, ENTRY } from '../../names/src/names.js';
import { readRequestLink, memoFor } from '../../pay-links/src/request.js';
import { checkCard, cardLink, readCardLink, cleanLink, cleanText, namesOnChain, payLink, groupedAddress, LIMITS } from '../src/koinos-card.js';

const ME = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK'; // a real address shape (the KOIN contract), only as text
const TYPO = `${ME.slice(0, -1)}J`;

test('checkCard: cleans the text, keeps https links only once, and picks a known colour', async () => {
  const c = await checkCard({ address: ` ${ME} `, name: ' Sam​  Baker ', bio: 'Fresh\nbread', links: ['example.com/shop', 'https://example.com/shop', ''], color: 'teal' });
  assert.deepEqual(c, { address: ME, name: 'Sam Baker', bio: 'Fresh bread', links: [{ href: 'https://example.com/shop', label: 'example.com/shop' }], color: 'purple' });
  assert.equal((await checkCard({ address: ME, color: 'green' })).color, 'green');
});

test('checkCard: plain words for a missing address, a typo, too long text, too many links', async () => {
  await assert.rejects(checkCard({}), /needs a Koinos address/);
  await assert.rejects(checkCard({ address: TYPO }), /typo/);
  await assert.rejects(checkCard({ address: 'hello' }), /not a Koinos address/);
  await assert.rejects(checkCard({ address: ME, name: 'x'.repeat(33) }), /Name: Keep it to 32/);
  await assert.rejects(checkCard({ address: ME, bio: 'x'.repeat(141) }), /About you: Keep it to 140/);
  await assert.rejects(checkCard({ address: ME, links: ['a.com', 'b.com', 'c.com', 'd.com', 'e.com'] }), /at most 4 links/);
});

test('cleanLink: refuses anything but a plain https website', () => {
  assert.equal(cleanLink(''), null);
  assert.deepEqual(cleanLink('https://www.example.com/'), { href: 'https://www.example.com/', label: 'example.com' });
  assert.throws(() => cleanLink('javascript:alert(1)'), /https/);
  assert.throws(() => cleanLink('http://example.com'), /https/);
  assert.throws(() => cleanLink('data:text/html,hi'), /https/);
  assert.throws(() => cleanLink('https://user:pw@example.com'), /user name or password/);
  assert.throws(() => cleanLink('https://localhost'), /not a website link/);
  assert.throws(() => cleanLink(`https://example.com/${'a'.repeat(LIMITS.link)}`), /at most 200/);
});

test('cleanText: hidden and direction-changing characters become spaces', () => {
  assert.equal(cleanText('a‮b⁦c\u0000d', 10), 'a b c d');
  assert.throws(() => cleanText('abc', 2), /2 characters/);
});

test('card link: made and read back the same; a link with a field twice is refused', async () => {
  const card = await checkCard({ address: ME, name: 'Sam & Co <b>', bio: 'Hi?', links: ['https://a.example/x?y=1&z=2', 'https://b.example'], color: 'pink' });
  const link = cardLink(card, 'https://site.example/koinos-card/');
  assert.match(link, /^https:\/\/site\.example\/koinos-card\/\?address=/);
  assert.deepEqual(await readCardLink(new URL(link).search), card);
  assert.equal(await readCardLink(''), null);
  assert.deepEqual(await readCardLink(`?address=${ME}`), { address: ME, name: '', bio: '', links: [], color: 'purple' });
  await assert.rejects(readCardLink(`?address=${ME}&name=a&name=b`), /appears twice/);
  await assert.rejects(readCardLink(`?address=${ME}${'&link=https://a.example'.repeat(5)}`), /more than 4 links/);
  await assert.rejects(readCardLink(`?address=${ME}&link=javascript:alert(1)`), /https/);
});

// A pretend node for the Nicknames contract: names as UTF-8 bytes.
function nicknamesNode({ main = null, names = [] }, calls = []) {
  const bytes = (s) => [...new TextEncoder().encode(s)];
  const msg = (list) => Uint8Array.from(list.flatMap((n) => [0x0a, bytes(n).length, ...bytes(n)]));
  return async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    calls.push({ method, params });
    let result;
    if (method === 'chain.read_contract' && params.contract_id === NICKNAMES_MAINNET) {
      if (params.entry_point === ENTRY.get_main_token) result = { result: bytesToBase64url(msg(main ? [main] : [])) };
      if (params.entry_point === ENTRY.get_tokens_by_address) result = { result: bytesToBase64url(msg(names)) };
    }
    if (result === undefined) return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { message: 'unknown' } }));
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
  };
}

test('namesOnChain: the names the contract lists for the address, main first; bad names dropped; read calls only', async () => {
  const calls = [];
  const reader = createReader({ fetch: nicknamesNode({ main: 'sam', names: ['bakery.sam', 'sam', 'Bad Name', 'kоoin'] }, calls) });
  assert.deepEqual(await namesOnChain(reader, ME), { main: 'sam', names: ['bakery.sam', 'sam'] });
  assert.ok(calls.every((c) => c.method === 'chain.read_contract'));
  const none = createReader({ fetch: nicknamesNode({}) });
  assert.deepEqual(await namesOnChain(none, ME), { main: null, names: [] });
  await assert.rejects(namesOnChain(none, TYPO), /typo/);
});

test('payLink: a Pay me link to the card address for the amount typed, with a fresh number', async () => {
  const card = await checkCard({ address: ME, name: 'Sam' });
  const link = payLink(card, '5.5', { nick: 'sam', base: 'https://site.example/pay-links/', id: 'abcdefghijkm' });
  const req = await readRequestLink(new URL(link).search);
  assert.deepEqual(req, { to: ME, name: 'sam', token: '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK', amount: '5.5', note: '', id: 'abcdefghijkm' });
  assert.equal(memoFor(req.id), 'pay:abcdefghijkm');
  assert.notEqual(new URL(payLink(card, '1')).searchParams.get('id'), new URL(payLink(card, '1')).searchParams.get('id'));
  assert.throws(() => payLink(card, 'five'), /amount as a number/);
  assert.throws(() => payLink(card, '0'), /more than 0/);
  assert.equal(new URL(payLink(card, '1', { nick: 'Bad Name' })).searchParams.get('name'), null);
});

test('groupedAddress: groups of 4 for reading out loud', () => {
  assert.equal(groupedAddress('1234567890'), '1234 5678 90');
});

test('AB-145: a card name cannot pose as an @name, and hidden characters are removed from name and bio', async () => {
  const KOIN_ADDR = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
  for (const name of ['@carl', ' @carl', '＠carl', '​@carl']) {
    await assert.rejects(checkCard({ address: KOIN_ADDR, name }), /leave out the "@"/);
  }
  const card = await checkCard({ address: KOIN_ADDR, name: 'ca­rㅤl', bio: 'Claim‮NIOK' });
  assert.equal(card.name, 'ca r l');
  assert.equal(card.bio, 'Claim NIOK');
});
