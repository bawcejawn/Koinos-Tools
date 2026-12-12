// Prove I own this wallet: real signatures (koilib's signMessage, as Kondor does), every tampering caught.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { Signer, utils } from 'koilib';
import {
  FOOTER, HEADER, challengeLink, cleanText, newChallenge, proofLink, proofMessage, readChallengeLink, readProofLink, readProofMessage,
  signProof, signerOf, verifyProof,
} from '../src/proof.js';

// Test keys are made fresh on every run (never a real wallet).
const newSigner = () => new Signer({ privateKey: randomBytes(32).toString('hex') });
const WHEN = new Date('2026-12-06T10:00:00.123Z');
const SOON = new Date('2026-12-06T10:30:00Z');

async function made(opts = {}) {
  const signer = opts.signer ?? newSigner();
  const message = proofMessage({ address: signer.getAddress(), asker: 'Bob', note: 'Giveaway on Discord', challenge: 'Ab3dEf7h', date: WHEN, ...opts.fields });
  return { signer, message, signature: await signProof(signer, message) };
}

test('the message is plain lines a person can read in the wallet', () => {
  const m = proofMessage({ address: '1AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', note: ' for\nthe  raffle‮ ', challenge: 'Ab3dEf7h', date: WHEN });
  assert.equal(m, `${HEADER}\nWallet: 1AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA\nNote: for the raffle\nChallenge: Ab3dEf7h\nSigned: 2026-12-06T10:00:00Z\n${FOOTER}`);
  assert.deepEqual(readProofMessage(m), { address: '1AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', asker: '', note: 'for the raffle', challenge: 'Ab3dEf7h', signed: new Date('2026-12-06T10:00:00Z') });
  const bare = proofMessage({ address: '1AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', date: WHEN });
  assert.equal(bare.split('\n').length, 4, 'no note, no challenge: those lines are left out');
  assert.throws(() => proofMessage({ address: 'nope' }), /Connect the wallet/);
  assert.throws(() => proofMessage({ address: '1AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', challenge: 'short' }), /8 letters/);
  assert.equal(cleanText('x'.repeat(500)).length, 140);
});

test('readProofMessage refuses anything that is not exactly a proof made here', () => {
  const good = proofMessage({ address: '1AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', note: 'hi', challenge: 'Ab3dEf7h', date: WHEN }).split('\n');
  const bad = (lines, re) => assert.throws(() => readProofMessage(lines.join('\n')), re);
  bad(['Something else', ...good.slice(1)], /not a wallet proof/);
  bad(good.slice(0, -1), /not a wallet proof/);
  bad([good[0], good[1], good[1], ...good.slice(2)], /out of order or twice/);
  bad([good[0], good[2], good[1], ...good.slice(3)], /out of order/);
  bad([good[0], 'Hello: there', ...good.slice(1)], /does not belong/);
  bad([good[0], good[1], 'Note: a​b', ...good.slice(3)], /hidden characters/);
  bad([good[0], good[1], good[2], good[3], 'Signed: yesterday', good.at(-1)], /time in this proof is damaged/);
  bad([good[0], good[2], good[4], good.at(-1)], /missing its wallet/);
  bad([good[0], good[1], good[2], good[3], 'Signed: 2026-02-30T00:00:00Z', good.at(-1)], /time in this proof is damaged/);
  bad([good[0], good[1], good[2], good[3], 'Signed: 2026-12-06T24:00:00Z', good.at(-1)], /time in this proof is damaged/);
  bad([...good.slice(0, -1), 'x'.repeat(700), good.at(-1)], /too long/);
});

test('a real signature checks out for its wallet, with the challenge and the age', async () => {
  const { signer, message, signature } = await made();
  assert.equal(utils.decodeBase64url(signature).length, 65);
  assert.equal(await signerOf(message, signature), signer.getAddress());
  // The same as koilib's own signMessage (sha256 of the message): what Kondor signs.
  assert.equal(utils.encodeBase64url(await signer.signMessage(message)), signature);
  const r = await verifyProof({ message, signature }, { expectChallenge: 'Ab3dEf7h', expectAddress: signer.getAddress(), now: SOON });
  assert.equal(r.ok, true);
  assert.equal(r.fresh, true, 'your own challenge code: it was made for you, now');
  assert.deepEqual(r.findings.map((f) => f.level), ['good', 'good']);
  assert.match(r.findings[1].text, /has your challenge code/);
});

test('tampering is caught: another wallet, an edited message, a wrong or missing challenge, old or future proofs', async () => {
  const { message, signature } = await made();
  const mallory = newSigner();
  // A proof that names someone else's wallet but is signed by mallory.
  const claim = proofMessage({ address: newSigner().getAddress(), date: WHEN });
  let r = await verifyProof({ message: claim, signature: await signProof(mallory, claim) }, { now: SOON });
  assert.equal(r.ok, false);
  assert.match(r.findings[0].text, /Signed by another wallet/);
  // The note edited after signing.
  r = await verifyProof({ message: message.replace('Giveaway on Discord', 'Giveaway on Twitter'), signature }, { now: SOON });
  assert.equal(r.ok, false);
  // A damaged signature.
  r = await verifyProof({ message, signature: signature.slice(0, -4) }, { now: SOON });
  assert.match(r.findings[0].text, /damaged/);
  assert.equal((await verifyProof({ message, signature: 'not base64!!' }, { now: SOON })).ok, false);
  // Your challenge is not in it.
  r = await verifyProof({ message, signature }, { expectChallenge: 'Zz9yXw8v', now: SOON });
  assert.equal(r.ok, false);
  assert.match(r.findings.at(-1).text, /may be an old proof/);
  // You asked about another wallet.
  r = await verifyProof({ message, signature }, { expectAddress: mallory.getAddress(), now: SOON });
  assert.equal(r.ok, false);
  // No challenge asked: a warning, still ok but not fresh (it could be a copy); no challenge in it: a warning.
  r = await verifyProof({ message, signature }, { now: SOON });
  assert.equal(r.ok, true);
  assert.equal(r.fresh, false, 'never "made for you" without your code');
  assert.equal(r.findings.at(-1).level, 'warning');
  const plain = await made({ fields: { challenge: '' } });
  r = await verifyProof(plain, { now: SOON });
  assert.match(r.findings.at(-1).text, /no challenge code/);
  // Old and future.
  r = await verifyProof({ message, signature }, { now: new Date('2026-12-09T10:00:00Z') });
  assert.equal(r.ok, true);
  assert.match(r.findings.at(-1).text, /72 hours ago/);
  r = await verifyProof({ message, signature }, { now: new Date('2026-12-06T09:00:00Z') });
  assert.equal(r.ok, false);
  assert.match(r.findings.at(-1).text, /future/);
  // Not a proof at all.
  r = await verifyProof({ message: 'pay me', signature }, { now: SOON });
  assert.deepEqual([r.ok, r.findings[0].level], [false, 'danger']);
});

test('signProof asks the wallet to sign proof messages only, and checks what comes back', async () => {
  const asked = [];
  const wallet = { signMessage: async (m) => { asked.push(m); return 'AAAA'; } };
  await assert.rejects(signProof(wallet, 'transfer 100 KOIN'), /not a wallet proof/);
  assert.deepEqual(asked, [], 'never sent to the wallet');
  const { message } = await made();
  await assert.rejects(signProof(wallet, message), /did not return a signature/);
  const signer = newSigner();
  const asString = { signMessage: async (m) => utils.encodeBase64url(await signer.signMessage(m)) };
  assert.equal(await signerOf(message, await signProof(asString, message)), signer.getAddress(), 'a base64url answer works too');
});

test('proof and challenge links round-trip and refuse damage', async () => {
  const { message, signature } = await made();
  const link = proofLink({ message, signature });
  assert.ok(link.startsWith('https://koinos-tools.pages.dev/wallet-proof/?m='));
  assert.deepEqual(readProofLink(new URL(link).search), { message, signature });
  assert.throws(() => readProofLink(`${new URL(link).search}&sig=x`), /appears twice/);
  assert.throws(() => readProofLink(`?m=${encodeURIComponent(message)}`), /cut short/);
  assert.equal(readProofLink('?challenge=Ab3dEf7h'), null);
  const code = newChallenge();
  assert.match(code, /^[1-9A-HJ-NP-Za-km-z]{8}$/);
  assert.notEqual(code, newChallenge());
  const c = challengeLink({ challenge: code, wallet: '1AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', asker: ' Bob\u202e (OTC desk) ' });
  assert.deepEqual(readChallengeLink(new URL(c).search), { challenge: code, wallet: '1AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', asker: 'Bob (OTC desk)' });
  assert.throws(() => challengeLink({ challenge: code }), /Type your name first/);
  assert.throws(() => readChallengeLink(`${new URL(c).search}&for=Eve`), /appears twice/);
  assert.throws(() => readChallengeLink('?challenge=bad'), /damaged/);
  assert.throws(() => readChallengeLink('?challenge=Ab3dEf7h&wallet=x'), /not a Koinos address/);
  assert.throws(() => challengeLink({ challenge: 'nope' }), /not a challenge/);
});

test('AB-140: a proof says whom it was made for, so a relayed request is seen by both sides', async () => {
  // Bob asks; Mallory forwards Bob's link to the real owner. The owner sees "for Bob", and the proof says so.
  const asked = readChallengeLink(new URL(challengeLink({ challenge: 'Ab3dEf7h', asker: 'Bob (OTC desk)' })).search);
  const { message, signature } = await made({ fields: { asker: asked.asker } });
  assert.match(message, /^For: Bob \(OTC desk\)$/m);
  assert.equal(readProofMessage(message).asker, 'Bob (OTC desk)');
  let r = await verifyProof({ message, signature }, { expectChallenge: 'Ab3dEf7h', expectAsker: 'Bob (OTC desk)', now: SOON });
  assert.equal(r.fresh, true);
  assert.match(r.findings.find((f) => /challenge code/.test(f.text)).text, /made for "Bob \(OTC desk\)"/);
  // Made for someone else: Bob's page says so in red.
  r = await verifyProof({ message, signature }, { expectChallenge: 'Ab3dEf7h', expectAsker: 'Carol', now: SOON });
  assert.equal(r.ok, false);
  // A proof that holds the code but names nobody is never "made for you".
  const anon = await made({ fields: { asker: '' } });
  r = await verifyProof(anon, { expectChallenge: 'Ab3dEf7h', now: SOON });
  assert.equal(r.ok, true);
  assert.equal(r.fresh, false);
  assert.match(r.findings.at(-1).text, /does not say who it was made for/);
  // The name can't be edited after signing.
  r = await verifyProof({ message: message.replace('Bob (OTC desk)', 'Carol'), signature }, { now: SOON });
  assert.equal(r.ok, false);
});

test('a note cut at 140 characters right after a space still makes a proof that reads back', () => {
  const note = `${'x'.repeat(139)} tail`;
  const m = proofMessage({ address: '1AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', note, date: WHEN });
  assert.equal(readProofMessage(m).note, 'x'.repeat(139));
});
