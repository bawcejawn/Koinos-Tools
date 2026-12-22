// Koinos Tools escrow: read deals, put them in plain words, and build, check and send the maker's and
// taker's actions, signed in the person's own wallet (Kondor). This file never sees a private key.
// Works in the browser and in Node.js.
//
// One escrow contract holds many deals. A deal: the maker puts tokens in and says what they want back,
// who may take it (one wallet, or anyone) and until when. The taker pays, and in that same step both
// sides get their tokens. The maker can cancel until it is taken; after the deadline anyone can send the
// maker's tokens back. No owner, no fee, and the code can never change.
//
// Safety steps for everything sent (the same pattern as the launch and allowance pages):
//   - the network is the one picked (mainnet refused on a test pick and the other way round);
//   - the escrow address runs a build this repo published, and nobody can replace its code;
//   - a free dry run sizes the Mana; what the wallet signed is compared with what was built, then sent.

import { Contract, Transaction, utils } from 'koilib';
import { TEST_COPY_NOTE, WALLET_SAID_NO, blockReceipt, saidNoIn, estimateMana, explainError, getMana } from '../../koilib-fixes/src/index.js';

export { TEST_COPY_NOTE };
import { readContractState, readTokenInfo } from '../../wallet-scanner/src/scanner.js';
import { assertNoAllowances, checkSetupAccount } from '../../allowances/src/sealed.js';
import { ENTRY, ESCROW_ABI } from './abi.js';
import { UPGRADEABLE_ESCROW_ABI } from './upgradeable-abi.js';
import { isTestKey } from '../../cross-chain-swap/src/chains.js';
import { isMainnetChainId } from '../../kit/src/chain-id.js';
import { isAddressTypo, isKoinosAddress } from '../../kit/src/address.js';

export const TEMPLATE = 'koinos-tools-escrow/2';
export const TEMPLATE_V1 = 'koinos-tools-escrow/1';
// SHA-256 of every escrow build this repo published -> template name. The newest must equal
// contract/wasm.sha256 (a test checks it), so the page never offers code that is not the published build.
// Version 1 is the live mainnet escrow (DEPLOYMENTS.mainnet): kept so its deals can still be taken, cancelled and
// returned. Version 2 (audit 2026-12-08): only deal numbers it handed out (AB-101), the taker gets exactly the amount on a take
// (AB-105), cancel_to (AB-106), a named taker no longer fills that wallet's deal list (AB-111).
// Audit 2026-12-09: busy lock keyed by the transaction id (AB-113) and a take bound to the reviewed terms (AB-114).
// Audit 2026-12-11, folded in before any deploy of version 2 (AB-154): the take also names the maker, and a cancelled
// deal records (and its event shows) where the tokens went (cancelled_to).
export const TEMPLATE_CODE = Object.freeze({
  '00792685493a145c3cf2b9362105662f1a64f1a96c417ec0de7599c1f5938ad3': TEMPLATE_V1,
  '63e46048d61e2b4760acac0bc758f070706003f86477a777ea2a3d1925d56acd': TEMPLATE,
});
export const TEMPLATE_SHA256 = Object.keys(TEMPLATE_CODE).at(-1);
// AB-154: only the newest build is ever put on a chain (version 1 stays known only to finish its old deals).
export const isDeployableBuild = (sha) => sha === TEMPLATE_SHA256;

export const MAINNET_CHAIN_ID = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';
export const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
export const NETWORKS = Object.freeze({
  mainnet: Object.freeze({ label: 'Koinos mainnet', rpc: 'https://api.koinos.io', network: 'mainnet' }),
  local: Object.freeze({ label: 'Local test chain (this computer)', rpc: 'http://127.0.0.1:8280', network: 'test' }),
});
// The shared escrow on each network. Mainnet: the one Carl uploaded on 2026-12-06 (the escrow A Few Pools uses;
// code 00792685...8ad3, all three flags on). On mainnet this is the ONLY escrow the page and this file use: a copy
// of the same code at another address could hold deals planted in its storage before it was sealed, so passing
// the code check is not enough. A new escrow version goes live only by changing this line in a reviewed PR.
export const DEPLOYMENTS = Object.freeze({ mainnet: '1JdWbd5SrK4rkmqNABubLr4q8JPbpq5vhJ' });

// Audit AB-113 (2026-12-09): version 1 keeps its "busy" flag when a call into it fails and the caller ignores the
// failure, so one cheap transaction can freeze every deposit in it for good. Its code is sealed and can't be fixed,
// so nothing here ever makes a NEW deal on a version 1 escrow, on any network. Its open deals can still be taken
// and cancelled, and makers are asked to cancel theirs back while it still works.
export const NO_NEW_DEALS = 'This escrow (version 1) takes no new deals: a flaw found on 9 Dec 2026 could let anyone freeze every deposit in it. If you made a deal there, cancel it now to get your tokens back.';
export const takesNewDeals = (template) => template !== TEMPLATE_V1;
// Escrows the pages offer for taking and cancelling only (never for a new deal): the live version 1 on mainnet.
export const RETIRED_ESCROWS = Object.freeze(['1JdWbd5SrK4rkmqNABubLr4q8JPbpq5vhJ']);
export const isRetiredEscrow = (address) => RETIRED_ESCROWS.includes(String(address));

// ---------- upgradeable escrows (A Few Pools audit, 2026-12-15: AB-164, AB-165) ----------
// A Few Pools' own escrow (template afp-escrow/1, Carl 2026-12-15) keeps version 2's deals and adds an owner who can
// upgrade its code after a 24-hour notice, a pause, and a fee taken inside the take (at most 0.15% of each side).
// Koinos Tools itself charges no fee and runs no upgradeable escrow. Its code can change, so a code fingerprint alone
// is not enough: it is used only at an address listed here with its owner (on a test network, an entry with no address
// stands for any escrow of that owner), only while the owner is still that one, never for a new deal or a take
// while an upgrade is announced (cancel always works), AND only while it runs a build reviewed here
// (UPGRADEABLE_CODE, A Few Pools audit AB-262). A new entry or build goes in only by a reviewed PR.
export const UPGRADEABLE_TEMPLATES = Object.freeze({ 'afp-escrow/1': Object.freeze({ fees: true }) });
// AB-262: SHA-256 of every reviewed build of an upgradeable escrow -> its template. Whatever code sits at the address
// runs inside the signer's transaction, so unknown code gets nothing sent to it, not even a cancel. Before an announced
// upgrade is uploaded, a reviewed PR adds the new build here, next to the old one: deals set aside because their token
// is frozen stay open across the upload, and their makers can't cancel here while the new build is not listed.
export const UPGRADEABLE_CODE = Object.freeze({
  'a845ef917135bfa4c52c706b09de534bd5677c04271c04c796e894c263844148': 'afp-escrow/1',
});
// network ('mainnet' | 'test') -> [{ address?, owner, feeTo? }] (feeTo: the published fee wallet; a quote to any other
// wallet is refused). Empty: Koinos Tools lists none (A Few Pools lists its own).
export const UPGRADEABLE_ESCROWS = Object.freeze({ mainnet: Object.freeze([]), test: Object.freeze([]) });
export const ESCROW_FEE_BPS = 15n; // the most an upgradeable escrow may take: 0.15% of each side of a take
// AB-261: rounded UP to a whole unit and then limited by the token's cap, exactly as the contract does it (bpsOf, _fee).
// cap: the token's fee cap in base units, 0n = none.
export const maxTakeFee = (amount, cap = 0n, bps = ESCROW_FEE_BPS) => {
  const fee = (BigInt(amount) * BigInt(bps) + 9999n) / 10000n;
  return cap > 0n && fee > cap ? cap : fee;
};
export const UPGRADE_ANNOUNCED = 'An upgrade of this escrow is announced: its code may change soon, so no deal is made or taken until it is done or cancelled. Makers can still cancel their deals.';
export const ESCROW_PAUSED = 'This escrow is paused by its owner: no deal is made or taken for now. Makers can still cancel their deals.';

// the list in force: UPGRADEABLE_ESCROWS, or another one only for tests with the test-only key (AB-120)
const upgradeableList = (network, rules) => {
  const list = isTestKey(rules?.testOnly) && rules?.upgradeable ? rules.upgradeable : UPGRADEABLE_ESCROWS;
  return (network === 'mainnet' ? list.mainnet : list.test) ?? [];
};
// the reviewed builds in force: UPGRADEABLE_CODE, or others only for tests with the test-only key
const reviewedCode = (rules) => (isTestKey(rules?.testOnly) && rules?.upgradeableCode ? rules.upgradeableCode : UPGRADEABLE_CODE);
const UNREVIEWED_CODE = (sha) => `This escrow runs code this site has not checked (fingerprint ${String(sha).slice(0, 12)}…). Don't use it until this site says the new code was checked.`;
const listedUpgradeable = (network, address, rules) => upgradeableList(network, rules).some((u) => u.address && u.address === String(address));

// Audit AB-114: a take signs only {id, taker}; the escrow then charges what is stored for that deal. A node that
// lies about the deal could show smaller terms than the taker really pays. So on mainnet every take reads the deal
// again from a second, independent node right before the wallet opens, and is refused on any difference.
export const SECOND_NODES = Object.freeze({ mainnet: Object.freeze(['https://api.koinosblocks.com', 'https://api.koinos.io']) });

/** The first listed node for this network run by someone else than `nodeUrl` (another origin), or null. */
export function secondNodeFor(nodeUrl, network) {
  let origin = '';
  try { origin = new URL(String(nodeUrl)).origin; } catch { /* not a URL: every listed node is "another" */ }
  return (SECOND_NODES[network] ?? []).find((u) => new URL(u).origin !== origin) ?? null;
}

const DEAL_FIELDS = ['id', 'maker', 'taker', 'giveToken', 'giveAmount', 'getToken', 'getAmount', 'deadline', 'note', 'state'];

/**
 * Reads the deal again from a second node (`provider`) and throws a plain sentence ending "Nothing was sent." if it
 * is not on the same network or any field differs from `deal`. `read` and `check` stand in for readDeal and
 * checkNetwork in tests.
 */
export async function confirmOnSecondNode({ provider, network, escrow, deal, read = readDeal, check = checkNetwork }) {
  if (!provider) throw new Error('No second node to check this deal with. Nothing was sent.');
  let again;
  try {
    await check(provider, network);
    again = await read({ provider, address: escrow, id: deal.id });
  } catch (e) {
    const why = String(e?.message ?? e);
    throw new Error(`The second node could not confirm this deal (${why.replace(/ Nothing was sent\.$/, '')}). Try again in a minute. Nothing was sent.`);
  }
  const differs = DEAL_FIELDS.filter((k) => String(again?.[k]) !== String(deal[k]));
  if (differs.length) throw new Error(`Two nodes disagree about this deal (${differs.join(', ')}). Don't take it. Nothing was sent.`);
}

/**
 * Audit AB-114 (page half): the amounts a person reads are raw amounts turned into tokens with each token's decimals,
 * and the token is named by its symbol. So on mainnet decimals and symbol come from the second node too, and must
 * equal what the page showed (`shown`, token -> { decimals, symbol }) and what the first node says now (`metas`).
 * Throws a plain sentence ending "Nothing was sent." on any difference.
 */
export async function confirmTokensOnSecondNode({ provider, nodeUrl, tokens, metas = {}, shown = {}, read = readTokenMeta }) {
  if (!provider || !nodeUrl) throw new Error('No second node to check the tokens with. Nothing was sent.');
  for (const token of [...new Set(tokens)]) {
    let again;
    try {
      again = await read(nodeUrl, provider, token);
    } catch (e) {
      const why = String(e?.message ?? e).replace(/ Nothing was sent\.$/, '');
      throw new Error(`The second node could not confirm the token ${token} (${why}). Try again in a minute. Nothing was sent.`);
    }
    for (const [what, seen] of [['the page showed', shown?.[token]], ['the first node says', metas?.[token]]]) {
      if (!seen) continue;
      const differs = [];
      if (Number(seen.decimals) !== again.decimals) differs.push('decimals');
      if (safeSymbol(seen.symbol) !== again.symbol) differs.push('symbol');
      if (differs.length) throw new Error(`Two nodes disagree about the token ${token} (${differs.join(', ')}: ${what} something else than the second node). Don't go on. Nothing was sent.`);
    }
  }
}

/** On mainnet the second node must be another node than the first (another site), or it checks nothing. */
export function secondNodeProblem(nodeUrl, secondNodeUrl) {
  let a;
  let b;
  try { a = new URL(String(nodeUrl)).origin; b = new URL(String(secondNodeUrl)).origin; } catch { return 'The second node\'s address is not a web address.'; }
  if (a === b) return 'The second node is the same as the first, so it can\'t check anything.';
  return '';
}

/** On mainnet only the pinned escrow (or a listed upgradeable one) is allowed; test networks take any address.
 * Returns a reason, or '' when allowed. rules: { testOnly, upgradeable } for tests only. */
export function escrowNotAllowed(network, address, rules) {
  if (network !== 'mainnet') return '';
  if (listedUpgradeable('mainnet', address, rules)) return '';
  if (!DEPLOYMENTS.mainnet) return 'There is no escrow on Koinos mainnet yet.';
  if (String(address) !== DEPLOYMENTS.mainnet) return `On Koinos mainnet only the shared escrow ${DEPLOYMENTS.mainnet} is used, never another address.`;
  return '';
}

export const STATE = Object.freeze({ 1: 'open', 2: 'done', 3: 'cancelled' });
export const MAX_DAYS = 366;
export const MAX_NOTE = 100;
export const MAX_DECIMALS = 36;
const DAY_MS = 24 * 3600 * 1000;
const U64_MAX = 2n ** 64n - 1n;
const REFUSE = 'The transaction is not the one that was built';

// The KCS-4 approve call, built into this repo (never an ABI read from the chain).
export const APPROVE_ENTRY = 0x74e21680;
export const TOKEN_APPROVE_ABI = Object.freeze({
  methods: {
    approve: { argument: 'kcs4.approve_args', return: 'kcs4.empty_object', entry_point: APPROVE_ENTRY, read_only: false },
  },
  koilib_types: {
    nested: {
      kcs4: {
        nested: {
          approve_args: {
            fields: {
              owner: { type: 'bytes', id: 1, options: { '(btype)': 'ADDRESS' } },
              spender: { type: 'bytes', id: 2, options: { '(btype)': 'ADDRESS' } },
              value: { type: 'uint64', id: 3, options: { jstype: 'JS_STRING' } },
            },
          },
          empty_object: { fields: {} },
        },
      },
    },
  },
});

// ---------- amounts ----------

// "1,000.5" with 8 decimals -> base units as a BigInt.
// A comma only groups thousands, and only before a dot (1,000.5). "0,5", "12,50" or "1.000,5" (the comma as the
// decimal mark, as on many phone keyboards) would read as a very different number, and "1,500" could mean 1500 or
// 1.5: all are refused, never guessed (audit AB-037).
export function parseAmount(text, decimals) {
  const typed = String(text ?? '').trim().replace(/[_\s]/g, '');
  if (typed.includes(',') && !/^[1-9]\d{0,2}(,\d{3})+\.\d+$/.test(typed)) throw new Error('Use a dot for decimals, like 0.5, and leave out commas (type 1500, not 1,500).');
  const s = typed.replace(/,/g, '');
  if (!/^\d+(\.\d+)?$/.test(s)) throw new Error('type a plain number, like 1000 or 2.5');
  const [whole, frac = ''] = s.split('.');
  if (frac.length > decimals) throw new Error(`at most ${decimals} decimals`);
  const value = BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, '0') || '0');
  if (value > U64_MAX) throw new Error('that is more than a Koinos token can hold');
  if (value === 0n) throw new Error('must be more than 0');
  return value;
}

export function formatAmount(value, decimals) {
  const v = BigInt(value);
  const d = Number(decimals);
  if (d === 0) return v.toLocaleString('en-US');
  const base = 10n ** BigInt(d);
  const frac = (v % base).toString().padStart(d, '0').replace(/0+$/, '');
  return `${(v / base).toLocaleString('en-US')}${frac ? `.${frac}` : ''}`;
}

// ---------- reading ----------

const escrowContract = (address, provider, signer) => new Contract({ id: address, abi: ESCROW_ABI, provider, signer });
// reads: the upgradeable escrow's ABI is version 2's plus fields and methods, so it reads every version (a field a
// version does not have reads as 0 or empty)
const readContract = (address, provider) => new Contract({ id: address, abi: UPGRADEABLE_ESCROW_ABI, provider });

/**
 * AB-165: an escrow whose code is not a published build may still be a listed upgradeable one. Its owner must be the
 * listed owner; an announced upgrade is reported (upgradeAnnounced) so no deal is made or taken meanwhile.
 * Returns { ok, reason?, template, fees, owner, upgradeAnnounced, paused, info }.
 */
export async function readUpgradeableEscrow({ provider, address, network, rules, now }) {
  const NOT_OURS = 'This contract is not an escrow build published by Koinos Tools.';
  const entries = upgradeableList(network, rules).filter((u) => (u.address ? u.address === String(address) : network !== 'mainnet'));
  if (!entries.length) return { ok: false, reason: NOT_OURS };
  // review M2: at an address listed by name, a maker can always take their own deal back (a cancel sends no
  // approval), even when the owner is no longer the listed one or the escrow can't be read clearly; nothing else
  const listedByAddress = entries.some((u) => u.address === String(address));
  const cancelOnly = (reason) => (listedByAddress ? { ok: true, cancelOnly: true, reason, template: '', fees: false, upgradeable: true, info: {} } : { ok: false, reason });
  let info;
  let owner;
  let upgrade;
  try {
    const c = readContract(address, provider);
    info = (await c.functions.get_info({})).result ?? {};
    owner = String((await c.functions.get_owner({})).result?.value ?? '');
    upgrade = (await c.functions.get_upgrade({})).result ?? {};
  } catch {
    return cancelOnly('This escrow can be upgraded, and it did not say who owns it, so it was not checked. Try again in a minute.');
  }
  const template = String(info.template ?? '');
  if (!Object.hasOwn(UPGRADEABLE_TEMPLATES, template)) return cancelOnly(NOT_OURS);
  const entry = entries.find((u) => u.owner === owner);
  if (!ADDRESS.test(owner) || !entry || (info.owner && String(info.owner) !== owner)) {
    return cancelOnly('This escrow can be upgraded, and its owner is not one this site knows. Don\'t make or take deals there.');
  }
  // review L1: the contract's own rule: an upgrade is pending while one is announced and its window has not ended
  // (an announcement whose window ran out no longer counts); a field that does not read clearly counts as pending
  let announced;
  try {
    const at = BigInt(upgrade.announced_at ?? 0);
    const until = BigInt(upgrade.allowed_until ?? 0);
    const t = BigInt(now ?? await chainNow(provider));
    announced = at > 0n && (until === 0n || t <= until);
  } catch { announced = true; }
  return { ok: true, template, fees: UPGRADEABLE_TEMPLATES[template].fees === true, owner, feeTo: entry.feeTo ?? '', upgradeAnnounced: announced, paused: info.paused === true, info: normalizeInfo(info), upgrade };
}

// review M3: on mainnet, the owner, the upgrade and the pause read the same on a second node before a deal is made
// or taken (a first node that hides an announced upgrade could let new code take the take's allowance)
// (AB-262: and the same code, read from the second node itself)
async function confirmUpgradeableOnSecondNode({ provider, nodeUrl, address, network, rules, first }) {
  let again;
  let code;
  try {
    again = await readUpgradeableEscrow({ provider, address, network, rules });
    code = await readContractState(nodeUrl, address);
  } catch { again = null; }
  if (again && (!code?.exists || code.codeSha256 !== first.codeSha256)) {
    throw new Error('Two nodes disagree about the code of this escrow. Don\'t use it now. Nothing was sent.');
  }
  if (!again?.ok || again.cancelOnly || again.owner !== first.owner || again.template !== first.template || again.paused !== first.paused
    || again.upgradeAnnounced !== first.upgradeAnnounced || String(again.upgrade?.announced_at ?? '') !== String(first.upgrade?.announced_at ?? '')) {
    throw new Error('Two nodes disagree about who owns this escrow or whether it is being upgraded. Don\'t use it now. Nothing was sent.');
  }
}

// AB-262: the wallet can stay open for minutes. Right before a signed transaction leaves, the upgradeable escrow must
// still run the code (and have the switches) checked at the start.
async function confirmSameCode({ nodeUrl, address, codeSha256 }) {
  let now;
  try { now = await readContractState(nodeUrl, address); } catch { now = null; }
  if (!now?.exists) throw new Error('Could not read the escrow\'s code again right before sending. Nothing was sent. Try again in a minute.');
  if (now.codeSha256 !== codeSha256 || !now.flags?.upload || !now.flags?.call || !now.flags?.transaction) throw new Error('The escrow\'s code changed while you were signing. Nothing was sent.');
}

/**
 * Checks an address is a Koinos Tools escrow nobody can change (or a listed upgradeable one running a reviewed build),
 * and reads its info. Returns { ok, reason?, codeSha256, template, info }.
 */
export async function readEscrow({ nodeUrl, provider, address, network, testOnly, upgradeable, upgradeableCode }) {
  if (!ADDRESS.test(String(address))) return { ok: false, reason: 'That is not a Koinos address.' };
  const rules = { testOnly, upgradeable, upgradeableCode };
  const pin = escrowNotAllowed(network, address, rules);
  if (pin) return { ok: false, reason: pin };
  // a test pick on a node that is really mainnet (e.g. ?rpc=https://api.koinos.io): nothing is read there, not even
  // the pinned mainnet escrow (AB-154: a test pick never shows real deals as if they were test ones)
  if (network !== 'mainnet' && typeof provider?.getChainId === 'function') {
    let chainId = null;
    try { chainId = await provider.getChainId(); } catch { /* refused below */ }
    if (typeof chainId !== 'string' || !chainId) return { ok: false, reason: 'The node did not give its chain id.' };
    if (isMainnetChainId(chainId)) return { ok: false, reason: 'This node is Koinos mainnet, but a test network was picked. Pick Koinos mainnet to use the real escrow.' };
  }
  const state = await readContractState(nodeUrl, address);
  if (!state.exists) return { ok: false, reason: 'No contract at this address on this network.' };
  const template = TEMPLATE_CODE[state.codeSha256];
  const unsafe = !state.flags?.upload || !state.flags?.call || !state.flags?.transaction;
  if (!template) {
    // AB-165: not a published build; a listed upgradeable escrow is trusted by its address and owner instead
    const u = await readUpgradeableEscrow({ provider, address, network, rules });
    if (!u.ok) return { ok: false, codeSha256: state.codeSha256, reason: u.reason };
    // AB-262: only a build reviewed here; other code gets nothing, not even a cancel (it would run with the signer's authority)
    const reviewed = reviewedCode(rules);
    if (!Object.hasOwn(reviewed, state.codeSha256) || (!u.cancelOnly && reviewed[state.codeSha256] !== u.template)) {
      return { ok: false, codeSha256: state.codeSha256, template: '', upgradeable: true, reason: UNREVIEWED_CODE(state.codeSha256) };
    }
    // not ok for anything but a maker's cancel (sendEscrowAction allows that one): callers that only check ok refuse it
    if (u.cancelOnly) return { ok: false, codeSha256: state.codeSha256, template: '', upgradeable: true, cancelOnly: true, reason: u.reason, info: {} };
    if (unsafe) return { ok: false, codeSha256: state.codeSha256, template: u.template, reason: 'This escrow was not deployed the safe way: its key could still act for it. Don\'t use it.' };
    return { ok: true, codeSha256: state.codeSha256, template: u.template, upgradeable: true, fees: u.fees, owner: u.owner, feeTo: u.feeTo, upgradeAnnounced: u.upgradeAnnounced, paused: u.paused, info: u.info, upgrade: u.upgrade };
  }
  if (unsafe) {
    return { ok: false, codeSha256: state.codeSha256, template, reason: 'This escrow was not deployed the safe way: its key could still act for it. Don\'t use it.' };
  }
  // not the pinned mainnet escrow (checked by hand when it was pinned): its history must show it was set up honestly
  if (!(network === 'mainnet' && address === DEPLOYMENTS.mainnet)) {
    const h = await checkEscrowHistory(provider, address);
    if (!h.ok) return { ok: false, codeSha256: state.codeSha256, template, reason: h.reason };
  }
  const { result } = await readContract(address, provider).functions.get_info({});
  return { ok: true, codeSha256: state.codeSha256, template, upgradeable: false, fees: false, info: normalizeInfo(result) };
}

const fromBase64 = (text) => utils.decodeBase64url(String(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));

/**
 * Was this escrow set up honestly? Other code uploaded to the account BEFORE the escrow code could have written a
 * deal into its storage, which the escrow code would later pay out from other makers' deposits (AB-101). Reads the
 * account's history from the start: the FIRST code ever uploaded there must be a published escrow build with all
 * three "authorizes" switches on (after that upload nothing but the escrow's own code can ever run there).
 * Returns { ok, reason? }. Needs a node with the account history service. Limit: it sees the uploads the history
 * service lists under this account; an upload paid by another account might not be listed there. That is why the
 * mainnet escrow is pinned by address (checked by hand) and this check is only an extra guard for test networks.
 */
export async function checkEscrowHistory(provider, address, { pageSize = 100, maxPages = 20 } = {}) {
  let seq = 0;
  for (let page = 0; page < maxPages; page++) {
    let answer;
    try {
      answer = await provider.call('account_history.get_account_history', { address, seq_num: String(seq), limit: pageSize, ascending: true, irreversible: false });
    } catch {
      return { ok: false, reason: 'Could not read this escrow\'s history from the node, so it can\'t be checked that it was set up honestly. Try another node.' };
    }
    const values = Array.isArray(answer?.values) ? answer.values : [];
    for (const v of values) {
      const trx = v?.trx;
      if (!trx?.transaction || trx.receipt?.reverted) continue;
      for (const op of trx.transaction.operations ?? []) {
        const up = op?.upload_contract;
        if (!up || up.contract_id !== address) continue;
        let sha = '';
        try { sha = await sha256Hex(fromBase64(up.bytecode ?? '')); } catch { sha = ''; }
        const sealed = up.authorizes_call_contract === true && up.authorizes_transaction_application === true && up.authorizes_upload_contract === true;
        if (TEMPLATE_CODE[sha] && sealed) return { ok: true };
        if (TEMPLATE_CODE[sha]) return { ok: false, reason: 'The escrow code was first put here without being sealed, so its key could have run other code there. Don\'t use it.' };
        return { ok: false, reason: 'Other code was put at this address before the escrow code, so a hidden deal could be stored in it. Don\'t use it.' };
      }
    }
    if (values.length < pageSize) break;
    const last = Number(values.at(-1)?.seq_num ?? NaN);
    if (!Number.isSafeInteger(last) || last < seq) break;
    seq = last + 1;
  }
  return { ok: false, reason: 'The escrow\'s upload was not found in its history, so it can\'t be checked that it was set up honestly.' };
}

function normalizeInfo(r = {}) {
  return { template: r.template ?? '', dealCount: BigInt(r.deal_count ?? 0), maxDays: Number(r.max_days ?? 0) };
}

export function normalizeDeal(d = {}) {
  return {
    id: BigInt(d.id ?? 0),
    maker: d.maker ?? '',
    taker: d.taker ?? '',
    giveToken: d.give_token ?? '',
    giveAmount: BigInt(d.give_amount ?? 0),
    getToken: d.get_token ?? '',
    getAmount: BigInt(d.get_amount ?? 0),
    deadline: Number(d.deadline ?? 0),
    note: d.note ?? '',
    state: STATE[d.state ?? 0] ?? 'unknown',
    createdAt: Number(d.created_at ?? 0),
    closedAt: Number(d.closed_at ?? 0),
    takenBy: d.taken_by ?? '',
    cancelledTo: d.cancelled_to ?? '', // version 2: where a cancelled deal's tokens went ('' on version 1)
    // AB-164, an escrow that takes fees (afp-escrow/1), once taken: fee_give came out of give_amount (the taker got
    // the rest), fee_get was paid by the taker on top of get_amount, both to fee_to. 0 and '' on every other escrow.
    feeGive: BigInt(d.fee_give ?? 0),
    feeGet: BigInt(d.fee_get ?? 0),
    feeTo: d.fee_to ?? '',
  };
}

export async function readDeal({ provider, address, id }) {
  const { result } = await readContract(address, provider).functions.get_deal({ id: String(id) });
  return normalizeDeal(result);
}

/** Newest deals first (or oldest first), up to 50. */
export async function listDeals({ provider, address, start = 0n, limit = 50, descending = true }) {
  const { result } = await readContract(address, provider).functions.get_deals({ start: String(start), limit, descending });
  return (result?.deals ?? []).map(normalizeDeal);
}

/** Deals an account made, or was named in, or took; newest first by default, up to 50. */
export async function listAccountDeals({ provider, address, account, start = 0n, limit = 50, descending = true }) {
  const { result } = await readContract(address, provider).functions.get_account_deals({ account, start: String(start), limit, descending });
  return (result?.deals ?? []).map(normalizeDeal);
}

/**
 * Every open deal in an escrow, newest first, read page by page (read only): who still has tokens in it. Returns
 * { deals, complete }; complete is false when it stopped after `maxPages` pages of 50 or the node went in circles.
 * `list` stands in for listDeals in tests.
 */
export async function listOpenDeals({ provider, address, maxPages = 40, list = listDeals }) {
  const deals = [];
  let start = 0n;
  for (let page = 0; page < maxPages; page++) {
    const got = await list({ provider, address, start, limit: 50, descending: true });
    for (const d of got) if (d.state === 'open') deals.push(d);
    if (got.length < 50) return { deals, complete: true };
    const last = got.at(-1).id;
    if (typeof last !== 'bigint' || (start !== 0n && last >= start)) return { deals, complete: false };
    if (last <= 1n) return { deals, complete: true };
    start = last - 1n;
  }
  return { deals, complete: false };
}

/**
 * "My deals": the deals an account made or took, newest first, up to `want`; then, apart, open deals that only name
 * it as the taker (up to `want`). Version 1 lists every deal that names an account, so anyone can push a person's
 * own deals out of the newest 50 with cheap deals naming them (AB-111): this reads up to `maxPages` pages of 50 back
 * and keeps the account's own deals first. `list` stands in for listAccountDeals in tests.
 */
export async function listMyDeals({ provider, address, account, want = 20, maxPages = 10, list = listAccountDeals }) {
  const own = [];
  const named = [];
  let start = 0n;
  for (let page = 0; page < maxPages && own.length < want; page++) {
    const deals = await list({ provider, address, account, start, limit: 50, descending: true });
    for (const d of deals) {
      if (d.maker === account || d.takenBy === account) { if (own.length < want) own.push(d); }
      else if (d.state === 'open' && d.taker === account && named.length < want) named.push(d);
    }
    if (deals.length < 50) break;
    const last = deals.at(-1).id;
    if (typeof last !== 'bigint' || last <= 1n || (start !== 0n && last >= start)) break; // the end, or a node going in circles
    start = last - 1n;
  }
  return { own, named };
}

/**
 * A token's name, symbol, decimals, and whether it has KCS-4 approve (then the page adds an approve
 * step before the escrow pulls the tokens). Unknown tokens throw.
 */
export async function readTokenMeta(nodeUrl, provider, token) {
  if (!ADDRESS.test(String(token))) throw new Error('That is not a token address.');
  const info = await readTokenInfo(nodeUrl, token);
  let approve = false;
  try {
    const args = utils.encodeBase64url(new Uint8Array([0x0a, 25, ...utils.decodeBase58(token), 0x12, 25, ...utils.decodeBase58(token)]));
    await provider.readContract({ contract_id: token, entry_point: 0x32f09fa1, args });
    approve = true;
  } catch {
    approve = false;
  }
  const decimals = Number(info.decimals ?? 0);
  // A token can say anything: a huge number of decimals would freeze the page in 10n ** decimals.
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > MAX_DECIMALS) throw new Error(`This token says it has ${String(info.decimals).slice(0, 12)} decimals, which no real token has.`);
  return { address: token, symbol: safeSymbol(info.symbol), name: plain(info.name).slice(0, 40), decimals, approve };
}

// The price of 1 "give" token in "get" tokens, for showing a deal like an order. BigInt math, cut (not
// rounded) to about 6 significant digits; a price too small to show says so instead of showing 0.
export function unitPrice(giveAmount, giveDecimals, getAmount, getDecimals) {
  const give = BigInt(giveAmount);
  if (give <= 0n) return null;
  const scale = 10n ** 12n;
  const q = (BigInt(getAmount) * 10n ** BigInt(giveDecimals) * scale) / (give * 10n ** BigInt(getDecimals));
  if (q === 0n) return BigInt(getAmount) === 0n ? '0' : 'less than 0.000000000001';
  const whole = q / scale;
  const frac = (q % scale).toString().padStart(12, '0');
  const digits = whole > 0n ? Math.max(0, 6 - whole.toString().length) : frac.search(/[1-9]/) + 6;
  const cut = frac.slice(0, Math.min(12, digits)).replace(/0+$/, '');
  return cut ? `${whole}.${cut}` : whole.toString();
}

// ---------- fees of an upgradeable escrow (AB-164) ----------

/** The fees a take of deal `id` by `taker` pays now, as the escrow says: { feeGive, feeGet, feeTo }. */
export async function readTakeFees({ provider, address, id, taker }) {
  const { result } = await readContract(address, provider).functions.get_take_fees({ id: String(id), taker });
  return { feeGive: BigInt(result?.fee_give ?? 0), feeGet: BigInt(result?.fee_get ?? 0), feeTo: String(result?.fee_to ?? '') };
}

/**
 * The fee settings in force now: { bps, feeTo, caps: { token: cap in base units } } (AB-261, AB-265). Throws when the
 * escrow does not say them clearly.
 */
export async function readFeeSettings({ provider, address }) {
  const { result } = await readContract(address, provider).functions.get_settings({});
  const c = result?.current;
  if (!c) throw new Error('The escrow did not say its fee settings.');
  const caps = {};
  for (const x of c.caps ?? []) caps[String(x.token)] = BigInt(x.cap);
  return { bps: BigInt(c.fee_bps ?? 0), feeTo: String(c.fee_to ?? ''), caps };
}

/**
 * '' when the fees are within the escrow's limit and name a fee wallet, else why not. The limit is counted as the
 * contract counts it (AB-261): 0.15% of each side rounded up to a whole unit, then the token's cap when settings
 * (readFeeSettings) are given. feeTo: the fee wallet published for this escrow. The maker may be the fee wallet: the
 * contract charges that take as any other.
 */
export function takeFeeProblem(deal, fees, feeTo = '', settings = null) {
  if (!fees || typeof fees.feeGive !== 'bigint' || typeof fees.feeGet !== 'bigint' || fees.feeGive < 0n || fees.feeGet < 0n) return 'The escrow did not say this take\'s fees clearly.';
  const most = (amount, token) => maxTakeFee(amount, settings?.caps?.[token] ?? 0n, settings?.bps ?? ESCROW_FEE_BPS);
  if (fees.feeGive > maxTakeFee(deal.giveAmount) || fees.feeGet > maxTakeFee(deal.getAmount)) return 'The escrow asks a fee above 0.15% of a side of this deal.';
  if (fees.feeGive > most(deal.giveAmount, deal.giveToken) || fees.feeGet > most(deal.getAmount, deal.getToken)) return 'The escrow asks a fee above its own rate or cap for a token of this deal.';
  if ((fees.feeGive > 0n || fees.feeGet > 0n) && !ADDRESS.test(fees.feeTo)) return 'The escrow\'s fee wallet is not a clear address.';
  // review L2: a published fee wallet for this escrow: fees go there only
  if ((fees.feeGive > 0n || fees.feeGet > 0n) && feeTo && fees.feeTo !== feeTo) return 'The escrow\'s fee goes to a different wallet than the one published for it.';
  return '';
}

/** The fee lines a taker reads before a take on an escrow that takes fees. */
export function takeFeeLines(deal, fees, metas = {}) {
  if (!fees || (fees.feeGive === 0n && fees.feeGet === 0n)) return ['No fee on this take.'];
  const lines = [];
  if (fees.feeGet > 0n) lines.push(`You pay a fee of ${amountText(fees.feeGet, metas[deal.getToken], deal.getToken)} on top, to ${fees.feeTo}.`);
  if (fees.feeGive > 0n) lines.push(`A fee of ${amountText(fees.feeGive, metas[deal.giveToken], deal.giveToken)} comes out of what you get, to ${fees.feeTo}: you get ${amountText(deal.giveAmount - fees.feeGive, metas[deal.giveToken], deal.giveToken)}.`);
  return lines;
}

const sameFees = (a, b) => a.feeGive === b.feeGive && a.feeGet === b.feeGet && a.feeTo === b.feeTo;

// ---------- plain words ----------

const plain = (s) => String(s ?? '').replace(/[^\x20-\x7e]/g, '?');
/** A token's own symbol, made safe to put in a sentence (AB-117): at most 12 characters, only A-Z a-z 0-9 . _ -
 *  (a token can name itself anything, even a whole "this token is verified" sentence). */
export const safeSymbol = (s) => String(s ?? '').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 12) || '?';
const tokenLabel = (meta, address) => (meta ? safeSymbol(meta.symbol) : address);
// the symbol is only what a token calls itself: this line says which token each one really is (AB-117)
const tokensLine = (pairs) => {
  const named = pairs.filter(([meta]) => meta).map(([meta, address]) => `${safeSymbol(meta.symbol)} is the token at ${address}`);
  return named.length ? `Tokens: ${named.join('; ')}. Check these addresses, not the names: anyone can make a token with any name.` : '';
};
const amountText = (value, meta, address) => (meta ? `${formatAmount(value, meta.decimals)} ${tokenLabel(meta, address)}` : `${value} base units of ${address}`);

export function timeLeft(ms) {
  if (ms <= 0) return 'no time';
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} hour${hours === 1 ? '' : 's'}`;
  const days = Math.floor(hours / 24);
  return `${days} days`;
}

/**
 * A deal in plain words. metas: { [token address]: meta }. now: chain time in ms.
 * viewer: the connected wallet, if any. Returns { status, lines, canTake, canCancel, why }.
 */
export function describeDeal(deal, metas = {}, now = Date.now(), viewer = '') {
  const give = amountText(deal.giveAmount, metas[deal.giveToken], deal.giveToken);
  const get = amountText(deal.getAmount, metas[deal.getToken], deal.getToken);
  const lines = [`Deal ${deal.id}: ${deal.maker} gives ${give} and wants ${get} for it.`];
  lines.push(deal.taker ? `Only ${deal.taker} can take it.` : 'Anyone can take it.');
  const tokens = tokensLine([[metas[deal.giveToken], deal.giveToken], [metas[deal.getToken], deal.getToken]]);
  if (tokens) lines.push(tokens);
  if (deal.note) lines.push(`Note from the maker: "${plain(deal.note)}"`);
  const expired = now >= deal.deadline;
  let status;
  if (deal.state === 'done') status = `Done: ${deal.takenBy} took it, and both sides got their tokens.${deal.feeGive > 0n || deal.feeGet > 0n ? ` Fees paid to ${deal.feeTo}: ${amountText(deal.feeGet ?? 0n, metas[deal.getToken], deal.getToken)} and ${amountText(deal.feeGive ?? 0n, metas[deal.giveToken], deal.giveToken)}.` : ''}`;
  else if (deal.state === 'cancelled') status = deal.cancelledTo && deal.cancelledTo !== deal.maker
    ? `Cancelled: the maker sent their ${give} to ${deal.cancelledTo}.` : `Cancelled: the maker's ${give} went back to the maker.`;
  else if (expired) status = 'Expired: it can no longer be taken. Anyone can send the maker\'s tokens back.';
  else status = `Open for ${timeLeft(deal.deadline - now)} more (until ${new Date(deal.deadline).toISOString().replace('T', ' ').slice(0, 16)} UTC).`;
  const open = deal.state === 'open';
  const isMaker = viewer && viewer === deal.maker;
  const allowed = !deal.taker || deal.taker === viewer;
  const canTake = open && !expired && !isMaker && (!viewer || allowed);
  const canCancel = open && (expired || !viewer || isMaker);
  let why = '';
  if (open && !expired && viewer && !isMaker && !allowed) why = 'This deal is for another wallet.';
  return { status, lines, canTake, canCancel, why };
}

// ---------- the forms ----------

/**
 * The maker's form -> { args, problems }. form: { maker, taker, giveToken, giveAmount, getToken,
 * getAmount, days, note }; metas: token info for both tokens; now: chain time in ms.
 */
export function readCreateForm(form, metas = {}, now = Date.now()) {
  const problems = [];
  const maker = String(form.maker ?? '').trim();
  const taker = String(form.taker ?? '').trim();
  const giveToken = String(form.giveToken ?? '').trim();
  const getToken = String(form.getToken ?? '').trim();
  const note = String(form.note ?? '').trim();
  if (!ADDRESS.test(maker)) problems.push('Your wallet: connect Kondor and pick the wallet that gives the tokens.');
  if (taker && isAddressTypo(taker)) problems.push('Who can take it: that address has a typo (its checksum does not match). Copy it again.');
  else if (taker && !isKoinosAddress(taker)) problems.push('Who can take it: paste one wallet address, or leave it empty for anyone.');
  if (taker && taker === maker) problems.push('Who can take it: that is your own wallet. Paste the other person\'s wallet.');
  if (!ADDRESS.test(giveToken)) problems.push('You give: pick a token.');
  if (!ADDRESS.test(getToken)) problems.push('You get: pick a token.');
  if (giveToken && giveToken === getToken) problems.push('The two tokens must be different.');
  let giveAmount = 0n;
  let getAmount = 0n;
  const gm = metas[giveToken];
  const tm = metas[getToken];
  if (ADDRESS.test(giveToken) && !gm) problems.push('You give: that token could not be read on this network.');
  if (ADDRESS.test(getToken) && !tm) problems.push('You get: that token could not be read on this network.');
  if (gm) {
    try { giveAmount = parseAmount(form.giveAmount, gm.decimals); } catch (e) { problems.push(`You give: ${e.message}.`); }
  }
  if (tm) {
    try { getAmount = parseAmount(form.getAmount, tm.decimals); } catch (e) { problems.push(`You get: ${e.message}.`); }
  }
  const days = Number(String(form.days ?? '').trim());
  if (!(Number.isInteger(days) && days >= 1 && days <= 365)) problems.push('Open for: a whole number of days, 1 to 365.');
  if (note.length > MAX_NOTE || /[^\x20-\x7e]/.test(note)) problems.push('Note: at most 100 plain characters (no emoji or accents).');
  const deadline = BigInt(now) + BigInt(Number.isInteger(days) ? days : 0) * BigInt(DAY_MS);
  const args = {
    maker,
    taker,
    give_token: giveToken,
    give_amount: giveAmount.toString(),
    get_token: getToken,
    get_amount: getAmount.toString(),
    deadline: deadline.toString(),
    note,
  };
  return { args, problems };
}

export function createSummary(args, metas = {}) {
  const give = amountText(args.give_amount, metas[args.give_token], args.give_token);
  const get = amountText(args.get_amount, metas[args.get_token], args.get_token);
  return [
    `You put ${give} into the escrow now.`,
    `${args.taker ? `Only ${args.taker}` : 'Anyone'} can take the deal by paying ${get}. You get that at the same moment they get your tokens.`,
    `Open until ${new Date(Number(args.deadline)).toISOString().replace('T', ' ').slice(0, 16)} UTC. Until it is taken you can cancel and get your tokens back at any time; after that time anyone can send them back to you.`,
    tokensLine([[metas[args.give_token], args.give_token], [metas[args.get_token], args.get_token]]),
  ].filter(Boolean);
}

// ---------- building ----------

async function approveOperation(token, owner, spender, value) {
  const { operation } = await new Contract({ id: token, abi: TOKEN_APPROVE_ABI }).functions.approve({ owner, spender, value: String(value) }, { onlyOperation: true });
  return operation;
}

const clone = (x) => JSON.parse(JSON.stringify(x));

/** [approve?, create]. Pure: nothing is signed or sent. */
export async function buildCreateOperations(escrow, args, giveMeta) {
  const ops = [];
  if (giveMeta?.approve) ops.push(await approveOperation(args.give_token, args.maker, escrow, args.give_amount));
  ops.push((await escrowContract(escrow).functions.create(args, { onlyOperation: true })).operation);
  return clone(ops);
}

/** [approve?, take]. The take names the tokens and amounts the taker reviewed (AB-114): escrow version 2 refuses it
 * unless they are the deal's terms on chain, so a lying node can't change what the taker pays or gets. (Version 1
 * ignores the extra fields; the second-node check covers it.)
 * fees (AB-164, an escrow that takes fees only): { feeGive, feeGet } as readTakeFees said and the taker reviewed. The
 * take names them (fields 8 and 9: the escrow refuses other fees) and the approval covers get_amount + fee_get. */
export async function buildTakeOperations(escrow, deal, taker, getMeta, fees = null) {
  const ops = [];
  if (fees && (typeof fees.feeGive !== 'bigint' || typeof fees.feeGet !== 'bigint' || fees.feeGive < 0n || fees.feeGet < 0n)) throw new Error('The fees of this take are not clear. Nothing was sent.');
  const pay = fees ? BigInt(deal.getAmount) + fees.feeGet : BigInt(deal.getAmount);
  if (getMeta?.approve) ops.push(await approveOperation(deal.getToken, taker, escrow, pay));
  const terms = { give_token: deal.giveToken, give_amount: String(deal.giveAmount), get_token: deal.getToken, get_amount: String(deal.getAmount) };
  const args = { id: String(deal.id), taker, maker: deal.maker, ...terms, ...(fees ? { fee_give: String(fees.feeGive), fee_get: String(fees.feeGet) } : {}) };
  const c = fees ? new Contract({ id: escrow, abi: UPGRADEABLE_ESCROW_ABI }) : escrowContract(escrow);
  ops.push((await c.functions.take(args, { onlyOperation: true })).operation);
  return clone(ops);
}

/** [cancel]. */
export async function buildCancelOperations(escrow, deal) {
  return clone([(await escrowContract(escrow).functions.cancel({ id: String(deal.id) }, { onlyOperation: true })).operation]);
}

/** [cancel_to] (version 2 only): cancel and send the maker's tokens to `to`, another wallet of theirs. */
export async function buildCancelToOperations(escrow, deal, to) {
  return clone([(await escrowContract(escrow).functions.cancel_to({ id: String(deal.id), to }, { onlyOperation: true })).operation]);
}

/** The deploy: one upload, with every "authorizes" switch on, so the contract decides and refuses its key. */
export function buildDeployOperations(escrow, bytecode) {
  return [{
    upload_contract: {
      contract_id: escrow,
      bytecode: utils.encodeBase64url(bytecode),
      abi: JSON.stringify(ESCROW_ABI),
      authorizes_call_contract: true,
      authorizes_transaction_application: true,
      authorizes_upload_contract: true,
    },
  }];
}

// ---------- checking what the wallet signed ----------

// The same bytes in base64 written either way (url-safe or not, with or without '=' padding): a wallet may re-encode.
export const b64 = (v) => String(v ?? '').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function checkHeader(h, payer, expect, refuse) {
  if (h.payer !== payer) refuse('another account pays for it');
  if (h.payee && h.payee !== payer) refuse('another account is its payee');
  if (expect.chainId !== undefined && b64(h.chain_id) !== b64(expect.chainId)) refuse('it is for another chain');
  if (expect.network === 'test' && isMainnetChainId(h.chain_id)) refuse('it is for mainnet');
  if (expect.network === 'mainnet' && !isMainnetChainId(h.chain_id)) refuse('it is not for mainnet');
  if (expect.header) {
    for (const field of ['chain_id', 'rc_limit', 'nonce', 'payer', 'payee', 'operation_merkle_root']) {
      const norm = ['chain_id', 'nonce', 'operation_merkle_root'].includes(field) ? b64 : String;
      if (norm(h[field] ?? '') !== norm(expect.header[field] ?? '')) refuse(`the wallet changed its ${field}`);
    }
  }
}

/** Throws unless tx is exactly `operations`, paid by `payer`, on the expected chain. */
export function verifyTransaction(tx, { payer, operations }, expect = {}) {
  const refuse = (why) => {
    throw new Error(`${REFUSE} (${why}). Nothing was sent.`);
  };
  checkHeader(tx?.header ?? {}, payer, expect, refuse);
  const ops = tx?.operations;
  if (!Array.isArray(ops) || ops.length !== operations.length) refuse('it has a different number of operations');
  if (JSON.stringify(ops) !== JSON.stringify(operations)) refuse('the operations were changed');
}

export async function checkNetwork(provider, network) {
  if (network !== 'mainnet' && network !== 'test') throw new TypeError('network must be "mainnet" or "test"');
  const chainId = await provider.getChainId();
  if (typeof chainId !== 'string' || !chainId) throw new Error('The node did not give its chain id. Nothing was sent.');
  // compared as bytes: another base64 spelling of the mainnet id is still mainnet (audit AB-009)
  if (network === 'mainnet' && !isMainnetChainId(chainId)) throw new Error('This node is not Koinos mainnet, but mainnet was picked. Nothing was sent.');
  if (network === 'test' && isMainnetChainId(chainId)) throw new Error('This node is Koinos MAINNET, but a test chain was picked. Nothing was sent.');
  return chainId;
}

export async function sha256Hex(bytes) {
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Kondor may set its own Mana limit after signing: a whole number above 0, at most the Mana the payer has. */
export function checkWalletRc(rc, available) {
  if (!/^\d+$/.test(String(rc)) || BigInt(rc) <= 0n || BigInt(rc) > BigInt(available)) throw new Error(`${REFUSE} (the wallet set a Mana limit above what the account has). Nothing was sent.`);
  return BigInt(rc);
}

// check(signedTx) throws to stop; it may return the transaction to use instead (see signedAsBuilt).
export function checkedSigner(signer, check) {
  return {
    getAddress: () => signer.getAddress(),
    async signTransaction(tx) {
      const signed = await signer.signTransaction(tx);
      const replaced = await check(signed ?? tx);
      return replaced && typeof replaced === 'object' ? replaced : signed;
    },
  };
}

/**
 * Kondor (the real extension) hands back the operations it signed written its own way: key order, base64 padding,
 * default fields left out. Comparing them as text then refuses a transaction that is in fact the one built. What
 * counts is what the signature covers: the id. This rebuilds the id from the wallet's header fields and the
 * operations WE built; only if that is the signed id (and its operation_merkle_root matches) is the transaction
 * kept, with our own operations put back, so what is sent is exactly what was checked. Anything else refuses.
 */
export async function signedAsBuilt(tx, target, expect = {}) {
  try {
    verifyTransaction(tx, target, expect);
    return tx;
  } catch (e) {
    if (!String(e?.message).includes('(the operations were changed)')) throw e;
  }
  const refuse = (why) => {
    throw new Error(`${REFUSE} (${why}). Nothing was sent.`);
  };
  const h = tx.header;
  let rebuilt;
  try {
    rebuilt = await Transaction.prepareTransaction({
      header: { chain_id: h.chain_id, rc_limit: h.rc_limit, nonce: h.nonce, payer: h.payer, ...(h.payee ? { payee: h.payee } : {}) },
      operations: clone(target.operations),
    });
  } catch {
    refuse('the operations were changed');
  }
  if (!tx.id || rebuilt.id !== tx.id || b64(rebuilt.header.operation_merkle_root) !== b64(h.operation_merkle_root)) refuse('the operations were changed');
  return { ...tx, operations: clone(target.operations) };
}

const LOOK_FIRST = 'Look it up in a minute before trying again.';
const RECEIPT_TRIES = 4; // the node that answers may be a block behind the one that saw the block
const RECEIPT_MS = 20_000; // and never longer than this in all: a swap claim may need to be sent again soon

// Sent, but nobody could say whether it worked: never "Done", and never "Nothing was sent".
function unconfirmed(id, retryNote, cause) {
  const error = new Error(`It was sent (transaction ${id}), but the result is not confirmed. ${retryNote}`, { cause });
  error.unconfirmed = true;
  return error;
}

// While the transaction is handed over, only the chain's own refusal means it will not land. A timeout ("context deadline
// exceeded"), a broken answer or words we don't know may still land.
const REFUSALS = new Set(['mana_reserved', 'rc_limit_over_mana', 'rc_limit_too_low', 'out_of_mana', 'koin_locked', 'nonce', 'reverted']);
// The chain's own codes for a transaction it did not take (koinos-proto koinos/chain/error.proto; -206 is the limit of
// waiting transactions). Not here: internal and rpc failures (100, -1000 to -1011, -32603), which say nothing about it.
const isRefusalCode = (c) => (c >= 101 && c <= 108) || (c >= -206 && c <= -200) || (c >= -1014 && c <= -1012);
function chainRefused(error) {
  const text = String(error?.message ?? error);
  let said;
  try { said = JSON.parse(text); } catch { /* plain words */ }
  // a contract may use words like "timed out" or "deadline exceeded" itself: its log makes it a refusal
  if (said?.code === 1 && Array.isArray(said.logs) && said.logs.some((l) => /^transaction reverted/i.test(String(l)))) return true;
  if (/deadline exceeded|time[ds]?[ -]?out/i.test(text)) return false;
  return isRefusalCode(said?.code) || REFUSALS.has(explainError(error)?.kind);
}

// The chain ran it and refused it: nothing moved, but it was sent and its Mana is spent.
function failedOnChain(logs) {
  const list = Array.isArray(logs) ? logs.map(String) : [];
  const error = new Error(`It failed on chain, so nothing changed (the Mana it used is still spent): ${list.join('; ') || 'no reason given'}`);
  error.revertedInBlock = true;
  error.logs = list;
  return error;
}

function within(ms, promise) {
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('The node did not answer in time.')), Math.max(ms, 0)); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/**
 * Waits for the block and reads the block's own receipt. koilib's wait() only says which block holds the transaction:
 * the block can still have reverted it, so nothing moved. Returns the block number only when the block kept it. Throws
 * an error with `revertedInBlock` (nothing changed in that block) or `unconfirmed` (it may have worked).
 */
async function waitUntilLanded({ transaction, provider, waitMs, retryNote, refused }) {
  const { id } = transaction.transaction;
  let blockNumber;
  try { ({ blockNumber } = await transaction.wait('byBlock', waitMs)); } catch (e) { throw unconfirmed(id, retryNote, e); }
  let cause;
  const end = Date.now() + RECEIPT_MS;
  for (let i = 0; i < RECEIPT_TRIES && Date.now() < end; i++) {
    if (i > 0) await new Promise((done) => { setTimeout(done, 1000); });
    let r;
    try { r = await within(end - Date.now(), blockReceipt(provider, id, blockNumber)); } catch (e) { cause = e; continue; }
    if (!r.found) continue;
    if (!r.reverted) return blockNumber;
    throw refused(r.logs);
  }
  throw unconfirmed(id, retryNote, cause);
}

/**
 * Sends a signed, checked transaction and waits until its block kept it: { receipt, blockNumber }. The one place that
 * tells three endings apart: the chain's own refusal of the send (thrown as it is: nothing was sent), an error with
 * `revertedInBlock` (final; refused(logs) makes it), or one with `unconfirmed` (it may have worked; retryNote says what
 * to do). Used by signAndSend below, by the token lock's (tools/token-lock/src/lock.js) and by a gift's free claim.
 */
export async function sendAndWait({ transaction, provider, waitMs, onStep, retryNote = LOOK_FIRST, refused = failedOnChain }) {
  onStep('send');
  let receipt;
  try { receipt = await transaction.send({ broadcast: true }); } catch (e) {
    if (chainRefused(e)) throw e;
    throw unconfirmed(transaction.transaction.id, retryNote, e); // it may have gone through
  }
  if (receipt?.reverted) throw refused(receipt.logs);
  onStep('wait');
  return { receipt, blockNumber: await waitUntilLanded({ transaction, provider, waitMs, retryNote, refused }) };
}

// Builds, dry-runs, signs, checks, sends, waits, and checks the block kept it. Returns { transactionId, blockNumber, rcUsed }.
// rcLimit (optional): a fixed Mana limit instead of the signed dry run. Use it when the transaction carries
// something the node must not see before it is really sent (the dry run hands the node a signed copy).
// beforeSend (optional): runs after the wallet signed and before the transaction leaves; throw to stop.
// retryNote (optional): what to do when the result can't be confirmed (a swap claim should be tried again at once).
export async function signAndSend({ provider, signer, chainId, network, payer, operations, waitMs, onStep, rcLimit, beforeSend, retryNote = LOOK_FIRST }) {
  const target = { payer, operations };
  const verify = (tx, extra) => verifyTransaction(tx, target, { chainId, network, ...extra });
  const transaction = new Transaction({ signer: checkedSigner(signer, (tx) => signedAsBuilt(tx, target, { chainId, network })), provider, options: { chainId, payer } });
  for (const op of operations) await transaction.pushOperation(op);
  verify(transaction.transaction, {});
  let estimate;
  if (rcLimit !== undefined) {
    const { available } = await getMana(provider, payer);
    if (available < BigInt(rcLimit)) throw new Error('The paying account does not have enough Mana. Mana comes from the KOIN an account holds: add some KOIN, wait a minute, and try again. Nothing was sent.');
    await transaction.prepare({ rcLimit: String(rcLimit) });
    estimate = { rcUsed: BigInt(rcLimit) };
  } else {
    onStep('estimate');
    estimate = await estimateMana(transaction);
  }
  verify(transaction.transaction, {});
  const header = { ...transaction.transaction.header };
  const id = transaction.transaction.id;
  onStep('sign');
  const signed = await transaction.sign();
  if (signed && signed !== transaction.transaction) transaction.transaction = signed;
  if (!transaction.transaction.signatures?.length) throw new Error(rcLimit === undefined ? `The wallet did not sign. ${TEST_COPY_NOTE}` : 'The wallet did not sign. Nothing was sent.');
  // Kondor may put its own Mana limit in the header (so a new id). Allowed only up to the Mana the payer has; every
  // other header field must stay, and signedAsBuilt checks the signed id against our own operations.
  const signedRc = String(transaction.transaction.header?.rc_limit ?? '');
  const rcChanged = signedRc !== String(header.rc_limit ?? '');
  if (rcChanged) checkWalletRc(signedRc, (await getMana(provider, payer)).available);
  const wantHeader = rcChanged ? { ...header, rc_limit: signedRc } : header;
  transaction.transaction = await signedAsBuilt(transaction.transaction, target, { chainId, network, header: wantHeader });
  // the id must be the hash of the header we accept (ours, or ours with the wallet's Mana limit)
  const wantId = rcChanged ? (await Transaction.prepareTransaction({ header: { chain_id: header.chain_id, rc_limit: signedRc, nonce: header.nonce, payer: header.payer, ...(header.payee ? { payee: header.payee } : {}) }, operations: clone(operations) })).id : id;
  if (transaction.transaction.id !== wantId) throw new Error(`${REFUSE} (the wallet changed its id). Nothing was sent.`);
  if (beforeSend) await beforeSend();
  const { receipt, blockNumber } = await sendAndWait({ transaction, provider, waitMs, onStep, retryNote });
  return { transactionId: transaction.transaction.id, blockNumber, rcUsed: BigInt(receipt?.rc_used ?? estimate.rcUsed) };
}

export async function chainNow(provider) {
  const head = await provider.getHeadInfo();
  return Number(head?.head_block_time ?? Date.now());
}

export const ACTIONS = Object.freeze({ create: 'Make a deal', take: 'Take a deal', cancel: 'Cancel a deal', cancel_to: 'Cancel a deal to another wallet' });

export const UNVERIFIED_RISK = 'A token that is not on the verified token list runs its own code inside your transaction, '
  + 'and a fake one can take everything in your wallet, not only the deal amount.';

/**
 * Which of a deal's tokens are not on the verified list (mainnet only; on a test chain nothing is real).
 * verified: a Set (or array) of verified token addresses.
 */
export function unverifiedTokens(tokens, network, verified) {
  if (network !== 'mainnet') return [];
  const ok = verified instanceof Set ? verified : new Set(verified ?? []);
  return [...new Set(tokens)].filter((t) => !ok.has(t));
}

const sameDeal = (a, b) => ['maker', 'taker', 'giveToken', 'giveAmount', 'getToken', 'getAmount'].every((k) => String(a[k]) === String(b[k]));

/**
 * The checks made before the wallet opens, as one pure function (tested on its own).
 * action: 'create' | 'take' | 'cancel'; me: the signer; network: 'mainnet' | 'test'.
 * For create: args (rebuilt now) and expect (the reviewed args, or null). For take and cancel: deal (read
 * now) and expect (the deal as it was shown, or null). Throws a plain sentence ending "Nothing was sent."
 */
export function checkBeforeSigning({ action, me, network, verified = [], allowUnverified = false, args = null, deal = null, expect = null }) {
  const isMaker = action === 'create' || deal?.maker === me;
  if (action === 'create') {
    if (expect) {
      for (const k of ['maker', 'taker', 'give_token', 'give_amount', 'get_token', 'get_amount', 'note']) {
        if (String(expect[k] ?? '') !== String(args[k])) throw new Error(`What would be sent differs from what you reviewed (${k}). Press Review again. Nothing was sent.`);
      }
      const drift = BigInt(expect.deadline ?? 0) - BigInt(args.deadline);
      if (drift > 600_000n || drift < -600_000n) throw new Error('The deadline moved since you reviewed it. Press Review again. Nothing was sent.');
    }
  } else if (expect && !sameDeal(deal, expect)) {
    throw new Error('This deal is not the one you were shown. Read it again. Nothing was sent.');
  }
  const tokens = action === 'create' ? [args.give_token, args.get_token] : [deal.giveToken, deal.getToken];
  const risky = unverifiedTokens(tokens, network, verified);
  if (!risky.length) return;
  if (!isMaker && (action === 'cancel' || action === 'cancel_to')) throw new Error(`This deal uses a token that is not on the verified token list (${risky.join(', ')}). Only its maker should cancel it. Nothing was sent.`);
  if (!allowUnverified) throw new Error(`${UNVERIFIED_RISK} Not verified: ${risky.join(', ')}. Nothing was sent.`);
}

/**
 * Checks and sends one escrow action. signer: the person's wallet (it signs and pays).
 * action: 'create' { form } | 'take' { id } | 'cancel' { id } | 'cancel_to' { id, to } (version 2 escrows only: the
 *   maker sends the tokens to another wallet of theirs, e.g. when a token froze the maker's own address).
 * expect: for create, the arguments the person reviewed; for take and cancel, the deal as it was shown.
 *   The action is refused if what would be sent differs (tokens, amounts, sides).
 * verified: verified token addresses (required on mainnet). allowUnverified: the person confirmed the risk
 *   of an unverified token (UNVERIFIED_RISK); a third party can never cancel a deal with one.
 * secondProvider: a provider for a second, independent node (secondNodeFor). Required for a take on mainnet: the deal
 *   is read there too and the take is refused on any difference (AB-114).
 * An escrow that takes fees (AB-164): a take needs expect.feeGive and expect.feeGet, the fees the page showed
 *   (readTakeFees, takeFeeLines); the escrow's own quote must be the same, on the second node too.
 * An upgradeable escrow (AB-165): no deal is made or taken while an upgrade is announced or it is paused.
 * testOnly, upgradeable, upgradeableCode: other UPGRADEABLE_ESCROWS and UPGRADEABLE_CODE lists, for tests only (the
 *   test-only key).
 * Returns { transactionId, blockNumber, rcUsed, deal }.
 */
export async function sendEscrowAction({ provider, nodeUrl, signer, escrow, network, action, form = {}, id, to = '', expect = null, verified = [], allowUnverified = false, waitMs = 90_000, onStep = () => {}, secondProvider = null, secondNodeUrl = '', shown = null, testOnly, upgradeable, upgradeableCode }) {
  if (!provider || !signer || !nodeUrl) throw new TypeError('provider, nodeUrl and signer are required');
  if (!ACTIONS[action]) throw new Error('Unknown action.');
  onStep('check');
  const rules = { testOnly, upgradeable, upgradeableCode };
  const pin = escrowNotAllowed(network, escrow, rules);
  if (pin) throw new Error(`${pin} Nothing was sent.`);
  // a take or a new deal on mainnet needs a second, different node (AB-114): refused before any node is asked anything
  const needsSecond = network === 'mainnet' && (action === 'take' || action === 'create');
  if (needsSecond && (!secondProvider || !secondNodeUrl)) throw new Error('No second node to check this deal with. Nothing was sent.');
  if (needsSecond) {
    const problem = secondNodeProblem(nodeUrl, secondNodeUrl);
    if (problem) throw new Error(`${problem} Nothing was sent.`);
  }
  // a take on mainnet names what the page showed for each token (decimals and symbol), so a node that lied then is caught
  if (network === 'mainnet' && action === 'take' && (!shown || typeof shown !== 'object')) throw new Error('The page did not say how it showed this deal\'s tokens. Read the deal again. Nothing was sent.');
  const checkTokens = (secondProvider && secondNodeUrl) || needsSecond;
  const chainId = await checkNetwork(provider, network);
  const e = await readEscrow({ nodeUrl, provider, address: escrow, network, ...rules });
  // review M2: a listed upgradeable escrow that can't be checked now (owner changed, unclear answers) only lets makers
  // cancel their own deals (a cancel sends no approval)
  const isCancel = action === 'cancel' || action === 'cancel_to';
  if (!e.ok && !(e.cancelOnly && isCancel)) throw new Error(`${e.reason}${e.cancelOnly ? ' Makers can still cancel their deals.' : ''} Nothing was sent.`);
  // AB-165: an announced upgrade or a pause stops new deals and takes (a cancel always goes through)
  if ((action === 'create' || action === 'take') && e.upgradeAnnounced) throw new Error(`${UPGRADE_ANNOUNCED} Nothing was sent.`);
  if ((action === 'create' || action === 'take') && e.paused) throw new Error(`${ESCROW_PAUSED} Nothing was sent.`);
  if (e.upgradeable && !e.cancelOnly && (action === 'create' || action === 'take') && (network === 'mainnet' || (secondProvider && secondNodeUrl))) {
    await confirmUpgradeableOnSecondNode({ provider: secondProvider, nodeUrl: secondNodeUrl, address: escrow, network, rules, first: e });
  }
  // AB-262: a cancel needs no second node (a maker must always get out), but when one was given and it names other code
  // than the first, one of them is lying: stop. A second node that does not answer never blocks a cancel.
  if (e.upgradeable && isCancel && secondNodeUrl) {
    const other = await readContractState(secondNodeUrl, escrow).catch(() => null);
    if (other?.exists && other.codeSha256 !== e.codeSha256) throw new Error('Two nodes disagree about the code of this escrow. Nothing was sent. Try again later or with another node.');
  }
  const me = signer.getAddress();
  const now = await chainNow(provider);
  let operations;
  let created = null;
  let deposits = [];
  if (action === 'create') {
    if (!takesNewDeals(e.template)) throw new Error(`${NO_NEW_DEALS} Nothing was sent.`);
    const tokens = [String(form.giveToken ?? '').trim(), String(form.getToken ?? '').trim()];
    const metas = {};
    for (const t of tokens) {
      if (ADDRESS.test(t) && !metas[t]) metas[t] = await readTokenMeta(nodeUrl, provider, t).catch(() => undefined);
    }
    // the amounts typed are turned into base units with these decimals: confirmed on the second node (AB-114)
    if (checkTokens) await confirmTokensOnSecondNode({ provider: secondProvider, nodeUrl: secondNodeUrl, tokens: tokens.filter((t) => metas[t]), metas, shown: shown ?? {} });
    const { args, problems } = readCreateForm({ ...form, maker: me }, metas, now);
    if (problems.length) throw new Error(problems.join(' '));
    checkBeforeSigning({ action, me, network, verified, allowUnverified, args, expect });
    created = args;
    deposits = [args.give_token];
    operations = await buildCreateOperations(escrow, args, metas[args.give_token]);
  } else {
    const deal = await readDeal({ provider, address: escrow, id });
    if (deal.id === 0n || deal.state === 'unknown') throw new Error('No deal with that number. Nothing was sent.');
    checkBeforeSigning({ action, me, network, verified, allowUnverified, deal, expect });
    const words = describeDeal(deal, {}, now, me);
    if (action === 'take') {
      if (!words.canTake) throw new Error(`${words.why || 'This deal can\'t be taken now.'} ${words.status} Nothing was sent.`);
      const meta = await readTokenMeta(nodeUrl, provider, deal.getToken);
      // AB-164: an escrow that takes fees quotes them for this taker; they must be within its limit and the ones the
      // page showed, and the second node must quote the same
      let fees = null;
      if (e.fees) {
        if (typeof expect?.feeGive !== 'bigint' || typeof expect?.feeGet !== 'bigint') throw new Error('The page did not show this take\'s fees. Read the deal again. Nothing was sent.');
        fees = await readTakeFees({ provider, address: escrow, id: deal.id, taker: me });
        let settings;
        try { settings = await readFeeSettings({ provider, address: escrow }); } catch { throw new Error('Could not read this escrow\'s fee settings. Try again in a minute. Nothing was sent.'); }
        const problem = takeFeeProblem(deal, fees, e.feeTo, settings);
        if (problem) throw new Error(`${problem} Don't take it. Nothing was sent.`);
        if (fees.feeGive !== expect.feeGive || fees.feeGet !== expect.feeGet) throw new Error('The fees changed since you reviewed this deal. Read it again. Nothing was sent.');
        if (network === 'mainnet' || secondProvider) {
          let again;
          try { again = await readTakeFees({ provider: secondProvider, address: escrow, id: deal.id, taker: me }); } catch { again = null; }
          if (!again || !sameFees(fees, again)) throw new Error('Two nodes disagree about this take\'s fees. Don\'t take it. Nothing was sent.');
        }
      }
      operations = await buildTakeOperations(escrow, deal, me, meta, fees);
      // mainnet: the same deal on a second, independent node (AB-114); test networks only when one is given
      if (network === 'mainnet' || secondProvider) await confirmOnSecondNode({ provider: secondProvider, network, escrow, deal });
      // and the same decimals and symbols as the page showed and the first node says (AB-114, page half)
      if (checkTokens) await confirmTokensOnSecondNode({ provider: secondProvider, nodeUrl: secondNodeUrl, tokens: [deal.giveToken, deal.getToken], metas: { [deal.getToken]: meta }, shown: shown ?? {} });
    } else if (action === 'cancel_to') {
      if (e.template === TEMPLATE_V1) throw new Error('This escrow is version 1: it can only cancel back to the maker. Nothing was sent.');
      if (deal.maker !== me || deal.state !== 'open') throw new Error(`Only the maker can do this, while the deal is open. ${words.status} Nothing was sent.`);
      const dest = String(to).trim();
      if (!ADDRESS.test(dest) || dest === escrow) throw new Error('Send it to a Koinos wallet address (not the escrow). Nothing was sent.');
      // the maker types where the tokens go: a typo must never pass (a base58 address carries a checksum)
      if (!utils.isChecksumAddress(dest)) throw new Error('That address has a typo (its checksum does not match). Copy it again. Nothing was sent.');
      operations = await buildCancelToOperations(escrow, deal, dest);
    } else {
      if (!words.canCancel) throw new Error(`Only the maker can cancel before the deadline. ${words.status} Nothing was sent.`);
      operations = await buildCancelOperations(escrow, deal);
    }
  }
  // tokens going in must not be movable by an allowance the escrow's address gave before it was sealed
  if (deposits.length) await assertNoAllowances(provider, escrow, deposits, { network });
  const beforeSend = e.upgradeable ? () => confirmSameCode({ nodeUrl, address: escrow, codeSha256: e.codeSha256 }) : undefined;
  const sent = await signAndSend({ provider, signer, chainId, network, payer: me, operations, waitMs, onStep, beforeSend });
  onStep('confirm');
  let deal = null;
  if (created) {
    // the maker's newest deal with exactly these terms (someone else may have named this wallet meanwhile)
    const mine = await listAccountDeals({ provider, address: escrow, account: me, limit: 10 });
    deal = mine.find((d) => d.maker === me && d.taker === created.taker && d.giveToken === created.give_token
      && String(d.giveAmount) === created.give_amount && d.getToken === created.get_token && String(d.getAmount) === created.get_amount
      && d.note === created.note) ?? null;
  } else {
    deal = await readDeal({ provider, address: escrow, id });
  }
  return { ...sent, deal };
}

/**
 * Deploys the shared escrow from a NEW, empty account (that account's address becomes the escrow's).
 * The code must be a build this repo published. Returns { escrow, transactionId, blockNumber, rcUsed }.
 */
export async function deployEscrow({ provider, nodeUrl, signer, bytecode, network, waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !signer || !nodeUrl || !bytecode) throw new TypeError('provider, nodeUrl, signer and bytecode are required');
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  // mainnet uses only the pinned escrow (DEPLOYMENTS): a new one there would never be used, so none is put there
  if (network === 'mainnet') throw new Error('On Koinos mainnet only the shared escrow is used, so this page does not put a new one there. Nothing was sent.');
  const sha = await sha256Hex(bytecode);
  if (!TEMPLATE_CODE[sha]) throw new Error(`The escrow code is not a build published by Koinos Tools (fingerprint ${sha.slice(0, 12)}…). Reload the page. Nothing was sent.`);
  // only the newest build is ever put on a chain: version 1 is kept only to finish its old deals (AB-154)
  if (!isDeployableBuild(sha)) throw new Error('This is an old escrow build that takes no new deals: only the newest version is put on a chain. Nothing was sent.');
  const escrow = signer.getAddress();
  const state = await readContractState(nodeUrl, escrow);
  if (state.exists) throw new Error('This address already has a contract. Make a NEW, empty account in Kondor for the escrow. Nothing was sent.');
  await checkSetupAccount(provider, escrow, { network });
  const operations = clone(buildDeployOperations(escrow, bytecode));
  const sent = await signAndSend({ provider, signer, chainId, network, payer: escrow, operations, waitMs, onStep });
  onStep('confirm');
  const e = await readEscrow({ nodeUrl, provider, address: escrow });
  if (!e.ok) throw new Error(`Sent (transaction ${sent.transactionId}), but the escrow does not read back as expected yet: ${e.reason}`);
  return { escrow, ...sent };
}

// Plain words for an error. step is the last onStep() value.
export function describeError(error, step) {
  const message = String(error?.message ?? error);
  // it was sent: these say so themselves, and must never become "Nothing was sent"
  if (error?.name === 'SubmitUnknownError' || error?.revertedInBlock || error?.unconfirmed) return message;
  if (message.startsWith(REFUSE)) return `Stopped for your safety: ${message}`;
  if (error?.name === 'ManaError' || /out_of_mana|not enough mana/i.test(message)) {
    return 'The paying account does not have enough Mana. Mana comes from the KOIN an account holds: add some KOIN, wait a minute, and try again. Nothing was sent.';
  }
  if (/from has not authorized transfer|insufficient (balance|allowance)/i.test(message)) {
    return `The token refused to move your tokens: check you hold enough of it. (${message})`;
  }
  if ((step === 'wait' || step === 'confirm') && !/refused|reverted|does not read back/i.test(message)) {
    return 'It was sent, but the node did not confirm it in time. Look the deal up in a minute before trying again.';
  }
  if (error?.fromWallet && ['connect', 'estimate', 'sign'].includes(step) && WALLET_SAID_NO.test(message)) {
    return error?.afterTestRun ? `${saidNoIn(error)} ${TEST_COPY_NOTE}` : `${saidNoIn(error)} Nothing was sent.`;
  }
  return explainError(error)?.message ?? message;
}

export { ENTRY, ESCROW_ABI };
