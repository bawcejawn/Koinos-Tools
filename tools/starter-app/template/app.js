// The app: connect Kondor, read balances, send KOIN with a preview before signing, and call your own contract (guestbook.js).
// Everything from the chain or a person is shown as text (textContent), never as HTML.
// It never asks for a key: Kondor signs, after the preview box shows what the send does.

import { CONFIG } from './config.js';
import { mountConnectButton } from './connect-button-kit.js';
import { checkAddress, fromUnits, isMainnet, plainSendError, swapLink, toUnits, withLimit } from './koinos.js';
import { mountGuestbook } from './guestbook.js';
import { previewReady, sendOperations } from './send.js';

// koilib's browser bundle (lib/koinos.min.js) puts Contract, Provider, Transaction and utils on window.
const { Contract, Provider, utils } = window;
if (!Contract || !Provider || !utils) throw new Error('koilib did not load: run npm install, then reload.');
const provider = new Provider([CONFIG.node]);
const $ = (id) => document.getElementById(id);
const tokenOf = (t) => new Contract({ id: t.address, abi: utils.tokenAbi, provider });
const koin = tokenOf(CONFIG.koin);
const extra = tokenOf(CONFIG.extra);
let me = null; // the connected address
let koinBalance = null; // in smallest units (BigInt)
let busy = false;
let guestbook = null;
let station = CONFIG.manaStation ? { address: CONFIG.manaStation, usualManaKoin: CONFIG.usualManaKoin } : null;

document.title = CONFIG.name;
$('app-name').textContent = CONFIG.name;
$('koin-symbol').textContent = CONFIG.koin.symbol;
$('extra-symbol').textContent = CONFIG.extra.symbol;
$('swap-symbol').textContent = CONFIG.extra.symbol;
$('swap-line').hidden = Boolean(CONFIG.practice); // test coins can't be swapped
$('swap').href = swapLink(CONFIG.koin.address, CONFIG.extra.address);

function say(id, text, tone = '') {
  $(id).textContent = text;
  $(id).className = tone ? `status ${tone}` : 'status';
}

async function balanceOf(contract, owner) {
  const { result } = await withLimit(contract.functions.balanceOf({ owner }));
  return BigInt(result?.value ?? '0');
}

async function showNetwork() {
  try {
    const id = await withLimit(provider.getChainId());
    $('network').textContent = isMainnet(id) ? 'Network: Koinos mainnet (real coins).' : 'Network: a test chain (not real coins).';
  } catch {
    $('network').textContent = 'Could not reach the node. Check your internet, then reload.';
  }
}

async function refresh() {
  const owner = me;
  if (!owner) return;
  $('balances-hint').textContent = 'Reading the chain…';
  try {
    const [k, x, rc] = await Promise.all([balanceOf(koin, owner), balanceOf(extra, owner), withLimit(provider.getAccountRc(owner))]);
    if (me !== owner) return; // disconnected or switched while reading: these numbers are not for this account
    koinBalance = k;
    $('koin-balance').textContent = fromUnits(k, CONFIG.koin.decimals);
    $('extra-balance').textContent = fromUnits(x, CONFIG.extra.decimals);
    $('mana').textContent = fromUnits(rc ?? '0', 8);
    $('balances').hidden = false;
    $('refresh').hidden = false;
    $('balances-hint').textContent = '';
  } catch {
    if (me !== owner) return;
    $('balances-hint').textContent = 'The balances did not load. Press Refresh to try again.';
    $('refresh').hidden = false;
  }
  updateSend();
}

function updateSend() {
  if ($('send')) $('send').disabled = busy || !me; // you may have removed the Send card
  guestbook?.update();
}

/**
 * Sends calls for the connected account. operations: a function that makes them. The preview box, then the wallet, then waits for the block. statusId: the line
 * that shows how it goes. done: said when a block shows it worked. look: what to check when nobody knows yet. Returns true when
 * it worked.
 */
async function sendCalls({ statusId, from, operations, abis, done, look }) {
  if (busy) return false;
  busy = true;
  try {
    updateSend();
    const result = await sendOperations({
      provider,
      from,
      operations: await operations(),
      abis, // so Kondor shows the call in words
      maxManaKoin: CONFIG.maxManaKoin,
      station,
      stillSame: () => { if (me !== from) throw new Error('The account changed during the send. Nothing was sent.'); },
      onStep: (line) => say(statusId, line),
    });
    const who = result.paidBy === 'station' ? ', Mana paid by a Mana Station' : '';
    say(statusId, `Done: ${done} (block ${result.block}, transaction ${result.id}${who}).`, 'good');
    return true;
  } catch (e) {
    if (e?.busy) return false; // a double press: the first send is still going, and its own line says how
    if (e?.station) station = null; // the next try uses the person's own Mana
    if (e?.sentId) say(statusId, `This may have gone through (transaction ${e.sentId}), but it is not confirmed yet. ${look}`, 'warn');
    else say(statusId, plainSendError(e, window.KoinosTxPreview?.isCancelled(e)), 'bad');
    return false;
  } finally {
    busy = false;
    updateSend();
  }
}

async function send() {
  if (busy || !me) return;
  const from = me; // this send is for this account only, even if the wallet button changes mid-way
  let to;
  let value;
  try {
    to = checkAddress($('to').value, utils.isChecksumAddress);
    value = toUnits($('amount').value, CONFIG.koin.decimals);
    if (koinBalance !== null && BigInt(value) > koinBalance) throw new Error(`You have ${fromUnits(koinBalance, CONFIG.koin.decimals)} ${CONFIG.koin.symbol}.`);
    if (!previewReady()) throw new Error('The preview box did not load, so nothing was sent. Check your internet, then reload the page.');
  } catch (e) {
    return say('send-status', e.message, 'bad');
  }
  const ok = await sendCalls({
    statusId: 'send-status',
    from,
    operations: async () => [(await koin.functions.transfer({ from, to, value }, { onlyOperation: true })).operation],
    abis: { [CONFIG.koin.address]: utils.tokenAbi },
    done: `sent ${fromUnits(value, CONFIG.koin.decimals)} ${CONFIG.koin.symbol}`, look: 'Check your balance before you send again.',
  });
  if (!ok) return;
  $('amount').value = '';
  await refresh();
}

mountConnectButton($('wallet'), {
  onConnect: (address) => { me = address; refresh(); },
  onDisconnect: () => {
    me = null;
    koinBalance = null;
    $('balances').hidden = true;
    $('refresh').hidden = true;
    $('balances-hint').textContent = 'Connect your wallet to see them.';
    updateSend();
  },
});
$('refresh').addEventListener('click', refresh);
$('send')?.addEventListener('click', send);
guestbook = mountGuestbook({ $, say, address: CONFIG.guestbook, isAddress: utils.isChecksumAddress, Contract, provider, account: () => me, isBusy: () => busy, sendCalls });
showNetwork();
