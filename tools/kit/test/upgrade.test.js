// The shared upgrade rule, page side (tools/kit/src/upgrade.js): plain-words states, the checks that run before
// anything is signed, the fixed-code decoder, and that the four upgradeable contracts all speak the same rule.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  NOTICE_MS, WINDOW_MS, EXIT_MARGIN_MS, GET_UPGRADE_ENTRY, normalizeUpgrade, describeUpgrade, checkUpgradeAction, checkUpgraderChoice,
  decodeUpgradeInfo, buildUpgradeOperations, UPGRADERS,
} from '../src/upgrade.js';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const UPGRADER = '17Ufp79MpoKSppwg6aieg119jQdTSnCgPY';
const OTHER = '199cBBMxGYyJpS7Lr5wdEQpCmoPTweD8bB';
const OURS = 'a'.repeat(64);
const CURRENT = 'b'.repeat(64);
const STRANGER = 'c'.repeat(64);
const codes = { [OURS]: 'gift links /3' };
const NOW = 1_800_000_000_000;

const CONTRACTS = [
  ['gift-links', 'gifts-abi.json', 'Gifts.ts'],
  ['airdrop-claims', 'airdrop-claims-abi.json', 'AirdropClaims.ts'],
  ['egg-hunt', 'egg-hunt-abi.json', 'EggHunt.ts'],
  ['mana-sponsor', 'mana-sponsor-abi.json', 'ManaSponsor.ts'],
];

const rule = (over = {}) => normalizeUpgrade({
  upgrader: UPGRADER, notice_ms: NOTICE_MS, window_ms: WINDOW_MS, current_hash: CURRENT, ...over,
});
const announced = (readyAt) => rule({ pending_hash: OURS, announced_at: readyAt - NOTICE_MS, ready_at: readyAt, expires_at: readyAt + WINDOW_MS });

test('describeUpgrade: sealed, upgradeable, announced, ready, and every danger', () => {
  assert.equal(describeUpgrade(rule({ sealed: true, upgrader: '' }), { now: NOW }).level, 'sealed');
  assert.equal(describeUpgrade(rule(), { now: NOW, codes }).level, 'upgradeable');
  assert.equal(describeUpgrade(announced(NOW + 1000), { now: NOW, codes }).level, 'announced');
  assert.equal(describeUpgrade(announced(NOW - 1000), { now: NOW, codes }).level, 'ready');
  // An announcement whose 7 days are over is no longer pending.
  assert.equal(describeUpgrade(announced(NOW - WINDOW_MS - 1), { now: NOW, codes }).level, 'upgradeable');
  // Code we did not publish, no upgrade wallet, or a shorter notice: refuse the contract.
  const stranger = rule({ pending_hash: STRANGER, ready_at: NOW + NOTICE_MS, expires_at: NOW + NOTICE_MS + WINDOW_MS });
  assert.equal(describeUpgrade(stranger, { now: NOW, codes }).level, 'danger');
  assert.match(describeUpgrade(stranger, { now: NOW, codes }).text, /did not publish/);
  // audit 2026-12-19: only an unknown announced build leaves the way out open (claim, take back); every other danger is a stop
  assert.equal(describeUpgrade(stranger, { now: NOW, codes }).exit, true);
  assert.match(describeUpgrade(stranger, { now: NOW, codes }).text, /lets you claim and take back/);
  // review 2026-12-19: the way out closes an hour before the unknown build can land, and stays closed in its window
  for (const at of [NOW + NOTICE_MS - EXIT_MARGIN_MS, NOW + NOTICE_MS, NOW + NOTICE_MS + 1000]) {
    const late = describeUpgrade(stranger, { now: at, codes });
    assert.equal(late.level, 'danger');
    assert.equal(late.exit, undefined);
    assert.match(late.text, /nothing is safe to sign/);
  }
  assert.equal(describeUpgrade(stranger, { now: NOW + NOTICE_MS - EXIT_MARGIN_MS - 1, codes }).exit, true);
  for (const r of [rule({ upgrader: '' }), rule({ notice_ms: 60_000 }), rule({ window_ms: 1 })]) assert.equal(describeUpgrade(r, { now: NOW }).exit, undefined);
  assert.equal(describeUpgrade(rule(), { now: NOW, codes, mainnet: true }).exit, undefined);
  assert.match(describeUpgrade(rule(), { now: NOW, codes }).text, /could change the rules/);
  assert.equal(describeUpgrade(rule({ upgrader: '' }), { now: NOW }).level, 'danger');
  assert.equal(describeUpgrade(rule({ notice_ms: 60_000 }), { now: NOW }).level, 'danger');
  assert.equal(describeUpgrade(rule({ window_ms: 1 }), { now: NOW }).level, 'danger');
  // Mainnet: only Koinos Tools' own upgrade wallet (none written in the code yet), so any upgradeable contract,
  // or one with a wallet offered the role, is refused there; sealed ones are fine.
  assert.equal(describeUpgrade(rule(), { now: NOW, codes, mainnet: true }).level, 'danger');
  assert.match(describeUpgrade(rule(), { now: NOW, codes, mainnet: true }).text, /not Koinos Tools' upgrade wallet/);
  assert.equal(describeUpgrade(rule({ sealed: true, upgrader: '' }), { now: NOW, mainnet: true }).level, 'sealed');
  assert.equal(describeUpgrade(rule({ offered_upgrader: OTHER }), { now: NOW, codes }).level, 'upgradeable');
});

test('checkUpgraderChoice: empty seals, a separate Koinos address, never the contract itself', () => {
  checkUpgraderChoice('', OTHER);
  checkUpgraderChoice(UPGRADER, OTHER);
  assert.throws(() => checkUpgraderChoice('nope', OTHER), /Nothing was sent/);
  assert.throws(() => checkUpgraderChoice(OTHER, OTHER), /separate account/);
  // Mainnet: other people's contracts are sealed. Only Koinos Tools' own upgrade wallet (Carl's KT upgrades) is accepted.
  checkUpgraderChoice('', OTHER, { mainnet: true });
  assert.equal(UPGRADERS.mainnet, '17tvFkExxH9ZgwJhVWm9NkTRca27QvkDwt');
  checkUpgraderChoice(UPGRADERS.mainnet, OTHER, { mainnet: true });
  assert.throws(() => checkUpgraderChoice(UPGRADER, OTHER, { mainnet: true }), /only upgrade wallet allowed is Koinos Tools' own/);
  assert.throws(() => checkUpgraderChoice(UPGRADERS.mainnet, UPGRADERS.mainnet, { mainnet: true }), /separate account/);
});

test('checkUpgradeAction: only the upgrade wallet, only our builds, only after the notice, inside the window', async () => {
  const no = (p, re) => assert.rejects(p, re);
  const base = { signerAddress: UPGRADER, codes, now: NOW, contract: OTHER };
  await no(checkUpgradeAction(rule({ sealed: true }), { ...base, action: 'announce', hash: OURS }), /sealed for good/);
  await no(checkUpgradeAction(rule(), { ...base, action: 'announce', hash: OURS, signerAddress: OTHER }), /Only the upgrade wallet/);
  await no(checkUpgradeAction(rule(), { ...base, action: 'announce', hash: STRANGER }), /not a build published/);
  await no(checkUpgradeAction(rule(), { ...base, action: 'announce', hash: 'xyz' }), /sha256/);
  await no(checkUpgradeAction(rule({ current_hash: OURS }), { ...base, action: 'announce', hash: OURS }), /already the contract/);
  assert.deepEqual(await checkUpgradeAction(rule(), { ...base, action: 'announce', hash: `0x${OURS.toUpperCase()}` }), { sha: OURS });
  await no(checkUpgradeAction(rule(), { ...base, action: 'cancel' }), /No upgrade is announced/);
  // A second announcement would silently restart the notice: cancel first. An expired one may be replaced.
  const other = 'd'.repeat(64);
  await no(checkUpgradeAction(announced(NOW + 1000), { ...base, action: 'announce', hash: other, codes: { ...codes, [other]: 'x' } }), /already announced/);
  await checkUpgradeAction(announced(NOW - WINDOW_MS - 1), { ...base, action: 'announce', hash: other, codes: { ...codes, [other]: 'x' } });
  await no(checkUpgradeAction(rule(), { ...base, action: 'jump' }), /Unknown upgrade action/);

  // Upload: the bytes must be the announced, published build, after the notice and before the window ends.
  const bytes = new Uint8Array([1, 2, 3]);
  const sha = createHash('sha256').update(bytes).digest('hex');
  const ok = { ...base, action: 'upload', bytecode: bytes, codes: { [sha]: 'test build' } };
  const pending = (readyAt) => rule({ pending_hash: sha, ready_at: readyAt, expires_at: readyAt + WINDOW_MS });
  await no(checkUpgradeAction(pending(NOW - 1), { ...ok, bytecode: null }), /missing/);
  await no(checkUpgradeAction(pending(NOW - 1), { ...ok, codes }), /not a build published/);
  await no(checkUpgradeAction(rule({ pending_hash: OURS, ready_at: NOW - 1, expires_at: NOW + 1 }), ok), /not a build published|not the code that was announced/);
  await no(checkUpgradeAction(pending(NOW + 1), ok), /2-day notice is not over/);
  await no(checkUpgradeAction(pending(NOW - WINDOW_MS - 1), ok), /7 days/);
  assert.deepEqual(await checkUpgradeAction(pending(NOW - 1), ok), { sha });

  // Hand over: offer a separate wallet; only the offered wallet accepts.
  await no(checkUpgradeAction(rule(), { ...base, action: 'offer', upgrader: 'x' }), /Koinos address/);
  await no(checkUpgradeAction(rule(), { ...base, action: 'offer', upgrader: UPGRADER }), /already the upgrade wallet/);
  await no(checkUpgradeAction(rule(), { ...base, action: 'offer', upgrader: OTHER, contract: OTHER }), /upgrade itself/);
  await no(checkUpgradeAction(rule(), { ...base, action: 'offer', upgrader: OTHER, contract: '', mainnet: true }), /pull request/);
  await no(checkUpgradeAction(rule(), { ...base, action: 'accept' }), /No new upgrade wallet/);
  await no(checkUpgradeAction(rule({ offered_upgrader: OTHER }), { ...base, action: 'accept' }), /Connect the offered/);
  assert.deepEqual(await checkUpgradeAction(rule({ offered_upgrader: OTHER }), { ...base, action: 'accept', signerAddress: OTHER }), {});
});

// A protobuf writer just big enough for upgrade_info.
const varint = (n) => { const out = []; let v = BigInt(n); do { let b = Number(v & 0x7fn); v >>= 7n; if (v) b |= 0x80; out.push(b); } while (v); return out; };
const field = (no, wire, payload) => [...varint((no << 3) | wire), ...payload];
const bytesField = (no, b) => field(no, 2, [...varint(b.length), ...b]);
const b58 = (s) => { const A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'; let n = 0n; for (const c of s) n = n * 58n + BigInt(A.indexOf(c)); const out = []; while (n) { out.unshift(Number(n & 0xffn)); n >>= 8n; } for (const c of s) { if (c !== '1') break; out.unshift(0); } return out; };
const hex = (h) => h.match(/../g).map((x) => parseInt(x, 16));

test('decodeUpgradeInfo reads get_upgrade with fixed code (field numbers of the shared codegen)', () => {
  const buf = new Uint8Array([
    ...bytesField(1, b58(UPGRADER)), ...field(3, 2, [32, ...hex(OURS)]), ...field(4, 0, varint(5)), ...field(5, 0, varint(6)),
    ...field(6, 0, varint(7)), ...field(7, 0, varint(NOTICE_MS)), ...field(8, 0, varint(WINDOW_MS)),
    ...bytesField(9, hex(CURRENT)), ...bytesField(10, b58(OTHER)),
  ]);
  const u = decodeUpgradeInfo(buf);
  assert.equal(u.upgrader, UPGRADER);
  assert.equal(u.offeredUpgrader, OTHER);
  assert.equal(u.sealed, false);
  assert.equal(u.pendingHash, OURS);
  assert.equal(u.currentHash, CURRENT);
  assert.deepEqual([u.announcedAt, u.readyAt, u.expiresAt], [5n, 6n, 7n]);
  assert.equal(u.noticeMs, BigInt(NOTICE_MS));
  assert.equal(decodeUpgradeInfo(new Uint8Array(field(2, 0, [1]))).sealed, true);
  assert.throws(() => decodeUpgradeInfo(new Uint8Array(bytesField(1, [1, 2, 3]))), /cannot read/);
});

test('the four upgradeable contracts share one rule: entry point, notice, window, own storage space', () => {
  const entry = createHash('sha256').update('get_upgrade').digest().readUInt32BE(0);
  assert.equal(GET_UPGRADE_ENTRY, entry);
  const tmpl = readFileSync(`${root}scripts/contract-upgrade/Upgrade.ts.tmpl`, 'utf8');
  const space = Number(tmpl.match(/UPGRADE_SPACE_ID[^=]*=\s*(\d+)/)[1]);
  assert.match(tmpl, /UPGRADE_NOTICE_MS[^=]*=\s*2 \* 24 \* 3600 \* 1000/);
  assert.match(tmpl, /UPGRADE_WINDOW_MS[^=]*=\s*7 \* 24 \* 3600 \* 1000/);
  for (const [dir, abiFile, main] of CONTRACTS) {
    const abi = JSON.parse(readFileSync(`${root}tools/${dir}/contract/${abiFile}`, 'utf8'));
    assert.equal(abi.methods.get_upgrade?.entry_point, entry, `${dir}: get_upgrade entry point`);
    for (const m of ['announce_upgrade', 'cancel_upgrade', 'set_upgrader', 'accept_upgrader']) assert.ok(abi.methods[m], `${dir}: ${m}`);
    // The generated Upgrade.ts is the shared template, word for word.
    const generated = readFileSync(`${root}tools/${dir}/contract/assembly/Upgrade.ts`, 'utf8');
    assert.ok(generated.includes('UPGRADE_SPACE_ID'), `${dir}: Upgrade.ts generated from the template`);
    // The contract's own storage never uses the upgrade rule's space.
    const src = readFileSync(`${root}tools/${dir}/contract/assembly/${main}`, 'utf8');
    const consts = Object.fromEntries([...src.matchAll(/const\s+(\w+)\s*(?::\s*\w+)?\s*=\s*(\d+)\s*;/g)].map((m) => [m[1], Number(m[2])]));
    const used = [...src.matchAll(/this\.contractId,\s*(\w+)/g)].map((m) => (/^\d+$/.test(m[1]) ? Number(m[1]) : consts[m[1]]));
    assert.ok(used.length > 0, `${dir}: found its storage spaces`);
    assert.ok(!used.includes(space), `${dir}: storage space ${space} belongs to the upgrade rule`);
    // Uploads are allowed only through the rule.
    assert.match(src, /contract_upload[\s\S]{0,200}allowsUpload\(\)/, `${dir}: authorize(upload) goes through the rule`);
  }
});

test('buildUpgradeOperations: seal is set_upgrader with no wallet; upload keeps every authorize switch on', async () => {
  const abi = JSON.parse(readFileSync(`${root}tools/gift-links/contract/gifts-abi.json`, 'utf8'));
  const [seal] = await buildUpgradeOperations(OTHER, abi, 'seal');
  const [offer] = await buildUpgradeOperations(OTHER, abi, 'offer', { upgrader: UPGRADER });
  assert.equal(seal.call_contract.entry_point, abi.methods.set_upgrader.entry_point);
  assert.ok(offer.call_contract.args.length > seal.call_contract.args.length);
  const [up] = await buildUpgradeOperations(OTHER, abi, 'upload', { bytecode: new Uint8Array([0, 97, 115, 109]) });
  assert.equal(up.upload_contract.contract_id, OTHER);
  assert.equal(up.upload_contract.authorizes_call_contract, true);
  assert.equal(up.upload_contract.authorizes_transaction_application, true);
  assert.equal(up.upload_contract.authorizes_upload_contract, true);
  await assert.rejects(buildUpgradeOperations(OTHER, abi, 'jump'), /Unknown/);
});
