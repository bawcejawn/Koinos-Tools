// The app: connect Kondor, read balances, send KOIN with a preview before signing.
// Everything from the chain or a person is shown as text (textContent), never as HTML.
// It never asks for a key: Kondor signs, after the preview box shows what the send does.

import { CONFIG } from './config.js';
import { mountConnectButton } from './connect-button-kit.js';
import { checkAddress, fromUnits, isMainnet, plainSendError, rcLimitFor, signedAsPrepared, swapLink, toUnits } from './koinos.js';

// koilib's browser bundle (lib/koinos.min.js) puts Contract, Provider, Transaction and utils on window.
const { Contract, Provider, Transaction, utils } = window;
if (!Contract || !Provider || !Transaction || !utils) throw new Error('koilib did not load: run npm install, then reload.');
const provider = new Provider([CONFIG.node]);
const $ = (id) => document.getElementById(id);
const tokenOf = (t) => new Contract({ id: t.address, abi: utils.tokenAbi, provider });
const koin = tokenOf(CONFIG.koin);
const extra = tokenOf(CONFIG.extra);
let me = null; // the connected address
let koinBalance = null; // in smallest units (BigInt)
let busy = false;

document.title = CONFIG.name;
$('app-name').textContent = CONFIG.name;
$('koin-symbol').textContent = CONFIG.koin.symbol;
$('extra-symbol').textContent = CONFIG.extra.symbol;
$('swap-symbol').textContent = CONFIG.extra.symbol;
$('swap').href = swapLink(CONFIG.koin.address, CONFIG.extra.address);

function say(id, text, tone = '') {
  $(id).textContent = text;
  $(id).className = tone ? `status ${tone}` : 'status';
}

async function balanceOf(contract, owner) {
  const { result } = await contract.functions.balanceOf({ owner });
  return BigInt(result?.value ?? '0');
}

async function showNetwork() {
  try {
    const id = await provider.getChainId();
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
    const [k, x, rc] = await Promise.all([balanceOf(koin, owner), balanceOf(extra, owner), provider.getAccountRc(owner)]);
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
  $('send').disabled = busy || !me;
}

// The preview box wraps Kondor when preview.js loads. Without it, this app does not send.
const previewReady = () => Boolean(window.KoinosTxPreview && window.kondor?.[Symbol.for('koinos-tx-preview.wrapped')]);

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
  busy = true;
  updateSend();
  let sentId = null;
  const stillSame = () => { if (me !== from) throw new Error('The account changed during the send. Nothing was sent.'); };
  try {
    say('send-status', 'Getting the send ready…');
    const { operation } = await koin.functions.transfer({ from, to, value }, { onlyOperation: true });
    const rcLimit = rcLimitFor(await provider.getAccountRc(from), CONFIG.maxManaKoin);
    const tx = await Transaction.prepareTransaction({ header: { rc_limit: rcLimit }, operations: [operation] }, provider, from);
    stillSame();
    say('send-status', 'Check the preview, then your wallet…');
    // Kondor gets plain data (it cannot receive class objects) and the token's ABI, so it shows "transfer" in words.
    const signer = window.kondor.getSigner(from);
    const signed = await signer.signTransaction(JSON.parse(JSON.stringify(tx)), { [CONFIG.koin.address]: JSON.parse(JSON.stringify(utils.tokenAbi)) });
    stillSame();
    // Send our own transaction with the wallet's signatures, and only if the wallet signed exactly it (same id).
    const ready = signedAsPrepared(tx, signed);
    say('send-status', 'Sending…');
    const { transaction, receipt } = await provider.sendTransaction(ready);
    // A transaction can land REVERTED (Mana spent, nothing moved) without koilib throwing: check it.
    if (receipt?.reverted) throw new Error(`The send failed on the chain: ${(receipt.logs ?? []).join('; ') || 'reverted'}. Nothing was sent.`);
    sentId = transaction.id;
    say('send-status', 'Sent. Waiting for the next block…');
    const { blockNumber } = await transaction.wait('byBlock', 60_000);
    say('send-status', `Done: sent ${fromUnits(value, CONFIG.koin.decimals)} ${CONFIG.koin.symbol} (block ${blockNumber}, transaction ${transaction.id}).`, 'good');
    $('amount').value = '';
    await refresh();
  } catch (e) {
    if (sentId) say('send-status', `Sent (transaction ${sentId}), but not confirmed yet. Check your balance before you send again.`, 'warn');
    else say('send-status', plainSendError(e, window.KoinosTxPreview?.isCancelled(e)), 'bad');
  } finally {
    busy = false;
    updateSend();
  }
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
$('send').addEventListener('click', send);
showNetwork();
