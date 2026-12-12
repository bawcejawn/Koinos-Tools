// Prove I own this wallet: a signed message, no coins moved, no Mana spent.
//
//  - The page writes a short, plain message: which wallet, a note ("for the Discord giveaway"), an
//    optional challenge code from the person asking, and the time. The owner signs it in their own
//    wallet (Kondor's "sign message", which signs the SHA-256 of the message, like koilib's
//    Signer.signMessage). The wallet shows the message before signing.
//  - The proof is the message plus the signature, shared as a link. Anyone can check it: the public key
//    is recovered from the signature, turned into an address, and compared with the wallet named in the
//    message. Nothing is read from the chain and nothing is sent.
//  - A copied proof can be shown again by someone else, so the person asking gives a fresh challenge
//    code and checks it is in the proof, and the page shows how old the proof is.
//
// The message is not a transaction: its first line is fixed text, so it can never be the hash of a
// transaction or block. This code never sees a key: signing happens in the wallet (`signer.signMessage`).

import { Signer, utils } from 'koilib';

export const SITE_URL = 'https://koinos-tools.pages.dev/wallet-proof/';
export const HEADER = 'Koinos wallet proof';
export const FOOTER = 'Signing this moves no coins and gives no access to the wallet.';
export const LIMITS = Object.freeze({ note: 140, asker: 40, message: 700, maxAgeHours: 24 });
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const CHALLENGE = /^[1-9A-HJ-NP-Za-km-z]{8}$/;
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/** A note: one line of plain text, no control or invisible characters. */
export function cleanText(text, max = LIMITS.note) {
  return String(text ?? '')
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁩﻿]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim(); // a cut right after a space must not leave one at the end (the reader would refuse the proof)
}

/** A fresh challenge code: 8 base58 characters from crypto.getRandomValues (about 47 bits). */
export function newChallenge(random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n))) {
  let out = '';
  while (out.length < 8) for (const b of random(16)) if (b < 232 && out.length < 8) out += B58[b % 58];
  return out;
}

/**
 * The message to sign. `date` is a Date; the time is kept to the second, in UTC. `asker` is who asked for the proof
 * (audit AB-140): it is signed too, so a proof made for someone else can't be passed off as made for you.
 */
export function proofMessage({ address, asker = '', note = '', challenge = '', date = new Date() }) {
  if (!ADDRESS.test(String(address ?? ''))) throw new Error('Connect the wallet you want to prove first.');
  const c = String(challenge ?? '').trim();
  if (c && !CHALLENGE.test(c)) throw new Error('The challenge code should be 8 letters and numbers. Copy it again from the person who asked.');
  const n = cleanText(note);
  const a = cleanText(asker, LIMITS.asker);
  const lines = [HEADER, `Wallet: ${address}`];
  if (a) lines.push(`For: ${a}`);
  if (n) lines.push(`Note: ${n}`);
  if (c) lines.push(`Challenge: ${c}`);
  lines.push(`Signed: ${date.toISOString().replace(/\.\d{3}Z$/, 'Z')}`, FOOTER);
  return lines.join('\n');
}

/** Reads a proof message back: { address, asker, note, challenge, signed (Date) }. Throws a plain message. */
export function readProofMessage(message) {
  const text = String(message ?? '');
  if (text.length > LIMITS.message) throw new Error('This proof is too long to be one made here.');
  const lines = text.split('\n');
  if (lines[0] !== HEADER || lines.at(-1) !== FOOTER) throw new Error('This is not a wallet proof made here.');
  const out = { address: null, asker: '', note: '', challenge: '', signed: null };
  const order = ['Wallet', 'For', 'Note', 'Challenge', 'Signed'];
  let last = -1;
  for (const line of lines.slice(1, -1)) {
    const m = /^(Wallet|For|Note|Challenge|Signed): (.+)$/.exec(line);
    if (!m) throw new Error('This proof has a line that does not belong in it.');
    const at = order.indexOf(m[1]);
    if (at <= last) throw new Error('This proof has its lines out of order or twice.');
    last = at;
    if (m[1] === 'Wallet') {
      if (!ADDRESS.test(m[2])) throw new Error('The wallet in this proof is not a Koinos address.');
      out.address = m[2];
    } else if (m[1] === 'For') {
      if (cleanText(m[2], LIMITS.asker) !== m[2]) throw new Error('The name in this proof is damaged.');
      out.asker = m[2];
    } else if (m[1] === 'Note') {
      if (cleanText(m[2]) !== m[2]) throw new Error('The note in this proof has hidden characters.');
      out.note = m[2];
    } else if (m[1] === 'Challenge') {
      if (!CHALLENGE.test(m[2])) throw new Error('The challenge code in this proof is damaged.');
      out.challenge = m[2];
    } else {
      const t = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(m[2]) ? new Date(m[2]) : null;
      // A real date only: "February 30" would be read as March 2, and then the time shown is not the time signed.
      if (!t || Number.isNaN(t.getTime()) || t.toISOString().replace(/\.\d{3}Z$/, 'Z') !== m[2]) throw new Error('The time in this proof is damaged.');
      out.signed = new Date(m[2]);
    }
  }
  if (!out.address || !out.signed) throw new Error('This proof is missing its wallet or its time.');
  return out;
}

const sha256 = async (text) => new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));

/** Signs the message in the wallet: `signer.signMessage` (Kondor or koilib). Returns the signature, base64url. */
export async function signProof(signer, message) {
  readProofMessage(message); // never ask a wallet to sign anything but a proof message
  const signature = await signer.signMessage(message);
  const bytes = typeof signature === 'string' ? utils.decodeBase64url(signature) : signature;
  if (!(bytes instanceof Uint8Array) || bytes.length !== 65) throw new Error('The wallet did not return a signature.');
  return utils.encodeBase64url(bytes);
}

/** Who signed `message`: the address recovered from the signature, or null when it is not a signature. */
export async function signerOf(message, signature) {
  try {
    const bytes = utils.decodeBase64url(String(signature ?? ''));
    if (bytes.length !== 65 || bytes[0] < 31 || bytes[0] > 34) return null;
    return Signer.recoverAddress(await sha256(message), bytes);
  } catch {
    return null;
  }
}

/**
 * Checks a proof. Returns { ok, fresh, proof, signer, findings: [{ level: 'good'|'warning'|'danger', text }] }.
 * ok is true only when the signature is good for the wallet in the message, the wallet is the one
 * expected (when given), the challenge matches (when given) and the proof is not from the future.
 * fresh is true only when, on top of that, it holds the challenge code you gave: only then does it show
 * that the owner signed it for you, now. A proof without it could be a copy of an old one.
 */
export async function verifyProof({ message, signature }, { expectAddress = '', expectChallenge = '', expectAsker = '', now = new Date(), maxAgeHours = LIMITS.maxAgeHours } = {}) {
  const findings = [];
  const add = (level, text) => findings.push({ level, text });
  let proof;
  try {
    proof = readProofMessage(message);
  } catch (error) {
    add('danger', error.message);
    return { ok: false, fresh: false, proof: null, signer: null, findings };
  }
  const signer = await signerOf(message, signature);
  if (!signer) add('danger', 'The signature is damaged: it is not a signature of this message.');
  else if (signer !== proof.address) add('danger', `Signed by another wallet (${signer}), not by the wallet in the message. Do not trust it.`);
  else add('good', `Signed by ${proof.address}. Only the owner of this wallet could make this signature.`);
  if (expectAddress && expectAddress !== proof.address) add('danger', `You asked about ${expectAddress}, but this proof is for ${proof.address}.`);
  const asker = cleanText(expectAsker, LIMITS.asker);
  if (asker && proof.asker !== asker) add('danger', proof.asker ? `It was made for "${proof.asker}", not for "${asker}". Someone may have passed your request on to the real owner.` : `It does not say it was made for "${asker}".`);
  if (expectChallenge) {
    if (proof.challenge !== expectChallenge) add('danger', `It does not have your challenge code (${expectChallenge}). It may be an old proof someone copied.`);
    // AB-140: a code alone can be relayed (someone forwards your link to the real owner), so the proof must also say
    // whom it was made for, in the signed message.
    else if (proof.asker) add('good', `It has your challenge code (${expectChallenge}) and says it was made for "${proof.asker}". Check that is you.`);
    else add('warning', `It has your challenge code (${expectChallenge}), but it does not say who it was made for: someone could have passed your link on to the real owner. Ask again with your name in the challenge link.`);
  } else if (proof.challenge) {
    add('warning', `It has the challenge code ${proof.challenge}. Check it is the code you gave.`);
  } else {
    add('warning', 'It has no challenge code, so it could be an old proof copied from someone else. For anything important, send a challenge link first.');
  }
  const ageMs = now.getTime() - proof.signed.getTime();
  if (ageMs < -5 * 60_000) add('danger', 'Its time is in the future. Do not trust it.');
  else if (ageMs > maxAgeHours * 3600_000) add('warning', `It was signed ${Math.floor(ageMs / 3600_000)} hours ago. Ask for a new one if that matters.`);
  const ok = findings.every((f) => f.level !== 'danger');
  const fresh = ok && Boolean(expectChallenge) && proof.challenge === expectChallenge && Boolean(proof.asker);
  return { ok, fresh, proof, signer, findings };
}

/** The proof's link: SITE_URL (or base) ?m=<message>&sig=<signature> */
export function proofLink({ message, signature }, base = SITE_URL) {
  const u = new URL(base);
  u.search = '';
  u.hash = '';
  u.searchParams.set('m', message);
  u.searchParams.set('sig', signature);
  return u.href;
}

/** A proof from a link's query, or null. Fields given twice are refused. */
export function readProofLink(search) {
  const p = typeof search === 'string' ? new URLSearchParams(search) : search;
  if (!p.get('m') && !p.get('sig')) return null;
  for (const key of ['m', 'sig', 'challenge', 'wallet', 'for']) if (p.getAll(key).length > 1) throw new Error('This link is damaged (a field appears twice).');
  if (!p.get('m') || !p.get('sig')) throw new Error('This proof link is cut short. Ask for the whole link.');
  return { message: p.get('m'), signature: p.get('sig') };
}

/** A challenge link for the person asking: SITE_URL ?challenge=<code>&for=<their name>[&wallet=<address>] */
export function challengeLink({ challenge, wallet = '', asker = '' }, base = SITE_URL) {
  if (!CHALLENGE.test(challenge)) throw new Error('That is not a challenge code.');
  const a = cleanText(asker, LIMITS.asker);
  if (!a) throw new Error('Type your name first: it goes in the proof, so nobody can pass your request on to someone else.');
  if (wallet && !ADDRESS.test(wallet)) throw new Error('That wallet is not a Koinos address.');
  const u = new URL(base);
  u.search = '';
  u.hash = '';
  u.searchParams.set('challenge', challenge);
  u.searchParams.set('for', a);
  if (wallet) u.searchParams.set('wallet', wallet);
  return u.href;
}

/** A challenge from a link's query: { challenge, wallet, asker } or null. */
export function readChallengeLink(search) {
  const p = typeof search === 'string' ? new URLSearchParams(search) : search;
  if (!p.get('challenge')) return null;
  for (const key of ['challenge', 'wallet', 'for']) if (p.getAll(key).length > 1) throw new Error('This link is damaged (a field appears twice).');
  const challenge = p.get('challenge');
  const wallet = p.get('wallet') ?? '';
  const asker = cleanText(p.get('for') ?? '', LIMITS.asker);
  if (!CHALLENGE.test(challenge)) throw new Error('The challenge code in this link is damaged.');
  if (wallet && !ADDRESS.test(wallet)) throw new Error('The wallet in this link is not a Koinos address.');
  return { challenge, wallet, asker };
}
