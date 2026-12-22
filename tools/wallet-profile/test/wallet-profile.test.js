// Wallet profile: what the page shows, from answers in the real on-chain layout.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addressBytes, bytesField, bytesToBase64url, concatBytes, createReader, uint64Field } from '../../kit/src/chain-read.js';
import { KOIN, TEMPLATES, VHP, entryOf, findOwned, manageLink, profileActions, profileSentence, readActivity, readProfile, templateOf } from '../src/wallet-profile.js';
import { TEMPLATE_CODE as STATION_CODE } from '../../mana-sponsor/src/sponsor.js';
import { TEMPLATE_CODE as POLLS_CODE } from '../../community-polls/src/polls.js';
import { TEMPLATE_CODE as GAME_CODE } from '../../game-kit/src/game-kit.js';
import { TEMPLATE_CODE as EGG_CODE } from '../../egg-hunt/src/egg-hunt.js';
import { TEMPLATE_CODE as MULTISIG_CODE } from '../../multisig/src/multisig.js';

const ME = '199cBBMxGYyJpS7Lr5wdEQpCmoPTweD8bB';
const OTHER = '1AYz8RCnoafLnifMjJbgNb2aeW5CbZj8Tp';
const STATION = '1NsQbH5AhQXgtSNg1ejpFqTi2hmCWz1eQS';
const POLL = '12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh';
const SAFE = '1N8iYrYEJdCVK1rhbqv3qZUzHcpoeKmFnj';
const station = TEMPLATES.find((t) => t.id === 'mana-sponsor');
const polls = TEMPLATES.find((t) => t.id === 'community-polls');
const multisig = TEMPLATES.find((t) => t.id === 'multisig');

const meta = (sha) => bytesToBase64url(bytesField(1, concatBytes(bytesField(1, Uint8Array.from([0x12, 0x20, ...Buffer.from(sha, 'hex')])), uint64Field(3, 1))));

// A pretend node: contract code by address, read answers by contract and entry point, history pages.
async function node({ codes = {}, reads = {}, history = [], rc = '250000000' } = {}) {
  const calls = [];
  const byBytes = new Map();
  for (const [a, sha] of Object.entries(codes)) byBytes.set(Buffer.from(await addressBytes(a)).toString('hex'), sha);
  const fetch = async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    calls.push(method);
    let result;
    if (method === 'chain.get_account_rc') result = { rc };
    else if (method === 'chain.invoke_system_call') {
      const raw = Buffer.from(params.args.replace(/-/g, '+').replace(/_/g, '/'), 'base64').subarray(2).toString('hex');
      result = byBytes.has(raw) ? { value: meta(byBytes.get(raw)) } : {};
    } else if (method === 'chain.read_contract') {
      const r = reads[`${params.contract_id}:${params.entry_point}`];
      result = { result: r ? bytesToBase64url(r) : '' };
    } else return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { message: 'unknown method' } }));
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
  };
  return { reader: createReader({ fetch }), calls, history: async () => ({ items: history, next: null }) };
}

test('templates: every fingerprint is that tool\'s published build', () => {
  const tools = { 'mana-sponsor': STATION_CODE, 'community-polls': POLLS_CODE, 'game-kit': GAME_CODE, 'egg-hunt': EGG_CODE, multisig: MULTISIG_CODE };
  // Every fingerprint is a build of that tool; the newest build of each is listed (older ones stay while contracts made
  // from them live on mainnet, like Carl's /3 Mana Station).
  for (const t of TEMPLATES) assert.ok(Object.keys(tools[t.id]).includes(t.sha), `${t.id}: update its fingerprint in TEMPLATES`);
  for (const [id, codes] of Object.entries(tools)) assert.ok(TEMPLATES.some((t) => t.id === id && t.sha === Object.keys(codes).at(-1)), `${id}: list its newest build`);
  assert.equal(templateOf(station.sha.toUpperCase()), station);
  assert.equal(templateOf('00'), null);
});

test('entry points: sha256 of the method name, as the contracts number them', async () => {
  assert.equal(await entryOf('get_station_info'), 0x81da8082);
  assert.equal(await entryOf('get_settings'), 0xf2dddcff);
  assert.equal(await entryOf('get_info'), 0xbd7f6850);
});

test('activity: contracts used (newest first, once each) and blocks signed', () => {
  const items = [
    { kind: 'tx', operations: [{ kind: 'call', contract: STATION }, { kind: 'call', contract: KOIN }, { kind: 'system' }] },
    { kind: 'block', producer: ME, time: 2000 },
    { kind: 'block', producer: OTHER, time: 3000 },
    { kind: 'tx', operations: [{ kind: 'upload', contract: POLL }, { kind: 'call', contract: STATION }, { kind: 'call', contract: 'not an address' }] },
    { kind: 'block', producer: ME, time: 1000 },
  ];
  assert.deepEqual(readActivity(items, ME), { contracts: [STATION, KOIN, POLL], blocks: 2, lastBlockTime: 2000 });
  assert.deepEqual(readActivity(null, ME), { contracts: [], blocks: 0, lastBlockTime: null });
});

test('contracts it runs: template code and this wallet as owner; others and unreadable ones left out', async () => {
  const me = await addressBytes(ME);
  const other = await addressBytes(OTHER);
  const { reader } = await node({
    codes: { [STATION]: station.sha, [POLL]: polls.sha, [SAFE]: multisig.sha, [KOIN]: 'ab'.repeat(32) },
    reads: {
      [`${STATION}:${await entryOf('get_station_info')}`]: concatBytes(bytesField(1, new TextEncoder().encode('t')), bytesField(3, me)),
      [`${POLL}:${await entryOf('get_settings')}`]: bytesField(2, other), // someone else's poll
      [`${SAFE}:${await entryOf('get_info')}`]: concatBytes(bytesField(3, other), bytesField(3, me), bytesField(3, other)),
    },
  });
  const found = await findOwned(reader, ME, [STATION, POLL, SAFE, KOIN, OTHER]);
  assert.deepEqual(found.owned.map((o) => [o.contract, o.template.id, o.owners.length]), [[STATION, 'mana-sponsor', 1], [SAFE, 'multisig', 3]]);
  assert.deepEqual(found.problems, []);
  // At most `limit` contracts are checked (plus the address itself).
  assert.equal((await findOwned(reader, ME, [STATION, POLL, SAFE], { limit: 1 })).checked, 2);
});

test('the whole profile: balances, Mana, contracts, blocks, notes', async () => {
  const me = await addressBytes(ME);
  const { reader, calls, history } = await node({
    codes: { [STATION]: station.sha },
    reads: {
      [`${KOIN}:1550980247`]: uint64Field(1, 1_250_000_000n),
      [`${VHP}:1550980247`]: uint64Field(1, 300_000_000n),
      [`${STATION}:${await entryOf('get_station_info')}`]: bytesField(3, me),
    },
    history: [{ kind: 'tx', operations: [{ kind: 'call', contract: STATION }] }, { kind: 'block', producer: ME, time: 5 }],
  });
  const p = await readProfile(reader, ME, { history });
  assert.equal(p.koin, 1_250_000_000n);
  assert.equal(p.vhp, 300_000_000n);
  assert.equal(p.mana, 250_000_000n);
  assert.equal(p.isContract, false);
  assert.deepEqual(p.owned.map((o) => o.contract), [STATION]);
  assert.equal(p.activity.blocks, 1);
  assert.deepEqual(p.notes, []);
  for (const m of calls) assert.match(m, /^chain\.(get_account_rc|read_contract|invoke_system_call)$/);
  // No history: says so; a station address itself is found as a contract.
  const s = await readProfile(reader, STATION);
  assert.equal(s.isContract, true);
  assert.equal(s.template.id, 'mana-sponsor');
  assert.match(s.notes.join(' '), /No wallet history/);
  // A broken history read is a note, not a failure.
  const broken = await readProfile(reader, ME, { history: async () => { throw new Error('busy node'); } });
  assert.match(broken.notes.join(' '), /history could not be read \(busy node\)/);
  // A typo never reaches the node.
  const before = calls.length;
  await assert.rejects(readProfile(reader, `${ME.slice(0, -1)}J`), /typo/);
  assert.equal(calls.length, before);
});

test('buttons: your own wallet gets actions; everyone else read-only links', () => {
  const profile = { address: ME, owned: [{ contract: STATION, template: station }], activity: { blocks: 2 } };
  const visitor = profileActions(profile, { viewer: OTHER });
  const mine = profileActions(profile, { viewer: ME });
  const none = profileActions(profile);
  assert.ok(visitor.every((a) => !a.owner));
  assert.deepEqual(none.map((a) => a.label), visitor.map((a) => a.label));
  assert.ok(visitor.some((a) => a.label === 'Open: Mana Station' && a.href === `mana-sponsor/?station=${STATION}`));
  assert.ok(mine.some((a) => a.label === 'Manage: Mana Station'));
  for (const label of ['Make a Pay me link', 'Who may spend my tokens', 'My Koinos card to share']) {
    assert.ok(mine.some((a) => a.label === label && a.owner), label);
    assert.ok(!visitor.some((a) => a.label === label), label);
  }
  assert.ok(visitor.some((a) => a.href === `health-board/?producer=${ME}`));
  assert.ok(!profileActions({ ...profile, activity: { blocks: 0 } }).some((a) => a.section === 'producer'));
  assert.ok(profileActions({ ...profile, activity: { blocks: 0 }, producer: true }).some((a) => a.section === 'producer'));
  assert.equal(manageLink(polls, POLL), `community-polls/?poll=${POLL}`);
});

test('one sentence about a wallet: only what was read', () => {
  const p = { isContract: false, owned: [], activity: { blocks: 0 } };
  const two = [{ template: polls }, { template: station }];
  assert.equal(profileSentence(p, { holds: '12.5' }), 'This wallet holds 12.5 KOIN.');
  assert.equal(profileSentence(p, { holds: '0' }), 'This wallet holds no KOIN.');
  assert.equal(profileSentence({ ...p, owned: two, activity: { blocks: 3 } }, { holds: '12.5' }), 'This wallet holds 12.5 KOIN, has made blocks and runs 2 contracts.');
  assert.equal(profileSentence({ ...p, owned: two }, { holds: null }), 'This wallet runs 2 contracts.', 'a balance that did not load is not called zero');
  assert.match(profileSentence(p, { holds: null }), /did not load/);
  assert.match(profileSentence({ ...p, isContract: true, template: polls }, { holds: '1', producer: true }), /^This contract \(.+\) holds 1 KOIN and is a known block producer\.$/);
});
