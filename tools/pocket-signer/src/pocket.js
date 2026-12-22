// Pocket Signer (item 126): a person opens THEIR OWN Koinos key on THEIR OWN phone, signs, then disconnects.
// Carl approved a key box on Pocket Signer's own site only (2026-12-08). This file is the part that holds the key.
//
// Safety rules this file keeps:
//  - The key is only ever held inside a KeySession, in a private field. Nothing here writes it to storage,
//    sends it over the network, or logs it. disconnect() overwrites the key's bytes with zeros and drops it.
//    lockWith() hands out only an encrypted copy (src/lock.js: the fingerprint lock and password backups).
//  - A session can sign only three things: a send built here (the caller shows "Check before you sign" first and
//    must pass the same transaction it showed), a transaction a Koinos Tools page asked for (src/link.js checks
//    its id, its actions and that it is for this key, and the page shows it in the same box first), and a
//    "Koinos wallet proof" message (tools/wallet-proof).
//    It never signs a raw hash or a free-form message, so no page can get a signature for something else.
//  - Sends are built here with koilib's BUILT-IN token ABI (tools/pay-links buildPayOperation), and the
//    signed transaction is checked field by field against what was built before it is sent.
//  - Nothing is signed before the person presses Sign: not even a Mana dry run (see prepareSend).
//  - The person's address and key are never sent anywhere except the signed transaction to the node.

import { Serializer, Signer, Transaction, utils } from 'koilib';
import { buildPayOperation, verifyPayTransaction } from '../../pay-links/src/pay.js';
import { proofMessage, signProof } from '../../wallet-proof/src/proof.js';
import { checkRequestedTransaction } from './link.js';
import { blockReceipt } from '../../koilib-fixes/src/receipt.js';
import { refusedByChain } from '../../koilib-fixes/src/refused.js';
import { isMainnetChainId, sameChainId } from '../../kit/src/chain-id.js';
import { isAddressTypo, isKoinosAddress } from '../../kit/src/address.js';

export { isMainnetChainId };

/** An error whose words were written here (shown as they are). Anything else may carry a node's text. */
export class SaidHere extends Error {
  constructor(message) {
    super(message);
    this.name = 'SaidHere';
  }
}
const here = async (promise) => {
  try {
    return await promise;
  } catch (e) {
    throw e instanceof SaidHere ? e : new SaidHere(String(e?.message ?? e));
  }
};

export const MAINNET_CHAIN_ID = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';
export const KOIN_MAINNET = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
export const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
/** The most Mana one send may use: 10 KOIN worth, far more than a token send needs. */
export const MAX_RC = 1_000_000_000n;
/** What a person reads when a send went out and nobody can say yet whether it landed. */
export const UNCONFIRMED = 'It was sent, but we could not confirm it. It may still go through. Look at your wallet history before you send again, or you could pay twice.';
// After this long with no tap or key press, the page disconnects by itself.
export const IDLE_MS = 5 * 60_000;

const tokenSerializer = new Serializer(utils.tokenAbi.koilib_types ?? utils.tokenAbi.types);
const WIF = /^[5KL][1-9A-HJ-NP-Za-km-z]{50,51}$/;
const HEX = /^(?:0x)?[0-9a-fA-F]{64}$/;
// secp256k1 group order: a private key must be 1 .. N-1
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

/**
 * Finds the key in what the person pasted or opened: a WIF key (starts with 5, K or L), a 64-letter hex
 * key, or a backup file that holds one (the picture book's guest wallet backup, or Pocket Signer's own).
 * Returns { kind: 'wif' | 'hex', value }. Throws a plain message (never containing what was typed).
 */
export function findKey(text) {
  const raw = String(text ?? '');
  if (raw.length > 20_000) throw new SaidHere('That is too long to be a key or a backup file.');
  const trimmed = raw.trim();
  if (!trimmed) throw new SaidHere('Paste your private key, or open your backup file.');
  if (WIF.test(trimmed)) return { kind: 'wif', value: trimmed };
  if (HEX.test(trimmed)) return { kind: 'hex', value: trimmed.replace(/^0x/, '').toLowerCase() };
  // A backup file: exactly one WIF-shaped word in it.
  const found = [...new Set(trimmed.match(/(?<![1-9A-HJ-NP-Za-km-z])[5KL][1-9A-HJ-NP-Za-km-z]{50,51}(?![1-9A-HJ-NP-Za-km-z])/g) ?? [])];
  if (found.length === 1) return { kind: 'wif', value: found[0] };
  if (found.length > 1) throw new SaidHere('This file holds more than one key. Paste just the one you want to use.');
  const words = trimmed.split(/\s+/);
  if (words.length >= 12 && words.length <= 24 && words.every((w) => /^[a-z]+$/.test(w))) {
    throw new SaidHere('That looks like a list of secret words (a seed phrase). Pocket Signer takes a private key, not words. Never paste your secret words into a website.');
  }
  if (ADDRESS.test(trimmed)) throw new SaidHere('That is an address (safe to share), not a private key.');
  throw new SaidHere('That is not a Koinos private key. A key starts with 5, K or L and is about 52 letters long.');
}

function hexToBytes(hex) {
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i += 1) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

const DAMAGED = 'That key is damaged: a letter may be missing or wrong. Copy it again.';
const sha256 = async (bytes) => new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes));

/**
 * The 32 key bytes of a WIF key, checked: version byte 0x80, the 4-byte checksum (double SHA-256), and the
 * compressed flag when it has one. koilib 10.0.0's fromWif checks none of this, so a key with one letter
 * mistyped would open a DIFFERENT wallet without a word. Throws the plain "damaged" message.
 */
export async function wifToBytes(wif) {
  let raw;
  try {
    raw = utils.decodeBase58(wif);
  } catch {
    throw new SaidHere(DAMAGED);
  }
  if (!(raw.length === 37 || (raw.length === 38 && raw[33] === 0x01)) || raw[0] !== 0x80) throw new SaidHere(DAMAGED);
  const body = raw.slice(0, raw.length - 4);
  const check = await sha256(await sha256(body));
  for (let i = 0; i < 4; i += 1) if (check[i] !== raw[raw.length - 4 + i]) throw new SaidHere(DAMAGED);
  const key = raw.slice(1, 33);
  raw.fill(0);
  body.fill(0);
  return key;
}

function inRange(bytes) {
  const n = BigInt(`0x${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`);
  return n > 0n && n < N;
}

/** Opens a key from what the person pasted or opened. Returns a KeySession. */
export async function openKey(text) {
  const key = findKey(text);
  return openKeyBytes(key.kind === 'hex' ? hexToBytes(key.value) : await wifToBytes(key.value));
}

/**
 * Opens a key from its 32 bytes (a key unlocked by fingerprint or from a password-locked backup, src/lock.js).
 * When `address` is given, the key must be that wallet's, or nothing opens. The session keeps these bytes and
 * wipes them on disconnect.
 */
export function openKeyBytes(bytes, { address } = {}) {
  if (!(bytes instanceof Uint8Array) || bytes.length !== 32 || !inRange(bytes)) {
    if (bytes instanceof Uint8Array) bytes.fill(0);
    throw new SaidHere(DAMAGED);
  }
  // Made from bytes, so disconnect() can overwrite them (koilib keeps a WIF-made key as a string).
  const signer = new Signer({ privateKey: bytes });
  if (!ADDRESS.test(signer.getAddress())) throw new SaidHere(DAMAGED);
  if (address !== undefined && signer.getAddress() !== address) {
    bytes.fill(0);
    throw new SaidHere('The unlocked key is not the saved wallet\'s key. Nothing was opened.');
  }
  return new KeySession(signer);
}

/** Makes a brand new key in this browser (crypto.getRandomValues). Returns a KeySession. */
export function newKey(random = (a) => globalThis.crypto.getRandomValues(a)) {
  for (let i = 0; i < 8; i += 1) {
    const bytes = random(new Uint8Array(32));
    if (inRange(bytes)) return new KeySession(new Signer({ privateKey: bytes }));
  }
  throw new SaidHere('This browser could not make a random key. Try another browser.');
}

/**
 * One open key. Only signTransaction and signWalletProof can use it. disconnect() wipes it.
 * The key never leaves this object, except through backupText() when the person asks to see or save it.
 */
export class KeySession {
  #signer;
  #address;

  constructor(signer) {
    this.#signer = signer;
    this.#address = signer.getAddress();
  }

  get address() {
    if (!this.#signer) throw new SaidHere('Disconnected. Open your key again.');
    return this.#address;
  }

  get open() {
    return this.#signer !== null;
  }

  #live() {
    if (!this.#signer) throw new SaidHere('Disconnected. Open your key again. Nothing was signed.');
    return this.#signer;
  }

  /** A koilib-style signer for koilib's Transaction: getAddress + signTransaction only. */
  transactionSigner() {
    return {
      getAddress: () => this.address,
      signTransaction: async (tx) => this.#live().signTransaction(tx),
    };
  }

  /**
   * Signs a transaction a Koinos Tools page asked for, after the person checked it and pressed Sign. Checks it
   * again here (src/link.js: this key's own, on `chainIds`, id and actions match), so nothing else can be signed.
   */
  async signRequested(transaction, { chainIds }) {
    const tx = await checkRequestedTransaction(transaction, { address: this.address, chainIds });
    const signer = this.#live();
    return JSON.parse(JSON.stringify(await signer.signTransaction(tx)));
  }

  /** Signs a "Koinos wallet proof" message (tools/wallet-proof); refuses anything else. */
  async signWalletProof({ asker = '', note = '', challenge = '', date = new Date() } = {}) {
    let message;
    try {
      message = proofMessage({ address: this.address, asker, note, challenge, date });
    } catch (e) {
      throw new SaidHere(e.message);
    }
    const signature = await signProof({ signMessage: (m) => this.#live().signMessage(m) }, message);
    return { message, signature };
  }

  /**
   * Encrypts this key with `aesKey` (AES-GCM, a CryptoKey made by src/lock.js from the person's fingerprint or
   * password), bound to this address. The key's bytes never leave this object; only the locked copy does.
   */
  async lockWith(aesKey) {
    const signer = this.#live();
    if (!(signer.privateKey instanceof Uint8Array) || signer.privateKey.length !== 32) throw new SaidHere('This key cannot be locked. Open it again and retry.');
    // Only a non-extractable AES-GCM key: anything else would make this a way to export the key.
    if (aesKey?.type !== 'secret' || aesKey.extractable !== false || aesKey.algorithm?.name !== 'AES-GCM') throw new SaidHere('This key cannot be locked that way.');
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const additionalData = new TextEncoder().encode(this.address);
    const locked = new Uint8Array(await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, aesKey, signer.privateKey));
    return { iv, locked };
  }

  /** The backup file's text: shown or saved only when the person asks for it. */
  backupText(date = new Date()) {
    const wif = this.#live().getPrivateKey('wif', true);
    return [
      'Koinos key backup from Pocket Signer',
      `Saved: ${date.toISOString().slice(0, 10)}`,
      '',
      `Address (safe to share): ${this.address}`,
      `Private key, WIF (NEVER share this, anyone with it can take your coins): ${wif}`,
      '',
      'Open it again in Pocket Signer, or import the private key in Kondor or another Koinos wallet.',
      'Keep this file private: not in a folder that syncs to the cloud, and never in a chat or email.',
      '',
    ].join('\n');
  }

  /** Wipes the key: its bytes are overwritten with zeros, and the session can no longer sign. */
  disconnect() {
    const s = this.#signer;
    this.#signer = null;
    if (!s) return;
    try {
      if (s.privateKey instanceof Uint8Array) s.privateKey.fill(0);
      s.privateKey = null;
      s.publicKey = null;
    } catch {
      // a frozen signer: dropping our only reference is all that is left to do
    }
  }
}

/**
 * Calls onIdle once nothing happened for `ms`. poke() on every tap or key press; stop() when done.
 * Timers are passed in so tests can run it without waiting.
 */
export function idleTimer({ ms = IDLE_MS, onIdle, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let handle = null;
  let stopped = false;
  const arm = () => {
    if (stopped) return;
    if (handle !== null) clearTimer(handle);
    handle = setTimer(() => {
      handle = null;
      if (!stopped) onIdle();
    }, ms);
  };
  arm();
  return {
    poke: arm,
    stop() {
      stopped = true;
      if (handle !== null) clearTimer(handle);
      handle = null;
    },
  };
}

/** Which network a node is on, from its chain id. */
export function networkOf(chainId) {
  if (typeof chainId !== 'string' || !chainId) throw new SaidHere('The node did not say which network it is on. Nothing was sent.');
  return isMainnetChainId(chainId) ? 'mainnet' : 'test'; // bytes, not text: every spelling of mainnet's id (AB-009)
}

/**
 * Builds a send of `raw` units of `token` from the session's address to `to`, with an optional memo, and
 * returns { transaction, chainId, network, rcLimit, send } WITHOUT signing anything. The page shows
 * `transaction` in the "Check before you sign" box; only then does it call send(), which signs, checks the
 * signed transaction is exactly the one shown, and sends it.
 *
 * No dry run: a Mana dry run needs a signature, and a signature handed to a node before the person said
 * yes could be broadcast by that node. So the Mana limit is the account's Mana now, capped at MAX_RC; a
 * transaction only ever uses what it needs, the limit is just the most it may use.
 */
export async function prepareSend({ provider, session, token, to, raw, memo = '', expectChainId }) {
  if (!provider || !session) throw new TypeError('provider and session are required');
  if (!ADDRESS.test(String(token ?? ''))) throw new SaidHere('Pick a token. Nothing was sent.');
  if (isAddressTypo(to)) throw new SaidHere('That address has a typo (its checksum does not match). Copy it again. Nothing was sent.');
  if (!isKoinosAddress(to)) throw new SaidHere('That is not a Koinos address. Check it and try again. Nothing was sent.');
  // Coins sent to a token's own contract are stuck there forever (src/send-check.js says the same on the page).
  if (to === token) throw new SaidHere('That is the token\'s own address. Coins sent to a token\'s contract are stuck there forever. Nothing was sent.');
  if (typeof memo !== 'string' || memo.length > 140) throw new SaidHere('The note can be at most 140 letters. Nothing was sent.');
  const from = session.address;
  const chainId = await provider.getChainId();
  const network = networkOf(chainId);
  // The page picked the token (and KOIN's address) for one network: a node that now says another one is refused.
  if (expectChainId !== undefined && !sameChainId(chainId, expectChainId)) throw new SaidHere('The node changed which network it is on. Nothing was signed or sent. Try again in a minute.');
  const target = { token, from, to, raw: BigInt(raw), memo };
  const operation = await here(buildPayOperation(target));
  const expect = { chainId, network, operation: JSON.parse(JSON.stringify(operation)) };
  const signer = session.transactionSigner();
  let approved = false;
  let shownHeader = null;
  let shownId = null;
  const checkedSigner = {
    getAddress: signer.getAddress,
    async signTransaction(tx) {
      if (!approved) throw new SaidHere('Nothing is signed before you press Sign. Nothing was sent.');
      // Never sign anything but the send that was built and shown: same operation, same header, and an id
      // that really is the hash of that header (koilib signs the id as given, it does not recompute it).
      await here(verifyPayTransaction(tx, target, { ...expect, header: shownHeader }));
      if (tx.id !== shownId || Transaction.computeTransactionId(tx.header) !== shownId) throw new SaidHere('The transaction changed after it was shown. Nothing was signed.');
      return signer.signTransaction(tx);
    },
  };
  // Mana: what the account has, but never more than MAX_RC. A send costs far less, and a limit of all of it
  // would hold the whole account's Mana while the send waits for a block (a second send would be refused).
  // The node's own error passes through as is, so the page labels it "The node said"; only an answer that is
  // not a whole number gets our words.
  const manaAnswer = await provider.getAccountRc(from);
  if (!/^-?\d{1,30}$/.test(String(manaAnswer ?? '0'))) throw new SaidHere('The node gave a Mana number that makes no sense. Nothing was sent. Try again in a minute.');
  const mana = BigInt(manaAnswer ?? 0);
  const rcLimit = mana < MAX_RC ? mana : MAX_RC;
  if (rcLimit <= 0n) throw new SaidHere('This account has no Mana right now, so it cannot send. Mana comes back over time, or add a little KOIN. Nothing was sent.');
  const transaction = new Transaction({ signer: checkedSigner, provider, options: { chainId, payer: from, rcLimit: String(rcLimit) } });
  await transaction.pushOperation(operation);
  await transaction.prepare();
  if (String(transaction.transaction.header.rc_limit) !== String(rcLimit)) throw new SaidHere('The Mana limit changed while the send was built. Nothing was sent.');
  await here(verifyPayTransaction(transaction.transaction, target, expect));
  if (BigInt(transaction.transaction.header.rc_limit ?? 0) <= 0n) throw new SaidHere('This account has no Mana right now, so it cannot send. Mana comes back over time, or add a little KOIN. Nothing was sent.');
  // What the box shows: the transaction exactly as it will be signed (with its id), no signature yet.
  const shown = JSON.parse(JSON.stringify({ ...transaction.transaction, signatures: [] }));
  const header = { ...transaction.transaction.header };
  const id = transaction.transaction.id;
  if (Transaction.computeTransactionId(header) !== id) throw new SaidHere('The transaction id does not match its contents. Nothing was sent.');
  shownHeader = header;
  shownId = id;
  // What the box must show besides the explainer's words: the note travels with the coins, public forever.
  const args = await tokenSerializer.deserialize(transaction.transaction.operations[0].call_contract.args, 'token.transfer_args');
  let sent = false;
  return {
    transaction: shown,
    chainId,
    network,
    rcLimit: BigInt(header.rc_limit),
    note: String(args.memo ?? ''),
    /**
     * Signs and sends. Call only after the person pressed Sign in the box that showed `transaction`. Once the signed
     * transaction is handed to the node, an error carries `wentOut` (it was sent: it failed, or, with `unconfirmed`,
     * it may still land) or `refused` (the chain itself said it did not take it). An error with neither mark was
     * thrown before anything left this page.
     */
    async send({ waitMs = 90_000 } = {}) {
      if (sent) throw new SaidHere('This send already went out. Start a new one.');
      sent = true;
      approved = true;
      try {
        const signed = await transaction.sign();
        if (signed && signed !== transaction.transaction) transaction.transaction = signed;
      } finally {
        approved = false;
      }
      await here(verifyPayTransaction(transaction.transaction, target, { ...expect, header }));
      if (transaction.transaction.id !== id) throw new SaidHere('The transaction changed after it was shown. Nothing was sent.');
      // A send that went out is marked, so the page never says "Nothing was sent" after it.
      const wentOut = (text, more) => Object.assign(new SaidHere(text), { wentOut: true, transactionId: id, ...more });
      const unconfirmed = (cause) => wentOut(UNCONFIRMED, { unconfirmed: true, cause });
      let receipt;
      try {
        receipt = await transaction.send({ broadcast: true });
      } catch (e) {
        if (!refusedByChain(e)) throw unconfirmed(e); // the answer got lost: it may well be on its way
        throw Object.assign(new Error(String(e?.message ?? e), { cause: e }), { refused: true });
      }
      if (receipt?.reverted) throw wentOut(`The node says the token refused it, and the Mana it used is still spent. Check your balance or history before sending again. The node said: ${(receipt.logs ?? []).join('; ').replace(/[^\x20-\x7e]/g, ' ').slice(0, 120)}`);
      let done;
      try {
        done = await transaction.wait('byBlock', waitMs);
      } catch (e) {
        throw unconfirmed(e); // the node took it, but no block was seen with it in time
      }
      // The node's first check above is not the block's: a block can still revert it (out of Mana, a balance that
      // moved). Read the block's own receipt; only a receipt that says "reverted" is a failure. A node that cannot
      // show it leaves blockChecked false, and the page says to look at the history instead of "Sent".
      let block = null;
      try { block = await blockReceipt(provider, id, done.blockNumber); } catch { /* no block store on this node */ }
      if (block?.reverted) throw wentOut(`The node says the block refused it, and the Mana it used is still spent. Check your balance or history before sending again. The node said: ${block.logs.join('; ').replace(/[^\x20-\x7e]/g, ' ').slice(0, 120) || 'no reason given'}`);
      return { transactionId: id, blockNumber: done.blockNumber, rcUsed: BigInt((block?.found ? block.rcUsed : receipt?.rc_used) ?? 0), blockChecked: Boolean(block?.found) };
    },
  };
}

/** Raw units from a typed amount ("12.5") and the token's decimals. Throws a plain message. */
export function toRaw(text, decimals) {
  const s = String(text ?? '').trim();
  // A comma is refused, never guessed: "1,5" means 1.5 in many countries and 15 in others.
  if (s.includes(',')) throw new SaidHere('Use a dot for decimals and no commas, like 1.5 or 1000');
  if (!/^\d+(\.\d+)?$/.test(s)) throw new SaidHere('Type an amount, like 12.5');
  const [whole, frac = ''] = s.split('.');
  if (frac.length > decimals) throw new SaidHere(`This token has only ${decimals} decimal places.`);
  const raw = BigInt(whole) * 10n ** BigInt(decimals) + BigInt((frac + '0'.repeat(decimals)).slice(0, decimals) || '0');
  if (raw <= 0n) throw new SaidHere('The amount must be more than 0.');
  if (raw > 2n ** 64n - 1n) throw new SaidHere('That amount is too large.');
  return raw;
}

export { utils };
