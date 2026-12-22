// Pocket Signer's two locks for a key (Carl, 2026-12-09: "the finger print just make easy connect"):
//
//  1. Fingerprint: the key is saved on THIS phone, encrypted with a secret that only the person's passkey
//     (fingerprint, face or phone PIN) can give back: the WebAuthn "prf" extension. The saved copy is useless
//     without that passkey, and the passkey never leaves the phone's own lock. One touch opens the key again.
//  2. Password-locked backup file (A Few Pools review, 2026-12-09): the backup file holds the key encrypted with
//     a password (PBKDF2-SHA256, 600,000 rounds, then AES-GCM), so a copy that syncs to the cloud is not the key.
//
// Rules this file keeps:
//  - The key is never stored or written in the clear. KeySession.lockWith encrypts it inside the session; this
//    file only sees the locked copy. Unlocking hands the bytes straight to openKeyBytes, which checks the key
//    belongs to the saved address.
//  - The encryption key is made non-extractable, and every locked copy is bound to its address (AES-GCM
//    additional data), so a copy cannot be swapped for another wallet's.
//  - Only one fingerprint-saved key, in this site's own storage (Pocket Signer's site holds no other page).
//  - Nothing here touches the network.

import { utils } from 'koilib';
import { ADDRESS, SaidHere, openKeyBytes } from './pocket.js';

export const STORE_KEY = 'pocket-signer.fingerprint.v1';
export const PRF_INFO = 'pocket-signer/fingerprint-lock/1';
export const BACKUP_KIND = 'pocket-signer-locked-backup/1';
export const PBKDF2_ROUNDS = 600_000;
export const MIN_PASSWORD = 10;
// A file asking for more rounds than this is refused: it would freeze a phone for minutes.
export const MAX_ROUNDS = 2_000_000;

const enc = new TextEncoder();
const rand = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
const b64 = (bytes) => utils.encodeBase64url(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
function unb64(text, want) {
  let out;
  try {
    out = utils.decodeBase64url(String(text ?? ''));
  } catch {
    out = null;
  }
  if (!out || (want !== undefined && out.length !== want)) throw new SaidHere('The saved key is damaged. Forget it, then open your key from its backup.');
  return out;
}

async function aesFromSecret(secret, salt) {
  const base = await globalThis.crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
  return globalThis.crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode(PRF_INFO) }, base,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function unlock(aesKey, { iv, locked, address }) {
  let bytes;
  try {
    bytes = new Uint8Array(await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(address) }, aesKey, locked));
  } catch {
    return null;
  }
  return openKeyBytes(bytes, { address });
}

// ---------- 1. Fingerprint (passkey) ----------

/** True when this browser has passkeys at all (it may still lack the prf extension: saveWithFingerprint says so). */
export function fingerprintPossible(nav = globalThis.navigator) {
  return Boolean(nav?.credentials?.create && nav?.credentials?.get && globalThis.PublicKeyCredential);
}

/** The saved key's public details ({ address, made }), or null. Never the locked copy itself. */
export function savedKey(storage = globalThis.localStorage) {
  const r = readRecord(storage);
  return r ? { address: r.address, made: r.made } : null;
}

function readRecord(storage) {
  let r;
  try {
    r = JSON.parse(storage?.getItem(STORE_KEY) ?? 'null');
  } catch {
    return null;
  }
  if (!r || r.v !== 1 || !ADDRESS.test(String(r.address)) || typeof r.id !== 'string' || typeof r.salt !== 'string'
    || typeof r.iv !== 'string' || typeof r.locked !== 'string') return null;
  return r;
}

/** Forgets the saved key on this phone. (The passkey stays in the phone's password list until the person deletes it.) */
export function forgetSavedKey(storage = globalThis.localStorage) {
  storage?.removeItem(STORE_KEY);
}

const NO_PRF = 'This phone or browser cannot lock a key with a fingerprint yet. Keep using your backup file. (It works in Chrome on Android, and in Safari on iPhone with iOS 18 or newer.)';

function prfSecret(credential) {
  const out = credential?.getClientExtensionResults?.()?.prf?.results?.first;
  if (!out) return null;
  const bytes = new Uint8Array(out instanceof ArrayBuffer ? out : out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength));
  return bytes.length >= 32 ? bytes : null;
}

async function askPasskey(nav, rpId, id, salt) {
  let assertion;
  try {
    assertion = await nav.credentials.get({
      publicKey: {
        challenge: rand(32),
        rpId,
        allowCredentials: [{ type: 'public-key', id }],
        userVerification: 'required',
        timeout: 120_000,
        extensions: { prf: { eval: { first: salt } } },
      },
    });
  } catch {
    throw new SaidHere('The fingerprint check was cancelled or did not match. Nothing was opened.');
  }
  const secret = prfSecret(assertion);
  if (!secret) throw new SaidHere(NO_PRF);
  return secret;
}

/**
 * Saves the open key on this phone, locked by a new passkey (the person's fingerprint, face or phone PIN).
 * Returns { address }. Replaces any key saved before only after the new one is locked.
 */
export async function saveWithFingerprint(session, { nav = globalThis.navigator, storage = globalThis.localStorage, rpId = globalThis.location?.hostname, now = new Date() } = {}) {
  if (!fingerprintPossible(nav)) throw new SaidHere(NO_PRF);
  const address = session.address;
  const salt = rand(32);
  let credential;
  try {
    credential = await nav.credentials.create({
      publicKey: {
        rp: { name: 'Pocket Signer', id: rpId },
        // A plain name, never the address: passkeys may sync to Google or Apple, and the name with them. Only one key is
        // saved at a time (STORE_KEY), so the date is enough to tell passkeys apart (review 2026-12-19).
        user: { id: rand(16), name: `Pocket Signer key (saved ${now.toISOString().slice(0, 10)})`, displayName: `Pocket Signer key (saved ${now.toISOString().slice(0, 10)})` },
        challenge: rand(32),
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        // No attestation: the phone is not asked to prove what device or maker it is. No fingerprint data ever comes
        // back from a passkey: the phone checks the finger inside its own lock. This file reads only the credential id
        // and the prf secret, and ignores the rest of the answer (public key, authenticator flags).
        attestation: 'none',
        authenticatorSelection: { userVerification: 'required', residentKey: 'preferred' },
        timeout: 120_000,
        extensions: { prf: { eval: { first: salt } } },
      },
    });
  } catch {
    throw new SaidHere('The fingerprint set-up was cancelled. Nothing was saved.');
  }
  if (!credential?.rawId) throw new SaidHere('The fingerprint set-up was cancelled. Nothing was saved.');
  const id = new Uint8Array(credential.rawId);
  const ext = credential.getClientExtensionResults?.()?.prf;
  if (ext && ext.enabled === false) throw new SaidHere(NO_PRF);
  // The secret is always taken from a real fingerprint check of the new passkey, the same way "Open with fingerprint"
  // will ask for it later (security review 2026-12-22): some phones give a different secret when the passkey is made,
  // or none, and a copy locked with that one would never open again. So the phone asks twice, once.
  const made = prfSecret(credential);
  made?.fill(0);
  const secret = await askPasskey(nav, rpId, id, salt);
  const aes = await aesFromSecret(secret, salt);
  secret.fill(0);
  const { iv, locked } = await session.lockWith(aes);
  // Check it opens before replacing anything saved.
  const check = await unlock(aes, { iv, locked, address });
  if (!check) throw new SaidHere('The locked key did not open again. Nothing was saved.');
  check.disconnect();
  storage.setItem(STORE_KEY, JSON.stringify({ v: 1, address, id: b64(id), salt: b64(salt), iv: b64(iv), locked: b64(locked), made: now.toISOString().slice(0, 10) }));
  return { address };
}

/** Opens the saved key with one fingerprint touch. Returns a KeySession. */
export async function openWithFingerprint({ nav = globalThis.navigator, storage = globalThis.localStorage, rpId = globalThis.location?.hostname } = {}) {
  const r = readRecord(storage);
  if (!r) throw new SaidHere('No key is saved with a fingerprint on this phone.');
  if (!fingerprintPossible(nav)) throw new SaidHere(NO_PRF);
  const salt = unb64(r.salt, 32);
  const secret = await askPasskey(nav, rpId, unb64(r.id), salt);
  const aes = await aesFromSecret(secret, salt);
  secret.fill(0);
  const session = await unlock(aes, { iv: unb64(r.iv, 12), locked: unb64(r.locked, 48), address: r.address });
  if (!session) throw new SaidHere('That passkey does not open the saved key. Use the fingerprint you saved it with, or open your backup file.');
  return session;
}

// ---------- 2. Password-locked backup file ----------

async function aesFromPassword(password, salt, rounds) {
  const base = await globalThis.crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return globalThis.crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds }, base,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/** Why a password is not good enough, or '' when it is. */
export function passwordProblem(password) {
  const p = String(password ?? '');
  if (p.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} letters, numbers or words.`;
  if (/^(.)\1+$/.test(p)) return 'Use a password that is not one letter repeated.';
  return '';
}

/** The text of a password-locked backup file. The key inside is encrypted; the address is not. */
export async function lockedBackupText(session, password, { date = new Date(), rounds = PBKDF2_ROUNDS } = {}) {
  const problem = passwordProblem(password);
  if (problem) throw new SaidHere(problem);
  const salt = rand(16);
  const aes = await aesFromPassword(password, salt, rounds);
  const { iv, locked } = await session.lockWith(aes);
  const data = { kind: BACKUP_KIND, address: session.address, kdf: 'PBKDF2-SHA256', rounds, salt: b64(salt), iv: b64(iv), locked: b64(locked) };
  return [
    'Koinos key backup from Pocket Signer (locked with a password)',
    `Saved: ${date.toISOString().slice(0, 10)}`,
    `Address (safe to share): ${session.address}`,
    '',
    'The private key below is locked with your password. Open this file in Pocket Signer and type the password.',
    'Without the password nobody can use it, and nobody can get it back for you: keep the password somewhere safe.',
    '',
    JSON.stringify(data),
    '',
  ].join('\n');
}

/** The locked part of a password-locked backup file, or null when the text is not one. */
export function readLockedBackup(text) {
  const line = String(text ?? '').slice(0, 20_000).split(/\r?\n/).find((l) => l.startsWith('{') && l.includes(BACKUP_KIND));
  if (!line) return null;
  let d;
  try {
    d = JSON.parse(line);
  } catch {
    return null;
  }
  if (d?.kind !== BACKUP_KIND || d.kdf !== 'PBKDF2-SHA256' || !ADDRESS.test(String(d.address))
    || !Number.isInteger(d.rounds) || d.rounds < 100_000 || d.rounds > MAX_ROUNDS) return null;
  return d;
}

/** Opens a password-locked backup file. Returns a KeySession. */
export async function openLockedBackup(text, password) {
  const d = readLockedBackup(text);
  if (!d) throw new SaidHere('That is not a password-locked Pocket Signer backup.');
  const aes = await aesFromPassword(String(password ?? ''), unb64(d.salt, 16), d.rounds);
  const session = await unlock(aes, { iv: unb64(d.iv, 12), locked: unb64(d.locked, 48), address: d.address });
  if (!session) throw new SaidHere('Wrong password, or the file was changed. Nothing was opened.');
  return session;
}
