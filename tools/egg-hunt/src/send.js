// Easter egg hunt: put an egg basket on a chain, run its eggs (owner), and find eggs (anyone), each signed in the
// person's own wallet (Kondor or Pocket Signer in a browser, a test key on a local chain). This file never sees a
// private key.
//
// Sending reuses the escrow's checked pipeline (tools/escrow/src/escrow.js signAndSend): right network, a free dry
// run, what the wallet signed is compared with what was built, then sent. Every check that can be made before the
// wallet opens is in checkEggAction, which reads nothing (easy to test).

import { Contract, utils } from 'koilib';
import { ADDRESS, checkNetwork, sha256Hex } from '../../escrow/src/escrow.js';
import { describeError, signAndSend } from '../../kit/src/landed.js';
import { EGG_HUNT_ABI } from './abi.js';
import { UPGRADERS, checkUpgraderChoice } from '../../kit/src/upgrade.js';
import { isKoinosAddress } from '../../kit/src/address.js';
import { isMainnetChainId } from '../../kit/src/chain-id.js';
import { assertNoAllowances, checkSetupAccount } from '../../allowances/src/sealed.js';
import { uploadCost } from '../../airdrop-claims/src/deploy.js';
import { rpc as readLimits } from '../../token-launch/src/settings.js';
import {
  BASKETS, TEMPLATE_CODE, normalizeWord, nextReward, readBasket, readEgg, readEggForm, readFind, readTokenInfo, wordHash,
} from './egg-hunt.js';

// The egg hunt waits for its two contract audits before any mainnet basket (CLAUDE.md, Carl 2026-12-08).
// Cleared for mainnet after the audit of 2026-12-19: set-up works there; finds and owner actions on mainnet still wait
// for BASKETS.mainnet, the site's own basket, which a pull request fills in after Carl uploads it.
export const MAINNET_READY = true;

const basketContract = (address) => new Contract({ id: address, abi: EGG_HUNT_ABI });
const clone = (x) => JSON.parse(JSON.stringify(x));
const op = async (basket, fn, args) => clone((await basketContract(basket).functions[fn](args, { onlyOperation: true })).operation);
const U64_MAX = 2n ** 64n - 1n;

// ---------- building ----------

/**
 * The deploy: upload with every "authorizes" switch on (its key locked out), then initialize, in one transaction.
 * upgrader: '' (every basket people make: sealed for good) or the separate upgrade wallet (the site's own basket).
 */
export async function buildDeployOperations(basket, bytecode, { name, owner, upgrader = '' }) {
  const upload = {
    upload_contract: {
      contract_id: basket,
      bytecode: utils.encodeBase64url(bytecode),
      abi: JSON.stringify(EGG_HUNT_ABI),
      authorizes_call_contract: true,
      authorizes_transaction_application: true,
      authorizes_upload_contract: true,
    },
  };
  return [upload, await op(basket, 'initialize', upgrader ? { name, owner, upgrader } : { name, owner })];
}

/** Live: the KOIN (satoshi) a basket's upload needs on the chain `url` points to, from its code and ABI (like gift links). */
export async function basketUploadKoin(url, bytecode, options) {
  const { resource_limit_data: limits } = await readLimits(url, 'chain.get_resource_limits', {}, options);
  return uploadCost({ codeBytes: bytecode.length, abiBytes: JSON.stringify(EGG_HUNT_ABI).length }, limits);
}

/** egg_args for koilib: code_hash as 0x-hex ('' = no magic word). */
const eggArgs = (args, codeHash) => ({ ...args, code_hash: codeHash ? `0x${codeHash}` : '' });

export const buildAddEggOperations = async (basket, args, codeHash) => [await op(basket, 'add_egg', eggArgs({ ...args, id: '0' }, codeHash))];
export const buildSetEggOperations = async (basket, id, args, codeHash) => [await op(basket, 'set_egg', eggArgs({ ...args, id: String(id) }, codeHash))];

/** A refill: the owner's own transfer of `amount` to the basket, then fund, in ONE transaction. */
export async function buildRefillOperations(basket, { token, owner, id, amount }) {
  const t = new Contract({ id: token, abi: utils.tokenAbi });
  const transfer = clone((await t.functions.transfer({ from: owner, to: basket, value: String(amount) }, { onlyOperation: true })).operation);
  return [transfer, await op(basket, 'fund', { id: String(id), amount: String(amount) })];
}
export const buildFundOperations = async (basket, id, amount) => [await op(basket, 'fund', { id: String(id), amount: String(amount) })];
export const buildUnfundOperations = async (basket, id, amount) => [await op(basket, 'unfund', { id: String(id), amount: String(amount) })];
export const buildWithdrawOperations = async (basket, token, amount) => [await op(basket, 'withdraw', { token, amount: String(amount) })];
export const buildFindOperations = async (basket, { id, finder, word, minAmount }) => [await op(basket, 'find', { id: String(id), finder, code: normalizeWord(word), min_amount: String(minAmount) })];
export const buildOwnerOperations = async (basket, fn, value = '') => [await op(basket, fn, fn === 'propose_owner' ? { value } : {})];

// ---------- checking ----------

export const ACTIONS = Object.freeze({
  add_egg: 'Make an egg', set_egg: 'Change an egg', refill: 'Refill an egg', fund: 'Fill an egg from free tokens',
  unfund: 'Take tokens out of an egg', withdraw: 'Withdraw free tokens', find: 'Find an egg',
  propose_owner: 'Offer the owner role', accept_owner: 'Accept the owner role',
});
const OWNER_ONLY = new Set(['add_egg', 'set_egg', 'refill', 'fund', 'unfund', 'withdraw', 'propose_owner']);
const amountOk = (a) => typeof a === 'bigint' && a > 0n && a <= U64_MAX;

/**
 * The checks before the wallet opens, with nothing read from the network. basket: { address, settings } as read now;
 * me: the signing wallet; now: chain time (ms); egg: the egg as read now (all but add_egg, withdraw and owner role);
 * find: get_find for me (find); tokenInfo: the basket's books for the token (fund, withdraw).
 * Throws a plain sentence ending "Nothing was sent.".
 */
export function checkEggAction({ action, basket, me, now, egg, find, tokenInfo, args = {} }) {
  const stop = (why) => { throw new Error(`${why} Nothing was sent.`); };
  if (!ACTIONS[action]) stop('Unknown action.');
  const s = basket.settings;
  if (OWNER_ONLY.has(action) && me !== s.owner) stop('Only the basket\'s owner can do this. Pick the owner wallet.');
  if (['set_egg', 'refill', 'fund', 'unfund', 'find'].includes(action) && !egg) stop('No egg with that number.');
  if (action === 'add_egg' || action === 'set_egg') {
    if (args.problems?.length) stop(args.problems.join(' '));
    if (action === 'add_egg' && (!ADDRESS.test(String(args.token ?? '')) || args.token === basket.address)) stop('Token: the address of a token contract.');
    if (action === 'set_egg' && args.max_finds !== 0 && args.max_finds < egg.finds) stop(`Most finds: at least the ${egg.finds} already made.`);
    if (Number(args.ends) !== 0 && Number(args.ends) <= now) stop('End: a time in the future, or empty for never.');
    return;
  }
  if (action === 'refill' || action === 'fund') {
    if (!amountOk(args.amount)) stop('Amount: more than 0.');
    if (action === 'fund' && (!tokenInfo || args.amount > tokenInfo.free)) stop('The basket doesn\'t have that many free tokens. Use Refill to send and fill in one go.');
    return;
  }
  if (action === 'unfund') {
    if (!amountOk(args.amount) || args.amount > egg.budget) stop('Amount: more than 0 and at most what the egg holds.');
    return;
  }
  if (action === 'withdraw') {
    if (!ADDRESS.test(String(args.token ?? ''))) stop('Token: the address of a token contract.');
    if (!amountOk(args.amount) || !tokenInfo || args.amount > tokenInfo.free) stop('Amount: more than 0 and at most the basket\'s free tokens (tokens in eggs: take them out first).');
    return;
  }
  if (action === 'find') {
    if (me === basket.address) stop('The basket can\'t find its own eggs.');
    if (find?.found) stop('This wallet already found this egg.');
    if (egg.codeHash && !normalizeWord(args.word)) stop('This egg needs its magic word.');
    const r = nextReward(egg, now);
    if (r === 0n) stop('This egg can\'t be found right now (paused, ended, every find made, or empty until a refill).');
    return;
  }
  if (action === 'propose_owner') {
    const to = String(args.value ?? '');
    if (to && (!ADDRESS.test(to) || to === basket.address)) stop('The new owner must be another Koinos address (or empty to cancel the offer).');
    return;
  }
  if (action === 'accept_owner' && me !== s.pendingOwner) stop('The owner role was not offered to this wallet.');
}

// ---------- sending ----------

/**
 * Checks and sends one action on a basket, signed in the person's own wallet. reader: createReader(...) from the kit
 * (same chain as provider). network: 'mainnet' | 'test'. Actions and args:
 *   add_egg { form, decimals }            set_egg { id, form, decimals }      refill { id, amount }   fund { id, amount }
 *   unfund { id, amount }                 withdraw { token, amount }           find { id, word }
 *   propose_owner { value }               accept_owner
 * Amounts are BigInt in the token's smallest unit. Returns { transactionId, blockNumber, rcUsed, result }.
 */
export async function sendEggAction({ provider, reader, signer, basket, network, action, args = {}, waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !reader || !signer) throw new TypeError('provider, reader and signer are required');
  if (!ACTIONS[action]) throw new Error('Unknown action. Nothing was sent.');
  if (network === 'mainnet' && (!MAINNET_READY || !BASKETS.mainnet || basket !== BASKETS.mainnet)) {
    throw new Error('The egg hunt is not cleared for mainnet yet: it waits for its audits, and then only this site\'s own basket is used on mainnet. Use a local test chain. Nothing was sent.');
  }
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const b = await readBasket(reader, basket);
  if (!b.ok) throw new Error(`${b.reason} Nothing was sent.`);
  const me = signer.getAddress();
  const head = await provider.getHeadInfo();
  const now = Number(head?.head_block_time ?? Date.now());
  const base = { action, basket: { address: basket, settings: b.settings }, me, now };
  const eggOf = async (id) => {
    try { return await readEgg(reader, basket, id); } catch { return null; }
  };
  let operations;
  let readBack;
  let tokenIn = ''; // a token this action puts in, or keeps in, an egg
  if (action === 'add_egg' || action === 'set_egg') {
    const egg = action === 'set_egg' ? await eggOf(args.id) : null;
    const form = { ...args.form, ...(egg ? { token: egg.token } : {}) };
    const { args: a, word, keepWord, problems } = readEggForm(form, args.decimals ?? 8);
    checkEggAction({ ...base, egg, args: { ...a, problems } });
    const codeHash = word ? await wordHash(word) : (keepWord && egg ? egg.codeHash : '');
    // a new egg on such a basket is refused; changing an egg's rules (or pausing it) moves no token and stays possible
    if (action === 'add_egg') tokenIn = a.token;
    if (action === 'add_egg') {
      operations = await buildAddEggOperations(basket, a, codeHash);
      const next = b.settings.eggs + 1n;
      readBack = () => readEgg(reader, basket, next);
    } else {
      operations = await buildSetEggOperations(basket, egg.id, a, codeHash);
      readBack = () => readEgg(reader, basket, egg.id);
    }
  } else if (action === 'refill' || action === 'fund' || action === 'unfund') {
    const egg = await eggOf(args.id);
    const amount = args.amount;
    const tokenInfo = egg && action === 'fund' ? await readTokenInfo(reader, basket, egg.token) : null;
    checkEggAction({ ...base, egg, tokenInfo, args: { amount } });
    if (action !== 'unfund') tokenIn = egg.token;
    if (action === 'refill') operations = await buildRefillOperations(basket, { token: egg.token, owner: me, id: egg.id, amount });
    else if (action === 'fund') operations = await buildFundOperations(basket, egg.id, amount);
    else operations = await buildUnfundOperations(basket, egg.id, amount);
    readBack = () => readEgg(reader, basket, egg.id);
  } else if (action === 'withdraw') {
    const token = String(args.token ?? '').trim();
    const tokenInfo = ADDRESS.test(token) ? await readTokenInfo(reader, basket, token) : null;
    checkEggAction({ ...base, tokenInfo, args: { token, amount: args.amount } });
    operations = await buildWithdrawOperations(basket, token, args.amount);
    readBack = () => readTokenInfo(reader, basket, token);
  } else if (action === 'find') {
    const egg = await eggOf(args.id);
    const find = egg ? await readFind(reader, basket, egg.id, me) : null;
    checkEggAction({ ...base, egg, find, args: { word: args.word } });
    // min_amount = what the page showed: if someone finds it first and the reward drops, the contract refuses.
    const minAmount = args.minAmount ?? nextReward(egg, now);
    operations = await buildFindOperations(basket, { id: egg.id, finder: me, word: args.word, minAmount });
    readBack = () => readFind(reader, basket, egg.id, me);
  } else {
    const value = String(args.value ?? '').trim();
    checkEggAction({ ...base, args: { value } });
    operations = await buildOwnerOperations(basket, action, value);
    readBack = async () => (await readBasket(reader, basket)).settings;
  }
  // audit 2026-12-22: a basket set up by hand from an account that first gave a token permission keeps it, so that
  // spender could take what goes in: refuse before any token goes into an egg
  if (tokenIn) await assertNoAllowances(provider, basket, [tokenIn], { network });
  const sent = await signAndSend({ provider, signer, chainId, network, payer: me, operations, waitMs, onStep });
  onStep('confirm');
  return { ...sent, result: await readBack() };
}

/**
 * Puts a new egg basket on the chain from a NEW, empty account (its address becomes the basket's), sealed for good
 * (or, only for the site's own basket, with form.upgrader: an upgrade wallet and the 2-day notice rule), with its
 * name and owner, in one transaction. That account pays the Mana. Whatever KOIN is left on it afterwards
 * counts as the basket's free KOIN: the owner can put it in a KOIN egg or withdraw it.
 * form: { name, owner, upgrader? }. Returns { basket, transactionId, blockNumber, rcUsed, settings }.
 */
export async function deployBasket({ provider, reader, signer, bytecode, network, form, waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !reader || !signer || !bytecode) throw new TypeError('provider, reader, signer and bytecode are required');
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  if (network === 'mainnet' && !MAINNET_READY) throw new Error('The egg hunt is not cleared for mainnet yet: it waits for its audits. Use a local test chain. Nothing was sent.');
  // review 2026-12-19: on mainnet only this site's own basket is used (finds and owner actions need BASKETS.mainnet),
  // so a mainnet set-up is only Carl's, with Koinos Tools' upgrade wallet; anyone else's basket would be stuck
  if (isMainnetChainId(chainId) && (!UPGRADERS.mainnet || String(form?.upgrader ?? '').trim() !== UPGRADERS.mainnet)) {
    throw new Error('On mainnet, only this site\'s own egg basket can be set up for now, with Koinos Tools\' upgrade wallet. Use a local test chain. Nothing was sent.');
  }
  const sha = await sha256Hex(bytecode);
  if (!TEMPLATE_CODE[sha]) throw new Error(`The basket code is not a build published by Koinos Tools (fingerprint ${sha.slice(0, 12)}…). Nothing was sent.`);
  const basket = signer.getAddress();
  const name = String(form?.name ?? '').trim();
  const owner = String(form?.owner ?? '').trim();
  const upgrader = String(form?.upgrader ?? '').trim();
  checkUpgraderChoice(upgrader, basket, { mainnet: isMainnetChainId(chainId) });
  const problems = [];
  if (!/^[\x20-\x7e]{1,40}$/.test(name)) problems.push('Name: 1 to 40 plain letters, numbers, spaces or signs.');
  if (!ADDRESS.test(owner)) problems.push('Owner: pick the wallet that will run the eggs.');
  // audit 2026-12-19: a typo in the owner would lock the owner role for good (the contract checks only the length)
  else if (!isKoinosAddress(owner)) problems.push('Owner: that address has a typo (its check letters don\'t match). Copy it again from Kondor.');
  if (owner === basket) problems.push('The owner must be your own wallet, not the new basket account.');
  if (problems.length) throw new Error(`${problems.join(' ')} Nothing was sent.`);
  if ((await reader.contractCode(basket)).exists) throw new Error('This address already has a contract. Make a NEW, empty account for the basket. Nothing was sent.');
  // the basket account must be new: a token permission it gave before the set-up would survive the seal
  await checkSetupAccount(provider, basket, { network });
  const operations = await buildDeployOperations(basket, bytecode, { name, owner, upgrader });
  const sent = await signAndSend({ provider, signer, chainId, network, payer: basket, operations, waitMs, onStep });
  onStep('confirm');
  const b = await readBasket(reader, basket);
  if (!b.ok) throw new Error(`Sent (transaction ${sent.transactionId}), but the basket does not read back as expected yet: ${b.reason}`);
  return { basket, ...sent, settings: b.settings };
}

export { ADDRESS, EGG_HUNT_ABI, describeError, sha256Hex };
