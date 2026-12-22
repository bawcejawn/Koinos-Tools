// Boss raid: the page. Reads the raid through the starter kit's read-only client; a hit is signed only in the person's
// own wallet (Kondor), after a "Check before you sign" box says in plain words what will happen, and is built with the
// ABI in this repo (tools/boss-raid/src/abi.js). Text only: everything from the chain or the person is shown with
// textContent.

import { NETWORKS, createReader, formatUnits } from '../lib/tools/kit/src/chain-read.js';
import { TimeoutProvider } from '../lib/tools/koilib-fixes/src/index.js';
import { describeError } from '../lib/tools/kit/src/landed.js';
import { kondorAccounts, walletReady, walletSigner } from '../assets/wallet.js';
import { BOSS_RAID_ABI, checkHit, checkTurnMana, describeHitError, manaForTurn, sendHit } from '../lib/tools/boss-raid/src/send.js';
import {
  dayOf, describeHit, describePlayer, glancingDamage, healthShare, plain, readPlayer, readRaid, readRound,
} from '../lib/tools/boss-raid/src/boss-raid.js';
import { confetti, pop, sound } from '../assets/play.js';
import './practice.js';

const $ = (id) => document.getElementById(id);
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const nf = new Intl.NumberFormat('en-US');
const n = (v) => nf.format(BigInt(v));
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const state = { raid: null, accounts: [], busy: false, reviewed: null };

const params = new URLSearchParams(location.search);
if (params.get('network') === 'local') {
  $('network').value = 'local';
  $('network').closest('details')?.setAttribute('open', '');
}
if (ADDRESS.test(params.get('raid') ?? '')) $('raid').value = params.get('raid');

// The shared raid stays folded while there is none on mainnet, unless the link asks for one.
$('real').open = ['raid', 'network', 'step', 'steps'].some((k) => params.has(k));

const net = () => NETWORKS[$('network').value];
const reader = () => createReader({ network: $('network').value });
const provider = () => new TimeoutProvider([...net().nodes]);

function say(id, text, kind = '') {
  $(id).textContent = text;
  $(id).className = kind ? `result ${kind}` : 'result';
}

function showWhere() {
  const strong = document.createElement('strong');
  strong.textContent = net().label;
  const tail = $('network').value === 'mainnet'
    ? '. No raid is on mainnet yet: it waits for its audits. Try it on a local test chain (Advanced).'
    : '. Start it with npm run chain, and put a raid on it with deployRaid.';
  $('where').replaceChildren('🔌 Runs on ', strong, tail);
}
// Any change after "Check before you sign" takes the box away: what is signed is always what was checked.
function forgetReview() {
  $('review-box').hidden = true;
  $('sign').disabled = true;
  state.reviewed = null;
}
$('network').addEventListener('change', () => { showWhere(); state.raid = null; $('boss').hidden = true; forgetReview(); });
$('raid').addEventListener('input', forgetReview);
$('wallet').addEventListener('change', forgetReview);
showWhere();

// "Today" as the contract sees it (the UTC day of the latest block, not this computer's clock), and the head block
// height (the hit must land within a few blocks of the aim).
async function chainNow() {
  const head = await reader().headInfo();
  return { today: dayOf(head.time), height: head.height };
}

function setBusy(busy) {
  state.busy = busy;
  for (const id of ['look', 'connect', 'review', 'network', 'raid', 'wallet']) $(id).disabled = busy;
  if (busy) $('sign').disabled = true;
}

// ---------- the boss ----------

async function look() {
  const address = $('raid').value.trim();
  forgetReview();
  $('boss').hidden = true;
  state.raid = null;
  if (!ADDRESS.test(address)) return say('raid-status', 'Paste the raid\'s address (it starts with 1).', 'bad');
  say('raid-status', 'Reading the raid…');
  try {
    const r = reader();
    const raid = await readRaid(r, address);
    if (!raid.ok) return say('raid-status', raid.reason, 'bad');
    const round = await readRound(r, address, raid.boss.round);
    const last = raid.boss.round > 1n ? await readRound(r, address, raid.boss.round - 1n) : null;
    state.raid = { address, ...raid };
    drawBoss(raid, round, last);
    say('raid-status', '');
  } catch (e) {
    say('raid-status', `The raid did not load: ${e.message} Try Look again.`, 'bad');
  }
}

function drawBoss(raid, round, last) {
  const { settings, boss } = raid;
  $('boss-title').textContent = `${plain(settings.name, 40)}: boss ${n(boss.round)}`;
  const share = healthShare(boss);
  $('boss-bar').style.width = `${share}%`;
  $('boss-words').textContent = `${n(boss.left)} of ${n(boss.health)} health left (${share}%).`;
  $('boss-hits').textContent = `${n(boss.hits)} hit${boss.hits === 1n ? '' : 's'} on this boss`;
  $('boss-players').textContent = `${n(settings.players)} wallet${settings.players === 1n ? '' : 's'} have played`;
  $('boss-maxhit').textContent = `A hit does 1 to ${n(settings.maxHit)}`;
  const top = $('boss-top');
  top.replaceChildren();
  for (const e of round.top) {
    const li = document.createElement('li');
    li.textContent = `${short(e.player)}: ${n(e.damage)} damage`;
    li.title = e.player;
    top.append(li);
  }
  if (!round.top.length) top.append(Object.assign(document.createElement('li'), { textContent: 'Nobody yet. Be the first!' }));
  $('boss-last').textContent = last?.slayer ? `Boss ${n(last.round)} was slain by ${last.slayer}.` : '';
  $('boss').hidden = false;
}

$('look').addEventListener('click', look);
$('raid').addEventListener('keydown', (e) => { if (e.key === 'Enter') look(); });

// ---------- the wallet ----------

function fromWallet(error) {
  const e = error instanceof Error ? error : new Error(String(error));
  e.fromWallet = true;
  return e;
}

function kondorSigner(address, raid) {
  const inner = walletSigner(address); // Kondor or Pocket Signer, whichever the person chose
  const abis = { [raid]: JSON.parse(JSON.stringify(BOSS_RAID_ABI)) };
  return {
    getAddress: () => address,
    async signTransaction(transaction) {
      try {
        return JSON.parse(JSON.stringify(await inner.signTransaction(JSON.parse(JSON.stringify(transaction)), abis)));
      } catch (error) {
        throw fromWallet(error);
      }
    },
    async sendTransaction() {
      throw new Error('not used: the page sends the signed transaction itself');
    },
  };
}

const withTimeout = (promise, ms, message) => Promise.race([promise, new Promise((_, no) => setTimeout(() => no(new Error(message)), ms))]);

// The header's Connect wallet presses this button too (assets/wallet.js). Accounts always come from kondorAccounts().
$('connect').addEventListener('click', async () => {
  try {
    const accounts = await withTimeout(kondorAccounts(), 120_000, 'Kondor did not answer. Install or unlock Kondor, reload this page and try again.');
    state.accounts = (accounts ?? []).filter((a) => ADDRESS.test(a?.address ?? ''));
    if (!state.accounts.length) throw new Error('Kondor shared no account.');
    $('wallet').replaceChildren(...state.accounts.map((a) => Object.assign(document.createElement('option'), {
      value: a.address, textContent: `${a.name ? `${plain(a.name, 30)}: ` : ''}${a.address}`,
    })));
    say('wallet-status', `Connected: ${state.accounts.length} account${state.accounts.length === 1 ? '' : 's'}.`, 'ok');
    showPlayer();
  } catch (e) {
    say('wallet-status', describeError(e), 'bad');
  }
});
$('wallet').addEventListener('change', showPlayer);

async function showPlayer() {
  const me = $('wallet').value;
  if (!state.raid || !ADDRESS.test(me)) return;
  try {
    const p = await readPlayer(reader(), state.raid.address, me);
    const { today, height } = await chainNow();
    say('wallet-status', describePlayer(p, today, height, state.raid.settings?.strikeBlocks || undefined).says, 'ok');
  } catch {
    // the hit step reads it again
  }
}

// ---------- the hit ----------

$('review').addEventListener('click', async () => {
  forgetReview();
  try {
    if (!state.raid) throw new Error('Find the boss first (step 1).');
    const me = $('wallet').value;
    if (!ADDRESS.test(me) || !walletReady()) throw new Error('Press Connect Kondor and pick your wallet first (step 2).');
    say('status', 'Checking…');
    const r = reader();
    const raid = await readRaid(r, state.raid.address);
    if (!raid.ok) throw new Error(raid.reason);
    const player = await readPlayer(r, state.raid.address, me);
    const meHasCode = (await r.contractCode(me)).exists;
    const { today, height } = await chainNow();
    const next = checkHit({ raid: { address: state.raid.address, boss: raid.boss, strikeBlocks: raid.settings.strikeBlocks }, me, player, today, height, meHasCode });
    await checkTurnMana({ provider: provider(), me, minRc: raid.settings.minRc, next });
    const lines = [
      `Network: ${net().label}.`,
      `Raid: ${plain(raid.settings.name, 40)} (${state.raid.address}).`,
      next === 'aim'
        ? `Kondor asks twice, as ${me}: first for the HIT on boss ${n(raid.boss.round)}, then for the AIM (it uses up today's turn). Nothing is sent until you approve both; then the aim goes first and the hit follows by itself. Keep this page open until it is done.`
        : `Your aim is waiting: Kondor asks once, to HIT boss ${n(raid.boss.round)} as ${me}. This late it is a glancing blow: ${n(glancingDamage(raid.settings.maxHit))} damage.`,
      `The damage (1 to ${n(raid.settings.maxHit)}) comes from your aim's block and the one after it. If the hit gets there late, it is a glancing blow: ${n(glancingDamage(raid.settings.maxHit))}. ${n(raid.boss.left)} health is left.`,
      `No tokens move. This wallet pays a little Mana, which refills; it needs at least ${formatUnits(manaForTurn(raid.settings.minRc, next), 8)} Mana free (set aside, not what is used).`,
    ];
    $('review-lines').replaceChildren(...lines.map((t) => Object.assign(document.createElement('li'), { textContent: t })));
    $('review-box').hidden = false;
    $('sign').disabled = false;
    state.reviewed = { me, raid: state.raid.address, network: $('network').value };
    say('status', '');
  } catch (e) {
    say('status', e.message, 'bad');
  }
});

$('sign').addEventListener('click', async () => {
  if (state.busy) return;
  const me = $('wallet').value;
  const seen = state.reviewed;
  if (!seen || seen.me !== me || seen.raid !== state.raid?.address || seen.network !== $('network').value) {
    forgetReview();
    say('status', 'Something changed since the check. Press Check before you sign again.', 'bad');
    return;
  }
  setBusy(true);
  let last = '';
  try {
    const r = await sendHit({
      provider: provider(), reader: reader(), signer: kondorSigner(me, state.raid.address), raid: state.raid.address,
      network: $('network').value === 'mainnet' ? 'mainnet' : 'test',
      onStep: (s) => {
        last = s;
        if (s === 'aim' || s === 'hit') state.step = s;
        const signing = state.step === 'aim' ? 'Approve the AIM in Kondor: then both are sent…' : 'Approve the HIT in Kondor (nothing is sent yet)…';
        say('status', { check: 'Checking…', aim: 'Hit ready. Now the aim…', hit: 'Getting the hit ready…', follow: 'Aimed! The hit follows by itself…', estimate: 'Working out the Mana…', sign: signing, send: 'Sending…', wait: 'Waiting for a block…', confirm: 'Reading the boss…' }[s] ?? 'Working…');
      },
    });
    say('status', `${describeHit(r.hit)} Transaction ${r.transactionId}.`, 'ok');
    forgetReview();
    await look();
    pop($('boss'), 'is-shake');
    sound('hit');
    confetti();
    showPlayer();
  } catch (e) {
    say('status', describeHitError(e, last), 'bad');
  } finally {
    setBusy(false);
  }
});

if ($('raid').value) look();
