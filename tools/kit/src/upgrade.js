// The shared upgrade rule, page side (contract side: scripts/contract-upgrade/Upgrade.ts.tmpl).
// Carl, 2026-12-16: the contracts Koinos Tools runs for everyone (airdrop claims, gift links, the site's egg basket,
// the Mana Station) can be upgraded, but only openly: the upgrade wallet (a separate Kondor account used only for
// upgrades) first announces the new code's fingerprint on chain, and that exact code can be uploaded only after a
// 2-day notice, for 7 days. Contracts other people deploy are sealed for good (no upgrade wallet).
//
// This file reads that state, puts it in plain words for the pages, and builds and sends the four upgrade
// actions. It refuses to announce or upload code this repo did not publish (`codes`: sha256 -> template), so a
// page can never be used to upgrade to something we did not build and test. Works in the browser and Node.js.

import { Contract, utils } from 'koilib';
import { isKoinosAddress } from './address.js';
import { checkNetwork, sha256Hex, signAndSend } from '../../escrow/src/escrow.js';

export const NOTICE_MS = 2 * 24 * 3600 * 1000;
export const WINDOW_MS = 7 * 24 * 3600 * 1000;
export const UPGRADE_ACTIONS = Object.freeze(['announce', 'cancel', 'upload', 'offer', 'accept', 'seal']);

const HEX64 = /^[0-9a-f]{64}$/;
const cleanHex = (h) => String(h ?? '').replace(/^0x/i, '').toLowerCase();
const big = (v) => BigInt(v ?? 0);
const short = (sha) => `${sha.slice(0, 12)}…`;

const contractOf = (address, abi, provider, signer) => new Contract({ id: address, abi, provider, signer });

/**
 * The upgrade wallet picked at set up: '' (sealed for good) or a checked Koinos address that is not the new
 * contract's own (its key must count for nothing after set up). Throws plain words ending "Nothing was sent."
 */
export function checkUpgraderChoice(upgrader, contract) {
  if (upgrader === '') return;
  if (!isKoinosAddress(upgrader)) throw new Error('The upgrade wallet must be a Koinos address (or leave it empty to seal the code for good). Nothing was sent.');
  if (upgrader === contract) throw new Error('The upgrade wallet must be a separate account, not the contract\'s own. Nothing was sent.');
}

/** Normalizes get_upgrade's answer. */
export function normalizeUpgrade(r = {}) {
  const pendingHash = cleanHex(r.pending_hash);
  return {
    upgrader: r.upgrader ?? '',
    offeredUpgrader: r.offered_upgrader ?? '',
    sealed: Boolean(r.sealed),
    pendingHash: HEX64.test(pendingHash) ? pendingHash : '',
    announcedAt: big(r.announced_at),
    readyAt: big(r.ready_at),
    expiresAt: big(r.expires_at),
    noticeMs: big(r.notice_ms),
    windowMs: big(r.window_ms),
    currentHash: cleanHex(r.current_hash),
  };
}

/** Reads a contract's upgrade rule with its built-in ABI. */
export async function readUpgrade({ provider, contract, abi }) {
  const { result } = await contractOf(contract, abi, provider).functions.get_upgrade({});
  return normalizeUpgrade(result ?? {});
}

const when = (ms) => new Date(Number(ms)).toUTCString().replace(' GMT', ' UTC');

/**
 * The upgrade state in plain words. codes: sha256 -> template of the builds this repo published.
 * Returns { level, text }: level 'sealed' | 'upgradeable' | 'announced' | 'ready' | 'danger'.
 * 'danger' = an announced upgrade to code Koinos Tools did not publish, or an upgrade rule that does not match ours.
 */
export function describeUpgrade(u, { now = Date.now(), codes = {} } = {}) {
  if (u.sealed) return { level: 'sealed', text: 'Sealed for good: nobody can ever change this contract\'s code.' };
  if (!isKoinosAddress(u.upgrader)) return { level: 'danger', text: 'This contract does not say who can upgrade it. Don\'t use it.' };
  if (u.noticeMs !== BigInt(NOTICE_MS) || u.windowMs !== BigInt(WINDOW_MS)) {
    return { level: 'danger', text: 'This contract\'s upgrade rule is not the Koinos Tools one (2-day notice). Don\'t use it.' };
  }
  const base = `Upgradeable by its owner, openly: the upgrade wallet ${u.upgrader} must announce new code on chain 2 days before it can land.`;
  if (!u.pendingHash || u.pendingHash === u.currentHash || BigInt(now) >= u.expiresAt) return { level: 'upgradeable', text: `${base} No upgrade is announced.` };
  if (!codes[u.pendingHash]) {
    return { level: 'danger', text: `${base} An upgrade to code Koinos Tools did not publish (fingerprint ${short(u.pendingHash)}) is announced: it can land from ${when(u.readyAt)}. Take out what you have in it before then.` };
  }
  const name = codes[u.pendingHash];
  if (BigInt(now) < u.readyAt) return { level: 'announced', text: `${base} An upgrade to ${name} (fingerprint ${short(u.pendingHash)}) is announced: it can land from ${when(u.readyAt)}.` };
  return { level: 'ready', text: `${base} An upgrade to ${name} (fingerprint ${short(u.pendingHash)}) can land now, until ${when(u.expiresAt)}.` };
}

/** The upload of new code, with every "authorizes" switch on (the contract refuses anything else). */
export function buildUpgradeUploadOperations(contract, abi, bytecode) {
  return [{
    upload_contract: {
      contract_id: contract,
      bytecode: utils.encodeBase64url(bytecode),
      abi: JSON.stringify(abi),
      authorizes_call_contract: true,
      authorizes_transaction_application: true,
      authorizes_upload_contract: true,
    },
  }];
}

/** The operations of one upgrade action (see UPGRADE_ACTIONS). */
export async function buildUpgradeOperations(contract, abi, action, { hash = '', upgrader = '', bytecode = null } = {}) {
  const fn = contractOf(contract, abi).functions;
  const one = async (name, args) => [(await fn[name](args, { onlyOperation: true })).operation];
  switch (action) {
    case 'announce': return one('announce_upgrade', { hash: `0x${cleanHex(hash)}` });
    case 'cancel': return one('cancel_upgrade', {});
    case 'offer': return one('set_upgrader', { upgrader });
    case 'seal': return one('set_upgrader', {});
    case 'accept': return one('accept_upgrader', {});
    case 'upload': return buildUpgradeUploadOperations(contract, abi, bytecode);
    default: throw new Error(`Unknown upgrade action ${action}.`);
  }
}

/**
 * Checks an upgrade action is allowed now and is what the person meant, BEFORE anything is signed. Throws plain
 * words ending in "Nothing was sent." Returns { sha } for announce and upload.
 */
export async function checkUpgradeAction(u, { action, signerAddress, hash = '', upgrader = '', bytecode = null, codes = {}, now = Date.now(), contract = '' }) {
  const no = (why) => { throw new Error(`${why} Nothing was sent.`); };
  if (!UPGRADE_ACTIONS.includes(action)) no(`Unknown upgrade action ${action}.`);
  if (u.sealed) no('This contract is sealed for good: its code can never change.');
  if (action === 'accept') {
    if (!u.offeredUpgrader) no('No new upgrade wallet is offered.');
    if (signerAddress !== u.offeredUpgrader) no(`Connect the offered upgrade wallet (${u.offeredUpgrader}) to accept.`);
    return {};
  }
  if (signerAddress !== u.upgrader) no(`Only the upgrade wallet (${u.upgrader}) can do this. Connect it in Kondor.`);
  if (action === 'announce') {
    const sha = cleanHex(hash);
    if (!HEX64.test(sha)) no('The new code\'s fingerprint must be a sha256 (64 hex characters).');
    if (!codes[sha]) no(`The new code (fingerprint ${short(sha)}) is not a build published by Koinos Tools.`);
    if (sha === u.currentHash) no('That code is already the contract\'s code.');
    return { sha };
  }
  if (action === 'cancel') {
    if (!u.pendingHash) no('No upgrade is announced.');
    return {};
  }
  if (action === 'upload') {
    if (!bytecode) no('The new code is missing.');
    const sha = await sha256Hex(bytecode);
    if (!codes[sha]) no(`The new code (fingerprint ${short(sha)}) is not a build published by Koinos Tools.`);
    if (sha !== u.pendingHash) no('This is not the code that was announced. Announce it first, then wait 2 days.');
    if (BigInt(now) < u.readyAt) no(`The 2-day notice is not over yet: it can land from ${when(u.readyAt)}.`);
    if (BigInt(now) >= u.expiresAt) no('The 7 days to upload the announced code are over. Announce it again.');
    return { sha };
  }
  if (action === 'offer') {
    if (!isKoinosAddress(upgrader)) no('Type the new upgrade wallet\'s Koinos address.');
    if (upgrader === u.upgrader) no('That is already the upgrade wallet.');
    if (upgrader === contract) no('The contract can\'t upgrade itself: use a separate wallet.');
    return {};
  }
  return {}; // seal: the page asks the person to type SEAL first
}

/**
 * Sends one upgrade action, signed by the connected wallet (the upgrade wallet, or the offered one for accept),
 * which also pays its Mana. Reads the rule fresh from the chain first, checks the action, and checks the result.
 * Returns { transactionId, blockNumber, rcUsed, upgrade }.
 */
export async function sendUpgradeAction({ provider, signer, contract, abi, network, action, hash, upgrader, bytecode, codes, waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !signer || !contract || !abi) throw new TypeError('provider, signer, contract and abi are required');
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const before = await readUpgrade({ provider, contract, abi });
  const chainNow = Number((await provider.getHeadInfo()).head_block_time);
  const signerAddress = signer.getAddress();
  await checkUpgradeAction(before, { action, signerAddress, hash, upgrader, bytecode, codes, now: chainNow, contract });
  const operations = await buildUpgradeOperations(contract, abi, action, { hash, upgrader, bytecode });
  const sent = await signAndSend({ provider, signer, chainId, network, payer: signerAddress, operations, waitMs, onStep });
  onStep('confirm');
  const after = await readUpgrade({ provider, contract, abi });
  return { ...sent, upgrade: after };
}
