// Gifts page. Sending a gift (the default): ONE token transfer straight to the friend's wallet with the memo
// "gift:<note>", signed and paid in the giver's own Kondor wallet (tools/gift-links/src/direct.js). Nothing to
// claim. "Gifts I got" reads an address's history for transfers with a gift memo.
// Gift links (for a friend with no wallet yet), making one: this page makes a NEW one-time gift key (crypto.getRandomValues), shows the
// link that holds it, then the giver's own Kondor wallet signs the transaction that puts the tokens in. Claiming:
// the gift key (from the link's #) signs "send gift N to wallet W". A free gift (the giver added KOIN for Mana):
// the gift key also signs the claim transaction, which the gift contract pays for, so the friend needs no KOIN and
// no wallet app. Otherwise the claimer's Kondor wallet signs and pays. The gift key is kept in memory only, never stored. Nothing from a link, the chain or the
// person is shown as HTML: textContent only.

import { utils } from 'koilib';
import { TimeoutProvider } from '../lib/tools/koilib-fixes/src/index.js';
import {
  DEPLOYMENTS, GIFTS_ABI, TEMPLATE_CODE, MAINNET_CHAIN_ID, MAINNET_KOIN, NETWORKS, TEMPLATE_SHA256, UNVERIFIED_RISK, claimGift, claimGiftFree, createGift, deployGifts, giftsUploadKoin, describeError, describeGift,
  findGiftByKey, freeClaimReady, giftLink, listGiverGifts, newGiftKey, readCreateForm, readGift, readGiftContract, readGiftLink, takeBackGift, unverifiedTokens, validAddress,
} from '../lib/tools/gift-links/src/gifts.js';
import { TOKEN_APPROVE_ABI, chainNow, readTokenMeta, sha256Hex } from '../lib/tools/escrow/src/escrow.js';
import { KOIN as KOIN_MAINNET, LIMITS as PAY_LIMITS, cleanNote, formatAmount, readChainId, readRequestToken } from '../lib/tools/pay-links/src/request.js';
import { NOTE_MAX, checkGift, giftsReceived, sendGift } from '../lib/tools/gift-links/src/direct.js';
import { checkAddress, loadBook, makeKnowledge, resolveInput } from '../lib/tools/address-book/src/address-book.js';
import { loadSiteFiles, readTokenInfo } from '../lib/tools/wallet-scanner/src/scanner.js';
import { readSystemAddress } from '../lib/tools/upgrade-transparency/src/upgrades.js';
import { qrcode } from '../lib/qrcode-generator/qrcode.mjs';
import { plainError } from '../assets/errors.js';
import { anyTyped, live, plainAmount, shortAddress } from '../assets/live.js';
import { kondorAccounts, lastAnswerFromMemory, walletReady, walletSigner } from '../assets/wallet.js';
import { isMainnetChainId } from '../lib/tools/kit/src/chain-id.js';
import { mountUpgradePanel } from '../assets/upgrade-panel.js';

const $ = (id) => document.getElementById(id);
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const EXPLORER_TX = (id) => `https://koinosscan.com/tx/${encodeURIComponent(id)}`;
const state = { connected: null, accounts: [], busy: false, link: null, gift: null, meta: null, bytecode: null, verified: null, free: { ok: false, reason: '' }, useKondor: false, risky: false };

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
  $('where').className = `where ${main ? 'good' : 'unsure'}`;
  $('where').textContent = main ? 'Gifts on Koinos mainnet, sent from your own Kondor wallet.' : 'Practice on the local test chain on this computer. Nothing here is real money.';
  $('link-where').hidden = !(main && !has);
}

$('network').addEventListener('change', () => {
  if ($('network').value === 'mainnet' && !params.get('contract')) $('contract').value = DEPLOYMENTS.mainnet ?? '';
  showWhere();
});
$('contract').addEventListener('input', showWhere);

// Who can upgrade the gift contract (Carl, 2026-12-16: openly, after a 2-day notice), for everyone to see, and the
// upgrade wallet's buttons.
const upgrades = mountUpgradePanel($('upgrade-panel'), {
  abi: GIFTS_ABI, codes: TEMPLATE_CODE, codeUrl: '../lib/gift-links/gifts.wasm',
  contract: () => (ADDRESS.test(contract()) ? contract() : ''), provider, network: () => ($('network').value === 'mainnet' ? 'mainnet' : 'test'),
  accounts: () => state.accounts, signerFor: (a) => kondorSigner(a),
  onNote: (level, text) => {
    $('upgrade-note').className = `hint${level === 'danger' ? ' bad' : ''}`;
    $('upgrade-note').textContent = `🔧 ${text}`;
  },
});
let upgradeTimer = 0;
const refreshUpgrades = () => {
  clearTimeout(upgradeTimer);
  $('upgrade-note').textContent = '';
  upgradeTimer = setTimeout(() => upgrades.refresh(), 400);
};
$('contract').addEventListener('input', refreshUpgrades);
$('network').addEventListener('change', refreshUpgrades);
$('token-pick').addEventListener('change', () => {
  $('token-row').hidden = $('token-pick').value !== 'other';
});

// KOIN on the chain picked: the real KOIN on mainnet; a test chain must say where its KOIN is.
async function tokenPicked(url, chainId, prefix = '') {
  if ($(`${prefix}token-pick`).value !== 'KOIN') return $(`${prefix}token`).value.trim();
  if (isMainnetChainId(chainId)) return KOIN_MAINNET;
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
  const inner = walletSigner(address);
  const abis = {};
  if (ADDRESS.test(contract())) abis[contract()] = JSON.parse(JSON.stringify(GIFTS_ABI));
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
  const status = $('open').hidden ? 'send-status' : 'open-status';
  if (!walletReady()) {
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
    refreshUpgrades();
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
      say('send-status', 'Connected. Fill in the gift, then press Send gift.', 'ok');
      say('make-status', 'Connected.', 'ok');
      if (!$('got-address').value.trim()) $('got-address').value = address;
      showGot().catch((e) => say('got-status', plainError(e), 'bad'));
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
    if (network === 'mainnet' && !isMainnetChainId(chainId)) throw new Error('That node is not on Koinos mainnet.');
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
      estimate: 'Kondor opens for a free test run: the node tries a signed test copy and does not put it in a block. Accept it to measure the Mana…',
      sign: `Kondor opens again: this is the real one. It puts ${formatAmount(args.amount, meta?.decimals ?? 8)} ${meta?.symbol ?? ''} into the gift${form.payMana ? ', plus 0.2 KOIN that pays your friend\'s claim' : ''}. Copy the link above first, then accept…`,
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
    // Nothing went out, or the block refused it: the link opens nothing, so take it away.
    if (!sentOut || e?.revertedInBlock) hideLink();
    say('make-status', describeError(e, step), 'bad');
  } finally {
    state.busy = false;
    $('make-gift').disabled = false;
  }
});

// ---- my gifts ----

$('older-gifts').addEventListener('click', () => showMine({ older: true }));

async function showMine({ older = false } = {}) {
  const list = $('mine');
  if (!older) {
    list.replaceChildren();
    state.mineNext = null;
  }
  $('older-gifts').hidden = true;
  if (!state.connected || !ADDRESS.test(contract())) return;
  try {
    const { rpc: url } = net();
    const p = provider();
    const c = await readGiftContract({ nodeUrl: url, provider: p, address: contract() });
    // during an announced upgrade to unknown code, your gifts still show with Take back (audit 2026-12-19)
    if (!c.ok && !c.exitOk) return;
    const now = await chainNow(p);
    const { gifts: mine, more, next } = await listGiverGifts({ provider: p, contract: contract(), giver: state.connected, start: older ? state.mineNext : '0' });
    // AB-139: junk entries can't bury your own gifts: "Show older" reads on from where this stopped.
    state.mineNext = more ? next : null;
    $('older-gifts').hidden = !state.mineNext;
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
    const shown = list.children.length;
    const told = shown ? (more ? `Showing ${shown} of your gifts, newest first. Press Show older gifts for more.` : '') : (more ? 'None of your gifts in the newest entries. Press Show older gifts to read on.' : 'No gifts made from this wallet yet.');
    if (c.exitOk) say('mine-status', `⚠️ ${c.reason} ${told}`, 'bad');
    else say('mine-status', told);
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
  // a gift in an unverified token is only ever claimed the free way: the wallet must not sign the token's code
  const free = Boolean(words?.free && state.free.ok && (!state.useKondor || state.risky));
  $('claim').textContent = free ? 'Claim for free' : 'Claim to my wallet';
  $('use-kondor').hidden = !(words?.free && state.free.ok && !state.useKondor && !state.risky);
  const to = $('claim-to').value.trim();
  const typo = ADDRESS.test(to) && !validAddress(to);
  let how = '';
  if (words?.canClaim) {
    if (free) how = 'Free: the giver paid the Mana. Paste any Koinos address you own (or connect Kondor). You sign nothing.';
    else how = `${words.free && !state.free.ok ? `${state.free.reason} ` : ''}Claiming uses a little Mana, which comes from KOIN: connect Kondor with a wallet that holds some KOIN.`;
    if (!free && state.risky) how = 'This token is not on the verified token list, so it can only be claimed the free way, where your wallet signs nothing. That is not possible for this gift: ask the giver to take it back.';
    if (typo) how = 'That address has a typo (its checksum does not match). Copy it again.';
  }
  $('claim-how').textContent = how;
  $('claim').disabled = !((free || (state.connected && !state.risky)) && words?.canClaim && riskOk && validAddress(to) && !state.busy);
}
$('claim-to').addEventListener('input', updateClaimButton);
$('use-kondor').addEventListener('click', () => {
  state.useKondor = true;
  updateClaimButton();
});
$('risk-ok').addEventListener('change', updateClaimButton);

async function openLink(link) {
  state.link = link;
  showOpenView();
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
    // during an announced upgrade to unknown code the gift can still be claimed: claim it now (audit 2026-12-19)
    if (!c.ok && !c.exitOk) throw new Error(c.reason);
    let gift = await findGiftByKey({ provider: p, contract: link.contract, address: link.address });
    if (!gift) throw new Error('No gift was found for this link on this network. If it was just made, wait a minute and reload.');
    state.meta = await readTokenMeta(url, p, gift.token).catch(() => null);
    let words = describeGift(gift, state.meta, await chainNow(p));
    state.free = words.free ? await freeClaimReady({ provider: p, contract: link.contract, gift }).catch(() => ({ ok: false, reason: 'The free claim could not be checked.' })) : { ok: false, reason: '' };
    // a claim may land in a block between those two reads: look at the gift again before saying its free claim failed
    if (words.free && !state.free.ok) {
      gift = await readGift({ provider: p, contract: link.contract, id: gift.id }).catch(() => gift);
      words = describeGift(gift, state.meta, await chainNow(p));
    }
    state.gift = gift;
    const risky = unverifiedTokens([gift.token], networkName(), await verifiedList()).length > 0;
    state.risky = risky;
    box.className = `where ${words.canClaim && !risky ? 'good' : 'unsure'}`;
    box.replaceChildren(
      el('p', { class: 'big' }, el('strong', { text: words.canClaim ? `🎁 ${words.what}` : words.what })),
      ...words.lines.slice(1).map((line) => el('p', { text: line })),
      el('p', { class: 'hint', text: `From ${gift.giver}. ${words.status}` }),
      el('p', { class: 'hint', text: `Token: ${gift.token}${networkName() === 'mainnet' ? (risky ? ' (NOT on the verified token list)' : ' (on the verified token list)') : ''}` }),
      risky ? el('p', { class: 'result bad', text: `Careful: ${UNVERIFIED_RISK} It may not be what its name says.` }) : null,
      c.exitOk ? el('p', { class: 'result bad', text: `⚠️ ${c.reason}` }) : null,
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
    const free = describeGift(state.gift, state.meta, Date.now()).free && state.free.ok && (!state.useKondor || state.risky);
    const steps = {
      check: 'Checking the gift…',
      estimate: 'Kondor opens for a free test run: the node tries a signed test copy and does not put it in a block. Accept it to measure the Mana…',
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
    // Read the gift again: a claim whose answer got lost may have worked, and a free try that failed is used up.
    if (state.link) await openLink(state.link);
    say('open-status', describeError(e, step), 'bad');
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

// The KOIN the upload needs, from the chain's live Mana prices: send the new account this much, no more.
async function showDeployCost() {
  try {
    if (!state.bytecode) state.bytecode = await loadCode();
    const need = await giftsUploadKoin(net().rpc, state.bytecode);
    $('deploy-cost').textContent = `⚡ Mana: the upload needs about ${formatAmount(need, 8)} KOIN on the NEW account (from ${$('network').value === 'mainnet' ? 'Koinos mainnet' : 'this test chain'}'s prices right now). `
      + 'Send it exactly that. If Kondor says there is not enough Mana, add 1 KOIN and press again: a refused try costs nothing.';
  } catch (e) {
    $('deploy-cost').textContent = `⚡ Mana: could not read the price right now (${e.message}). Close and open this section to try again.`;
  }
}
const deployBox = $('deploy').closest('details');
deployBox?.addEventListener('toggle', () => { if (deployBox.open) showDeployCost(); });
$('network').addEventListener('change', () => { if (deployBox?.open) showDeployCost(); });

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
    const upgrader = $('deploy-upgrader').value.trim();
    const r = await deployGifts({
      provider: provider(), nodeUrl: url, signer: kondorSigner(account), bytecode: state.bytecode, network: network === 'mainnet' ? 'mainnet' : 'test', koin, upgrader,
      onStep: (s) => {
        step = s;
        say('deploy-status', {
          estimate: 'Kondor opens for a free test run: the node tries a signed test copy and does not put it in a block. Accept it to measure the Mana…',
          sign: 'Kondor opens again: approve the upload from the NEW account…',
          wait: 'Sent. Waiting for a block…',
        }[s] ?? 'Working…');
      },
    });
    $('contract').value = r.contract;
    showWhere();
    refreshUpgrades();
    say('deploy-status', `Done: the gift contract is at ${r.contract} (block ${r.blockNumber}). Its address is filled in above.`, 'ok');
  } catch (e) {
    say('deploy-status', describeError(e, step), 'bad');
  } finally {
    state.busy = false;
  }
});

// ---- send a gift straight to a wallet (the default) ----

function showOpenView() {
  for (const id of ['send', 'got-box', 'link-gift', 'more-links', 'make']) $(id).hidden = true;
  $('open').hidden = false;
}

function bookStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
async function readBookNow() {
  const storage = bookStorage();
  return storage ? (await loadBook(storage)).book : { entries: [] };
}
async function fillContacts() {
  const book = await readBookNow();
  $('contacts').replaceChildren(el('option', { value: '', text: 'Pick a saved address…' }), ...book.entries.map((e) => el('option', { value: e.address, text: `${e.label} (${e.address.slice(0, 6)}…${e.address.slice(-4)})` })));
  $('contacts-row').hidden = book.entries.length === 0;
}
$('contacts').addEventListener('change', () => {
  if ($('contacts').value) $('send-to').value = $('contacts').value;
  hidePreview();
});
$('send-token-pick').addEventListener('change', () => {
  $('send-token-row').hidden = $('send-token-pick').value !== 'other';
});

const sendState = { gift: null };
function hidePreview() {
  sendState.gift = null;
  $('send-preview').hidden = true;
}
for (const id of ['send-to', 'send-amount', 'send-token', 'send-note']) $(id).addEventListener('input', hidePreview);
for (const id of ['send-token-pick', 'network']) $(id).addEventListener('change', hidePreview);
$('send-danger-ok').addEventListener('change', () => {
  $('send-now').disabled = !$('send-danger-ok').checked;
});
$('send-cancel').addEventListener('click', () => {
  hidePreview();
  say('send-status', 'Cancelled. Nothing was sent.');
});

$('send-check').addEventListener('click', async () => {
  if (state.busy) return;
  hidePreview();
  if (!state.connected) {
    say('send-status', 'Connect Kondor first: the gift comes from your wallet.', 'bad');
    return;
  }
  state.busy = true;
  $('send-check').disabled = true;
  try {
    const { rpc: url } = net();
    say('send-status', 'Checking…');
    const chainId = await readChainId(url);
    if ($('network').value === 'mainnet' && !isMainnetChainId(chainId)) throw new Error('That node is not on Koinos mainnet.');
    if ($('network').value !== 'mainnet' && isMainnetChainId(chainId)) throw new Error('That node is Koinos MAINNET, but the local test chain was picked.');
    const who = await resolveInput($('send-to').value, { url, chainId });
    const token = await tokenPicked(url, chainId, 'send-');
    if (!ADDRESS.test(token)) throw new Error('Paste the token\'s address (it starts with 1).');
    const note = $('send-note').value;
    if (note.length > NOTE_MAX) throw new Error(`The note can be at most ${NOTE_MAX} characters.`);
    const info = await readRequestToken(url, { token, amount: $('send-amount').value });
    const gift = checkGift({ token, from: state.connected, to: who.address, raw: info.raw, note });
    const amount = `${formatAmount(info.raw, info.decimals)} ${info.symbol}`;
    const shownNote = gift.memo.slice('gift:'.length);
    $('send-lines').replaceChildren(
      el('li', { text: `You send ${amount} from ${state.connected}.` }),
      el('li', { text: `To ${who.address}${who.name ? ` (@${who.name})` : ''}. It arrives in the next block: nothing for them to claim.` }),
      el('li', { text: shownNote ? `With your note, public on the chain: “${shownNote}”.` : 'With no note.' }),
      el('li', { text: 'Once sent, it cannot be taken back. Check the address.' }),
      el('li', { text: 'Kondor opens twice: a free test run, then the real one. You spend a little Mana (it refills by itself).' }),
    );
    const findings = $('send-findings');
    findings.replaceChildren();
    const add = (level, text) => findings.append(el('li', { class: `finding level-${level}`, text }));
    for (const w of who.nameWarnings ?? []) add('warning', w.text);
    if (token !== KOIN_MAINNET && isMainnetChainId(chainId)) {
      if (info.fakeKoin) add('danger', `This token calls itself ${info.symbol}, but it is NOT the real KOIN.`);
      else add('warning', 'This is a token other than KOIN. Check it on the token report card first.');
    }
    try {
      const { files, notes } = await loadSiteFiles(new URL('../', location.href).href);
      const report = await checkAddress(who.address, { url, chainId, book: await readBookNow(), knowledge: makeKnowledge({ chainId, files, notes }), name: who.name ?? null });
      for (const f of report.findings.filter((x) => x.level !== 'info')) add(f.level, f.text);
    } catch {
      add('warning', 'Could not run the safety check on this address. Check it yourself.');
    }
    const danger = findings.querySelector('.level-danger') !== null;
    $('send-danger-row').hidden = !danger;
    $('send-danger-ok').checked = false;
    $('send-now').disabled = danger;
    sendState.gift = { ...gift, from: state.connected, amount, decimals: info.decimals, symbol: info.symbol, note, danger };
    $('send-preview').hidden = false;
    say('send-status', 'Read the box, then press Approve in Kondor.');
  } catch (e) {
    say('send-status', plainError(e), 'bad');
  } finally {
    state.busy = false;
    $('send-check').disabled = false;
  }
});

$('send-now').addEventListener('click', async () => {
  const g = sendState.gift;
  if (state.busy || !g || (g.danger && !$('send-danger-ok').checked)) return;
  if (state.connected !== g.from) {
    hidePreview();
    say('send-status', 'Your connected wallet changed. Press Send gift again to check it. Nothing was sent.', 'bad');
    return;
  }
  state.busy = true;
  $('send-now').disabled = true;
  let step = 'start';
  const steps = {
    check: 'Checking the network…',
    estimate: 'Kondor opens for a free test run: the node tries a signed test copy and does not put it in a block. Accept it to measure the Mana…',
    sign: `Kondor opens again: this is the real one. Check it says transfer ${g.amount}, and accept…`,
    send: 'Sending…',
    wait: 'Sent. Waiting for the next block…',
    confirm: 'Checking it arrived…',
  };
  try {
    const { rpc: url, network } = net();
    const r = await sendGift({
      provider: new TimeoutProvider([url]), signer: kondorSigner(g.from, g.token), from: g.from, to: g.to, token: g.token, raw: g.raw, note: g.note, network,
      onStep: (s) => { step = s; say('send-status', steps[s] ?? s); },
    });
    const box = $('send-status');
    box.className = 'result ok';
    box.replaceChildren(r.arrived === null
      ? `🎁 Sent in block ${r.blockNumber} to ${g.to.slice(0, 8)}…. `
      : `🎁 Sent! ${formatAmount(r.arrived, g.decimals)} ${g.symbol} arrived in ${g.to.slice(0, 8)}…'s wallet (block ${r.blockNumber}). `);
    if (network === 'mainnet') box.append(el('a', { href: EXPLORER_TX(r.transactionId), target: '_blank', rel: 'noopener noreferrer', text: 'See it on KoinosScan' }));
    else box.append(`Transaction ${r.transactionId}.`);
    $('send-preview').hidden = true;
    sendState.gift = null;
    $('send-amount').value = '';
    $('send-note').value = '';
    lookAgain();
  } catch (e) {
    // It may have gone out, or did: no Send button here, so one more press can't give twice.
    if (e?.unconfirmed || step === 'confirm') hidePreview();
    say('send-status', describeError(e, step), e?.unconfirmed ? 'warn' : 'bad');
  } finally {
    state.busy = false;
    $('send-now').disabled = Boolean(sendState.gift?.danger && !$('send-danger-ok').checked);
  }
});

// ---- gifts I got ----

async function showGot() {
  const address = $('got-address').value.trim();
  if (!ADDRESS.test(address)) {
    say('got-status', 'Paste your wallet address (it starts with 1), or connect Kondor.', 'bad');
    return;
  }
  const { rpc: url } = net();
  say('got-status', 'Looking through your wallet\'s history…');
  $('got-list').replaceChildren();
  const r = await giftsReceived(url, address);
  const metas = {};
  // name and decimals only (plain reads of this node); a token that answers oddly is shown in raw units
  for (const g of r.gifts) {
    if (g.token in metas) continue;
    const info = await readTokenInfo(url, g.token).catch(() => null);
    const decimals = Number(info?.decimals);
    metas[g.token] = info && Number.isInteger(decimals) && decimals >= 0 && decimals <= 18 ? { symbol: String(info.symbol ?? ''), decimals } : null;
  }
  // On mainnet anyone can make a "token" and send it with a gift note: only KOIN and verified tokens look like gifts.
  const mainnet = $('network').value === 'mainnet';
  const verified = mainnet ? new Set([KOIN_MAINNET, ...await verifiedList()]) : null;
  if (r.gifts.length) $('got-box').open = true;
  $('got-list').replaceChildren(...r.gifts.slice(0, 50).map((g) => {
    const m = metas[g.token];
    const symbol = m ? cleanNote(m.symbol, PAY_LIMITS.symbol) || '?' : '?';
    const what = m ? `${formatAmount(g.arrived, m.decimals)} ${symbol}` : `${g.arrived} units of ${g.token}`;
    // AB-044: anyone can send anything with a gift note. The sender and the note are what the transfer says,
    // not facts; tokens are checked on every network; a tiny amount with a note is a common phishing trick.
    const unverified = mainnet ? !verified.has(g.token) : true;
    const fakeKoin = unverified && /^[^a-z0-9]*koin[^a-z0-9]*$/i.test(symbol);
    const dust = !unverified && m && g.note && g.arrived * 100n < 10n ** BigInt(m.decimals); // under 0.01
    return el('li', { class: 'deal' },
      el('p', {}, el('strong', { text: `🎁 ${what}` }), ` sent by ${g.from}`),
      unverified ? el('p', { class: 'finding level-danger', text: mainnet
        ? `${fakeKoin ? 'This is NOT the real KOIN. ' : ''}Not a verified token (${g.token}): it may be fake or worthless. Never follow links in its note.`
        : `Test network: this token (${g.token}) is not checked against any list. Never follow links in its note.` }) : null,
      dust ? el('p', { class: 'finding level-warning', text: 'A tiny amount with a note: a common trick to get you to read a message. Never follow links or instructions in it.' }) : null,
      g.note ? el('p', { class: 'hint', text: `Note written by the sender (anyone can write anything): “${g.note}”` }) : null,
      $('network').value === 'mainnet' ? el('p', { class: 'hint' }, el('a', { href: EXPLORER_TX(g.txId), target: '_blank', rel: 'noopener noreferrer', text: 'See it on KoinosScan' })) : null);
  }));
  const more = r.complete ? '' : ` (in your newest ${r.searched} history entries)`;
  say('got-status', r.gifts.length ? `${r.gifts.length} gift${r.gifts.length === 1 ? '' : 's'}${more}. They are already in your wallet.` : `No gifts yet${more}.`, r.gifts.length ? 'ok' : '');
}
// The gift filling in beside the form. A picture only: "Send gift" checks the real one and shows what you sign.
const lookAgain = live($('send-form'), $('look'), () => {
  const typed = anyTyped('send-to', 'send-amount', 'send-note');
  const symbol = $('send-token-pick').value === 'KOIN' ? 'KOIN' : 'your token';
  $('look-big').textContent = `${typed ? plainAmount($('send-amount').value) ?? '…' : '20'} ${symbol}`;
  $('look-to').textContent = `for ${typed ? shortAddress($('send-to').value.trim()) || '…' : '@ana'}`;
  const note = typed ? $('send-note').value.trim() : 'Happy birthday!';
  $('look-note').textContent = note ? `“${note}”` : '';
  return typed;
});

$('got-show').addEventListener('click', () => showGot().catch((e) => say('got-status', plainError(e), 'bad')));

// ---- start ----

if (params.get('network') === 'local') {
  $('network').value = 'local';
  document.querySelector('details.advanced').open = true;
}
$('contract').value = ADDRESS.test(params.get('contract') ?? '') ? params.get('contract') : ($('network').value === 'mainnet' ? DEPLOYMENTS.mainnet ?? '' : '');
// Came for a gift link (a contract named in the address): open that part.
if (params.has('contract') || params.has('link')) $('link-gift').open = true;
showWhere();
fillContacts().catch(() => {});
try {
  const link = readGiftLink(location.hash);
  if (link) openLink(link);
} catch (e) {
  showOpenView();
  $('gift-box').className = 'where bad';
  $('gift-box').textContent = `${e.message} Nothing can be claimed from this link.`;
}
