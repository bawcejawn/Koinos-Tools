// Every contract with a busy lock takes it per transaction (audit AB-001, AB-014, AB-028, AB-029, AB-035):
// Koinos keeps a called contract's storage writes when it ends in a failure that its caller ignores
// (tools/local-chain/e2e/ignored-failure.e2e.js measures it), so a plain flag could freeze a contract forever.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const CONTRACTS = [
  ['tools/gift-links/contract/assembly/Gifts.ts', 'lock', 'gifts'],
  ['tools/token-lock/contract/assembly/TokenLock.ts', 'guard', 'token_lock'],
  ['tools/multisig/contract/assembly/Multisig.ts', 'guard', 'multisig'],
  ['tools/community-polls/contract/assembly/Polls.ts', 'lock', 'polls'],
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
