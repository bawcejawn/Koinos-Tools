// Boss raid: put a raid contract on a chain and send hits, each signed in the person's own wallet (Kondor in a
// browser, a test key on a local chain). This file never sees a private key.
//
// Sending reuses the escrow's checked pipeline (tools/escrow/src/escrow.js signAndSend): right network, a free dry
// run, what the wallet signed is compared with what was built, then sent. Every check that can be made before the
// wallet opens is in checkHit / readSetupForm, which read nothing (easy to test).

import { Contract, utils } from 'koilib';
import { ADDRESS, checkNetwork, sha256Hex } from '../../escrow/src/escrow.js';
import { describeError, signAndSend } from '../../kit/src/landed.js';
import { getMana } from '../../koilib-fixes/src/index.js';
import { decodeNonce, encodeNonce } from '../../fast-tx-research/src/back-to-back.js';
import { formatUnits, parseUnits } from '../../kit/src/chain-read.js';
import { BOSS_RAID_ABI } from './abi.js';
import { sendSetup } from '../../token-lock/src/setup-send.js';
import { DEFAULT_MIN_RC, MAX_HEALTH, MIN_RC_FLOOR, STRIKE_BLOCKS, TEMPLATE_CODE, dayOf, readHitEvent, readPlayer, readRaid, strikeWindow } from './boss-raid.js';

const raidContract = (address, provider) => new Contract({ id: address, abi: BOSS_RAID_ABI, provider });
const clone = (x) => JSON.parse(JSON.stringify(x));

// ---------- forms ----------

/** A whole number (up to 13 digits) -> BigInt, or null. */
export function wholeNumber(v) {
  const s = String(v ?? '').trim();
  if (!/^\d{1,13}$/.test(s)) return null;
  return BigInt(s);
}

/**
 * The make-a-raid form { name, health, maxHit, minRc } -> { args, problems }. minRc: the smallest Mana limit a hit may
 * carry, in KOIN (default 1): keep it far above what a hit uses, so a tight limit can't undo the costlier outcomes.
 */
export function readSetupForm(form = {}) {
  const problems = [];
  const name = String(form.name ?? '').trim();
  if (!/^[\x20-\x7e]{1,40}$/.test(name)) problems.push('Name: 1 to 40 plain letters, numbers, spaces or signs.');
  const health = wholeNumber(form.health);
  const maxHit = wholeNumber(form.maxHit);
  if (health === null || health < 1n || health > MAX_HEALTH) problems.push('Health: a whole number from 1 to 1,000,000,000,000.');
  if (maxHit === null || maxHit < 1n || (health !== null && maxHit > health)) problems.push('Biggest hit: a whole number from 1 to the boss\'s health.');
  let minRc = null;
  try { minRc = parseUnits(String(form.minRc ?? DEFAULT_MIN_RC).trim() || DEFAULT_MIN_RC, 8); } catch { minRc = null; }
  if (minRc === null || minRc < MIN_RC_FLOOR || minRc > 10_000_000_000n) problems.push(`Smallest Mana limit for a hit: ${formatUnits(MIN_RC_FLOOR, 8)} to 100 KOIN.`);
  return { args: { name, health: String(health ?? 0n), max_hit: String(maxHit ?? 0n), min_rc: String(minRc ?? 0n) }, problems };
}

// ---------- building ----------

/** The deploy: upload with every "authorizes" switch on (sealed for good), then initialize, in one transaction. */
export async function buildDeployOperations(raid, bytecode, args) {
  const upload = {
    upload_contract: {
      contract_id: raid,
      bytecode: utils.encodeBase64url(bytecode),
      abi: JSON.stringify(BOSS_RAID_ABI),
      authorizes_call_contract: true,
      authorizes_transaction_application: true,
      authorizes_upload_contract: true,
    },
  };
  const { operation } = await raidContract(raid).functions.initialize(args, { onlyOperation: true });
  return clone([upload, operation]);
}

/** Step 1 of the day's hit (aim), for the player. */
export async function buildAimOperations(raid, player) {
  const { operation } = await raidContract(raid).functions.aim({ player }, { onlyOperation: true });
  return clone([operation]);
}

/** Step 2 (the hit itself), for the player: right after the aim, or a glancing blow up to STRIKE_BLOCKS blocks later. */
export async function buildHitOperations(raid, player) {
  const { operation } = await raidContract(raid).functions.hit({ player }, { onlyOperation: true });
  return clone([operation]);
}

// ---------- checking ----------

/**
 * The checks before the wallet opens, with nothing read from the network. raid: { address, boss, strikeBlocks } as
 * read now; me: the signing wallet; player: as read now; today: the chain's UTC day number (block time); height: the
 * chain's head block height; meHasCode: true when the wallet runs contract code (a smart wallet), which the raid refuses.
 * Returns 'aim' (step 1 is next) or 'hit' (an aim is waiting for its hit). Throws a plain sentence ending
 * "Nothing was sent.".
 */
export function checkHit({ raid, me, player, today, height = 0, meHasCode = false }) {
  const stop = (why) => { throw new Error(`${why} Nothing was sent.`); };
  if (!ADDRESS.test(String(me ?? ''))) stop('Connect a wallet first.');
  if (me === raid.address) stop('The raid itself can\'t hit.');
  if (meHasCode) stop('Only a plain wallet can hit, not a smart wallet or contract (its code could undo a hit it did not like).');
  if (!raid.boss || raid.boss.left <= 0n) stop('There is no boss to hit right now.');
  if (player && strikeWindow(player, height, raid.strikeBlocks || STRIKE_BLOCKS).open) return 'hit';
  const used = player && ((player.aims ?? 0n) > 0n || player.hits > 0n);
  if (used && today <= player.lastDay) stop('You already used today\'s turn (UTC). Come back tomorrow.');
  return 'aim';
}

/**
 * The Mana a wallet needs free before it signs. Each transaction must carry a limit of min_rc, and the node still holds the
 * aim's whole limit when the hit goes out right behind it: so twice min_rc for both steps, plus 5% to spare.
 */
export function manaForTurn(minRc, next) {
  const m = BigInt(minRc);
  return next === 'aim' ? (m * 21n) / 10n : m;
}

/** Throws a plain sentence when the wallet has too little Mana free for its next step(s); nothing is signed or sent. */
export async function checkTurnMana({ provider, me, minRc, next }) {
  const need = manaForTurn(minRc, next);
  const { available } = await getMana(provider, me);
  if (available < need) throw new Error(`This wallet has ${formatUnits(available, 8)} Mana free and needs ${formatUnits(need, 8)}${next === 'aim' ? ' (the aim and the hit each set some aside; far less is used)' : ''}. Mana comes from the KOIN you hold and refills by itself. Nothing was sent.`);
}

// ---------- sending ----------

// The node that takes the hit can be a block behind the one that showed the aim, and then says no because it does not know
// the aim yet. Nothing was taken in then, so the very same signed hit is offered again, for a few seconds.
const NOT_YET = /aim first|too late|invalid account nonce|insufficient pending account resources/i;
export function retryingProvider(provider, { tries = 8, pauseMs = 700 } = {}) {
  const p = Object.create(provider);
  p.sendTransaction = async (...args) => {
    for (let i = 1; ; i += 1) {
      try {
        return await provider.sendTransaction(...args);
      } catch (e) {
        if (i >= tries || !NOT_YET.test(String(e?.message ?? e))) throw e;
        await new Promise((ok) => setTimeout(ok, pauseMs));
      }
    }
  };
  return p;
}

// Sends the aim and resolves as soon as it reads back from the raid (every half second, so the hit can follow in the very
// next block), not a block or two later when the usual wait notices it.
async function sendAim(options, landed) {
  let transactionId = '';
  let sent = false;
  const signer = {
    ...options.signer,
    getAddress: () => options.signer.getAddress(),
    signTransaction: async (tx) => {
      const signed = await options.signer.signTransaction(tx);
      transactionId = (signed ?? tx).id;
      return signed;
    },
  };
  const whole = signAndSend({ ...options, signer, onStep: (s) => { if (s === 'wait') sent = true; options.onStep(s); } });
  let over = false;
  const seen = (async () => {
    while (!over) {
      await new Promise((ok) => setTimeout(ok, 500));
      if (sent && await landed().catch(() => false)) return;
    }
  })();
  try {
    await Promise.race([whole, seen]);
  } finally {
    over = true;
    whole.catch(() => {}); // once the aim reads back, what the slower wait says no longer matters
  }
  return { transactionId };
}

// The node passed the transaction on but got no answer back: it may be in a block all the same.
const NO_ANSWER = /deadline exceeded|timed? ?out|failed to fetch|load failed|networkerror/i;
const FRESH_LOOK = 'Press Look in a minute to see the boss';

/**
 * What to say when a turn stops after something was handed to the node, or null when the error already says it right.
 * phase: 'aim' or 'hit', the transaction being sent; step: that transaction's own last step; aimed: this turn's aim landed.
 * "The hit did not land" is said only when the chain refused it. When nobody could say, neither do we.
 */
export function turnProblem(error, { phase, step, aimed = false, strikeBlocks = STRIKE_BLOCKS }) {
  if (step !== 'send' && step !== 'wait') return null;
  const text = String(error?.message ?? error);
  const refused = Boolean(error?.revertedInBlock);
  const unsure = !refused && (Boolean(error?.unconfirmed) || step === 'wait' || NO_ANSWER.test(text));
  if (phase === 'aim') {
    return unsure ? 'Your aim was sent, but the node did not confirm it, so the hit was not sent. Press Check before you sign again: it shows if the aim counted.' : null;
  }
  if (unsure) return error?.unconfirmed ? null : `Your hit was sent, but the node did not confirm it. It may have counted. ${FRESH_LOOK} before you try again.`;
  if (!aimed) return null;
  const why = !refused && NOT_YET.test(text) ? 'the node had not caught up with your aim' : describeError(error, step).replace(/\s*Nothing (new )?was sent\..*$/s, '').replace(/[.\s]+$/, '');
  return `Your aim landed, but the hit did not: ${why}. Press Check before you sign again within ${strikeBlocks} blocks for a glancing blow.`;
}

/** Plain words for an error from sendHit. step: the last onStep() value. */
export function describeHitError(error, step) {
  return error?.saidPlainly ? error.message : describeError(error, step);
}

function sayPlainly(error, words) {
  if (words) {
    error.message = words;
    error.saidPlainly = true;
  }
  return error;
}

/**
 * Checks and sends today's hit for the signing wallet, in two transactions (audit AB-137): the aim (uses up today's turn,
 * no damage rolled), then the hit. The hit keeps its roll only in the two blocks after the aim, so the wallet signs BOTH
 * before anything is sent (first the hit, then the aim: a "no" to either sends nothing), the aim goes out, and the hit
 * follows by itself the moment the aim is in a block. If an aim is already waiting (a page reload), only the hit is
 * signed and sent: most likely a glancing blow. reader: createReader(...) from the kit (same chain as provider).
 * onStep also gets 'hit' and 'aim' before each wallet request, and 'follow' when the hit goes out behind its aim.
 * Returns { transactionId, blockNumber, rcUsed, aim: { transactionId } | null, hit: { round, damage, slain, left, glancing }, player, raid }.
 */
export async function sendHit({ provider, reader, signer, raid, network, waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !reader || !signer) throw new TypeError('provider, reader and signer are required');
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  if (network === 'mainnet') throw new Error('The boss raid is not cleared for mainnet yet: it waits for its audits. Use a local test chain. Nothing was sent.');
  const r = await readRaid(reader, raid);
  if (!r.ok) throw new Error(`${r.reason} Nothing was sent.`);
  const me = signer.getAddress();
  const head = await provider.getHeadInfo();
  const today = dayOf(head?.head_block_time ?? Date.now());
  const height = BigInt(head?.head_topology?.height ?? 0);
  const before = await readPlayer(reader, raid, me);
  const strikeBlocks = r.settings.strikeBlocks || STRIKE_BLOCKS;
  const next = checkHit({ raid: { address: raid, boss: r.boss, strikeBlocks }, me, player: before, today, height, meHasCode: (await reader.contractCode(me)).exists });
  // the raid refuses a transaction whose Mana limit is below its min_rc: ask for exactly that (only a limit; each step uses far less)
  await checkTurnMana({ provider, me, minRc: r.settings.minRc, next });
  const common = { provider, signer, chainId, network, payer: me, waitMs, rcLimit: r.settings.minRc };
  let aim = null;
  let hitStep = {};
  let phase = 'hit';
  let own = ''; // the last step of the transaction being sent
  const follow = (s) => { own = s; onStep(s); };
  const aimFirst = next === 'aim';
  if (aimFirst) {
    const nonce = await provider.getNextNonce(me);
    hitStep = {
      nonce: encodeNonce(decodeNonce(nonce) + 1n),
      beforeSend: async () => {
        onStep('aim');
        phase = 'aim';
        own = '';
        aim = await sendAim({ ...common, operations: await buildAimOperations(raid, me), nonce, onStep: follow }, async () => {
          // a NEW aim: one from a day whose hit was missed still reads back, with its old block
          const p = await readPlayer(reader, raid, me);
          return p.aimHeight > 0n && p.aims > before.aims && p.aimHeight !== before.aimHeight;
        });
        phase = 'hit';
        own = '';
        onStep('follow');
      },
    };
  }
  onStep('hit');
  let sent;
  try {
    sent = await signAndSend({ ...common, provider: aimFirst ? retryingProvider(provider) : provider, operations: await buildHitOperations(raid, me), onStep: follow, ...hitStep });
  } catch (e) {
    throw sayPlainly(e, turnProblem(e, { phase, step: own, aimed: Boolean(aim), strikeBlocks }));
  }
  onStep('confirm');
  let player;
  let after;
  try {
    player = await readPlayer(reader, raid, me);
    after = await readRaid(reader, raid);
  } catch (e) {
    throw sayPlainly(e, `Your hit landed (transaction ${sent.transactionId}), but the boss could not be read just now. ${FRESH_LOOK}.`);
  }
  // what this hit did: the hit event stored with its block (its round, and the block ids the damage came from);
  // if the node can't give it yet, the wallet's totals before and after (one hit a day, so nothing else changed them)
  let ev = null;
  for (let i = 0; i < 4 && !ev; i += 1) {
    if (i) await new Promise((ok) => setTimeout(ok, 1000));
    ev = await readHitEvent(reader, raid, sent.transactionId).catch(() => null);
  }
  const hit = ev
    ? { round: ev.round, damage: ev.damage, slain: ev.slain, left: ev.left, seed: ev.seed, aimSeed: ev.aimSeed, day: ev.day, glancing: ev.glancing }
    : { round: null, damage: player.damage - before.damage, slain: player.slain > before.slain, left: null, glancing: false };
  return { ...sent, aim, hit, player, raid: after };
}

/**
 * Puts a new raid on the chain from a NEW, empty account (its address becomes the raid's), sealed for good, in one
 * transaction. payerSigner: your main wallet, which pays the Mana, so the new account needs no KOIN. Without it the new
 * account pays, and whatever KOIN it holds is stuck there for good (once sealed, nothing can ever move out of it).
 * form: { name, health, maxHit, minRc }.
 * Returns { raid, transactionId, blockNumber, rcUsed, settings }.
 */
export async function deployRaid({ provider, reader, signer, payerSigner, bytecode, network, form, waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !reader || !signer || !bytecode) throw new TypeError('provider, reader, signer and bytecode are required');
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  if (network === 'mainnet') throw new Error('The boss raid is not cleared for mainnet yet: it waits for its audits. Use a local test chain. Nothing was sent.');
  const sha = await sha256Hex(bytecode);
  if (!TEMPLATE_CODE[sha]) throw new Error(`The raid code is not a build published by Koinos Tools (fingerprint ${sha.slice(0, 12)}…). Nothing was sent.`);
  const raid = signer.getAddress();
  const { args, problems } = readSetupForm(form);
  if (problems.length) throw new Error(`${problems.join(' ')} Nothing was sent.`);
  if ((await reader.contractCode(raid)).exists) throw new Error('This address already has a contract. Make a NEW, empty account for the raid. Nothing was sent.');
  const operations = await buildDeployOperations(raid, bytecode, args);
  const sent = await sendSetup({ provider, signer, payerSigner, chainId, network, operations, waitMs, onStep });
  onStep('confirm');
  const r = await readRaid(reader, raid);
  if (!r.ok) throw new Error(`Sent (transaction ${sent.transactionId}), but the raid does not read back as expected yet: ${r.reason}`);
  return { raid, ...sent, settings: r.settings };
}

export { BOSS_RAID_ABI };
