// Koinos Tools gift links: make a gift, find it from its link, claim it to your own wallet, or take it back.
// Works in the browser and in Node.js. Transactions are signed in the person's own wallet (Kondor).
//
// The gift key: when someone makes a gift, this file makes a NEW one-time key (crypto.getRandomValues) for that
// gift only. It holds no money and opens no wallet: it can only sign "send gift N to wallet W" for this one
// gift. The key goes into the gift link (after the #, so it is never sent to any server), and only its address
// goes on the chain. Whoever has the link can claim the gift, so the link is the gift: share it like cash.
//
// Free claims (Carl, 2026-12-06: receiving a gift must not need KOIN; the sender pays): the giver can add a little
// KOIN (MIN_MANA_KOIN) to the gift. Then claimGiftFree sends the claim with the gift contract as payer and the gift
// key as payee, signed by the gift key only: the friend needs no KOIN and no wallet app, just an address. The gift
// key is a throwaway key made for this one gift, so it signing the claim puts nothing of the friend's at risk.
//
// Safety steps for everything sent (the escrow's pattern, reused from tools/escrow/src/escrow.js):
//   - the network is the one picked (mainnet refused on a test pick and the other way round);
//   - the gift contract runs a build this repo published, and its code can change only by the open upgrade rule
//     (an announced build of ours, 2 days later; tools/kit/src/upgrade.js), never one we did not publish;
//   - a free dry run sizes the Mana; what the wallet signed is compared with what was built, then sent.

import { Contract, Signer, Transaction, utils } from 'koilib';
import { getMana } from '../../koilib-fixes/src/index.js';
import { readContractState } from '../../wallet-scanner/src/scanner.js';
import { assertNoAllowances, checkSetupAccount } from '../../allowances/src/sealed.js';
import {
  ADDRESS, MAINNET_CHAIN_ID, TOKEN_APPROVE_ABI, UNVERIFIED_RISK, chainNow, checkNetwork, formatAmount, parseAmount, readTokenMeta,
  sendAndWait, sha256Hex, timeLeft, unverifiedTokens,
} from '../../escrow/src/escrow.js';
import { signAndSend } from '../../kit/src/landed.js';
import { ENTRY, GIFTS_ABI } from './abi.js';
import { uploadCost } from '../../airdrop-claims/src/deploy.js';
import { rpc as readLimits } from '../../token-launch/src/settings.js';
import { isMainnetChainId } from '../../kit/src/chain-id.js';
import { checkSetupProof } from '../../token-lock/src/lock.js';
import { checkUpgraderChoice, describeUpgrade, readUpgrade } from '../../kit/src/upgrade.js';

export const TEMPLATE = 'koinos-tools-gifts/2';
// SHA-256 of every gift contract build this repo published -> template name. The newest must equal
// contract/wasm.sha256 (a test checks it), so the page never offers code that is not the published build.
export const TEMPLATE_CODE = Object.freeze({
  // /2 (Carl, 2026-12-16): the shared upgrade rule (tools/kit/src/upgrade.js): an upgrade wallet set at set up may
  // upload new code only after a 2-day notice on chain; no upgrade wallet = sealed for good. Includes every fix of
  // /1 (AB-125 set-up proof, AB-017 KOIN check). /1 (4deee577…) was never deployed, so it is dropped.
  'd6f5642a4f22803b8ba577166e4313ab57e4c87a974c2631cb8984b51204860f': TEMPLATE,
});
export const TEMPLATE_SHA256 = Object.keys(TEMPLATE_CODE).at(-1);

export const NETWORKS = Object.freeze({
  mainnet: Object.freeze({ label: 'Koinos mainnet', rpc: 'https://api.koinos.io', network: 'mainnet' }),
  local: Object.freeze({ label: 'Local test chain (this computer)', rpc: 'http://127.0.0.1:8280', network: 'test' }),
});
// The shared gift contract on each network, once someone has deployed it. Mainnet: Carl deploys it himself
// (no mainnet actions from this repo); until then the page says so and offers the local test chain.
export const DEPLOYMENTS = Object.freeze({ mainnet: null });
export const MAINNET_KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
// The same numbers as the contract (MIN_RC, MAX_RC, MIN_MANA_KOIN in contract/assembly/Gifts.ts; a test checks).
// MIN_MANA_KOIN: the KOIN (base units) a giver adds so the gift pays its own claim: 0.2 KOIN.
export const MIN_RC = 10_000_000n;
export const MAX_RC = 50_000_000n;
export const MIN_MANA_KOIN = 20_000_000n;

export const SITE_URL = 'https://koinos-tools.pages.dev/gift-links/';
export const STATE = Object.freeze({ 1: 'open', 2: 'claimed', 3: 'returned' });
export const MAX_DAYS = 366;
export const MAX_NOTE = 100;
export const DOMAIN = 'koinos-tools-gift/1 claim';
export const CREATE_DOMAIN = 'koinos-tools-gift/1 create';
const DAY_MS = 24 * 3600 * 1000;
const B58 = /^[1-9A-HJ-NP-Za-km-z]+$/;
// secp256k1 group order: a key must be 1 .. n-1.
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

export { formatAmount, parseAmount, timeLeft, unverifiedTokens, MAINNET_CHAIN_ID, ENTRY, GIFTS_ABI, UNVERIFIED_RISK };

/** True for a Koinos address with a matching checksum (a typo almost never passes). */
export function validAddress(address) {
  try {
    return ADDRESS.test(String(address)) && utils.isChecksumAddress(String(address));
  } catch {
    return false;
  }
}

/**
 * Can this gift be claimed for free right now? Its key must not have sent a transaction yet (one paid try per gift)
 * and the gift contract must have the Mana. Returns { ok, reason }.
 */
export async function freeClaimReady({ provider, contract, gift }) {
  const rcLimit = freeClaimRcLimit(gift?.manaKoin);
  if (rcLimit === 0n) return { ok: false, reason: 'The giver added no KOIN for the claim\'s Mana.' };
  if (BigInt(await provider.getNonce(gift.claimKey)) !== 0n) return { ok: false, reason: 'This gift\'s free claim was already tried and did not go through.' };
  const { available } = await getMana(provider, contract);
  if (available < rcLimit) return { ok: false, reason: 'The gift contract is low on Mana right now (it refills over a few hours).' };
  return { ok: true, reason: '' };
}

/** The Mana limit a free claim of this gift sets: as much as the contract allows (it pays only what is used). */
export function freeClaimRcLimit(manaKoin) {
  const m = BigInt(manaKoin ?? 0);
  if (m < MIN_MANA_KOIN) return 0n;
  return m < MAX_RC ? m : MAX_RC;
}

// ---------- the gift key ----------

const toHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

/** A new one-time gift key: { key (32 bytes), address }. */
export function newGiftKey(random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n))) {
  for (let i = 0; i < 8; i += 1) {
    const key = random(32);
    const k = BigInt(`0x${toHex(key)}`);
    if (k > 0n && k < N) return { key, address: new Signer({ privateKey: toHex(key) }).getAddress() };
  }
  throw new Error('Could not make a gift key. Reload the page and try again.');
}

/** The address of a gift key (32 bytes). */
export function giftKeyAddress(key) {
  return new Signer({ privateKey: toHex(key) }).getAddress();
}

function u64Bytes(value) {
  const out = new Uint8Array(8);
  let v = BigInt(value);
  for (let i = 7; i >= 0; i -= 1) { out[i] = Number(v & 0xffn); v >>= 8n; }
  return out;
}

async function sha256Of(parts) {
  const msg = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { msg.set(p, at); at += p.length; }
  return new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', msg));
}

/** The 32-byte hash the gift key signs to send gift `id` to wallet `to` (the contract checks the same). */
export async function claimDigest({ chainId, contract, id, to }) {
  return sha256Of([new TextEncoder().encode(DOMAIN), utils.decodeBase64url(chainId), utils.decodeBase58(contract), u64Bytes(id), utils.decodeBase58(to)]);
}

/** The 32-byte hash the gift key signs to have this gift put on it (the contract checks the same). */
export async function createDigest({ chainId, contract, giver, token, amount, expires }) {
  return sha256Of([new TextEncoder().encode(CREATE_DOMAIN), utils.decodeBase64url(chainId), utils.decodeBase58(contract),
    utils.decodeBase58(giver), utils.decodeBase58(token), u64Bytes(amount), u64Bytes(expires)]);
}

/** The gift key's signature (base64url) that puts this gift on it. */
export async function signCreate(key, what) {
  return utils.encodeBase64url(await new Signer({ privateKey: toHex(key) }).signHash(await createDigest(what)));
}

/** The gift key's signature (base64url) of the claim of gift `id` to `to`. */
export async function signClaim(key, { chainId, contract, id, to }) {
  return utils.encodeBase64url(await new Signer({ privateKey: toHex(key) }).signHash(await claimDigest({ chainId, contract, id, to })));
}

// ---------- the link ----------

/**
 * The gift link: base#gift=<contract>.<key in base58>[&network=local]. Everything is after the #, so the
 * browser never sends it to a server.
 */
export function giftLink({ contract, key, network = 'mainnet', base = SITE_URL }) {
  if (!ADDRESS.test(String(contract))) throw new Error('not a gift contract address');
  if (!(key instanceof Uint8Array) || key.length !== 32) throw new Error('not a gift key');
  const url = new URL(base);
  url.search = '';
  url.hash = `gift=${contract}.${utils.encodeBase58(key)}${network === 'local' ? '&network=local' : ''}`;
  return url.href;
}

/** Reads a link's #fragment (with or without the #). Returns { contract, key, address, network } or null. */
export function readGiftLink(hash) {
  const params = new URLSearchParams(String(hash ?? '').replace(/^#/, ''));
  const gift = params.get('gift');
  if (!gift) return null;
  if (params.getAll('gift').length > 1) throw new Error('This gift link is damaged (it has two gifts in it).');
  const [contract, k, extra] = gift.split('.');
  if (extra !== undefined || k === undefined || !ADDRESS.test(String(contract)) || !B58.test(String(k)) || k.length > 50) throw new Error('This gift link is damaged. Ask the person who sent it for the whole link.');
  let key;
  try {
    key = utils.decodeBase58(k);
  } catch {
    throw new Error('This gift link is damaged. Ask the person who sent it for the whole link.');
  }
  const n = key.length === 32 ? BigInt(`0x${toHex(key)}`) : 0n;
  if (n <= 0n || n >= N) throw new Error('This gift link is damaged. Ask the person who sent it for the whole link.');
  const network = params.get('network') === 'local' ? 'local' : 'mainnet';
  return { contract, key, address: giftKeyAddress(key), network };
}

// ---------- reading ----------

const giftsContract = (address, provider, signer) => new Contract({ id: address, abi: GIFTS_ABI, provider, signer });

/**
 * Checks an address is a Koinos Tools gift contract whose code can change only by the open upgrade rule, and reads
 * its info and upgrade state (upgrade: tools/kit/src/upgrade.js; upgradeText: it in plain words).
 */
export async function readGiftContract({ nodeUrl, provider, address }) {
  if (!ADDRESS.test(String(address))) return { ok: false, reason: 'That is not a Koinos address.' };
  const state = await readContractState(nodeUrl, address);
  if (!state.exists) return { ok: false, reason: 'No gift contract at this address on this network.' };
  const template = TEMPLATE_CODE[state.codeSha256];
  if (!template) return { ok: false, codeSha256: state.codeSha256, reason: 'This contract is not a gift contract published by Koinos Tools.' };
  if (!state.flags?.upload || !state.flags?.call || !state.flags?.transaction) {
    return { ok: false, codeSha256: state.codeSha256, template, reason: 'This gift contract was not set up the safe way: its key could still act for it. Don\'t use it.' };
  }
  const { result } = await giftsContract(address, provider).functions.get_info({});
  const info = {
    template: result?.template ?? '', giftCount: BigInt(result?.gift_count ?? 0), maxDays: Number(result?.max_days ?? 0),
    koin: result?.koin ?? '', minRc: BigInt(result?.min_rc ?? 0), maxRc: BigInt(result?.max_rc ?? 0), minManaKoin: BigInt(result?.min_mana_koin ?? 0),
  };
  if (!ADDRESS.test(info.koin)) return { ok: false, codeSha256: state.codeSha256, template, info, reason: 'This gift contract was never set up (its KOIN address is missing). Don\'t use it.' };
  const chainId = await provider.getChainId().catch(() => '');
  if (!chainId) return { ok: false, codeSha256: state.codeSha256, template, info, reason: 'The node did not say which chain it is on. Try again.' };
  if (isMainnetChainId(chainId) && info.koin !== MAINNET_KOIN) return { ok: false, codeSha256: state.codeSha256, template, info, reason: 'This gift contract was set up with the wrong KOIN address. Don\'t use it.' };
  // AB-125: its set-up transaction uploaded this code and called initialize, which refuses an address that held
  // data, so a copy can't start with gifts or keys planted by other code
  const proof = await checkSetupProof(provider, address, { setupTransaction: result?.setup_transaction ?? '', setupHeight: Number(result?.setup_height ?? 0) }, { initializeEntry: ENTRY.initialize, codes: TEMPLATE_CODE });
  if (!proof.ok) return { ok: false, codeSha256: state.codeSha256, template, info, reason: `This gift contract can't prove it started empty: ${proof.reason} Don't use it.` };
  const upgrade = await readUpgrade({ provider, contract: address, abi: GIFTS_ABI });
  const said = describeUpgrade(upgrade, { now: await chainNow(provider).catch(() => Date.now()), codes: TEMPLATE_CODE, mainnet: isMainnetChainId(chainId) });
  // exitOk: only an announced build Koinos Tools did not publish is wrong: claims and take backs still go through,
  // so people can get their gifts out during the 2-day notice; making a gift stays refused (audit 2026-12-19)
  if (said.level === 'danger') return { ok: false, exitOk: said.exit === true, codeSha256: state.codeSha256, template, info, upgrade, reason: said.text, upgradeText: said.text, upgradeLevel: said.level };
  return { ok: true, codeSha256: state.codeSha256, template, info, upgrade, upgradeText: said.text, upgradeLevel: said.level };
}

export function normalizeGift(g = {}) {
  return {
    id: BigInt(g.id ?? 0),
    giver: g.giver ?? '',
    token: g.token ?? '',
    amount: BigInt(g.amount ?? 0),
    claimKey: g.claim_key ?? '',
    expires: Number(g.expires ?? 0),
    note: g.note ?? '',
    state: STATE[g.state ?? 0] ?? 'unknown',
    createdAt: Number(g.created_at ?? 0),
    closedAt: Number(g.closed_at ?? 0),
    claimedBy: g.claimed_by ?? '',
    manaKoin: BigInt(g.mana_koin ?? 0),
    manaUsed: Boolean(g.mana_used),
  };
}

export async function readGift({ provider, contract, id }) {
  const { result } = await giftsContract(contract, provider).functions.get_gift({ id: String(id) });
  return normalizeGift(result);
}

/** Gifts an account gave or claimed, newest first (up to 50). */
export async function listAccountGifts({ provider, contract, account, limit = 50 }) {
  const { result } = await giftsContract(contract, provider).functions.get_account_gifts({ account, start: '0', limit, descending: true });
  return (result?.gifts ?? []).map(normalizeGift);
}

/**
 * Gifts a wallet gave, newest first: pages through its whole list (gifts others claimed TO this wallet sit in the
 * same list, so junk can't push the wallet's own gifts out of view: AB-015's sibling). Stops at `want` gifts or
 * after `maxReads` reads; `more` says older entries were not read, and then `next` is where to go on from (pass it
 * back as `start`): however many junk entries sit on top, the page can always read on to the wallet's own gifts
 * (audit AB-139).
 */
export async function listGiverGifts({ provider, contract, giver, want = 20, maxReads = 20, start = '0' }) {
  const fns = giftsContract(contract, provider).functions;
  const out = [];
  let from = /^\d{1,20}$/.test(String(start)) ? String(start) : '0';
  for (let read = 0; read < maxReads; read += 1) {
    const { result } = await fns.get_account_gifts({ account: giver, start: from, limit: 50, descending: true });
    const page = (result?.gifts ?? []).map(normalizeGift);
    for (const g of page) {
      if (g.giver !== giver) continue;
      out.push(g);
      // full: go on later from just below the last gift shown (start itself is included)
      if (out.length >= want) return BigInt(g.id) > 1n ? { gifts: out, more: true, next: String(BigInt(g.id) - 1n) } : { gifts: out, more: false, next: null };
    }
    if (page.length < 50) return { gifts: out, more: false, next: null };
    const last = BigInt(page[page.length - 1].id);
    if (last <= 1n) return { gifts: out, more: false, next: null };
    from = String(last - 1n);
  }
  return { gifts: out, more: true, next: from };
}

/**
 * The gift a link's key opens, or null: one get_gift_by_key read of the key's own record, so gifts others send
 * to the key's address can never hide it (audit AB-015).
 */
export async function findGiftByKey({ provider, contract, address }) {
  const { result } = await giftsContract(contract, provider).functions.get_gift_by_key({ key: address });
  if (!result || !result.id || String(result.id) === '0') return null;
  const g = normalizeGift(result);
  return g.claimKey === address ? g : null;
}

// ---------- plain words ----------

const plain = (s) => String(s ?? '').replace(/[^\x20-\x7e]/g, '?');
const amountText = (g, meta) => (meta ? `${formatAmount(g.amount, meta.decimals)} ${plain(meta.symbol).slice(0, 12) || '?'}` : `${g.amount} base units of ${g.token}`);

/** A gift in plain words. now: chain time (ms); viewer: the connected wallet, if any. */
export function describeGift(g, meta, now = Date.now(), viewer = '') {
  const what = amountText(g, meta);
  const lines = [`Gift ${g.id}: ${what} from ${g.giver}.`];
  if (g.note) lines.push(`Note: "${plain(g.note)}"`);
  const expired = now >= g.expires;
  let status;
  if (g.state === 'claimed') status = `Claimed: ${what} went to ${g.claimedBy}.`;
  else if (g.state === 'returned') status = `Taken back: ${what} went back to the giver.`;
  else if (expired) status = 'Expired: it can no longer be claimed. Anyone can send it back to the giver.';
  else status = `Waiting to be claimed for ${timeLeft(g.expires - now)} more.`;
  const open = g.state === 'open';
  return {
    what,
    status,
    lines,
    canClaim: open && !expired,
    // the friend can claim without KOIN: the giver added KOIN for the claim's Mana
    free: open && !expired && g.manaKoin >= MIN_MANA_KOIN,
    canTakeBack: open && (expired || !viewer || viewer === g.giver),
  };
}

/**
 * The giver's form -> { args, problems }. form: { giver, token, amount, days, note, payMana }; claimKey: the gift
 * key's address. payMana (default on): add MIN_MANA_KOIN KOIN so the friend claims without any KOIN.
 */
export function readCreateForm(form, meta, claimKey, now = Date.now()) {
  const problems = [];
  const giver = String(form.giver ?? '').trim();
  const token = String(form.token ?? '').trim();
  const note = String(form.note ?? '').trim();
  if (!ADDRESS.test(giver)) problems.push('Your wallet: connect Kondor first.');
  if (!ADDRESS.test(token)) problems.push('Token: pick a token.');
  else if (!meta) problems.push('Token: it could not be read on this network.');
  let amount = 0n;
  if (meta) {
    try { amount = parseAmount(form.amount, meta.decimals); } catch (e) { problems.push(`Amount: ${e.message}.`); }
  }
  const days = Number(String(form.days ?? '').trim());
  if (!(Number.isInteger(days) && days >= 1 && days <= 365)) problems.push('Open for: a whole number of days, 1 to 365.');
  if (note.length > MAX_NOTE || /[^\x20-\x7e]/.test(note)) problems.push('Note: at most 100 plain characters (no emoji or accents).');
  if (!ADDRESS.test(String(claimKey ?? ''))) problems.push('The gift key is missing: reload the page.');
  const expires = BigInt(now) + BigInt(Number.isInteger(days) ? days : 0) * BigInt(DAY_MS);
  // key_proof is added by createGift, signed with the gift key just before sending
  const manaKoin = form.payMana === false ? 0n : MIN_MANA_KOIN;
  return { args: { giver, token, amount: amount.toString(), claim_key: String(claimKey ?? ''), expires: expires.toString(), note, key_proof: '', mana_koin: manaKoin.toString() }, problems };
}

// ---------- building ----------

const clone = (x) => JSON.parse(JSON.stringify(x));

async function approveOperation(token, owner, spender, value) {
  const { operation } = await new Contract({ id: token, abi: TOKEN_APPROVE_ABI }).functions.approve({ owner, spender, value: String(value) }, { onlyOperation: true });
  return operation;
}

/**
 * [approve?, approve KOIN?, create]. Pure: nothing is signed or sent. koin / koinMeta: the KOIN contract, needed
 * when the gift carries KOIN for its claim's Mana (args.mana_koin > 0).
 */
export async function buildCreateOperations(contract, args, meta, { koin = '', koinMeta = null } = {}) {
  const ops = [];
  const mana = BigInt(args.mana_koin ?? 0);
  const sameToken = mana > 0n && args.token === koin;
  if (meta?.approve) ops.push(await approveOperation(args.token, args.giver, contract, BigInt(args.amount) + (sameToken ? mana : 0n)));
  if (mana > 0n && !sameToken && koinMeta?.approve) ops.push(await approveOperation(koin, args.giver, contract, mana));
  ops.push((await giftsContract(contract).functions.create(args, { onlyOperation: true })).operation);
  return clone(ops);
}

export async function buildClaimOperations(contract, { id, to, signature }) {
  return clone([(await giftsContract(contract).functions.claim({ id: String(id), to, signature }, { onlyOperation: true })).operation]);
}

export async function buildTakeBackOperations(contract, id) {
  return clone([(await giftsContract(contract).functions.take_back({ id: String(id) }, { onlyOperation: true })).operation]);
}

/**
 * The deploy: one upload, with every "authorizes" switch on, so the contract decides and refuses its key, then
 * initialize (the KOIN contract and the upgrade wallet; '' = sealed for good), in the same transaction.
 */
export async function buildDeployOperations(contract, bytecode, koin, upgrader = '') {
  if (!ADDRESS.test(String(koin))) throw new Error('The KOIN contract address is missing.');
  const init = (await giftsContract(contract).functions.initialize(upgrader ? { koin, upgrader } : { koin }, { onlyOperation: true })).operation;
  return [{
    upload_contract: {
      contract_id: contract,
      bytecode: utils.encodeBase64url(bytecode),
      abi: JSON.stringify(GIFTS_ABI),
      authorizes_call_contract: true,
      authorizes_transaction_application: true,
      authorizes_upload_contract: true,
    },
  }, clone(init)];
}

// ---------- sending ----------

// exit: the action only takes a gift out (claim, take back), so it may go on while unknown code is announced
async function checkedContract({ nodeUrl, provider, contract, exit = false }) {
  const c = await readGiftContract({ nodeUrl, provider, address: contract });
  if (!c.ok && !(exit && c.exitOk)) throw new Error(`${c.reason} Nothing was sent.`);
}

/**
 * Makes a gift. form: { token, amount, days, note }; key: the gift key (newGiftKey().key), made BEFORE sending so
 * the page can show the link first. expect: the args the person reviewed (refused if anything differs).
 * Returns { transactionId, blockNumber, rcUsed, gift }.
 */
export async function createGift({ provider, nodeUrl, signer, contract, network, form, key, expect = null, verified = [], allowUnverified = false, waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !signer || !nodeUrl) throw new TypeError('provider, nodeUrl and signer are required');
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  await checkedContract({ nodeUrl, provider, contract });
  const me = signer.getAddress();
  const claimKey = giftKeyAddress(key);
  const token = String(form.token ?? '').trim();
  const meta = ADDRESS.test(token) ? await readTokenMeta(nodeUrl, provider, token).catch(() => undefined) : undefined;
  const { args, problems } = readCreateForm({ ...form, giver: me }, meta, claimKey, await chainNow(provider));
  if (problems.length) throw new Error(problems.join(' '));
  if (expect) {
    for (const k of ['giver', 'token', 'amount', 'claim_key', 'note', 'mana_koin']) {
      if (String(expect[k] ?? '') !== String(args[k])) throw new Error(`What would be sent differs from what you reviewed (${k}). Press Review again. Nothing was sent.`);
    }
  }
  const risky = unverifiedTokens([args.token], network, verified);
  if (risky.length && !allowUnverified) throw new Error(`${UNVERIFIED_RISK} Not verified: ${risky.join(', ')}. Nothing was sent.`);
  // an unverified token's gift can only be claimed the free way (see claimGift), so it needs the Mana deposit
  if (risky.length && BigInt(args.mana_koin) <= 0n) throw new Error('A gift in a token that is not on the verified list must be free to claim (keep "The gift pays the Mana" ticked): your friend\'s wallet must never sign that token\'s code. Nothing was sent.');
  const existing = await findGiftByKey({ provider, contract, address: claimKey });
  if (existing) throw new Error('This gift link was already used for a gift. Make a new link. Nothing was sent.');
  args.key_proof = await signCreate(key, { chainId, contract, giver: args.giver, token: args.token, amount: args.amount, expires: args.expires });
  const { info } = await readGiftContract({ nodeUrl, provider, address: contract });
  const mana = BigInt(args.mana_koin);
  const koinMeta = mana > 0n ? await readTokenMeta(nodeUrl, provider, info.koin) : null;
  await assertNoAllowances(provider, contract, mana > 0n ? [...new Set([args.token, info.koin])] : [args.token], { network });
  const operations = await buildCreateOperations(contract, args, meta, { koin: info.koin, koinMeta });
  const sent = await signAndSend({ provider, signer, chainId, network, payer: me, operations, waitMs, onStep });
  onStep('confirm');
  const gift = await findGiftByKey({ provider, contract, address: claimKey });
  return { ...sent, gift };
}

/**
 * Claims the gift a link opens, to `to` (normally the connected wallet, which also signs and pays the Mana).
 * The claim is signed with the gift key here, for exactly this chain, contract, gift and wallet.
 */
export async function claimGift({ provider, nodeUrl, signer, link, to, network, expect = null, verified = [], waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !signer || !nodeUrl) throw new TypeError('provider, nodeUrl and signer are required');
  if (!ADDRESS.test(String(to))) throw new Error('Pick the wallet the gift goes to. Nothing was sent.');
  if (!validAddress(to)) throw new Error('That wallet address has a typo (its checksum does not match). Copy it again. Nothing was sent.');
  // Audit AB-146: the gift key's private key is in the shared link, so anyone with the link could take it again.
  if (to === link?.address) throw new Error('That is the gift link\'s own one-time address: anyone with the link could empty it. Pick your own wallet. Nothing was sent.');
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  await checkedContract({ nodeUrl, provider, contract: link.contract, exit: true });
  const gift = await findGiftByKey({ provider, contract: link.contract, address: link.address });
  if (!gift || gift.claimKey !== link.address) throw new Error('No gift was found for this link on this network. Nothing was sent.');
  // exactly the gift the person was shown
  if (expect && ['id', 'giver', 'token', 'amount', 'claimKey'].some((k) => String(expect[k]) !== String(gift[k]))) {
    throw new Error('This is not the gift you were shown. Reload the link and read it again. Nothing was sent.');
  }
  // claiming runs the token's own code in a transaction the claimer's WALLET signed, so a fake token could move
  // anything else that wallet holds (a signature counts for every contract in the transaction). On mainnet an
  // unverified token is never claimed this way, even if the person ticked the risk box: only the free claim, which
  // only the empty gift key signs (contract audit, 2026-12-08).
  const risky = unverifiedTokens([gift.token], network, verified);
  if (risky.length) throw new Error(`${UNVERIFIED_RISK} A gift in a token that is not on the verified list can only be claimed the free way, where your wallet signs nothing. Not verified: ${risky.join(', ')}. Nothing was sent.`);
  const words = describeGift(gift, null, await chainNow(provider));
  if (!words.canClaim) throw new Error(`${words.status} Nothing was sent.`);
  const signature = await signClaim(link.key, { chainId, contract: link.contract, id: gift.id, to });
  const operations = await buildClaimOperations(link.contract, { id: gift.id, to, signature });
  const sent = await signAndSend({ provider, signer, chainId, network, payer: signer.getAddress(), operations, waitMs, onStep, beforeSend: () => checkedContract({ nodeUrl, provider, contract: link.contract, exit: true }) });
  onStep('confirm');
  return { ...sent, gift: await readGift({ provider, contract: link.contract, id: gift.id }) };
}

// Final, and said as it is (describeError): the gift pays only one free try, whatever the reason it failed.
function freeTryGone(logs) {
  const error = new Error(`The free claim was sent but failed (${(logs ?? []).join('; ') || 'no reason given'}), so the gift's free try is used up. Claim it from a wallet with KOIN (Kondor).`);
  error.revertedInBlock = true;
  return error;
}

// The page's own next step after a free claim nobody could confirm. The contract pays a gift out once, whoever asks.
const CLAIM_RETRY_NOTE = 'Open the gift link again in a minute: it shows if the gift is claimed. Pressing Claim again is safe, a gift is only ever paid out once.';

/**
 * Sends a signed free claim and waits until its block kept it: { receipt, blockNumber }. Three endings: refused by the
 * chain before any block (nothing was paid, the free try stays), failed in its block (the free try is used up), or sent
 * and not confirmed.
 */
export async function sendFreeClaim({ transaction, provider, waitMs, onStep = () => {} }) {
  try {
    return await sendAndWait({ transaction, provider, waitMs, onStep, retryNote: CLAIM_RETRY_NOTE, refused: freeTryGone });
  } catch (e) {
    if (e?.unconfirmed || e?.revertedInBlock) throw e;
    let why = String(e?.message ?? e);
    try { why = JSON.parse(why).error ?? why; } catch { /* plain text */ }
    throw new Error(`The free claim was refused (${why}). Nothing was sent: try again later, or claim it from a wallet with KOIN (Kondor).`);
  }
}

/**
 * Claims a gift to `to` WITHOUT any KOIN: the gift contract pays the Mana from the KOIN its giver added, and the
 * gift key signs (the friend's wallet signs nothing). Works once per gift: if it fails, claim with claimGift.
 * Returns { transactionId, blockNumber, rcUsed, gift }.
 */
export async function claimGiftFree({ provider, nodeUrl, link, to, network, expect = null, verified = [], allowUnverified = false, waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !nodeUrl) throw new TypeError('provider and nodeUrl are required');
  if (!ADDRESS.test(String(to))) throw new Error('Type or pick the wallet the gift goes to. Nothing was sent.');
  if (!validAddress(to)) throw new Error('That wallet address has a typo (its checksum does not match). Copy it again. Nothing was sent.');
  if (to === link.contract) throw new Error('The gift contract can\'t receive a gift. Nothing was sent.');
  // Audit AB-146: the gift key's private key is in the shared link, so anyone with the link could take it again.
  if (to === link?.address) throw new Error('That is the gift link\'s own one-time address: anyone with the link could empty it. Pick your own wallet. Nothing was sent.');
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  await checkedContract({ nodeUrl, provider, contract: link.contract, exit: true });
  const gift = await findGiftByKey({ provider, contract: link.contract, address: link.address });
  if (!gift || gift.claimKey !== link.address) throw new Error('No gift was found for this link on this network. Nothing was sent.');
  if (expect && ['id', 'giver', 'token', 'amount', 'claimKey'].some((k) => String(expect[k]) !== String(gift[k]))) {
    throw new Error('This is not the gift you were shown. Reload the link and read it again. Nothing was sent.');
  }
  const risky = unverifiedTokens([gift.token], network, verified);
  if (risky.length && !allowUnverified) throw new Error(`${UNVERIFIED_RISK} Not verified: ${risky.join(', ')}. Nothing was sent.`);
  const words = describeGift(gift, null, await chainNow(provider));
  if (!words.canClaim) throw new Error(`${words.status} Nothing was sent.`);
  if (!words.free) throw new Error('This gift has no KOIN for its Mana: claim it from a wallet with KOIN (Kondor). Nothing was sent.');
  const ready = await freeClaimReady({ provider, contract: link.contract, gift });
  if (!ready.ok) throw new Error(`${ready.reason} Claim it from a wallet with KOIN (Kondor). Nothing was sent.`);
  const nonce = await provider.getNextNonce(link.address);
  const rcLimit = freeClaimRcLimit(gift.manaKoin);
  const signature = await signClaim(link.key, { chainId, contract: link.contract, id: gift.id, to });
  const operations = await buildClaimOperations(link.contract, { id: gift.id, to, signature });
  const keySigner = new Signer({ privateKey: toHex(link.key), provider, chainId });
  const transaction = new Transaction({ signer: keySigner, provider, options: { chainId, payer: link.contract, payee: link.address, nonce, rcLimit: String(rcLimit) } });
  for (const op of operations) await transaction.pushOperation(op);
  await transaction.prepare();
  const h = transaction.transaction.header;
  if (h.payer !== link.contract || h.payee !== link.address || h.nonce !== nonce || String(h.rc_limit) !== String(rcLimit) || transaction.transaction.operations.length !== 1) {
    throw new Error('The claim was not built as expected. Nothing was sent.');
  }
  onStep('sign');
  await transaction.sign();
  await checkedContract({ nodeUrl, provider, contract: link.contract, exit: true }); // again, right before it leaves
  const { receipt, blockNumber } = await sendFreeClaim({ transaction, provider, waitMs, onStep });
  onStep('confirm');
  return { transactionId: transaction.transaction.id, blockNumber, rcUsed: BigInt(receipt?.rc_used ?? 0), gift: await readGift({ provider, contract: link.contract, id: gift.id }) };
}

/** Takes a gift back to its giver (the giver any time before it is claimed; anyone after it expires). */
export async function takeBackGift({ provider, nodeUrl, signer, contract, id, network, verified = [], waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !signer || !nodeUrl) throw new TypeError('provider, nodeUrl and signer are required');
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  await checkedContract({ nodeUrl, provider, contract, exit: true });
  const gift = await readGift({ provider, contract, id });
  if (gift.id === 0n) throw new Error('No gift with that number. Nothing was sent.');
  const me = signer.getAddress();
  const words = describeGift(gift, null, await chainNow(provider), me);
  if (!words.canTakeBack) throw new Error(`Only the giver can take a gift back before it expires. ${words.status} Nothing was sent.`);
  // a third party gains nothing from sending back an expired gift, so never run an unverified token's code for them
  if (me !== gift.giver && unverifiedTokens([gift.token], network, verified).length) {
    throw new Error('This gift is in a token that is not on the verified token list. Only its giver should take it back. Nothing was sent.');
  }
  const operations = await buildTakeBackOperations(contract, id);
  // re-read after the wallet signed (review 2026-12-19): a pop-up left open must not land on code that came since
  const sent = await signAndSend({ provider, signer, chainId, network, payer: me, operations, waitMs, onStep, beforeSend: () => checkedContract({ nodeUrl, provider, contract, exit: true }) });
  onStep('confirm');
  return { ...sent, gift: await readGift({ provider, contract, id }) };
}

/** Live: the KOIN (satoshi) the gift contract's upload needs on the chain `url` points to (send the new account this, no more). */
export async function giftsUploadKoin(url, bytecode, options) {
  const { resource_limit_data: limits } = await readLimits(url, 'chain.get_resource_limits', {}, options);
  return uploadCost({ codeBytes: bytecode.length, abiBytes: JSON.stringify(GIFTS_ABI).length }, limits);
}

/**
 * Deploys the shared gift contract from a NEW, empty account (that account's address becomes the contract's).
 * The code must be a build this repo published. upgrader: the separate upgrade wallet (Carl's shared contract),
 * or '' to seal the code for good. Returns { contract, transactionId, blockNumber, rcUsed }.
 */
export async function deployGifts({ provider, nodeUrl, signer, bytecode, network, koin, upgrader = '', waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !signer || !nodeUrl || !bytecode) throw new TypeError('provider, nodeUrl, signer and bytecode are required');
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  if (isMainnetChainId(chainId) && koin !== MAINNET_KOIN) throw new Error(`On mainnet, KOIN is ${MAINNET_KOIN}. Nothing was sent.`);
  if (!ADDRESS.test(String(koin))) throw new Error('Type the KOIN contract address of this network. Nothing was sent.');
  if (!(await readContractState(nodeUrl, koin)).exists) throw new Error('There is no contract at that KOIN address on this network. Nothing was sent.');
  const sha = await sha256Hex(bytecode);
  if (!TEMPLATE_CODE[sha]) throw new Error(`The gift contract code is not a build published by Koinos Tools (fingerprint ${sha.slice(0, 12)}…). Reload the page. Nothing was sent.`);
  const contract = signer.getAddress();
  checkUpgraderChoice(upgrader, contract, { mainnet: isMainnetChainId(chainId) });
  const state = await readContractState(nodeUrl, contract);
  if (state.exists) throw new Error('This address already has a contract. Make a NEW, empty account in Kondor for the gift contract. Nothing was sent.');
  await checkSetupAccount(provider, contract, { network });
  const sent = await signAndSend({ provider, signer, chainId, network, payer: contract, operations: clone(await buildDeployOperations(contract, bytecode, koin, upgrader)), waitMs, onStep });
  onStep('confirm');
  const c = await readGiftContract({ nodeUrl, provider, address: contract });
  if (!c.ok) throw new Error(`Sent (transaction ${sent.transactionId}) to ${contract}, but the gift contract does not read back as expected yet: ${c.reason}`);
  return { contract, ...sent };
}

export { describeError } from '../../kit/src/landed.js';
