// FLOUR, the picture book's taxed reward token: set it up, read it (with its tax), and build its calls. Signed in
// the person's own wallet (Kondor): this file never sees a private key unless a signer object is passed in.
// Works in the browser and Node.js.
//
// FLOUR is made like BUN (tools/book-rewards): coins only come from claiming one of its airdrops, once per wallet,
// and its airdrop info reads exactly like BUN's, so the book and its Mana sponsor treat both the same. On top, a
// buy or sell with a pool the owner marked pays a tax (Carl, 2026-12-07: 2% each), and ALL of it goes into the
// FLOUR/BUN pool on A Few Pools: `run` (anyone) swaps half of the waiting tax for BUN and adds both halves. The
// pool shares stay in the token forever: no method takes them out.
//
// Set up = ONE transaction from a NEW, empty wallet account: upload (all three "authorizes" switches on) +
// initialize { name, symbol, decimals, drops, owner, pool, pair, buy_tax_bps, sell_tax_bps }.

import { Contract, Transaction, utils } from 'koilib';
import { readContractState } from '../../wallet-scanner/src/scanner.js';
import { checkAccountAllowances } from '../../allowances/src/sealed.js';
import { listAllowances } from '../../allowances/src/allowances.js';
import { TEMPLATE as REWARD_TEMPLATE, checkSettings, matchesSettings, normalizeInfo, readRewardToken } from '../../book-rewards/src/rewards.js';
import {
  checkHeader, checkNetwork, checkSetupProof, checkedSigner, refuser, sha256Hex, signAndSend,
} from '../../token-lock/src/lock.js';
import { ENTRY, FLOUR_TOKEN_ABI } from './abi.js';
import { FLOUR_CODE, FLOUR_SHA256, FLOUR_TEMPLATE } from './code.js';

export const TEMPLATE = FLOUR_TEMPLATE;
export const TEMPLATE_CODE = FLOUR_CODE;
export const TEMPLATE_SHA256 = FLOUR_SHA256;
export const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
export const MAX_TAX_BPS = 1000;
// A Few Pools' one pool contract on mainnet (every pair lives in it), and the book's BUN on mainnet.
export const MAINNET_POOL = '17JXKTCKbhAemkUnU7414frEXBj2X6DebR';
export const MAINNET_BUN = '1AzD8atS6Y7kg9BNpfvzMiZ2gpRigi6Anc';
// FLOUR as set up on mainnet by Carl, 2026-12-07 (proven, sealed).
export const MAINNET_FLOUR = '13bm6b223bAnXrUfWHSpx6u3RR2eUs1zrb';
const E8 = 10n ** 8n;

// The book's FLOUR (Carl, 2026-12-07): the plentiful coin now, so it gets the bigger airdrops (the ones BUN has),
// taxed 2% on buys and sells with A Few Pools, all of it added to the FLOUR/BUN pool.
export const BOOK_FLOUR = Object.freeze({
  name: 'Flour', symbol: 'FLOUR', decimals: 8,
  drops: [
    { id: 'welcome', amount: 100n * E8, needs_balance: 0n, max_claims: 0n },
    { id: 'holders', amount: 50n * E8, needs_balance: 1n * E8, max_claims: 0n },
    { id: 'bonus-first-coins', amount: 10n * E8, needs_balance: 0n, max_claims: 0n },
    { id: 'bonus-safe', amount: 10n * E8, needs_balance: 0n, max_claims: 0n },
    { id: 'bonus-friends', amount: 10n * E8, needs_balance: 0n, max_claims: 0n },
    { id: 'bonus-your-coin', amount: 20n * E8, needs_balance: 0n, max_claims: 0n },
    { id: 'bonus-night', amount: 30n * E8, needs_balance: 0n, max_claims: 0n },
  ],
  buyTaxBps: 200,
  sellTaxBps: 200,
});

const flourContract = (address, provider, signer) => new Contract({ id: address, abi: FLOUR_TOKEN_ABI, provider, signer });
const big = (v) => BigInt(v ?? 0);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const bps = (v, what) => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > MAX_TAX_BPS) throw new Error(`${what}: a whole number of basis points from 0 to ${MAX_TAX_BPS} (100 = 1%).`);
  return v;
};

/** Checks FLOUR's settings before set up. Throws in plain words. Returns the cleaned settings. */
export function checkFlourSettings(settings = {}, { wallet } = {}) {
  const base = checkSettings(settings);
  const { owner, pool, pair } = settings;
  if (!ADDRESS.test(String(owner))) throw new Error('Owner: pick the wallet that will own the token (your main Kondor account).');
  if (!ADDRESS.test(String(pool))) throw new Error('Pool: the A Few Pools pool contract\'s address.');
  if (!ADDRESS.test(String(pair))) throw new Error('Pair: BUN\'s address.');
  if (wallet && [owner, pool, pair].includes(wallet)) throw new Error('The owner, pool and pair must not be the new token account itself.');
  if (pool === pair) throw new Error('The pool and the pair must be different addresses.');
  return { ...base, owner, pool, pair, buyTaxBps: bps(settings.buyTaxBps, 'Buy tax'), sellTaxBps: bps(settings.sellTaxBps, 'Sell tax') };
}

const dropArg = (d) => ({ id: d.id, amount: String(d.amount), needs_balance: String(d.needs_balance), max_claims: String(d.max_claims), claims: '0' });

/** The two set-up operations. */
export async function buildFlourSetupOperations({ wallet, bytecode, settings }) {
  if (!ADDRESS.test(String(wallet))) throw new Error('Pick the new token account.');
  const s = checkFlourSettings(settings, { wallet });
  const upload = {
    upload_contract: {
      contract_id: wallet,
      bytecode: utils.encodeBase64url(bytecode),
      abi: JSON.stringify(FLOUR_TOKEN_ABI),
      authorizes_call_contract: true,
      authorizes_transaction_application: true,
      authorizes_upload_contract: true,
    },
  };
  const { operation } = await flourContract(wallet).functions.initialize({
    name: s.name, symbol: s.symbol, decimals: s.decimals, drops: s.drops.map(dropArg),
    owner: s.owner, pool: s.pool, pair: s.pair, buy_tax_bps: s.buyTaxBps, sell_tax_bps: s.sellTaxBps,
  }, { onlyOperation: true });
  return [upload, operation];
}

/** Throws unless tx is exactly the set-up that was built: upload + initialize, paid by the token address. */
export function verifyFlourSetupTransaction(tx, { wallet, operations }, expect = {}) {
  checkHeader(tx?.header ?? {}, wallet, expect, refuser);
  const ops = tx?.operations;
  if (!Array.isArray(ops) || ops.length !== 2) refuser('it must have exactly two operations: upload and set up');
  const up = ops[0]?.upload_contract;
  if (!up || Object.keys(ops[0]).length !== 1) refuser('the first operation is not the upload');
  if (up.contract_id !== wallet) refuser('it uploads to another address');
  if (up.authorizes_call_contract !== true || up.authorizes_transaction_application !== true || up.authorizes_upload_contract !== true) {
    refuser('a safety switch is off: the address\'s key could still act for the token');
  }
  if (!same(ops, operations)) refuser('the operations were changed');
}

/** Plain tax info from the chain's answer. */
export function normalizeTax(r = {}) {
  return {
    owner: r.owner ?? '', pool: r.pool ?? '', pair: r.pair ?? '',
    buyTaxBps: Number(r.buy_tax_bps ?? 0), sellTaxBps: Number(r.sell_tax_bps ?? 0), maxTaxBps: Number(r.max_tax_bps ?? 0), maxRunBps: Number(r.max_run_bps ?? 0),
    marked: [...(r.marked ?? [])], waiting: big(r.waiting), pairLeft: big(r.pair_left), runs: big(r.runs), flourTaxed: big(r.flour_taxed),
    flourSwapped: big(r.flour_swapped), pairBought: big(r.pair_bought), lpShares: big(r.lp_shares), flourToLp: big(r.flour_to_lp), pairToLp: big(r.pair_to_lp),
    lastRunHeight: big(r.last_run_height),
  };
}

/** Marked (taxed) pools other than FLOUR's own pool (audit AB-126). [] means only the real pool is taxed. */
export function otherMarkedPools(tax) {
  return [...new Set((tax?.marked ?? []).map(String))].filter((m) => m !== String(tax?.pool ?? ''));
}

/**
 * BUN allowances the FLOUR address has given (audit AB-026). Its key could have approved a spender before the
 * token was sealed, and that spender could later pull the BUN waiting for runs. The one allowance FLOUR gives
 * itself is to its own pool, during a run (set back to 0 at the end), so only other spenders count. Pool shares
 * have no allowances: A Few Pools moves shares only when `from` signs, and sealed FLOUR signs only its own calls.
 * Returns { rows: [{ token, spender, value }], complete }.
 */
export async function flourAllowances(provider, address, tax, { list = listAllowances } = {}) {
  if (!ADDRESS.test(String(tax?.pair ?? ''))) return { rows: [], complete: false };
  const a = await list(provider, tax.pair, address);
  const rows = a.allowances.filter((r) => r.spender !== tax.pool).map((r) => ({ token: tax.pair, spender: r.spender, value: r.value }));
  return { rows, complete: Boolean(a.supported && a.complete && a.named !== false) };
}

/**
 * Reads FLOUR: { exists, isFlour, knownTemplate, codeSha256, sealed, proven, info, tax, allowances, reason }.
 * Use it only when knownTemplate, sealed and proven are all true. proven also needs no BUN allowance given by
 * the FLOUR address to anyone but its pool (AB-026), and no marked pool but its own (AB-126). FLOUR is an
 * educational demo token: pages call it "checked", never "proven".
 */
export async function readFlour({ provider, nodeUrl }, address, deps = {}) {
  if (!ADDRESS.test(String(address))) return { exists: false, reason: 'That is not a Koinos address.' };
  const state = await readContractState(nodeUrl, address);
  if (!state.exists) return { exists: false, reason: 'No contract at this address.' };
  const knownTemplate = TEMPLATE_CODE[state.codeSha256] ?? null;
  const sealed = Boolean(state.flags?.call && state.flags?.transaction && state.flags?.upload);
  const base = { exists: true, isFlour: Boolean(knownTemplate), knownTemplate, codeSha256: state.codeSha256, sealed, proven: false };
  if (!knownTemplate) return { ...base, reason: 'This contract\'s code is not the FLOUR token published by Koinos Tools.' };
  const c = flourContract(address, provider);
  const info = normalizeInfo((await c.functions.get_reward_info({})).result);
  if (!info.template) return { ...base, notSetUp: true, info, reason: 'This token is not set up yet.' };
  const tax = normalizeTax((await c.functions.get_tax_info({})).result);
  if (!sealed) return { ...base, info, tax, reason: 'It was uploaded with a safety switch off: its key could still act for it.' };
  let proof;
  try {
    proof = await checkSetupProof(provider, address, info, { initializeEntry: ENTRY.initialize, codes: TEMPLATE_CODE });
  } catch (e) {
    proof = { ok: false, reason: `Its set-up could not be checked on this node (${e.message}).` };
  }
  if (!proof.ok) return { ...base, info, tax, reason: `${proof.reason} Do not use it: it may hold fake balances.` };
  let allowances;
  try {
    allowances = await flourAllowances(provider, address, tax, deps);
  } catch (e) {
    allowances = { rows: [], complete: false, error: e.message };
  }
  // Audit AB-126: the FLOUR owner can mark any contract as a taxed pool (the sealed code allows it). FLOUR counts as
  // checked only while its own pool is the one marked contract; anything else is taxed on every move in or out.
  const others = otherMarkedPools(tax);
  if (others.length) {
    return { ...base, info, tax, markedOthers: others, reason: `The FLOUR owner marked ${others.join(', ')} as a taxed pool besides its own pool: every FLOUR move to or from it is taxed, and contracts that need the exact amount can't pay FLOUR out. Do not use FLOUR there.` };
  }
  if (allowances.rows.length) {
    const r = allowances.rows[0];
    return { ...base, info, tax, allowances, allowanceProblem: true, reason: `The FLOUR address gave ${r.spender} permission to move its BUN (${r.value} base units): that spender could take the BUN waiting for runs. Do not trust it.` };
  }
  if (!allowances.complete) {
    return { ...base, info, tax, allowances, allowanceProblem: true, reason: 'Could not check which BUN allowances the FLOUR address has given (the node did not list them all). Try another node.' };
  }
  return { ...base, proven: true, info, tax, allowances };
}

/** True when FLOUR read from the chain has exactly these (checked) settings. */
export function matchesFlourSettings(read, want) {
  if (!read?.tax || !matchesSettings(read.info, want)) return false;
  const t = read.tax;
  return t.owner === want.owner && t.pool === want.pool && t.pair === want.pair && t.buyTaxBps === want.buyTaxBps &&
    t.sellTaxBps === want.sellTaxBps && same(t.marked, [want.pool]);
}

/**
 * Sets up FLOUR. signer is a NEW, empty wallet account (it signs and pays the Mana; after this its key can do
 * nothing for the token). Refused when the account has given token allowances, or the pair is not a contract.
 */
export async function setupFlour({ provider, nodeUrl, signer, bytecode, settings, network, extraTokens = [], waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !signer || !nodeUrl || !bytecode) throw new TypeError('provider, nodeUrl, signer and bytecode are required');
  const wallet = signer.getAddress();
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const sha = await sha256Hex(bytecode);
  if (!TEMPLATE_CODE[sha]) throw new Error(`The FLOUR code is not a build published by Koinos Tools (fingerprint ${sha.slice(0, 12)}…). Nothing was sent.`);
  const want = checkFlourSettings(settings, { wallet });
  const state = await readContractState(nodeUrl, wallet);
  if (state.exists) throw new Error('This address already has a contract. Create a NEW, empty account in Kondor for the token, and pick it. Nothing was sent.');
  // On mainnet the pool and the pair are fixed forever at set up: only A Few Pools' pool and the book's proven BUN.
  if (network === 'mainnet' && (want.pool !== MAINNET_POOL || want.pair !== MAINNET_BUN)) {
    throw new Error(`On mainnet FLOUR pairs only with BUN (${MAINNET_BUN}) on A Few Pools (${MAINNET_POOL}). Nothing was sent.`);
  }
  const pairRead = await readRewardToken({ provider, nodeUrl }, want.pair);
  if (!pairRead.proven || !pairRead.sealed || pairRead.knownTemplate !== REWARD_TEMPLATE) {
    throw new Error('The pair must be a checked Koinos Tools reward token (BUN). Nothing was sent.');
  }
  for (const [what, address] of [['pool', want.pool], ['pair (BUN)', want.pair]]) {
    const s = await readContractState(nodeUrl, address);
    if (!s.exists) throw new Error(`There is no contract at the ${what} address ${address}. Nothing was sent.`);
  }
  const allowances = await checkAccountAllowances(provider, wallet, { network, extraTokens });
  if (allowances.rows.length) throw new Error(`This account has given ${allowances.rows.length} token allowance(s). Create a NEW account in Kondor for the token. Nothing was sent.`);
  if (!allowances.complete) throw new Error('Could not check this account for token allowances on this node. Try again, or use a node with account history. Nothing was sent.');
  const operations = JSON.parse(JSON.stringify(await buildFlourSetupOperations({ wallet, bytecode, settings })));
  const verify = (tx, extra) => verifyFlourSetupTransaction(tx, { wallet, operations }, { chainId, network, ...extra });
  const transaction = new Transaction({ signer: checkedSigner(signer, (tx) => verify(tx, {})), provider, options: { chainId, payer: wallet } });
  for (const o of operations) await transaction.pushOperation(o);
  verify(transaction.transaction, {});
  const sent = await signAndSend(transaction, verify, onStep, waitMs);
  onStep('confirm');
  const read = await readFlour({ provider, nodeUrl }, wallet);
  if (!read.isFlour || !read.sealed || !read.proven || read.notSetUp || !matchesFlourSettings(read, want)) {
    throw new Error(`Sent (transaction ${sent.transactionId}), but the token does not read back as expected yet. Check it again in a minute.`);
  }
  return { wallet, ...sent, read };
}

/** The `run` operation: anyone may send it; it adds part of the waiting tax to the FLOUR/BUN pool. */
export async function buildRun({ token }) {
  if (!ADDRESS.test(String(token))) throw new Error('Token: not a Koinos address.');
  return (await flourContract(token).functions.run({}, { onlyOperation: true })).operation;
}

/** Owner calls: lower the taxes, mark or unmark a pool, hand over or give up the owner role. */
export async function buildOwnerCall({ token, action, args }) {
  if (!ADDRESS.test(String(token))) throw new Error('Token: not a Koinos address.');
  const c = flourContract(token).functions;
  if (action === 'set_taxes') {
    return (await c.set_taxes({ buy_tax_bps: bps(args?.buyTaxBps, 'Buy tax'), sell_tax_bps: bps(args?.sellTaxBps, 'Sell tax') }, { onlyOperation: true })).operation;
  }
  if (action === 'mark_pool') {
    if (!ADDRESS.test(String(args?.pool))) throw new Error('Pool: not a Koinos address.');
    return (await c.mark_pool({ pool: args.pool, marked: Boolean(args.marked) }, { onlyOperation: true })).operation;
  }
  if (action === 'set_owner') {
    const owner = args?.owner ?? '';
    if (owner !== '' && !ADDRESS.test(String(owner))) throw new Error('New owner: a Koinos address, or empty to give the role up.');
    return (await c.set_owner({ owner }, { onlyOperation: true })).operation;
  }
  throw new Error(`Unknown owner action: ${action}`);
}

/** What a buy or a sell of `amount` with a marked pool costs in tax (rounded up, like the contract). */
export function taxOf(amount, taxBps) {
  const a = big(amount);
  return (a * BigInt(taxBps) + 9999n) / 10000n;
}

export { ENTRY, FLOUR_TOKEN_ABI };
