// KoinCity stakes page: finds a wallet's leftovers in the old KoinCity contracts and lets the wallet's owner
// claim rewards, take staked tokens out and unlock token locks right here, signed in their own Kondor wallet
// (tools/koincity-stakes/src/actions.js). This file never sees a key. Everything read from the chain (pool
// titles, token names, symbols) is shown with textContent, never as HTML.

import { MAINNET, MAINNET_CHAIN_ID, checkAddress, formatAmount, readChainId, readKoinCity } from '../lib/tools/koincity-stakes/src/stakes.js';
import { resolveInput } from '../lib/tools/address-book/src/address-book.js';
import { plainError } from '../assets/errors.js';
import { showRelated } from '../assets/related.js';
import { afpSwap, nice, report } from '../assets/viewer.js';
import { remembered, walletReady, walletSigner } from '../assets/wallet.js';
import { isMainnetChainId } from '../lib/tools/kit/src/chain-id.js';


const NODES = {
  mainnet: { url: 'https://api.koinos.io', label: 'Koinos mainnet' },
  local: { url: 'http://127.0.0.1:8280', label: 'Local test chain' },
};
const EXPLORER = (address) => `https://koinosscan.com/address/${encodeURIComponent(address)}`;

const $ = (id) => document.getElementById(id);
const ui = {
  network: $('network'), customRow: $('custom-row'), customUrl: $('custom-url'), contractsRow: $('contracts-row'),
  staking: $('staking'), locks: $('locks'), owner: $('owner'), show: $('show'), status: $('status'), results: $('results'),
  summary: $('summary'), stakes: $('stakes'), locksOut: $('locks-out'), notes: $('notes'), share: $('share'),
  confirm: $('confirm'), confirmText: $('confirm-text'), confirmGo: $('confirm-go'), confirmCancel: $('confirm-cancel'),
};
// What the last search read, so the buttons on each card know where to send.
const view = { v: null, url: null, contracts: MAINNET, network: 'mainnet', choice: 'mainnet' };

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

function say(text, kind = '') {
  ui.status.replaceChildren(el('span', { class: kind, text }));
}

function nodeUrl(choice) {
  if (choice !== 'custom') return NODES[choice].url;
  let url;
  try {
    url = new URL(ui.customUrl.value.trim());
  } catch {
    throw new Error('The node address must be a full web address, like https://api.example.com');
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('The node address must start with https:// or http:// and hold no user name or password.');
  return url.href;
}

function showRows() {
  ui.customRow.hidden = ui.network.value !== 'custom';
  ui.contractsRow.hidden = ui.network.value === 'mainnet';
}
ui.network.addEventListener('change', showRows);
ui.show.addEventListener('click', () => show());

let busy = false;
// One read at a time, from the @name look-up to the last answer, so results never land under another address.
async function show() {
  if (busy) return;
  busy = true;
  ui.show.disabled = true;
  try {
    await readWallet();
  } finally {
    busy = false;
    ui.show.disabled = false;
  }
}

async function readWallet() {
  closeConfirm();
  const choice = ui.network.value;
  let owner;
  let url;
  let contracts = MAINNET;
  try {
    url = nodeUrl(choice);
    if (choice === 'mainnet' && ui.owner.value.trim().startsWith('@')) {
      say('Looking up the @name…');
      const typed = ui.owner.value;
      const { address } = await resolveInput(typed, { url, chainId: MAINNET_CHAIN_ID });
      if (ui.owner.value !== typed) throw new Error('The wallet box changed while the @name was looked up. Press the button again.');
      ui.owner.value = address;
    }
    owner = await checkAddress(ui.owner.value);
    if (choice !== 'mainnet') {
      contracts = {
        staking: await checkAddress(ui.staking.value).catch(() => { throw new Error('Paste the address of your test copy of the staking contract (under Advanced).'); }),
        locks: await checkAddress(ui.locks.value).catch(() => { throw new Error('Paste the address of your test copy of the token lock contract (under Advanced).'); }),
      };
    }
  } catch (error) {
    say(error.message, 'bad');
    return;
  }
  ui.results.hidden = true;
  try {
    say('Connecting to the node…');
    const chainId = await readChainId(url);
    if (choice === 'mainnet' && !isMainnetChainId(chainId)) throw new Error('That node is not on Koinos mainnet.');
    if (choice === 'local' && isMainnetChainId(chainId)) throw new Error('That node is Koinos mainnet, not a local test chain.');
    let tokenList = null;
    try {
      const res = await fetch(new URL('../token-list/mainnet.json', location.href), { cache: 'no-cache' });
      if (res.ok) tokenList = await res.json();
    } catch { /* the view says the tokens were not checked */ }
    if (isMainnetChainId(chainId)) contracts = MAINNET;
    const v = await readKoinCity({
      url, owner, contracts, tokenList,
      onProgress: (s) => say(s.step === 'locks' ? 'Reading token locks…' : `Reading pools (${s.done} of ${s.total})…`),
    });
    // A mainnet node always means KoinCity's own contracts, even if other addresses were pasted under Advanced.
    if (isMainnetChainId(chainId)) contracts = MAINNET;
    Object.assign(view, { v, url, contracts, network: isMainnetChainId(chainId) ? 'mainnet' : 'test', choice });
    render(v, choice, isMainnetChainId(chainId));
    say(`Done: ${new Date().toLocaleString()}.`, 'ok');
  } catch (error) {
    say(plainError(error, 'Could not read KoinCity: '), 'bad');
  }
}

const short = (a) => `${a.slice(0, 5)}…${a.slice(-4)}`;
const VHP_ADDRESS = '12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq'; // the real one: a copy never gets the plain word
const PILL = { danger: 'Warning', info: 'Note', ok: 'Verified' };

function tokenLink(token, onMainnet) {
  const label = `${token.symbol}${token.address ? ` (${short(token.address)})` : ''}`;
  return onMainnet && token.address ? el('a', { href: EXPLORER(token.address), target: '_blank', rel: 'noopener noreferrer', text: label }) : el('span', { text: label });
}

function render(v, choice, onMainnet) {
  closeConfirm();
  const claimable = v.locks.filter((l) => l.words.state === 'claimable').length;
  const copies = v.stakes.filter((s) => s.words.flag.level === 'danger').length;
  // Rewards waiting, added up per token (real tokens only; copies are counted apart).
  const sums = new Map();
  for (const st of v.stakes) {
    if (st.rewards <= 0n || st.words.flag.level === 'danger' || st.rewardsToken.decimals === null) continue;
    // By address: two different tokens can share a name.
    const key = st.rewardsToken.address ?? st.rewardsToken.symbol;
    const sum = sums.get(key) ?? { token: st.rewardsToken, raw: 0n };
    sum.raw += st.rewards;
    sums.set(key, sum);
  }
  const waitingText = [...sums.values()].map(({ token, raw }) => `${nice(formatAmount(raw, token.decimals))} ${token.symbol}`);
  const stakedTotal = v.stakes.filter((st) => st.staked > 0n).length;
  const items = [
    { value: waitingText.length ? waitingText.join(' + ') : '0', label: 'rewards waiting to claim', tone: waitingText.length ? 'good' : 'info' },
    { value: stakedTotal, label: `pool${stakedTotal === 1 ? '' : 's'} with tokens staked`, tone: 'info' },
    { value: claimable, label: `lock${claimable === 1 ? '' : 's'} ready to unlock`, tone: claimable ? 'good' : 'info' },
  ];
  if (copies) items.push({ value: copies, label: `pool${copies === 1 ? ' pays' : 's pay'} in a copied token`, tone: 'bad' });
  let careful = '';
  let says = 'This wallet has nothing on KoinCity right now.';
  let mood = 'info';
  if (waitingText.length || claimable) {
    says = `You have ${[waitingText.length ? `${waitingText.join(' and ')} of rewards` : '', claimable ? `${claimable} unlocked lock${claimable === 1 ? '' : 's'}` : ''].filter(Boolean).join(' and ')} ready to take now.`;
    mood = 'good';
  } else if (stakedTotal) says = 'Your tokens are staked and working. No rewards are waiting yet: check back later.';
  if (copies) { careful = `${copies} pool${copies === 1 ? ' pays' : 's pay'} in a copy of a real token, so those rewards are likely worthless.`; if (mood === 'good') mood = 'info'; }
  const firstReward = [...sums.values()][0]?.token.symbol;
  report(ui.summary, {
    items, says, mood, careful,
    next: [
      firstReward ? { label: `Swap your ${firstReward} on A Few Pools`, href: afpSwap(firstReward, firstReward === 'KOIN' ? 'VHP' : 'KOIN'), primary: !waitingText.length } : null,
      { label: 'Check a token is real', href: '../token-list/' },
    ],
  });
  ui.summary.append(el('p', { class: 'hint', text: `Checked ${v.poolsChecked} pools.` }));
  ui.summary.className = `answer report ${copies ? 'danger' : 'good'}`;

  document.getElementById('vhp-word').hidden = !v.stakes.some((s) => [s.stakingToken, s.rewardsToken].some((x) => x.address === VHP_ADDRESS));
  ui.stakes.replaceChildren();
  for (const s of v.stakes) {
    const card = el('div', { class: 'card' },
      el('h3', { text: s.words.title }),
      el('p', { class: 'hint' }, 'Stake ', tokenLink(s.stakingToken, onMainnet), ', earn ', tokenLink(s.rewardsToken, onMainnet), ` · pool ${s.id}, ${s.status}`),
      el('ul', {}, ...s.words.lines.map((t) => el('li', { text: t }))),
      el('p', {}, el('span', { class: `pill pill-${s.words.flag.level}`, text: PILL[s.words.flag.level] }), ' ', el('span', { text: s.words.flag.text })),
      cardActions([
        s.rewards > 0n ? { action: 'claim', label: `Claim ${amountOf(s.rewards, s.rewardsToken)}`, params: { pool: s.id }, title: s.words.title } : null,
        s.staked > 0n ? { action: 'unstake', label: `Take out ${amountOf(s.staked, s.stakingToken)}`, params: { pool: s.id, amount: s.staked }, title: s.words.title, amountText: amountOf(s.staked, s.stakingToken) } : null,
      ]));
    ui.stakes.append(card);
  }
  if (!v.stakes.length) ui.stakes.append(el('p', { class: 'hint', text: 'No stakes, waiting rewards or past claims.' }));

  ui.locksOut.replaceChildren();
  for (const l of v.locks) {
    ui.locksOut.append(el('div', { class: 'card' },
      el('h3', { text: l.words.title }),
      el('p', { class: 'hint' }, tokenLink(l.token, onMainnet), ` · lock ${l.id}`),
      el('ul', {}, ...l.words.lines.map((t) => el('li', { text: t }))),
      cardActions([l.words.state === 'claimable' ? { action: 'unlock', label: `Unlock ${amountOf(l.amount, l.token)}`, params: { lock: l.id }, title: l.words.title } : null])));
  }
  if (!v.locks.length) ui.locksOut.append(el('p', { class: 'hint', text: 'No token locks for this address.' }));

  ui.notes.replaceChildren(...v.notes.map((n) => el('li', { text: n })));
  ui.notes.append(el('li', { text: `Node: ${choice === 'custom' ? 'your node' : NODES[choice].label}.` }));

  const link = new URL(location.href);
  link.search = '';
  link.searchParams.set('address', v.owner);
  if (choice === 'local') link.searchParams.set('network', 'local');
  ui.share.href = link.href;
  showRelated(document.getElementById('related'), v.owner, 'koincity-stakes', choice);
  ui.results.hidden = false;
}

const amountOf = (raw, token) => (token.decimals === null ? `${raw} units` : `${nice(formatAmount(raw, token.decimals))} ${token.symbol}`);

// ---- actions: claim, take out, unlock (signed in the wallet's own Kondor) ----

const mine = () => view.v && remembered('koinos') === view.v.owner;

/** The buttons on one card. Before the owner's wallet is connected, one button connects it. */
function cardActions(list) {
  const items = list.filter(Boolean);
  if (!items.length) return null;
  const row = el('div', { class: 'next-actions card-actions' });
  if (!mine()) {
    const b = el('button', { type: 'button', class: 'secondary', text: 'Connect this wallet in Kondor to claim' });
    b.addEventListener('click', () => document.querySelector('.wallet-row[data-chain="koinos"] button')?.click());
    row.append(b);
    return row;
  }
  for (const item of items) {
    // Where it goes is fixed when the button is drawn: a later search cannot change it under an open box.
    item.target = { url: view.url, contracts: view.contracts, network: view.network, owner: view.v.owner };
    const b = el('button', { type: 'button', text: item.label });
    b.dataset.action = item.action;
    b.addEventListener('click', () => ask(item));
    row.append(b);
  }
  return row;
}

let pending = null;
function closeConfirm() {
  pending = null;
  if (ui.confirm) ui.confirm.hidden = true;
}
let loadingActions = null;
// koilib and the action code load only when someone is about to sign.
const actions = () => (loadingActions ??= import('../lib/tools/koincity-stakes/src/actions.js'));

/** "Check before you sign": what will happen, in plain words, before Kondor opens. */
async function ask(item) {
  if (busy || !mine()) return;
  const { describeAction } = await actions();
  pending = item;
  const contract = item.action === 'unlock' ? item.target.contracts.locks : item.target.contracts.staking;
  ui.confirmText.replaceChildren(
    el('p', { text: describeAction(item.action, { ...item.params, title: item.title, amountText: item.amountText }) }),
    el('p', { class: 'hint', text: `Contract: ${contract} (KoinCity's ${item.action === 'unlock' ? 'token lock' : 'staking'} contract). Paid with your Mana. Kondor opens twice: first a free test run that is never put in a block, then the real one.` }));
  ui.confirm.hidden = false;
  ui.confirmGo.focus();
}
ui.confirmCancel.addEventListener('click', () => { closeConfirm(); say('Cancelled. Nothing was sent.'); });
ui.confirmGo.addEventListener('click', () => { const item = pending; closeConfirm(); if (item) run(item); });

// Kondor's signer, handed plain data (the extension cannot receive class instances).
function kondorSigner(address) {
  const inner = walletSigner(address);
  return {
    getAddress: () => address,
    async signTransaction(transaction) {
      return JSON.parse(JSON.stringify(await inner.signTransaction(JSON.parse(JSON.stringify(transaction)))));
    },
    async sendTransaction() {
      throw new Error('not used: the page sends the signed transaction itself');
    },
  };
}

const STEPS = {
  estimate: 'Kondor opens for a free test run: the node tries a signed test copy and does not put it in a block. Accept it…',
  sign: 'Kondor opens again: this is the real one. Check it and accept…',
  send: 'Sending…',
  wait: 'Sent. Waiting for the next block…',
};

async function run(item) {
  if (busy || !mine()) return;
  const t = item.target;
  if (!t || t.owner !== view.v.owner || t.url !== view.url || t.network !== view.network || t.contracts !== view.contracts) {
    say('The view changed. Check the card again and click its button again. Nothing was sent.', 'bad');
    return;
  }
  if (!walletReady()) {
    say('Kondor was not found. On a computer, install the Kondor extension and reload this page. On a phone, press Connect wallet at the top and pick Use Pocket Signer.', 'bad');
    return;
  }
  busy = true;
  for (const b of document.querySelectorAll('.card-actions button')) b.disabled = true;
  let step = 'start';
  const mod = await actions();
  try {
    const { TimeoutProvider } = await import('../lib/tools/koilib-fixes/src/index.js');
    const result = await mod.runAction({
      provider: new TimeoutProvider([t.url]), signer: kondorSigner(t.owner), action: item.action,
      params: { ...item.params, user: t.owner }, contracts: t.contracts, network: t.network,
      onStep: (s) => { step = s; say(STEPS[s] ?? s); },
    });
    busy = false;
    await show();
    say(`Done in block ${result.blockNumber}. Transaction ${result.transactionId}.`, 'ok');
  } catch (error) {
    say(mod.describeActionError(error, step), 'bad');
  } finally {
    busy = false;
    for (const b of document.querySelectorAll('.card-actions button')) b.disabled = false;
  }
}

// When the wallet connects (or changes), redraw so the buttons show for the right wallet.
document.addEventListener('koinos-tools:wallet', () => { if (view.v) render(view.v, view.choice, view.network === 'mainnet'); });

// The address in a link (?address=1...) is filled in and read right away (public data only).
const params = new URLSearchParams(location.search);
const fromLink = params.get('address') ?? '';
if (/^1[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(fromLink)) ui.owner.value = fromLink;
if (params.get('network') === 'local') {
  ui.network.value = 'local';
  ui.network.closest('details')?.setAttribute('open', ''); // never hide a non-mainnet choice under Advanced
}
showRows();
if (ui.owner.value === fromLink && fromLink && ui.network.value === 'mainnet') show();
