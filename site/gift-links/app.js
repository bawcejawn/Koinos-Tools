// Gift links page. Making a gift: this page makes a NEW one-time gift key (crypto.getRandomValues), shows the
// link that holds it, then the giver's own Kondor wallet signs the transaction that puts the tokens in. Claiming:
// the gift key (from the link's #) signs "send gift N to wallet W". A free gift (the giver added KOIN for Mana):
// the gift key also signs the claim transaction, which the gift contract pays for, so the friend needs no KOIN and
// no wallet app. Otherwise the claimer's Kondor wallet signs and pays. The gift key is kept in memory only, never stored. Nothing from a link, the chain or the
// person is shown as HTML: textContent only.

import { utils } from 'koilib';
import { TimeoutProvider } from '../lib/tools/koilib-fixes/src/index.js';
import {
  DEPLOYMENTS, GIFTS_ABI, MAINNET_CHAIN_ID, MAINNET_KOIN, NETWORKS, TEMPLATE_SHA256, UNVERIFIED_RISK, claimGift, claimGiftFree, createGift, deployGifts, describeError, describeGift,
  findGiftByKey, freeClaimReady, giftLink, listAccountGifts, newGiftKey, readCreateForm, readGiftContract, readGiftLink, takeBackGift, unverifiedTokens, validAddress,
} from '../lib/tools/gift-links/src/gifts.js';
import { TOKEN_APPROVE_ABI, chainNow, readTokenMeta, sha256Hex } from '../lib/tools/escrow/src/escrow.js';
import { KOIN as KOIN_MAINNET } from '../lib/tools/pay-links/src/request.js';
import { readSystemAddress } from '../lib/tools/upgrade-transparency/src/upgrades.js';
import { qrcode } from '../lib/qrcode-generator/qrcode.mjs';
import { plainError } from '../assets/errors.js';
import { kondorAccounts, lastAnswerFromMemory } from '../assets/wallet.js';

const $ = (id) => document.getElementById(id);
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const EXPLORER_TX = (id) => `https://koinosscan.com/tx/${encodeURIComponent(id)}`;
const state = { connected: null, accounts: [], busy: false, link: null, gift: null, meta: null, bytecode: null, verified: null, free: { ok: false, reason: '' }, useKondor: false };

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else node.setAttribute(key, value);
  }
  for (const child of children) if (child !== null && child !== undefined) node.append(child);
  return node;
}

function say(id, text, kind = '') {
  const box = $(id);
  box.className = `result${kind ? ` ${kind}` : ''}`;
  box.textContent = text;
}

const net = () => NETWORKS[$('network').value] ?? NETWORKS.mainnet;
const provider = () => new TimeoutProvider([net().rpc]);
const contract = () => $('contract').value.trim();
const params = new URLSearchParams(location.search);

function showWhere() {
  const main = $('network').value === 'mainnet';
  const has = ADDRESS.test(contract());
  $('where').className = `where ${main && has ? 'good' : 'unsure'}`;
  if (main && has) $('where').textContent = 'Gifts on Koinos mainnet, made and claimed in your own Kondor wallet.';
  else if (main) $('where').textContent = 'The gift contract is not on mainnet yet. Try gifts on the local test chain for now (Advanced, below).';
  else $('where').textContent = 'Practice on the local test chain on this computer. Nothing here is real money.';
}

$('network').addEventListener('change', () => {
  if ($('network').value === 'mainnet' && !params.get('contract')) $('contract').value = DEPLOYMENTS.mainnet ?? '';
  showWhere();
});
$('contract').addEventListener('input', showWhere);
$('token-pick').addEventListener('change', () => {
  $('token-row').hidden = $('token-pick').value !== 'other';
});

// KOIN on the chain picked: the real KOIN on mainnet; a test chain must say where its KOIN is.
async function tokenPicked(url, chainId) {
  if ($('token-pick').value !== 'KOIN') return $('token').value.trim();
  if (chainId === MAINNET_CHAIN_ID) return KOIN_MAINNET;
  const local = await readSystemAddress(url, 'koin').catch(() => null);
  if (!local) throw new Error('This test chain cannot say where its KOIN is. Pick "Another token" and paste the test KOIN address (npm run chain prints it).');
  return local;
}

function fromWallet(error) {
  const e = error instanceof Error ? error : new Error(String(error));
  e.fromWallet = true;
  return e;
}

// Kondor's signer, handed plain data and the ABIs built into this site (the gift contract's and the token's),
// so Kondor shows the calls in words.
function kondorSigner(address, token) {
  const inner = window.kondor.getSigner(address);
  const abis = { [contract()]: JSON.parse(JSON.stringify(GIFTS_ABI)) };
  if (token) abis[token] = JSON.parse(JSON.stringify({ ...utils.tokenAbi, methods: { ...utils.tokenAbi.methods, ...TOKEN_APPROVE_ABI.methods } }));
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

// ---- the verified token list (this site's checked file) ----

async function verifiedList() {
  if (state.verified) return state.verified;
  try {
    const res = await fetch('../token-list/mainnet.json');
    const list = res.ok ? await res.json() : null;
    state.verified = (Array.isArray(list?.tokens) ? list.tokens : [])
      .filter((t) => ADDRESS.test(String(t?.address)) && (!t.tier || t.tier === 'verified')).map((t) => t.address);
  } catch {
    state.verified = [];
  }
  return state.verified;
}
const networkName = () => ($('network').value === 'mainnet' ? 'mainnet' : 'test');

// ---- connect ----

$('connect').addEventListener('click', async () => {
  const status = $('open').hidden ? 'make-status' : 'open-status';
  if (!window.kondor) {
    say(status, 'Kondor was not found. Install the Kondor extension (link below), reload this page, and try again.', 'bad');
    return;
  }
  say(status, 'Waiting for Kondor… pick an account in the Kondor window.');
  try {
    const accounts = await kondorAccounts().catch((e) => { throw fromWallet(e); });
    const remembered = lastAnswerFromMemory();
    const address = Array.isArray(accounts) ? accounts.map((a) => a?.address).find((a) => ADDRESS.test(String(a))) : undefined;
    if (!address) throw new Error('Kondor did not share an account.');
    state.connected = address;
    state.accounts = accounts.map((a) => a?.address).filter((a) => ADDRESS.test(String(a)));
    $('deploy-account').replaceChildren(el('option', { value: '', text: 'Pick the NEW account' }), ...state.accounts.map((a) => el('option', { value: a, text: a })));
    $('connect').textContent = `Connected: ${address.slice(0, 6)}…${address.slice(-4)}`;
    $('wallet').textContent = `Your wallet: ${address}`;
    if (!$('open').hidden) {
      if (remembered) {
        // Reconnected from memory: never fill where the gift goes by itself (shared computers).
        say('open-status', 'Type the wallet that gets the gift, or press Connect Kondor to fill in yours.', 'ok');
      } else {
        if (!$('claim-to').value.trim()) $('claim-to').value = address;
        say('open-status', 'Connected. Check the wallet below, then press Claim.', 'ok');
      }
    } else {
      say('make-status', 'Connected.', 'ok');
      await showMine();
    }
    updateClaimButton();
  } catch (e) {
    say(status, describeError(e, 'connect'), 'bad');
  }
});

// ---- make a gift ----

function drawQr(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const canvas = $('qr');
  const n = qr.getModuleCount();
  const quiet = 4;
  const cell = Math.floor(canvas.width / (n + quiet * 2));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000000';
  const offset = Math.floor((canvas.width - cell * n) / 2);
  for (let r = 0; r < n; r += 1) for (let c = 0; c < n; c += 1) if (qr.isDark(r, c)) ctx.fillRect(offset + c * cell, offset + r * cell, cell, cell);
  $('qr-download').href = canvas.toDataURL('image/png');
}

function hideLink() {
  $('made').hidden = true;
  $('made-link').textContent = '';
  $('qr-download').href = '#';
  $('qr').getContext('2d').clearRect(0, 0, $('qr').width, $('qr').height);
}

$('make-gift').addEventListener('click', async () => {
  if (state.busy) return;
  if (!state.connected) {
    say('make-status', 'Press Connect Kondor first.', 'bad');
    return;
  }
  state.busy = true;
  $('make-gift').disabled = true;
  hideLink();
  let step = 'check';
  let sentOut = false;
  try {
    const { rpc: url, network } = net();
    const p = provider();
    say('make-status', 'Checking…');
    const chainId = await p.getChainId();
    if (network === 'mainnet' && chainId !== MAINNET_CHAIN_ID) throw new Error('That node is not on Koinos mainnet.');
    const c = await readGiftContract({ nodeUrl: url, provider: p, address: contract() });
    if (!c.ok) throw new Error(c.reason);
    const token = await tokenPicked(url, chainId);
    const meta = ADDRESS.test(token) ? await readTokenMeta(url, p, token).catch(() => undefined) : undefined;
    const gift = newGiftKey();
    const form = { token, amount: $('amount').value, days: $('days').value, note: $('note').value, payMana: $('pay-mana').checked };
    const { args, problems } = readCreateForm({ ...form, giver: state.connected }, meta, gift.address, await chainNow(p));
    const verified = await verifiedList();
    const risky = unverifiedTokens([token], networkName(), verified).length > 0;
    $('make-risk-row').hidden = !risky;
    if (risky && !$('make-risk-ok').checked) problems.push(`${UNVERIFIED_RISK} The person you give it to takes that risk when they claim. Tick the box if you are sure.`);
    if (problems.length) throw new Error(problems.join(' '));
    // The link first, so it is never lost if this page closes after Kondor sends.
    const link = giftLink({ contract: contract(), key: gift.key, network: network === 'mainnet' ? 'mainnet' : 'local', base: new URL('./', location.href).href });
    $('made-link').textContent = link;
    drawQr(link);
    $('made').hidden = false;
    const steps = {
      check: 'Checking the gift contract and the token…',
      estimate: 'Kondor opens for a free test run: nothing is sent. Accept it to measure the Mana…',
      sign: `Kondor opens again: this is the real one. It puts ${$('amount').value.trim()} ${meta?.symbol ?? ''} into the gift${form.payMana ? ', plus 0.2 KOIN that pays your friend\'s claim' : ''}. Copy the link above first, then accept…`,
      send: 'Sending…',
      wait: 'Sent. Waiting for the next block…',
      confirm: 'Reading your gift back from the chain…',
    };
    const r = await createGift({
      provider: p, nodeUrl: url, signer: kondorSigner(state.connected, token), contract: contract(), network: network === 'mainnet' ? 'mainnet' : 'test',
      form, key: gift.key, expect: args, verified, allowUnverified: $('make-risk-ok').checked,
      onStep: (s) => { step = s; if (s === 'send') sentOut = true; say('make-status', steps[s] ?? s); },
    });
    const box = $('make-status');
    box.className = 'result ok';
    box.replaceChildren(`Gift ${r.gift?.id ?? ''} is ready: send the link above to the person it is for. `);
    if (network === 'mainnet') box.append(el('a', { href: EXPLORER_TX(r.transactionId), target: '_blank', rel: 'noopener noreferrer', text: 'See it on KoinosScan' }));
    await showMine();
  } catch (e) {
    // Nothing went out: the link opens nothing, so take it away.
    if (!sentOut) hideLink();
    say('make-status', describeError(e, step), 'bad');
  } finally {
    state.busy = false;
    $('make-gift').disabled = false;
  }
});

// ---- my gifts ----

async function showMine() {
  const list = $('mine');
  list.replaceChildren();
  if (!state.connected || !ADDRESS.test(contract())) return;
  try {
    const { rpc: url } = net();
    const p = provider();
    const c = await readGiftContract({ nodeUrl: url, provider: p, address: contract() });
    if (!c.ok) return;
    const now = await chainNow(p);
    const mine = (await listAccountGifts({ provider: p, contract: contract(), account: state.connected, limit: 20 })).filter((g) => g.giver === state.connected);
    const metas = {};
    for (const g of mine) if (!metas[g.token]) metas[g.token] = await readTokenMeta(url, p, g.token).catch(() => null);
    for (const g of mine) {
      const words = describeGift(g, metas[g.token], now, state.connected);
      const item = el('li', { class: 'deal' }, el('p', { text: `Gift ${g.id}: ${words.what}${g.note ? ` · "${g.note}"` : ''}` }), el('p', { class: 'hint', text: words.status }));
      if (words.canTakeBack) {
        const button = el('button', { type: 'button', class: 'secondary', 'data-take-back': String(g.id), text: 'Take back' });
        button.addEventListener('click', () => takeBack(g.id));
        item.append(button);
      }
      list.append(item);
    }
    say('mine-status', mine.length ? '' : 'No gifts made from this wallet yet.');
  } catch (e) {
    say('mine-status', plainError(e), 'bad');
  }
}

async function takeBack(id) {
  if (state.busy) return;
  state.busy = true;
  let step = 'check';
  try {
    const { rpc: url, network } = net();
    await takeBackGift({
      provider: provider(), nodeUrl: url, signer: kondorSigner(state.connected), contract: contract(), id, network: network === 'mainnet' ? 'mainnet' : 'test',
      verified: await verifiedList(),
      onStep: (s) => { step = s; say('mine-status', s === 'sign' ? `Kondor opens: approve taking gift ${id} back…` : 'Working…'); },
    });
    say('mine-status', `Gift ${id} is back in your wallet. Its link opens nothing now.`, 'ok');
    await showMine();
  } catch (e) {
    say('mine-status', describeError(e, step), 'bad');
  } finally {
    state.busy = false;
  }
}

// ---- open a gift link ----

function updateClaimButton() {
  const words = state.gift ? describeGift(state.gift, state.meta, Date.now()) : null;
  const riskOk = $('risk-row').hidden || $('risk-ok').checked;
  // a free gift needs only an address; otherwise (or if the person picks it) Kondor signs and pays
  const free = Boolean(words?.free && state.free.ok && !state.useKondor);
  $('claim').textContent = free ? 'Claim for free' : 'Claim to my wallet';
  $('use-kondor').hidden = !(words?.free && state.free.ok && !state.useKondor);
  const to = $('claim-to').value.trim();
  const typo = ADDRESS.test(to) && !validAddress(to);
  let how = '';
  if (words?.canClaim) {
    if (free) how = 'Free: the giver paid the Mana. Paste any Koinos address you own (or connect Kondor). You sign nothing.';
    else how = `${words.free && !state.free.ok ? `${state.free.reason} ` : ''}Claiming uses a little Mana, which comes from KOIN: connect Kondor with a wallet that holds some KOIN.`;
    if (typo) how = 'That address has a typo (its checksum does not match). Copy it again.';
  }
  $('claim-how').textContent = how;
  $('claim').disabled = !((free || state.connected) && words?.canClaim && riskOk && validAddress(to) && !state.busy);
}
$('claim-to').addEventListener('input', updateClaimButton);
$('use-kondor').addEventListener('click', () => {
  state.useKondor = true;
  updateClaimButton();
});
$('risk-ok').addEventListener('change', updateClaimButton);

async function openLink(link) {
  state.link = link;
  $('make').hidden = true;
  $('open').hidden = false;
  if (link.network === 'local') {
    $('network').value = 'local';
    document.querySelector('details.advanced').open = true;
  }
  $('contract').value = link.contract;
  showWhere();
  const box = $('gift-box');
  box.textContent = 'Reading the gift from the chain…';
  try {
    const { rpc: url } = net();
    const p = provider();
    const c = await readGiftContract({ nodeUrl: url, provider: p, address: link.contract });
    if (!c.ok) throw new Error(c.reason);
    const gift = await findGiftByKey({ provider: p, contract: link.contract, address: link.address });
    if (!gift) throw new Error('No gift was found for this link on this network. If it was just made, wait a minute and reload.');
    state.gift = gift;
    state.meta = await readTokenMeta(url, p, gift.token).catch(() => null);
    const words = describeGift(gift, state.meta, await chainNow(p));
    state.free = words.free ? await freeClaimReady({ provider: p, contract: link.contract, gift }).catch(() => ({ ok: false, reason: 'The free claim could not be checked.' })) : { ok: false, reason: '' };
    const risky = unverifiedTokens([gift.token], networkName(), await verifiedList()).length > 0;
    box.className = `where ${words.canClaim && !risky ? 'good' : 'unsure'}`;
    box.replaceChildren(
      el('p', { class: 'big' }, el('strong', { text: words.canClaim ? `🎁 ${words.what}` : words.what })),
      ...words.lines.slice(1).map((line) => el('p', { text: line })),
      el('p', { class: 'hint', text: `From ${gift.giver}. ${words.status}` }),
      el('p', { class: 'hint', text: `Token: ${gift.token}${networkName() === 'mainnet' ? (risky ? ' (NOT on the verified token list)' : ' (on the verified token list)') : ''}` }),
      risky ? el('p', { class: 'result bad', text: `Careful: ${UNVERIFIED_RISK} It may not be what its name says.` }) : null,
    );
    $('risk-row').hidden = !(risky && words.canClaim);
    if (!words.canClaim) say('open-status', 'This gift can\'t be claimed.', 'warn');
  } catch (e) {
    box.className = 'where bad';
    box.textContent = plainError(e);
  }
  updateClaimButton();
}

$('claim').addEventListener('click', async () => {
  if (state.busy || $('claim').disabled) return;
  state.busy = true;
  $('claim').disabled = true;
  let step = 'check';
  const to = $('claim-to').value.trim();
  try {
    const { rpc: url, network } = net();
    const free = describeGift(state.gift, state.meta, Date.now()).free && state.free.ok && !state.useKondor;
    const steps = {
      check: 'Checking the gift…',
      estimate: 'Kondor opens for a free test run: nothing is sent. Accept it to measure the Mana…',
      sign: free ? `Signing the claim to ${to} with the gift link (free: the gift pays the Mana)…` : `Kondor opens again: this is the real one. It claims the gift to ${to}. Accept…`,
      send: 'Sending…',
      wait: 'Sent. Waiting for the next block…',
      confirm: 'Reading the gift back…',
    };
    const common = {
      provider: provider(), nodeUrl: url, link: state.link, to, network: network === 'mainnet' ? 'mainnet' : 'test',
      expect: state.gift, verified: await verifiedList(), allowUnverified: $('risk-ok').checked,
      onStep: (s) => { step = s; say('open-status', steps[s] ?? s); },
    };
    const r = free ? await claimGiftFree(common) : await claimGift({ ...common, signer: kondorSigner(state.connected) });
    const box = $('open-status');
    box.className = 'result ok';
    box.replaceChildren(`🎉 Claimed! ${describeGift(r.gift, state.meta).what} is now in ${to}. `);
    if (network === 'mainnet') box.append(el('a', { href: EXPLORER_TX(r.transactionId), target: '_blank', rel: 'noopener noreferrer', text: 'See it on KoinosScan' }));
    state.gift = r.gift;
    // claimed: the key opens nothing now, so take it out of the address bar and this page's history entry
    history.replaceState(null, '', `${location.pathname}${location.search}`);
  } catch (e) {
    say('open-status', describeError(e, step), 'bad');
    // a free try that failed is used up: offer Kondor from now on
    if (state.gift && state.link) state.free = await freeClaimReady({ provider: provider(), contract: state.link.contract, gift: state.gift }).catch(() => ({ ok: false, reason: '' }));
  } finally {
    state.busy = false;
    updateClaimButton();
  }
});

// ---- set up the gift contract ----

async function loadCode() {
  const res = await fetch('../lib/gift-links/gifts.wasm');
  if (!res.ok) throw new Error(`The gift contract code could not be loaded (HTTP ${res.status}).`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (await sha256Hex(bytes) !== TEMPLATE_SHA256) throw new Error('The gift contract code does not match its published fingerprint. Reload the page.');
  return bytes;
}

$('deploy').addEventListener('click', async () => {
  if (state.busy) return;
  state.busy = true;
  let step = 'check';
  try {
    const account = $('deploy-account').value;
    if (!account || !state.accounts.includes(account)) throw new Error('Press Connect Kondor, share the NEW account, and pick it.');
    if (!$('deploy-confirm').checked) throw new Error('Tick "I understand this account can never be used for anything else" first.');
    if (!state.bytecode) state.bytecode = await loadCode();
    const { rpc: url, network } = net();
    const koin = network === 'mainnet' ? MAINNET_KOIN : $('deploy-koin').value.trim();
    const r = await deployGifts({
      provider: provider(), nodeUrl: url, signer: kondorSigner(account), bytecode: state.bytecode, network: network === 'mainnet' ? 'mainnet' : 'test', koin,
      onStep: (s) => { step = s; say('deploy-status', s === 'sign' ? 'Kondor opens: approve the upload from the NEW account…' : 'Working…'); },
    });
    $('contract').value = r.contract;
    showWhere();
    say('deploy-status', `Done: the gift contract is at ${r.contract} (block ${r.blockNumber}). Its address is filled in above.`, 'ok');
  } catch (e) {
    say('deploy-status', describeError(e, step), 'bad');
  } finally {
    state.busy = false;
  }
});

// ---- start ----

if (params.get('network') === 'local') {
  $('network').value = 'local';
  document.querySelector('details.advanced').open = true;
}
$('contract').value = ADDRESS.test(params.get('contract') ?? '') ? params.get('contract') : ($('network').value === 'mainnet' ? DEPLOYMENTS.mainnet ?? '' : '');
showWhere();
try {
  const link = readGiftLink(location.hash);
  if (link) openLink(link);
} catch (e) {
  $('make').hidden = true;
  $('open').hidden = false;
  $('gift-box').className = 'where bad';
  $('gift-box').textContent = `${e.message} Nothing can be claimed from this link.`;
}
