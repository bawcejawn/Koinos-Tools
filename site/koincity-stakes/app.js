// KoinCity stakes viewer page. READ ONLY: no wallet, no key; nothing is signed or sent. Everything read
// from the chain (pool titles, token names, symbols) is shown with textContent, never as HTML.

import { MAINNET, MAINNET_CHAIN_ID, checkAddress, formatAmount, readChainId, readKoinCity } from '../lib/tools/koincity-stakes/src/stakes.js';
import { plainError } from '../assets/errors.js';
import { showRelated } from '../assets/related.js';
import { afpSwap, nice, report } from '../assets/viewer.js';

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
};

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
async function show() {
  if (busy) return;
  const choice = ui.network.value;
  let owner;
  let url;
  let contracts = MAINNET;
  try {
    owner = await checkAddress(ui.owner.value);
    url = nodeUrl(choice);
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
  busy = true;
  ui.show.disabled = true;
  ui.results.hidden = true;
  try {
    say('Connecting to the node…');
    const chainId = await readChainId(url);
    if (choice === 'mainnet' && chainId !== MAINNET_CHAIN_ID) throw new Error('That node is not on Koinos mainnet.');
    if (choice === 'local' && chainId === MAINNET_CHAIN_ID) throw new Error('That node is Koinos mainnet, not a local test chain.');
    let tokenList = null;
    try {
      const res = await fetch(new URL('../token-list/mainnet.json', location.href), { cache: 'no-cache' });
      if (res.ok) tokenList = await res.json();
    } catch { /* the view says the tokens were not checked */ }
    const v = await readKoinCity({
      url, owner, contracts, tokenList,
      onProgress: (s) => say(s.step === 'locks' ? 'Reading token locks…' : `Reading pools (${s.done} of ${s.total})…`),
    });
    render(v, choice, chainId === MAINNET_CHAIN_ID);
    say(`Done: ${new Date().toLocaleString()}. Nothing was signed or sent.`, 'ok');
  } catch (error) {
    say(plainError(error, 'Could not read KoinCity: '), 'bad');
  } finally {
    busy = false;
    ui.show.disabled = false;
  }
}

const short = (a) => `${a.slice(0, 5)}…${a.slice(-4)}`;
const PILL = { danger: 'Warning', info: 'Note', ok: 'Verified' };

function tokenLink(token, onMainnet) {
  const label = `${token.symbol}${token.address ? ` (${short(token.address)})` : ''}`;
  return onMainnet && token.address ? el('a', { href: EXPLORER(token.address), target: '_blank', rel: 'noopener noreferrer', text: label }) : el('span', { text: label });
}

function render(v, choice, onMainnet) {
  const claimable = v.locks.filter((l) => l.words.state === 'claimable').length;
  const copies = v.stakes.filter((s) => s.words.flag.level === 'danger').length;
  // Rewards waiting, added up per token (real tokens only; copies are counted apart).
  const sums = new Map();
  for (const st of v.stakes) {
    if (st.rewards <= 0n || st.words.flag.level === 'danger' || st.rewardsToken.decimals === null) continue;
    const key = `${st.rewardsToken.symbol}|${st.rewardsToken.decimals}`;
    sums.set(key, (sums.get(key) ?? 0n) + st.rewards);
  }
  const waitingText = [...sums].map(([k, raw]) => { const [sym, dec] = k.split('|'); return `${nice(formatAmount(raw, Number(dec)))} ${sym}`; });
  const stakedTotal = v.stakes.filter((st) => st.staked > 0n).length;
  const items = [
    { value: waitingText.length ? waitingText.join(' + ') : '0', label: 'rewards waiting to claim', tone: waitingText.length ? 'good' : 'info' },
    { value: stakedTotal, label: `pool${stakedTotal === 1 ? '' : 's'} with tokens staked`, tone: 'info' },
    { value: claimable, label: `lock${claimable === 1 ? '' : 's'} ready to unlock`, tone: claimable ? 'good' : 'info' },
  ];
  if (copies) items.push({ value: copies, label: `pool${copies === 1 ? ' pays' : 's pay'} in a copied token`, tone: 'bad' });
  let says = 'This wallet has nothing on KoinCity right now.';
  let mood = 'info';
  if (waitingText.length || claimable) {
    says = `You have ${[waitingText.length ? `${waitingText.join(' and ')} of rewards` : '', claimable ? `${claimable} unlocked lock${claimable === 1 ? '' : 's'}` : ''].filter(Boolean).join(' and ')} ready to take now.`;
    mood = 'good';
  } else if (stakedTotal) says = 'Your tokens are staked and working. No rewards are waiting yet: check back later.';
  if (copies) { says += ` Careful: ${copies} pool${copies === 1 ? ' pays' : 's pay'} in a copy of a real token, so those rewards are likely worthless.`; mood = 'warn'; }
  const firstReward = [...sums.keys()][0]?.split('|')[0];
  report(ui.summary, {
    items, says, mood,
    next: [
      firstReward ? { label: `Swap your ${firstReward} on A Few Pools`, href: afpSwap(firstReward, firstReward === 'KOIN' ? 'VHP' : 'KOIN'), primary: !waitingText.length } : null,
      { label: 'Check a token is real', href: '../token-list/' },
    ],
  });
  ui.summary.append(el('p', { class: 'hint', text: `Checked ${v.poolsChecked} pools.` }));
  ui.summary.className = `answer report ${copies ? 'danger' : 'good'}`;

  ui.stakes.replaceChildren();
  for (const s of v.stakes) {
    const card = el('div', { class: 'card' },
      el('h3', { text: s.words.title }),
      el('p', { class: 'hint' }, 'Stake ', tokenLink(s.stakingToken, onMainnet), ', earn ', tokenLink(s.rewardsToken, onMainnet), ` · pool ${s.id}, ${s.status}`),
      el('ul', {}, ...s.words.lines.map((t) => el('li', { text: t }))),
      el('p', {}, el('span', { class: `pill pill-${s.words.flag.level}`, text: PILL[s.words.flag.level] }), ' ', el('span', { text: s.words.flag.text })));
    ui.stakes.append(card);
  }
  if (!v.stakes.length) ui.stakes.append(el('p', { class: 'hint', text: 'No stakes, waiting rewards or past claims.' }));

  ui.locksOut.replaceChildren();
  for (const l of v.locks) {
    ui.locksOut.append(el('div', { class: 'card' },
      el('h3', { text: l.words.title }),
      el('p', { class: 'hint' }, tokenLink(l.token, onMainnet), ` · lock ${l.id}`),
      el('ul', {}, ...l.words.lines.map((t) => el('li', { text: t })))));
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

// The address in a link (?address=1...) is filled in; nothing is read until Show stakes is clicked.
const params = new URLSearchParams(location.search);
const fromLink = params.get('address') ?? '';
if (/^1[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(fromLink)) ui.owner.value = fromLink;
if (params.get('network') === 'local') {
  ui.network.value = 'local';
  ui.network.closest('details')?.setAttribute('open', ''); // never hide a non-mainnet choice under Advanced
}
showRows();
