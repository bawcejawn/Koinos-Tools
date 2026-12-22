// Game kit: put a game contract on a chain and send check-ins, scores, badges and owner actions, each signed in the
// person's own wallet (Kondor in a browser, a test key on a local chain). This file never sees a private key.
//
// Sending reuses the escrow's checked pipeline (tools/escrow/src/escrow.js signAndSend): right network, a free
// dry run, what the wallet signed is compared with what was built, then sent. Every check that can be made
// before the wallet opens is in checkGameAction, which reads nothing (easy to test).

import { Contract, utils } from 'koilib';
import { ADDRESS, checkNetwork, sha256Hex } from '../../escrow/src/escrow.js';
import { signAndSend } from '../../kit/src/landed.js';
import { GAME_KIT_ABI } from './abi.js';
import { sendSetup } from '../../token-lock/src/setup-send.js';
import {
  BOARD_SIZE, MAX_BADGE, STREAK_MARKS, TEMPLATE_CODE, dayOf, readBadges, readBoard, readGame, readPlayer, readScore,
} from './game-kit.js';

const gameContract = (address, provider) => new Contract({ id: address, abi: GAME_KIT_ABI, provider });
const clone = (x) => JSON.parse(JSON.stringify(x));
const one = async (game, fn, args) => clone([(await gameContract(game).functions[fn](args, { onlyOperation: true })).operation]);
const U64_MAX = 2n ** 64n - 1n;

// ---------- forms ----------

/** The make-a-game form -> { args, problems }. ownerScores: true = only the owner posts scores. */
export function readSetupForm(form = {}) {
  const problems = [];
  const name = String(form.name ?? '').trim();
  const owner = String(form.owner ?? '').trim();
  if (!/^[\x20-\x7e]{1,40}$/.test(name)) problems.push('Name: 1 to 40 plain letters, numbers, spaces or signs.');
  if (!ADDRESS.test(owner)) problems.push('Owner: pick the wallet that will run the game.');
  const max = form.maxScore === undefined || form.maxScore === '' ? 0n : wholeNumber(form.maxScore);
  if (max === null) problems.push('Highest score: a whole number, or empty for no limit.');
  return { args: { name, owner, owner_scores: Boolean(form.ownerScores), max_score: String(max ?? 0n) }, problems };
}

/** A whole number for uint64 fields (board, score) -> BigInt, or null. */
export function wholeNumber(v) {
  const s = String(v ?? '').trim();
  if (!/^\d{1,20}$/.test(s)) return null;
  const n = BigInt(s);
  return n <= U64_MAX ? n : null;
}

// ---------- building ----------

/** The deploy: upload with every "authorizes" switch on (sealed for good), then initialize, in one transaction. */
export async function buildDeployOperations(game, bytecode, args) {
  const upload = {
    upload_contract: {
      contract_id: game,
      bytecode: utils.encodeBase64url(bytecode),
      abi: JSON.stringify(GAME_KIT_ABI),
      authorizes_call_contract: true,
      authorizes_transaction_application: true,
      authorizes_upload_contract: true,
    },
  };
  const { operation } = await gameContract(game).functions.initialize(args, { onlyOperation: true });
  return clone([upload, operation]);
}

export const buildCheckInOperations = (game, player) => one(game, 'check_in', { player });
export const buildScoreOperations = (game, { board, player, score }) => one(game, 'post_score', { board: String(board), player, score: String(score) });
export const buildClearScoreOperations = (game, { board, player }) => one(game, 'clear_score', { board: String(board), player });
export const buildDefineBadgeOperations = (game, { id, name }) => one(game, 'define_badge', { id, name });
export const buildSetBadgeOperations = (game, { player, id, on }) => one(game, 'set_badge', { player, id, on: Boolean(on) });
export const buildOwnerOperations = (game, fn, value = '') => one(game, fn, fn === 'propose_owner' ? { value } : {});

// ---------- checking ----------

export const ACTIONS = Object.freeze({
  check_in: 'Check in', post_score: 'Post a score', clear_score: 'Take a score off a board', define_badge: 'Name a badge', set_badge: 'Give or take a badge',
  propose_owner: 'Offer the owner role', accept_owner: 'Accept the owner role',
});
const OWNER_ONLY = new Set(['clear_score', 'define_badge', 'set_badge', 'propose_owner']);

/**
 * The checks before the wallet opens, with nothing read from the network. game: { address, settings } as read now;
 * me: the signing wallet; today: the chain's UTC day number; player: as read now (check_in, set_badge);
 * best: the player's best entry on the board (post_score); badges: the game's badges (set_badge).
 * Throws a plain sentence ending "Nothing was sent.".
 */
export function checkGameAction({ action, game, me, today, player, best, badges = [], args = {} }) {
  const stop = (why) => { throw new Error(`${why} Nothing was sent.`); };
  if (!ACTIONS[action]) stop('Unknown action.');
  const s = game.settings;
  if (OWNER_ONLY.has(action) && me !== s.owner) stop('Only the game\'s owner can do this. Pick the owner wallet.');
  if (action === 'check_in') {
    if (player && player.checkins > 0n && today <= player.lastDay) stop('Already checked in today (UTC). Come back tomorrow.');
    return;
  }
  if (action === 'post_score') {
    if (!ADDRESS.test(String(args.player ?? ''))) stop('Player: a Koinos address.');
    if (args.player === game.address) stop('The game itself can\'t play.');
    if (s.ownerScores && me !== s.owner) stop('In this game only the owner posts scores.');
    if (!s.ownerScores && me !== args.player) stop('In this game each player posts their own score: sign with the player\'s wallet.');
    if (args.board === null || args.board === undefined) stop('Board: a whole number.');
    if (!args.score || args.score <= 0n) stop('Score: a whole number above 0.');
    if (s.maxScore > 0n && args.score > s.maxScore) stop(`Above this game's highest score (${s.maxScore}).`);
    if (best && args.score <= best.score) stop(`Not higher than this wallet's best on board ${args.board} (${best.score}).`);
    return;
  }
  if (action === 'clear_score') {
    if (!ADDRESS.test(String(args.player ?? '')) || args.player === game.address) stop('Player: a Koinos address.');
    if (args.board === null || args.board === undefined) stop('Board: a whole number.');
    if (!best || best.score === 0n) stop(`This wallet has no score on board ${args.board}.`);
    return;
  }
  if (action === 'define_badge' || action === 'set_badge') {
    const id = Number(args.id);
    if (!Number.isInteger(id) || id <= STREAK_MARKS.length || id > MAX_BADGE) stop(`Badge number: 5 to ${MAX_BADGE} (1 to 4 are the streak badges, earned by checking in).`);
    if (action === 'define_badge') {
      if (!/^[\x20-\x7e]{1,30}$/.test(String(args.name ?? ''))) stop('Badge name: 1 to 30 plain characters.');
      return;
    }
    if (!ADDRESS.test(String(args.player ?? '')) || args.player === game.address) stop('Player: a Koinos address.');
    if (!badges.some((b) => b.id === id)) stop('Name this badge first.');
    const has = player ? ((player.badges >> BigInt(id)) & 1n) === 1n : false;
    if (has === Boolean(args.on)) stop(args.on ? 'This wallet already has that badge.' : 'This wallet does not have that badge.');
    return;
  }
  if (action === 'propose_owner') {
    const to = String(args.value ?? '');
    if (to && (!ADDRESS.test(to) || to === game.address)) stop('The new owner must be another Koinos address (or empty to cancel the offer).');
    return;
  }
  if (action === 'accept_owner' && me !== s.pendingOwner) stop('The owner role was not offered to this wallet.');
}

// ---------- sending ----------

/**
 * Checks and sends one action on a game, signed in the person's own wallet. reader: createReader(...) from the kit
 * (same chain as provider). action: 'check_in' | 'post_score' { board, score, player? } | 'define_badge' { id, name }
 * | 'set_badge' { player, id, on } | 'propose_owner' { value } | 'accept_owner'.
 * Returns { transactionId, blockNumber, rcUsed, result } (result: the player, entry or settings read back).
 */
export async function sendGameAction({ provider, reader, signer, game, network, action, args = {}, waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !reader || !signer) throw new TypeError('provider, reader and signer are required');
  if (!ACTIONS[action]) throw new Error('Unknown action. Nothing was sent.');
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const g = await readGame(reader, game);
  if (!g.ok) throw new Error(`${g.reason} Nothing was sent.`);
  const me = signer.getAddress();
  const head = await provider.getHeadInfo();
  const today = dayOf(head?.head_block_time ?? Date.now());
  const base = { action, game: { address: game, settings: g.settings }, me, today };
  let operations;
  let readBack;
  if (action === 'check_in') {
    checkGameAction({ ...base, player: await readPlayer(reader, game, me) });
    operations = await buildCheckInOperations(game, me);
    readBack = () => readPlayer(reader, game, me);
  } else if (action === 'post_score') {
    const player = String(args.player ?? me).trim();
    const board = wholeNumber(args.board);
    const score = wholeNumber(args.score);
    const a = { player, board, score };
    checkGameAction({ ...base, args: a, best: ADDRESS.test(player) && board !== null ? await readScore(reader, game, board, player) : null });
    operations = await buildScoreOperations(game, a);
    readBack = () => readScore(reader, game, board, player);
  } else if (action === 'clear_score') {
    const player = String(args.player ?? '').trim();
    const board = wholeNumber(args.board);
    const a = { player, board };
    checkGameAction({ ...base, args: a, best: ADDRESS.test(player) && board !== null ? await readScore(reader, game, board, player) : null });
    operations = await buildClearScoreOperations(game, a);
    readBack = () => readBoard(reader, game, board);
  } else if (action === 'define_badge') {
    const a = { id: Number(args.id), name: String(args.name ?? '').trim() };
    checkGameAction({ ...base, args: a });
    operations = await buildDefineBadgeOperations(game, a);
    readBack = () => readBadges(reader, game);
  } else if (action === 'set_badge') {
    const a = { player: String(args.player ?? '').trim(), id: Number(args.id), on: Boolean(args.on) };
    const player = ADDRESS.test(a.player) ? await readPlayer(reader, game, a.player) : null;
    checkGameAction({ ...base, args: a, player, badges: await readBadges(reader, game) });
    operations = await buildSetBadgeOperations(game, a);
    readBack = () => readPlayer(reader, game, a.player);
  } else {
    const value = String(args.value ?? '').trim();
    checkGameAction({ ...base, args: { value } });
    operations = await buildOwnerOperations(game, action, value);
    readBack = async () => (await readGame(reader, game)).settings;
  }
  const sent = await signAndSend({ provider, signer, chainId, network, payer: me, operations, waitMs, onStep });
  onStep('confirm');
  return { ...sent, result: await readBack() };
}

/**
 * Puts a new game on the chain from a NEW, empty account (its address becomes the game's), sealed for good, with its
 * name, owner, score rule and highest score, in one transaction. payerSigner: your main wallet, which pays the Mana, so
 * the new account needs no KOIN. Without it the new account pays, and whatever KOIN it holds is stuck there for good
 * (once sealed, nothing can ever move out of it).
 * form: { name, owner, ownerScores, maxScore }. Returns { game, transactionId, blockNumber, rcUsed, settings }.
 */
export async function deployGame({ provider, reader, signer, payerSigner, bytecode, network, form, waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !reader || !signer || !bytecode) throw new TypeError('provider, reader, signer and bytecode are required');
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  if (network === 'mainnet') throw new Error('The game kit is not cleared for mainnet yet: it waits for its audits. Use a local test chain. Nothing was sent.');
  const sha = await sha256Hex(bytecode);
  if (!TEMPLATE_CODE[sha]) throw new Error(`The game code is not a build published by Koinos Tools (fingerprint ${sha.slice(0, 12)}…). Nothing was sent.`);
  const game = signer.getAddress();
  const { args, problems } = readSetupForm(form);
  if (args.owner === game) problems.push('The owner must be your own wallet, not the new game account.');
  if (problems.length) throw new Error(`${problems.join(' ')} Nothing was sent.`);
  if ((await reader.contractCode(game)).exists) throw new Error('This address already has a contract. Make a NEW, empty account for the game. Nothing was sent.');
  const operations = await buildDeployOperations(game, bytecode, args);
  const sent = await sendSetup({ provider, signer, payerSigner, chainId, network, operations, waitMs, onStep });
  onStep('confirm');
  const g = await readGame(reader, game);
  if (!g.ok) throw new Error(`Sent (transaction ${sent.transactionId}), but the game does not read back as expected yet: ${g.reason}`);
  return { game, ...sent, settings: g.settings };
}

export { BOARD_SIZE, GAME_KIT_ABI };
