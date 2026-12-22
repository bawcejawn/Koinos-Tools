// Every contract with a busy lock takes it per transaction (audit AB-001, AB-014, AB-028, AB-029, AB-035):
// Koinos keeps a called contract's storage writes when it ends in a failure that its caller ignores
// (tools/local-chain/e2e/ignored-failure.e2e.js measures it), so a plain flag could freeze a contract forever.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';

const CONTRACTS = [
  ['tools/gift-links/contract/assembly/Gifts.ts', 'lock', 'gifts'],
  ['tools/token-lock/contract/assembly/TokenLock.ts', 'guard', 'token_lock'],
  ['tools/multisig/contract/assembly/Multisig.ts', 'guard', 'multisig'],
  ['tools/community-polls/contract/assembly/Polls.ts', 'lock', 'polls'],
  ['tools/escrow/contract/assembly/Escrow.ts', 'lock', 'escrow'], // AB-113
  ['tools/cross-chain-swap/contract/assembly/Htlc.ts', 'busy', 'htlc'], // AB-113
  ['tools/dao-voting/contract/assembly/DaoVoting.ts', 'lock', 'dao'],
  ['tools/airdrop-claims/contract/assembly/AirdropClaims.ts', 'lock', 'claims'], // audit 2026-12-21
  ['tools/dao-wallet/contract/assembly/DaoWallet.ts', 'lock', 'dao_wallet'],
];
const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

for (const [file, field, ns] of CONTRACTS) {
  test(`${file}: the busy lock holds the transaction id, and nothing ends in a catchable failure`, () => {
    const src = read(file);
    assert.match(src, new RegExp(`${field}: Storage\\.Obj<${ns}\\.busy_lock>`), 'the lock stores a busy_lock (the transaction id)');
    assert.match(src, /function txId\(\): Uint8Array \{\s*const v = System\.getTransactionField\("id"\);/);
    assert.match(src, new RegExp(`System\\.require\\(!Arrays\\.equal\\(this\\.${field}\\.get\\(\\)!\\.transaction, id\\)`), 'only the same transaction is refused');
    assert.doesNotMatch(src, new RegExp(`this\\.${field}\\.get\\(\\)!\\.value`), 'no plain flag is read anywhere');
    assert.doesNotMatch(src, /System\.fail\(/, 'System.fail can be caught and ignored by a calling contract: use System.revert');
    assert.doesNotMatch(src, /System\.exit\(\s*-/, 'no negative exit codes');
    // The SDK's Token helper ends a failed token call in System.fail (catchable): read and move tokens with own
    // helpers that end in System.require / System.revert (independent review, Dec 9).
    assert.doesNotMatch(src, /new Token\(|checkErrorCode/, 'no SDK Token helper (it fails with System.fail)');
    const messages = read(file.replace(/assembly\/[^/]+$/, 'messages.js'));
    assert.match(messages, /busy_lock: \[\[1, 'transaction', 'bytes'\]\]/);
  });
}

// The lesson of AB-113: the fix in 8fb2b72 missed two contracts because this list was written by hand. Every
// contract source in the repo that has a busy lock (an _enter(), or the word "busy") must be on the list above.
test('every contract with a busy lock is on the list (none can be missed again)', () => {
  const listed = new Set(CONTRACTS.map(([f]) => f));
  const found = [];
  for (const tool of readdirSync(new URL('../tools/', import.meta.url))) {
    const dir = `tools/${tool}/contract/assembly`;
    if (!existsSync(new URL(`../${dir}`, import.meta.url))) continue;
    for (const f of readdirSync(new URL(`../${dir}`, import.meta.url))) {
      if (!f.endsWith('.ts') || f === 'proto.ts' || f === 'index.ts') continue;
      const src = read(`${dir}/${f}`);
      if (/_enter\(|busy|reentr|guard\b/i.test(src)) found.push(`${dir}/${f}`);
    }
  }
  assert.ok(found.length >= CONTRACTS.length, `harness: found ${found.join(', ')}`);
  for (const f of found) assert.ok(listed.has(f), `${f} has a busy lock but is not checked here: add it to CONTRACTS`);
});

// AB-154: every action that changes something must take the lock first, so an action added later without
// this._enter() fails here. Read-only methods and authorize are left out; exceptions need a reason.
const ENTER_CONTRACTS = CONTRACTS.filter(([f]) => /_enter\(\)/.test(read(f)));
const NO_ENTER = new Map([
  ['tools/gift-links/contract/assembly/Gifts.ts:initialize', 'runs once at set-up on empty storage, before any deposit; it only reads the KOIN symbol and decimals'],
  ['tools/airdrop-claims/contract/assembly/AirdropClaims.ts:initialize', 'runs once in the upload transaction, on empty storage (the lock\'s space included), and calls no other contract'],
  ['tools/dao-voting/contract/assembly/DaoVoting.ts:initialize', 'runs once in the upload transaction, on empty storage, and calls no other contract'],
  ['tools/dao-wallet/contract/assembly/DaoWallet.ts:initialize', 'runs once in the upload transaction, on empty storage (the lock\'s space included); its one outside call is a read of the vote token\'s balance_of'],
]);
for (const [file] of ENTER_CONTRACTS) {
  test(`${file}: every action that changes something takes the busy lock first (AB-154)`, () => {
    const src = read(file);
    const messages = read(file.replace(/assembly\/[^/]+$/, 'messages.js'));
    const actions = [...messages.matchAll(/\['([a-z_]+)', '[a-z_]+', '[a-z_]+', (true|false)/g)]
      .filter((m) => m[2] === 'false' && m[1] !== 'authorize').map((m) => m[1]);
    assert.ok(actions.length >= 2, `harness: found actions ${actions.join(', ')}`);
    for (const name of actions) {
      if (NO_ENTER.has(`${file}:${name}`)) continue;
      const at = src.search(new RegExp(`\\n  ${name}\\((args: [a-z_]+\\.[a-z_]+)?\\): [a-z_.]+ \\{`));
      assert.ok(at >= 0, `${name} not found in ${file}`);
      const first = src.slice(at).split('\n')[2].trim();
      assert.equal(first, 'this._enter();', `${name} must start with this._enter()`);
    }
  });
}

test('the _enter guard check fails on an action without it (it can catch a miss)', () => {
  const src = '\n  take(args: escrow.take_args): escrow.deal {\n    const d = this._get(args.id);\n';
  const at = src.search(/\n  take\(args: [a-z_]+\.[a-z_]+\): [a-z_.]+ \{/);
  assert.notEqual(src.slice(at).split('\n')[2].trim(), 'this._enter();');
});

// AB-154 review: the EVM side of the same rule. Every external function that changes state carries the `once` guard.
for (const file of ['tools/escrow/evm/EscrowFee.sol', 'tools/cross-chain-swap/evm/HtlcSwap.sol', 'tools/cross-chain-swap/evm/HtlcSwapFee.sol']) {
  test(`${file}: every external function that changes state carries the once guard`, () => {
    const src = read(file);
    const fns = [...src.matchAll(/function (\w+)\(([^)]*)\) external([^{;]*)\{/g)];
    assert.ok(fns.length >= 3, 'harness: functions found');
    for (const [, name, , mods] of fns) {
      if (/\b(view|pure)\b/.test(mods)) continue;
      assert.match(mods, /\bonce\b/, `${name} must carry once`);
    }
  });
}
