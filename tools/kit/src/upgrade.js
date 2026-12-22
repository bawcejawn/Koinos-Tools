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
import { isMainnetChainId } from './chain-id.js';
import { base58Encode, readFields } from './chain-read.js';
import { checkNetwork, checkedSigner, sha256Hex } from '../../escrow/src/escrow.js';
import { explainError } from '../../koilib-fixes/src/index.js';
import { describeError, signAndSend } from './landed.js';

export const NOTICE_MS = 2 * 24 * 3600 * 1000;
export const WINDOW_MS = 7 * 24 * 3600 * 1000;
export const UPGRADE_ACTIONS = Object.freeze(['announce', 'cancel', 'upload', 'offer', 'accept', 'seal']);

const HEX64 = /^[0-9a-f]{64}$/;
const cleanHex = (h) => String(h ?? '').replace(/^0x/i, '').toLowerCase();
const big = (v) => BigInt(v ?? 0);
const short = (sha) => `${sha.slice(0, 12)}…`;

const contractOf = (address, abi, provider, signer) => new Contract({ id: address, abi, provider, signer });

// Koinos Tools' own upgrade wallet on mainnet (Carl's separate, upgrade-only Kondor account "KT upgrades", public
// address sent by Carl 2026-12-19). Carl, 2026-12-16: "any contracts other people deploy should be sealed", so a
// mainnet set-up accepts no other upgrade wallet (empty = sealed for good).
export const UPGRADERS = Object.freeze({ mainnet: '17tvFkExxH9ZgwJhVWm9NkTRca27QvkDwt' });

/**
 * The upgrade wallet picked at set up: '' (sealed for good) or a checked Koinos address that is not the new
 * contract's own (its key must count for nothing after set up). On mainnet only UPGRADERS.mainnet is accepted.
 * Throws plain words ending "Nothing was sent."
 */
export function checkUpgraderChoice(upgrader, contract, { mainnet = false } = {}) {
  if (upgrader === '') return;
  if (!isKoinosAddress(upgrader)) throw new Error('The upgrade wallet must be a Koinos address (or leave it empty to seal the code for good). Nothing was sent.');
  if (upgrader === contract) throw new Error('The upgrade wallet must be a separate account, not the contract\'s own. Nothing was sent.');
  if (mainnet && upgrader !== UPGRADERS.mainnet) {
    throw new Error(UPGRADERS.mainnet
      ? `On mainnet the only upgrade wallet allowed is Koinos Tools' own (${UPGRADERS.mainnet}). Leave the box empty to seal the code for good. Nothing was sent.`
      : 'On mainnet, contracts are sealed for good for now: leave the upgrade wallet empty. Nothing was sent.');
  }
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

// get_upgrade's entry point: the first 4 bytes of sha256('get_upgrade') (tests check it against the ABIs).
export const GET_UPGRADE_ENTRY = 0xec69cae1;

/** get_upgrade's answer decoded with fixed code (field numbers from scripts/contract-codegen.js UPGRADE_MESSAGES). */
export function decodeUpgradeInfo(b) {
  const f = readFields(b);
  const big1 = (n) => (typeof f[n]?.[0] === 'bigint' ? f[n][0] : 0n);
  const bytes = (n) => (f[n]?.[0] instanceof Uint8Array ? f[n][0] : new Uint8Array(0));
  const addr = (n) => {
    const x = bytes(n);
    if (x.length === 0) return '';
    if (x.length !== 25) throw new Error('The node sent back an address this tool cannot read.');
    return base58Encode(x);
  };
  const hexOf = (x) => [...x].map((v) => v.toString(16).padStart(2, '0')).join('');
  return normalizeUpgrade({
    upgrader: addr(1), sealed: big1(2) !== 0n, pending_hash: hexOf(bytes(3)), announced_at: big1(4), ready_at: big1(5),
    expires_at: big1(6), notice_ms: big1(7), window_ms: big1(8), current_hash: hexOf(bytes(9)), offered_upgrader: addr(10),
  });
}

/** Reads a contract's upgrade rule through the starter kit's read-only client (tools/kit/src/chain-read.js). */
export async function readUpgradeWith(reader, contract) {
  return decodeUpgradeInfo(await reader.readContract(contract, GET_UPGRADE_ENTRY));
}

/** Reads a contract's upgrade rule with its built-in ABI. */
export async function readUpgrade({ provider, contract, abi }) {
  const { result } = await contractOf(contract, abi, provider).functions.get_upgrade({});
  return normalizeUpgrade(result ?? {});
}

// The take-out-only window (exit) closes this long before an announced unknown build can land (review 2026-12-19).
export const EXIT_MARGIN_MS = 60 * 60 * 1000;

const when = (ms) => new Date(Number(ms)).toUTCString().replace(' GMT', ' UTC');

/**
 * The upgrade state in plain words. codes: sha256 -> template of the builds this repo published.
 * Returns { level, text }: level 'sealed' | 'upgradeable' | 'announced' | 'ready' | 'danger'.
 * 'danger' = an announced upgrade to code Koinos Tools did not publish, or an upgrade rule that does not match ours,
 * or (mainnet: true) an upgrade wallet, or an offered one, that is not Koinos Tools' own (UPGRADERS.mainnet): on
 * mainnet only Koinos Tools' own contracts may be upgradeable, everyone else's must be sealed (review, 2026-12-16).
 */
export function describeUpgrade(u, { now = Date.now(), codes = {}, mainnet = false } = {}) {
  if (u.sealed) return { level: 'sealed', text: 'Sealed for good: nobody can ever change this contract\'s code.' };
  if (!isKoinosAddress(u.upgrader)) return { level: 'danger', text: 'This contract does not say who can upgrade it. Don\'t use it.' };
  if (mainnet && (u.upgrader !== UPGRADERS.mainnet || (u.offeredUpgrader && u.offeredUpgrader !== UPGRADERS.mainnet))) {
    return { level: 'danger', text: `This contract can be upgraded by ${u.upgrader === UPGRADERS.mainnet ? u.offeredUpgrader : u.upgrader}, which is not Koinos Tools' upgrade wallet: whoever holds it could change the code. Don't use it.` };
  }
  if (u.noticeMs !== BigInt(NOTICE_MS) || u.windowMs !== BigInt(WINDOW_MS)) {
    return { level: 'danger', text: 'This contract\'s upgrade rule is not the Koinos Tools one (2-day notice). Don\'t use it.' };
  }
  const base = `Upgradeable by its owner, openly: the upgrade wallet ${u.upgrader} must announce new code on chain 2 days before it can land. New code could change the rules for what this contract holds, so each announcement shows here.`;
  if (!u.pendingHash || u.pendingHash === u.currentHash || BigInt(now) >= u.expiresAt) return { level: 'upgradeable', text: `${base} No upgrade is announced.` };
  if (!codes[u.pendingHash]) {
    if (BigInt(now) >= u.readyAt - BigInt(EXIT_MARGIN_MS)) {
      return { level: 'danger', text: `${base} An upgrade to code Koinos Tools did not publish (fingerprint ${short(u.pendingHash)}) can land from ${when(u.readyAt)}. Don't use this contract now: nothing is safe to sign for it.` };
    }
    // exit: the rule and the upgrade wallet are ours, only the announced code is unknown. Pages then still let people
    // take out what is theirs (claim, cancel, take back) but put nothing new in (audit 2026-12-19).
    return { level: 'danger', exit: true, text: `${base} An upgrade to code Koinos Tools did not publish (fingerprint ${short(u.pendingHash)}) is announced: it can land from ${when(u.readyAt)}. Take out what you have in it before then: until an hour before, this site lets you claim and take back, but not put anything new in.` };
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
export async function checkUpgradeAction(u, { action, signerAddress, hash = '', upgrader = '', bytecode = null, codes = {}, now = Date.now(), contract = '', mainnet = false }) {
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
    if (u.pendingHash && u.pendingHash !== u.currentHash && BigInt(now) < u.expiresAt) no('An upgrade is already announced. Cancel it first (a new announcement would restart the 2-day notice).');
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
    if (sha === u.currentHash) no('That code is already the contract\'s code.');
    if (sha !== u.pendingHash) no('This is not the code that was announced. Announce it first, then wait 2 days.');
    if (BigInt(now) < u.readyAt) no(`The 2-day notice is not over yet: it can land from ${when(u.readyAt)}.`);
    if (BigInt(now) >= u.expiresAt) no('The 7 days to upload the announced code are over. Announce it again.');
    return { sha };
  }
  if (action === 'offer') {
    if (!isKoinosAddress(upgrader)) no('Type the new upgrade wallet\'s Koinos address.');
    if (mainnet && upgrader !== UPGRADERS.mainnet) no('On mainnet the upgrade role can go only to Koinos Tools\' upgrade wallet as written in the code: change it there first (a pull request), or seal the contract.');
    if (upgrader === u.upgrader) no('That is already the upgrade wallet.');
    if (upgrader === u.offeredUpgrader) no('The role is already offered to that wallet: it takes it with its own signature.');
    if (upgrader === contract) no('The contract can\'t upgrade itself: use a separate wallet.');
    return {};
  }
  return {}; // seal: the page asks the person to type SEAL first
}

// What the contract's own answer must show once an action really worked. An expired announcement of the same build
// already shows its fingerprint, so announcing again counts only with a newer announcement time.
const TOOK_EFFECT = {
  announce: (u, { sha, before }) => u.pendingHash === sha && u.announcedAt > before.announcedAt,
  cancel: (u) => u.pendingHash === '',
  upload: (u, { sha }) => u.currentHash === sha,
  offer: (u, { upgrader }) => u.offeredUpgrader === upgrader,
  accept: (u, { signerAddress }) => u.upgrader === signerAddress,
  seal: (u) => u.sealed,
};

// A send nobody could confirm: it may have worked, so the words never invite a second try before a look.
function unconfirmed(txId, cause) {
  const error = new Error(`It was sent${txId ? ` (transaction ${txId})` : ''}, but the result is not confirmed. Reload the page and read the contract's upgrade line before you try again.`, { cause });
  error.unconfirmed = true;
  return error;
}

// While the transaction is being handed over, only the chain's own refusal means it is not going to land. A timeout, a
// broken answer or words we don't know may still land.
const DEFINITE = new Set(['mana_reserved', 'rc_limit_over_mana', 'rc_limit_too_low', 'out_of_mana', 'koin_locked', 'nonce', 'reverted']);
function chainRefused(error) {
  const text = String(error?.message ?? error);
  return !/deadline|time[ds]?[ -]?out/i.test(text) && DEFINITE.has(explainError(error)?.kind);
}

/**
 * Sends one upgrade action, signed by the connected wallet (the upgrade wallet, or the offered one for accept),
 * which also pays its Mana. Reads the rule fresh from the chain first, checks the action, and checks the result:
 * it returns only when the block kept the transaction AND the contract itself shows the change.
 * Returns { transactionId, blockNumber, rcUsed, upgrade }. Errors after the send carry `revertedInBlock` (it failed,
 * final) or `unconfirmed` (it may have worked: look first). confirmTries, confirmPauseMs: how long to wait for a
 * node that is a block behind.
 */
export async function sendUpgradeAction({
  provider, signer, contract, abi, network, action, hash, upgrader, bytecode, codes, waitMs = 90_000, onStep = () => {}, confirmTries = 6, confirmPauseMs = 2000,
}) {
  if (!provider || !signer || !contract || !abi) throw new TypeError('provider, signer, contract and abi are required');
  let step;
  const tell = (s) => { step = s; onStep(s); };
  tell('check');
  const chainId = await checkNetwork(provider, network);
  const before = await readUpgrade({ provider, contract, abi });
  const chainNow = Number((await provider.getHeadInfo()).head_block_time);
  const signerAddress = signer.getAddress();
  const { sha } = await checkUpgradeAction(before, { action, signerAddress, hash, upgrader, bytecode, codes, now: chainNow, contract, mainnet: isMainnetChainId(chainId) });
  const operations = await buildUpgradeOperations(contract, abi, action, { hash, upgrader, bytecode });
  let sent;
  let txId = ''; // the last one signed is the one sent (the first is the free test run)
  const noting = checkedSigner(signer, (tx) => { txId = tx?.id ?? txId; });
  try {
    sent = await signAndSend({ provider, signer: noting, chainId, network, payer: signerAddress, operations, waitMs, onStep: tell });
  } catch (error) {
    if (error?.revertedInBlock) throw Object.assign(new Error(describeError(error, step), { cause: error }), { revertedInBlock: true });
    if (step === 'send' && /^The contract refused it/.test(error?.message)) throw Object.assign(error, { revertedInBlock: true });
    if (step === 'wait' || (step === 'send' && !chainRefused(error))) throw unconfirmed(txId, error);
    throw error;
  }
  tell('confirm');
  let lost;
  for (let i = 0; i < confirmTries; i++) {
    if (i > 0) await new Promise((done) => { setTimeout(done, confirmPauseMs); });
    try {
      const after = await readUpgrade({ provider, contract, abi });
      // an empty answer is no answer: a real one always holds the notice time
      if (after.noticeMs > 0n && TOOK_EFFECT[action](after, { sha, upgrader, signerAddress, before })) return { ...sent, upgrade: after };
    } catch (error) {
      lost = error;
    }
  }
  throw unconfirmed(sent.transactionId, lost);
}
