// Pocket Signer's fingerprint lock and password-locked backup (src/lock.js). Keys are made at run time; the
// passkey is a stand-in that returns a fixed secret per credential, like the WebAuthn "prf" extension does.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newKey } from '../src/pocket.js';
import {
  BACKUP_KIND, STORE_KEY, forgetSavedKey, lockedBackupText, openLockedBackup, openWithFingerprint, passwordProblem,
  readLockedBackup, saveWithFingerprint, savedKey,
} from '../src/lock.js';

globalThis.PublicKeyCredential ??= class {};

function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), map: m };
}

// A stand-in phone: each passkey has its own secret; the prf output is HMAC-like (secret mixed with the salt).
function phone({ prfOnCreate = true, prf = true, refuse = false, oddOnCreate = false } = {}) {
  const keys = new Map();
  const calls = [];
  const out = async (secret, salt) => new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array([...secret, ...new Uint8Array(salt)])));
  const ext = (results) => () => (prf ? { prf: { enabled: true, ...(results ? { results: { first: results.buffer } } : {}) } } : {});
  return {
    calls,
    keys,
    credentials: {
      async create({ publicKey }) {
        calls.push(['create', publicKey]);
        if (refuse) throw new Error('NotAllowedError');
        const id = crypto.getRandomValues(new Uint8Array(16));
        const secret = crypto.getRandomValues(new Uint8Array(32));
        keys.set(Buffer.from(id).toString('hex'), secret);
        const results = !prfOnCreate ? null : oddOnCreate ? crypto.getRandomValues(new Uint8Array(32)) : await out(secret, publicKey.extensions.prf.eval.first);
        return { rawId: id.buffer, getClientExtensionResults: ext(results) };
      },
      async get({ publicKey }) {
        calls.push(['get', publicKey]);
        if (refuse) throw new Error('NotAllowedError');
        const id = Buffer.from(new Uint8Array(publicKey.allowCredentials[0].id)).toString('hex');
        const secret = keys.get(id);
        if (!secret) throw new Error('NotAllowedError');
        return { rawId: publicKey.allowCredentials[0].id, getClientExtensionResults: ext(await out(secret, publicKey.extensions.prf.eval.first)) };
      },
    },
  };
}

test('fingerprint: save, then one touch opens the same wallet; storage holds only the locked copy', async () => {
  const s = newKey();
  const nav = phone();
  const storage = memoryStorage();
  const wif = s.backupText().match(/WIF[^:]*: (\S+)/)[1];
  assert.deepEqual(await saveWithFingerprint(s, { nav, storage, rpId: 'pocket-signer.pages.dev' }), { address: s.address });
  const create = nav.calls[0][1];
  assert.equal(create.rp.id, 'pocket-signer.pages.dev');
  assert.equal(create.authenticatorSelection.userVerification, 'required');
  assert.equal(create.attestation, 'none', 'the phone is not asked to say what device it is');
  for (const name of [create.user.name, create.user.displayName]) {
    assert.ok(!name.includes(s.address.slice(0, 6)) && !name.includes(s.address.slice(-4)), 'the passkey name (which may sync to Google or Apple) never shows the address');
  }
  assert.equal(create.extensions.prf.eval.first.length, 32);
  const stored = storage.map.get(STORE_KEY);
  assert.ok(stored);
  assert.ok(!stored.includes(wif), 'the key is never stored in the clear');
  const r = JSON.parse(stored);
  assert.deepEqual(Object.keys(r).sort(), ['address', 'id', 'iv', 'locked', 'made', 'salt', 'v']);
  assert.equal(JSON.parse(stored).address, s.address);
  assert.deepEqual(savedKey(storage), { address: s.address, made: JSON.parse(stored).made });

  const again = await openWithFingerprint({ nav, storage, rpId: 'pocket-signer.pages.dev' });
  assert.equal(again.address, s.address);
  const get = nav.calls.at(-1)[1];
  assert.equal(get.userVerification, 'required');
  assert.equal(get.allowCredentials.length, 1);
  again.disconnect();
  s.disconnect();
});

test('fingerprint: a phone that gives a different secret when the passkey is made still opens the saved key (review 2026-12-22)', async () => {
  const s = newKey();
  const nav = phone({ oddOnCreate: true });
  const storage = memoryStorage();
  await saveWithFingerprint(s, { nav, storage, rpId: 'pocket-signer.pages.dev' });
  assert.deepEqual(nav.calls.map((c) => c[0]), ['create', 'get'], 'the secret comes from a real check of the new passkey');
  const again = await openWithFingerprint({ nav, storage, rpId: 'pocket-signer.pages.dev' });
  assert.equal(again.address, s.address);
  again.disconnect();
  s.disconnect();
});

test('fingerprint: a phone that gives the secret only on use still works (asks once more)', async () => {
  const s = newKey();
  const nav = phone({ prfOnCreate: false });
  const storage = memoryStorage();
  await saveWithFingerprint(s, { nav, storage, rpId: 'x.test' });
  assert.deepEqual(nav.calls.map((c) => c[0]), ['create', 'get']);
  assert.equal((await openWithFingerprint({ nav, storage, rpId: 'x.test' })).address, s.address);
});

test('fingerprint: no prf, cancelled, wrong passkey, damaged or swapped copies: nothing opens', async () => {
  const s = newKey();
  const storage = memoryStorage();
  await assert.rejects(saveWithFingerprint(s, { nav: phone({ prf: false }), storage, rpId: 'x.test' }), /cannot lock a key with a fingerprint/);
  await assert.rejects(saveWithFingerprint(s, { nav: phone({ refuse: true }), storage, rpId: 'x.test' }), /cancelled\. Nothing was saved/);
  assert.equal(savedKey(storage), null, 'nothing saved after a failed set-up');
  await assert.rejects(openWithFingerprint({ nav: phone(), storage, rpId: 'x.test' }), /No key is saved/);

  const nav = phone();
  await saveWithFingerprint(s, { nav, storage, rpId: 'x.test' });
  // Another phone (another passkey with the same id cannot exist): the get fails.
  await assert.rejects(openWithFingerprint({ nav: phone(), storage, rpId: 'x.test' }), /cancelled or did not match/);
  // A different passkey secret for the same id: the copy does not open.
  const r = JSON.parse(storage.getItem(STORE_KEY));
  const otherNav = phone();
  otherNav.keys.set([...nav.keys.keys()][0], crypto.getRandomValues(new Uint8Array(32)));
  await assert.rejects(openWithFingerprint({ nav: otherNav, storage, rpId: 'x.test' }), /does not open the saved key/);
  // The copy moved to another wallet's address: AES-GCM is bound to the address, so it does not open.
  const other = newKey();
  storage.setItem(STORE_KEY, JSON.stringify({ ...r, address: other.address }));
  await assert.rejects(openWithFingerprint({ nav, storage, rpId: 'x.test' }), /does not open the saved key/);
  // A flipped byte in the locked copy.
  const flipped = Buffer.from(r.locked, 'base64url');
  flipped[0] ^= 1;
  storage.setItem(STORE_KEY, JSON.stringify({ ...r, locked: flipped.toString('base64url') }));
  await assert.rejects(openWithFingerprint({ nav, storage, rpId: 'x.test' }), /does not open the saved key/);
  // Wrong lengths are refused as damaged, garbage is treated as nothing saved.
  storage.setItem(STORE_KEY, JSON.stringify({ ...r, iv: 'AAAA' }));
  await assert.rejects(openWithFingerprint({ nav, storage, rpId: 'x.test' }), /damaged/);
  storage.setItem(STORE_KEY, '{nope');
  assert.equal(savedKey(storage), null);
  storage.setItem(STORE_KEY, JSON.stringify(r));
  forgetSavedKey(storage);
  assert.equal(savedKey(storage), null);
});

test('fingerprint: a disconnected session cannot be saved', async () => {
  const s = newKey();
  s.disconnect();
  await assert.rejects(saveWithFingerprint(s, { nav: phone(), storage: memoryStorage(), rpId: 'x.test' }), /Disconnected/);
});

test('password backup: opens with the password only; the key is not in the file', async () => {
  const s = newKey();
  const wif = s.backupText().match(/WIF[^:]*: (\S+)/)[1];
  const text = await lockedBackupText(s, 'correct horse battery', { rounds: 100_000 });
  assert.ok(!text.includes(wif));
  assert.match(text, new RegExp(`Address \\(safe to share\\): ${s.address}`));
  const d = readLockedBackup(text);
  assert.equal(d.kind, BACKUP_KIND);
  assert.equal(d.address, s.address);
  assert.equal((await openLockedBackup(text, 'correct horse battery')).address, s.address);
  await assert.rejects(openLockedBackup(text, 'correct horse batterY'), /Wrong password/);
  // Address swapped in the file: refused.
  const other = newKey();
  await assert.rejects(openLockedBackup(text.replace(JSON.stringify(d), JSON.stringify({ ...d, address: other.address })), 'correct horse battery'), /Wrong password, or the file was changed/);
  // Too few rounds (a weakened file) is not accepted as a backup.
  assert.equal(readLockedBackup(text.replace(JSON.stringify(d), JSON.stringify({ ...d, rounds: 10 }))), null);
  // Too many rounds (a file made to freeze the phone) is refused too.
  assert.equal(readLockedBackup(text.replace(JSON.stringify(d), JSON.stringify({ ...d, rounds: 2_000_001 }))), null);
  // Wrong salt, iv or locked lengths: refused as damaged, before any work.
  for (const bad of [{ salt: 'AAAA' }, { iv: 'AAAA' }, { locked: 'AAAA' }]) {
    await assert.rejects(openLockedBackup(text.replace(JSON.stringify(d), JSON.stringify({ ...d, ...bad })), 'correct horse battery'), /damaged/);
  }
  assert.equal(readLockedBackup('Koinos key backup\nPrivate key: 5K...'), null);
  await assert.rejects(lockedBackupText(s, 'short'), /at least 10/);
  assert.equal(passwordProblem('aaaaaaaaaaaa'), 'Use a password that is not one letter repeated.');
  assert.equal(passwordProblem('a good long password'), '');
});

test('the default backup uses 600,000 PBKDF2 rounds', async () => {
  const s = newKey();
  const text = await lockedBackupText(s, 'another good password');
  assert.equal(readLockedBackup(text).rounds, 600_000);
});

test('lockWith refuses any key that could be read back, and a hex copy of the key is never stored', async () => {
  const s = newKey();
  const readable = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  await assert.rejects(s.lockWith(readable), /cannot be locked that way/);
  const hmac = await crypto.subtle.generateKey({ name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  await assert.rejects(s.lockWith(hmac), /cannot be locked that way/);
  await assert.rejects(s.lockWith(null), /cannot be locked that way/);
  const storage = memoryStorage();
  const bytes = await (async () => {
    const t = s.backupText().match(/WIF[^:]*: (\S+)/)[1];
    const { wifToBytes } = await import('../src/pocket.js');
    return Buffer.from(await wifToBytes(t)).toString('hex');
  })();
  await saveWithFingerprint(s, { nav: phone(), storage, rpId: 'x.test' });
  assert.ok(!storage.map.get(STORE_KEY).toLowerCase().includes(bytes));
  assert.ok(!Buffer.from(JSON.parse(storage.map.get(STORE_KEY)).locked, 'base64url').toString('hex').includes(bytes));
});
