// Koinos Tools fair sale: read a sale, put it in plain words, work out prices exactly as the contract does, and
// build, check and send set up, fund, buy, sell back and finish, signed in the person's own wallet (Kondor). This
// file never sees a private key. Works in the browser and in Node.js.
//
// One contract per sale. The supply is cut into equal steps whose price rises from a start price to an end price.
// Buyers can sell back to the sale until the end at the price of the step on top; after the end anyone can
// finish it, and the money raised and unsold tokens go to the creator.
//
// Sending reuses the escrow's checked pipeline: right network, a free dry run, what the wallet signed is compared
// with what was built, then sent.

import { Contract, utils } from 'koilib';
import { readContractState } from '../../wallet-scanner/src/scanner.js';
import { assertNoAllowances, checkSetupAccount } from '../../allowances/src/sealed.js';
import {
  ADDRESS, MAINNET_CHAIN_ID, NETWORKS, TOKEN_APPROVE_ABI, UNVERIFIED_RISK, chainNow, checkNetwork, describeError, formatAmount,
  parseAmount, readTokenMeta, sha256Hex, signAndSend, timeLeft, unverifiedTokens,
} from '../../escrow/src/escrow.js';
import { ENTRY, FAIR_SALE_ABI } from './abi.js';

export const TEMPLATE = 'koinos-tools-fair-sale/1';
// SHA-256 of every fair sale build this repo published -> template name (the newest = contract/wasm.sha256).
export const TEMPLATE_CODE = Object.freeze({
  '825089a6a3e5ccd8be838b15c4c27a37886b0fc9ef6ee7d0609300cf1e7f6a45': TEMPLATE,
});
export const TEMPLATE_SHA256 = Object.keys(TEMPLATE_CODE).at(-1);

export const STATES = Object.freeze({ 0: 'waiting', 1: 'open', 2: 'finished' });
export const MAX_STEPS = 100;
export const DEFAULT_SLIPPAGE_BPS = 100;
const plain = (s, max = 200) => String(s ?? '').replace(/[^\x20-\x7e]/g, '?').slice(0, max);
const saleContract = (address, provider) => new Contract({ id: address, abi: FAIR_SALE_ABI, provider });
const U64_MAX = (1n << 64n) - 1n;

// ---------- the curve (the same integer math as the contract) ----------

/** Price of step k, in pay-token base units per whole sale token. */
export function stepPrice(info, k) {
  if (info.steps <= 1) return info.startPrice;
  return info.startPrice + ((info.endPrice - info.startPrice) * BigInt(k)) / BigInt(info.steps - 1);
}

/** V(b) - V(a): what the sale charges to go from a to b sold (buy), or pays to go back (sell). Base units. */
export function span(info, a, b) {
  a = BigInt(a);
  b = BigInt(b);
  if (a > b || b > info.supply) throw new RangeError('outside the curve');
  const step = info.supply / BigInt(info.steps);
  const unit = 10n ** BigInt(info.decimals);
  const cost = (n, k) => (n * stepPrice(info, k)) / unit;
  const qa = a / step;
  const ra = a - qa * step;
  const qb = b / step;
  const rb = b - qb * step;
  let total = 0n;
  for (let k = qa; k < qb; k++) total += cost(step, k);
  if (rb > 0n) total += cost(rb, qb);
  if (ra > 0n) total -= cost(ra, qa);
  return total;
}

/** The steps for a table: [{ step, from, to, price }]. */
export function curveSteps(info) {
  const step = info.supply / BigInt(info.steps);
  return Array.from({ length: info.steps }, (_, k) => ({ step: k + 1, from: step * BigInt(k), to: step * BigInt(k + 1), price: stepPrice(info, k) }));
}

// ---------- reading ----------

export function normalizeInfo(s = {}) {
  return {
    name: s.name ?? '',
    creator: s.creator ?? '',
    saleToken: s.sale_token ?? '',
    payToken: s.pay_token ?? '',
    supply: BigInt(s.supply ?? 0),
    steps: Number(s.steps ?? 0),
    startPrice: BigInt(s.start_price ?? 0),
    endPrice: BigInt(s.end_price ?? 0),
    start: Number(s.start ?? 0),
    end: Number(s.end ?? 0),
    decimals: Number(s.decimals ?? 0),
    template: s.template ?? '',
    state: STATES[s.state ?? 0] ?? 'unknown',
    sold: BigInt(s.sold ?? 0),
    reserve: BigInt(s.reserve ?? 0),
    raiseIfSoldOut: BigInt(s.raise_if_sold_out ?? 0),
  };
}

/** Checks the address is a Koinos Tools fair sale nobody can change, set up, and reads it. */
export async function readSale({ nodeUrl, provider, address }) {
  if (!ADDRESS.test(String(address))) return { ok: false, reason: 'That is not a Koinos address.' };
  const state = await readContractState(nodeUrl, address);
  if (!state.exists) return { ok: false, reason: 'No contract at this address on this network.' };
  const template = TEMPLATE_CODE[state.codeSha256];
  if (!template) return { ok: false, codeSha256: state.codeSha256, reason: 'This contract is not a fair sale build published by Koinos Tools.' };
  if (!state.flags?.upload || !state.flags?.call || !state.flags?.transaction) {
    return { ok: false, codeSha256: state.codeSha256, template, reason: 'This sale was not put on the chain the safe way: its key could still act for it. Don\'t use it.' };
  }
  const info = await readInfo({ provider, address });
  if (!info.template) return { ok: false, codeSha256: state.codeSha256, template, reason: 'This sale was never set up.' };
  return { ok: true, codeSha256: state.codeSha256, template, info };
}

export async function readInfo({ provider, address }) {
  const { result } = await saleContract(address, provider).functions.get_info({});
  return normalizeInfo(result);
}

export async function quoteBuy({ provider, address, amount }) {
  const { result } = await saleContract(address, provider).functions.quote_buy({ amount: String(amount) });
  return BigInt(result?.value ?? 0);
}

/** Base units this wallet bought from the sale and can still sell back. */
export async function readBought({ provider, address, account }) {
  const { result } = await saleContract(address, provider).functions.get_bought({ account });
  return BigInt(result?.value ?? 0);
}

export async function quoteSell({ provider, address, amount }) {
  const { result } = await saleContract(address, provider).functions.quote_sell({ amount: String(amount) });
  return BigInt(result?.value ?? 0);
}

// ---------- plain words ----------

const utc = (ms) => `${new Date(ms).toISOString().replace('T', ' ').slice(0, 16)} UTC`;

/** A sale in plain words. metas: { sale, pay } token info (symbol, decimals). now: chain time in ms. */
export function describeSale(info, metas = {}, now = Date.now()) {
  const sale = (v) => (metas.sale ? `${formatAmount(v, metas.sale.decimals)} ${plain(metas.sale.symbol, 12)}` : `${v} base units`);
  const pay = (v) => (metas.pay ? `${formatAmount(v, metas.pay.decimals)} ${plain(metas.pay.symbol, 12)}` : `${v} base units`);
  const lines = [
    `${plain(info.name, 40)}: ${sale(info.supply)} for sale in ${info.steps} step${info.steps === 1 ? '' : 's'}, by ${info.creator}.`,
    info.steps === 1
      ? `Price: ${pay(info.startPrice)} for each whole token.`
      : `Price per whole token: ${pay(info.startPrice)} in the first step, rising to ${pay(info.endPrice)} in the last.`,
    `Sold ${sale(info.sold)}; the sale holds ${pay(info.reserve)}. Selling out would raise ${pay(info.raiseIfSoldOut)}.`,
    'Until the end, buyers can sell back what they bought here, at the price of the step on top. After the end, the money and unsold tokens go to the creator.',
  ];
  let status;
  if (info.state === 'finished') status = 'Finished: the creator has the money raised and the unsold tokens.';
  else if (info.state === 'waiting' && now < info.end) status = 'Waiting for the creator to put the tokens in.';
  else if (now >= info.end) status = info.state === 'waiting' ? 'Ended without starting (the tokens were never put in).' : 'Ended: anyone can press Finish to send the money and unsold tokens to the creator.';
  else if (now < info.start) status = `Opens in ${timeLeft(info.start - now)} (${utc(info.start)}).`;
  else status = `Open for ${timeLeft(info.end - now)} more (until ${utc(info.end)}). Price now: ${pay(info.sold < info.supply ? stepPrice(info, Number(info.sold / (info.supply / BigInt(info.steps)))) : info.endPrice)} per whole token.`;
  return { status, lines };
}

// ---------- forms ----------

/** The set-up form -> { args, problems }. metas: { sale, pay } token info as read now (undefined if unreadable). */
export function readSetupForm(form, metas = {}) {
  const problems = [];
  const name = String(form.name ?? '').trim();
  const saleToken = String(form.saleToken ?? '').trim();
  const payToken = String(form.payToken ?? '').trim();
  const creator = String(form.creator ?? '').trim();
  if (!/^[\x20-\x7e]{1,40}$/.test(name)) problems.push('Name: 1 to 40 plain letters, numbers, spaces or signs.');
  if (!ADDRESS.test(creator)) problems.push('Connect Kondor and pick your wallet: it receives the money raised.');
  if (!ADDRESS.test(saleToken)) problems.push('Token for sale: paste its contract address.');
  else if (!metas.sale) problems.push('Token for sale: that address could not be read as a token on this network.');
  if (!ADDRESS.test(payToken)) problems.push('Paid in: paste the token contract address (KOIN is usual).');
  else if (!metas.pay) problems.push('Paid in: that address could not be read as a token on this network.');
  if (saleToken && saleToken === payToken) problems.push('The token for sale and the token it is paid in must differ.');
  const steps = Number(String(form.steps ?? '').trim());
  if (!(Number.isInteger(steps) && steps >= 1 && steps <= MAX_STEPS)) problems.push('Steps: a whole number from 1 to 100.');
  let supply = 0n;
  let startPrice = 0n;
  let endPrice = 0n;
  if (metas.sale) {
    try { supply = parseAmount(form.amount, metas.sale.decimals); } catch (e) { problems.push(`Amount for sale: ${e.message}.`); }
    if (supply > 0n && Number.isInteger(steps) && steps >= 1 && supply % BigInt(steps) !== 0n) problems.push(`Amount for sale must split evenly into ${steps} steps.`);
  }
  if (metas.pay) {
    try { startPrice = parseAmount(form.startPrice, metas.pay.decimals); } catch (e) { problems.push(`Start price: ${e.message}.`); }
    const endText = String(form.endPrice ?? '').trim();
    if (!endText) endPrice = startPrice;
    else {
      try { endPrice = parseAmount(endText, metas.pay.decimals); } catch (e) { problems.push(`End price: ${e.message}.`); }
    }
    if (endPrice < startPrice) problems.push('End price: at least the start price (the price only goes up).');
    if (steps === 1 && endPrice !== startPrice) problems.push('With one step there is one price: leave the end price empty or the same.');
  }
  const days = Number(String(form.days ?? '').trim());
  if (!(Number.isInteger(days) && days >= 1 && days <= 90)) problems.push('Sale lasts: 1 to 90 days.');
  const delay = Number(String(form.startDelayHours ?? '0').trim() || '0');
  if (!(Number.isInteger(delay) && delay >= 0 && delay <= 168)) problems.push('Starts in: 0 to 168 hours.');
  const args = {
    name, creator, sale_token: saleToken, pay_token: payToken, supply: supply.toString(), steps: Number.isInteger(steps) ? steps : 0,
    start_price: startPrice.toString(), end_price: endPrice.toString(), start_delay_hours: Number.isInteger(delay) ? delay : 0, days: Number.isInteger(days) ? days : 0,
  };
  if (!problems.length) {
    const info = normalizeInfo({ ...args, decimals: metas.sale.decimals });
    const raise = span(info, 0n, info.supply);
    if (raise === 0n) problems.push('These prices are too small: the whole sale would raise nothing.');
    if (raise > U64_MAX) problems.push('These prices are too large for a Koinos token amount.');
  }
  return { args, problems };
}

/** What the set up will do, for the review box. */
export function setupSummary(args, metas) {
  const info = normalizeInfo({ ...args, decimals: metas.sale.decimals });
  const pay = (v) => `${formatAmount(v, metas.pay.decimals)} ${plain(metas.pay.symbol, 12)}`;
  return [
    `${formatAmount(info.supply, metas.sale.decimals)} ${plain(metas.sale.symbol, 12)} for sale in ${info.steps} step${info.steps === 1 ? '' : 's'}.`,
    info.steps === 1 ? `Price: ${pay(info.startPrice)} per whole token.` : `Price per whole token: ${pay(info.startPrice)} at first, rising step by step to ${pay(info.endPrice)}.`,
    `Selling out raises ${pay(span(info, 0n, info.supply))}, paid to ${args.creator} after the end.`,
    `Opens ${args.start_delay_hours ? `${args.start_delay_hours} hour${args.start_delay_hours === 1 ? '' : 's'} after it is made` : 'as soon as it is made and the tokens are in'}, and ends ${args.days} day${args.days === 1 ? '' : 's'} after that start time, even if the tokens go in later.`,
    'Next step after this one: put the tokens in from your wallet (button "Put the tokens in").',
    'These rules can never change.',
  ];
}

const withSlippage = (value, bps, up) => (up ? (value * BigInt(10000 + bps) + 9999n) / 10000n : (value * BigInt(10000 - bps)) / 10000n);

/** Most a buy may cost (rounded up) or least a sell-back must pay (rounded down), from a quote. */
export function priceLimit(quote, action, slippageBps = DEFAULT_SLIPPAGE_BPS) {
  if (!(Number.isInteger(slippageBps) && slippageBps >= 0 && slippageBps <= 5000)) throw new RangeError('slippage: 0 to 5000 basis points');
  return withSlippage(BigInt(quote), slippageBps, action === 'buy');
}

// ---------- building ----------

const clone = (x) => JSON.parse(JSON.stringify(x));
const approveOp = async (token, owner, spender, value) => (await new Contract({ id: token, abi: TOKEN_APPROVE_ABI }).functions.approve({ owner, spender, value: String(value) }, { onlyOperation: true })).operation;

/** The deploy: upload with every "authorizes" switch on, then initialize, in one transaction. */
export async function buildDeployOperations(sale, bytecode, args) {
  const upload = {
    upload_contract: {
      contract_id: sale,
      bytecode: utils.encodeBase64url(bytecode),
      abi: JSON.stringify(FAIR_SALE_ABI),
      authorizes_call_contract: true,
      authorizes_transaction_application: true,
      authorizes_upload_contract: true,
    },
  };
  const { operation } = await saleContract(sale).functions.initialize(args, { onlyOperation: true });
  return clone([upload, operation]);
}

export async function buildFundOperations(sale, { creator, saleToken, supply, approve }) {
  const ops = approve ? [await approveOp(saleToken, creator, sale, supply)] : [];
  ops.push((await saleContract(sale).functions.fund({}, { onlyOperation: true })).operation);
  return clone(ops);
}

export async function buildBuyOperations(sale, { buyer, amount, maxCost, payToken, approve }) {
  const ops = approve ? [await approveOp(payToken, buyer, sale, maxCost)] : [];
  ops.push((await saleContract(sale).functions.buy({ buyer, amount: String(amount), max_cost: String(maxCost) }, { onlyOperation: true })).operation);
  return clone(ops);
}

export async function buildSellOperations(sale, { seller, amount, minRefund, saleToken, approve }) {
  const ops = approve ? [await approveOp(saleToken, seller, sale, amount)] : [];
  ops.push((await saleContract(sale).functions.sell({ seller, amount: String(amount), min_refund: String(minRefund) }, { onlyOperation: true })).operation);
  return clone(ops);
}

export async function buildFinishOperations(sale) {
  return clone([(await saleContract(sale).functions.finish({}, { onlyOperation: true })).operation]);
}

// ---------- checks before the wallet opens ----------

export const ACTIONS = Object.freeze({ fund: 'Put the tokens in', buy: 'Buy', sell: 'Sell back', finish: 'Finish' });

/**
 * The checks before the wallet opens, with nothing read from the network (so they are easy to test).
 * info: the sale as read now; now: chain time (ms); me: the wallet; amount: sale-token base units; bought: what
 * the wallet bought here and can sell back;
 * quote: the fresh price of that amount; limit: the most to pay (buy) or least to get (sell) the person saw.
 * expect: { sale, saleToken, payToken } the person was shown. Throws in plain words.
 */
export function checkSaleAction({ action, network, verified = [], allowUnverified = false, info, sale, now, me, amount = 0n, quote = 0n, limit = 0n, bought = 0n, expect = null }) {
  if (!ACTIONS[action]) throw new Error('Unknown action.');
  if (expect?.sale && expect.sale !== sale) throw new Error('This sale is not the one you were shown. Open it again. Nothing was sent.');
  if (expect?.saleToken && expect.saleToken !== info.saleToken) throw new Error('This sale is not the one you were shown. Open it again. Nothing was sent.');
  if (expect?.payToken && expect.payToken !== info.payToken) throw new Error('This sale is not the one you were shown. Open it again. Nothing was sent.');
  if (action !== 'finish') {
    const risky = unverifiedTokens([info.saleToken, info.payToken], network, verified);
    if (risky.length && !allowUnverified) throw new Error(`${UNVERIFIED_RISK} Not verified: ${risky.join(', ')}. Nothing was sent.`);
  }
  if (action === 'finish') {
    if (info.state === 'finished') throw new Error('This sale is already finished. Nothing was sent.');
    if (now < info.end) throw new Error('The sale has not ended yet. Nothing was sent.');
    return;
  }
  if (action === 'fund') {
    if (info.state !== 'waiting') throw new Error('The tokens are already in. Nothing was sent.');
    if (me !== info.creator) throw new Error('Only the wallet named as the creator can put the tokens in. Pick that wallet. Nothing was sent.');
    if (now >= info.end) throw new Error('The sale has ended. Nothing was sent.');
    return;
  }
  if (info.state !== 'open') throw new Error(info.state === 'waiting' ? 'The creator has not put the tokens in yet. Nothing was sent.' : 'The sale is finished. Nothing was sent.');
  if (now < info.start) throw new Error('The sale has not started yet. Nothing was sent.');
  if (now >= info.end) throw new Error('The sale has ended. Nothing was sent.');
  if (amount <= 0n) throw new Error('Type an amount more than 0. Nothing was sent.');
  if (action === 'buy') {
    if (amount > info.supply - info.sold) throw new Error('Not that many tokens are left. Nothing was sent.');
    if (quote === 0n) throw new Error('That amount is too small to have a price: buy more. Nothing was sent.');
    if (quote > limit) throw new Error('The price went up since you looked. Read it again. Nothing was sent.');
  } else {
    if (amount > info.sold) throw new Error('That is more than was sold. Nothing was sent.');
    if (amount > bought) throw new Error('Only tokens this wallet bought here can be sold back. Nothing was sent.');
    if (quote === 0n) throw new Error('That amount is too small to have a price: sell more. Nothing was sent.');
    if (quote < limit) throw new Error('The price went down since you looked. Read it again. Nothing was sent.');
  }
}

// ---------- sending ----------

/**
 * Refuses a sale whose token now reports other decimals than the sale recorded when it was made: amounts typed
 * in whole tokens would then mean something else. meta: the token's metadata now; info: the sale's info.
 */
export function checkDecimals(meta, info) {
  if (!meta || meta.decimals !== info.decimals) {
    throw new Error('The token for sale now reports different decimals than when the sale was made. Don\'t trade on this sale. Nothing was sent.');
  }
}

/**
 * Checks and sends one action on a sale. action: 'fund' | 'buy' { amount, limit } | 'sell' { amount, limit } | 'finish'.
 * amount: sale-token amount as typed (e.g. "12.5"); limit: the most to pay / least to get, in pay-token base units,
 * as the person saw it. verified / allowUnverified: as in the escrow (both tokens run code in your transaction).
 */
export async function sendSaleAction({ provider, nodeUrl, signer, sale, network, action, amount = '0', limit = 0n, expect = null, verified = [], allowUnverified = false, waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !signer || !nodeUrl) throw new TypeError('provider, nodeUrl and signer are required');
  if (!ACTIONS[action]) throw new Error('Unknown action.');
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const r = await readSale({ nodeUrl, provider, address: sale });
  if (!r.ok) throw new Error(`${r.reason} Nothing was sent.`);
  const { info } = r;
  const me = signer.getAddress();
  const now = await chainNow(provider);
  const base = { action, network, verified, allowUnverified, info, sale, now, me, expect };
  let operations;
  let deposit = null; // the token this action puts into the sale
  if (action === 'finish') {
    checkSaleAction(base);
    operations = await buildFinishOperations(sale);
  } else if (action === 'fund') {
    checkSaleAction(base);
    const meta = await readTokenMeta(nodeUrl, provider, info.saleToken);
    operations = await buildFundOperations(sale, { creator: me, saleToken: info.saleToken, supply: info.supply, approve: meta.approve });
    deposit = info.saleToken;
  } else {
    const saleMeta = await readTokenMeta(nodeUrl, provider, info.saleToken);
    checkDecimals(saleMeta, info);
    const units = parseAmount(amount, saleMeta.decimals);
    const bought = action === 'sell' ? await readBought({ provider, address: sale, account: me }) : 0n;
    const fits = action === 'buy' ? units <= info.supply - info.sold : units <= info.sold;
    const quote = fits ? (action === 'buy' ? span(info, info.sold, info.sold + units) : span(info, info.sold - units, info.sold)) : 0n;
    checkSaleAction({ ...base, amount: units, quote, limit: BigInt(limit), bought });
    if (action === 'buy') {
      const payMeta = await readTokenMeta(nodeUrl, provider, info.payToken);
      operations = await buildBuyOperations(sale, { buyer: me, amount: units, maxCost: BigInt(limit), payToken: info.payToken, approve: payMeta.approve });
      deposit = info.payToken;
    } else {
      operations = await buildSellOperations(sale, { seller: me, amount: units, minRefund: BigInt(limit), saleToken: info.saleToken, approve: saleMeta.approve });
      deposit = info.saleToken;
    }
  }
  // tokens going in must not be movable by an allowance the sale's address gave before it was sealed
  // (both tokens: what goes in now, and what the sale holds to pay out)
  if (deposit) await assertNoAllowances(provider, sale, [deposit, deposit === info.saleToken ? info.payToken : info.saleToken], { network });
  const sent = await signAndSend({ provider, signer, chainId, network, payer: me, operations, waitMs, onStep });
  onStep('confirm');
  return { ...sent, info: await readInfo({ provider, address: sale }) };
}

/**
 * Puts a new sale on the chain from a NEW, empty account (its address becomes the sale's), with its rules, in one
 * transaction. form.creator is the person's own wallet (it puts the tokens in next, and gets the money raised).
 */
export async function deploySale({ provider, nodeUrl, signer, bytecode, network, form, verified = [], allowUnverified = false, waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !signer || !nodeUrl || !bytecode) throw new TypeError('provider, nodeUrl, signer and bytecode are required');
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const sha = await sha256Hex(bytecode);
  if (!TEMPLATE_CODE[sha]) throw new Error(`The sale code is not a build published by Koinos Tools (fingerprint ${sha.slice(0, 12)}…). Reload the page. Nothing was sent.`);
  const sale = signer.getAddress();
  const state = await readContractState(nodeUrl, sale);
  if (state.exists) throw new Error('This address already has a contract. Make a NEW, empty account in Kondor for the sale. Nothing was sent.');
  const metaOf = async (t) => (ADDRESS.test(String(t ?? '').trim()) ? readTokenMeta(nodeUrl, provider, String(t).trim()).catch(() => undefined) : undefined);
  const metas = { sale: await metaOf(form?.saleToken), pay: await metaOf(form?.payToken) };
  const { args, problems } = readSetupForm(form ?? {}, metas);
  if (args.creator === sale) problems.push('The creator must be your own wallet, not the new sale account.');
  if ([args.sale_token, args.pay_token].includes(sale)) problems.push('The tokens must be other contracts, not the new sale account.');
  if (problems.length) throw new Error(problems.join(' '));
  const risky = unverifiedTokens([args.sale_token, args.pay_token], network, verified);
  if (risky.length && !allowUnverified) throw new Error(`${UNVERIFIED_RISK} Not verified: ${risky.join(', ')}. Nothing was sent.`);
  await checkSetupAccount(provider, sale, { network, tokens: [args.sale_token, args.pay_token] });
  const operations = await buildDeployOperations(sale, bytecode, args);
  const sent = await signAndSend({ provider, signer, chainId, network, payer: sale, operations, waitMs, onStep });
  onStep('confirm');
  const r = await readSale({ nodeUrl, provider, address: sale });
  if (!r.ok) throw new Error(`Sent (transaction ${sent.transactionId}), but the sale does not read back as expected yet: ${r.reason}`);
  return { sale, ...sent, info: r.info };
}

export {
  ADDRESS, ENTRY, FAIR_SALE_ABI, MAINNET_CHAIN_ID, NETWORKS, UNVERIFIED_RISK, describeError, formatAmount, parseAmount, readTokenMeta,
  sha256Hex, unverifiedTokens,
};
