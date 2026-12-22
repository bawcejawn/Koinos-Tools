// DAO voting page. Builds each action here, has the person's own Kondor wallet sign it, checks what was signed,
// and sends it. This file never sees a private key. Everything from the chain, a file or the person is shown with
// textContent, never as HTML.

import { TimeoutProvider } from '../lib/tools/koilib-fixes/src/index.js';
import {
  ADDRESS, DAO_VOTING_ABI, DEPLOYMENTS, NETWORKS, TEMPLATE_SHA256, UNVERIFIED_RISK, createDao, deployDaoContract, describeError, describeProposal,
  describeSettings, formatAmount, listDaos, listProposals, parseAmount, readBallot, readDao, readDaoContract, readProposal, readProposeForm, readSetupForm, readTokenMeta, sendDaoAction,
  sha256Hex, unverifiedTokens,
} from '../lib/tools/dao-voting/src/dao.js';
import { kondorAccounts, walletReady, walletSigner } from '../assets/wallet.js';
import { isNetworkError } from '../assets/errors.js';
import { payerPicker, signSteps } from '../assets/setup-help.js';
import { readSetupMana } from '../lib/tools/token-lock/src/setup-mana.js';

const $ = (id) => document.getElementById(id);
const state = { accounts: [], busy: false, bytecode: null, metas: {}, verified: {}, dao: null, armed: null, proposeReviewed: null, createReviewed: null };
// a " in a name or title could close the quotes around it and pose as other text (audit AB-005)
const plain = (text, max = 40) => String(text ?? '').replace(/[^\x20-\x7e]/g, '?').replaceAll('"', "'").slice(0, max);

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

function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); })]).finally(() => clearTimeout(timer));
}

function fromWallet(error) {
  const e = error instanceof Error ? error : new Error(String(error));
  e.fromWallet = true;
  return e;
}

const LOCKED_WHILE_BUSY = ['connect', 'open-dao', 'list-daos', 'recent', 'older', 'read-proposal', 'propose', 'create', 'deploy', 'network', 'dao-contract', 'dao', 'custom-url', 'wallet', 'deploy-account'];
function setBusy(busy) {
  state.busy = busy;
  for (const id of LOCKED_WHILE_BUSY) $(id).disabled = busy;
  for (const b of document.querySelectorAll('#proposals button, #dao-list button')) b.disabled = busy;
}

// ---------- network and DAO ----------

function pickNetwork() {
  const choice = $('network').value;
  if (choice === 'mainnet') return { ...NETWORKS.mainnet, key: 'mainnet' };
  if (choice === 'local') return { ...NETWORKS.local, key: 'local' };
  let url;
  try {
    url = new URL($('custom-url').value.trim());
  } catch {
    throw new Error('Type the node address, like http://127.0.0.1:8280.');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('The node address must start with http:// or https://, with no name or password in it.');
  return { label: url.origin, rpc: `${url.origin}${url.pathname}`.replace(/\/+$/, ''), network: 'test', key: 'custom' };
}

const provider = (net) => new TimeoutProvider([net.rpc]);

// The shared DAO contract: on mainnet the one Koinos Tools lists (once it is uploaded); on a test chain, pasted.
function fillContract() {
  const mainnet = $('network').value === 'mainnet';
  if (mainnet && DEPLOYMENTS.mainnet) $('dao-contract').value = DEPLOYMENTS.mainnet;
  else if (mainnet) $('dao-contract').value = '';
  $('dao-contract').readOnly = mainnet && !!DEPLOYMENTS.mainnet;
  if (DEPLOYMENTS.mainnet) { // once the contract is up, the top line says so by itself
    $('where').className = 'where good';
    $('where').textContent = 'Votes are recorded on Koinos mainnet. You approve each step in your own wallet.';
  }
  // Nothing can be sent on mainnet yet: show what a vote looks like and one button, not a form that cannot work.
  const waiting = mainnet && !DEPLOYMENTS.mainnet && !state.practising;
  document.querySelector('section.app-card').classList.toggle('not-open', waiting);
  $('practise-row').hidden = !waiting;
  $('practise-step').hidden = Boolean(DEPLOYMENTS.mainnet);
  $('contract-fold').querySelector('details').open = !mainnet || !DEPLOYMENTS.mainnet; // folded only once there is nothing to pick or paste
  $('contract-note').textContent = mainnet
    ? DEPLOYMENTS.mainnet ? '' : 'The shared DAO contract is not on Koinos mainnet yet. Pick the local test chain above to practise.'
    : 'On a test chain, paste its shared DAO contract above (or upload one at the bottom of the page).';
}

function contractAddress() {
  const address = $('dao-contract').value.trim();
  if (!ADDRESS.test(address)) throw new Error($('network').value === 'mainnet' && !DEPLOYMENTS.mainnet ? 'The shared DAO contract is not on Koinos mainnet yet.' : 'Paste the shared DAO contract address first (section 1).');
  return address;
}
const verifiedList = () => Object.keys(state.verified);

async function tokenMeta(address, net) {
  const key = `${net.rpc}|${address}`;
  if (!state.metas[key]) {
    const m = await readTokenMeta(net.rpc, provider(net), address);
    state.metas[key] = { ...m, symbol: plain(m.symbol, 12), name: plain(m.name) };
  }
  return state.metas[key];
}

// Everything shown or armed belongs to one network, DAO and wallet: when one changes, forget it.
function forgetDao() {
  state.dao = null;
  state.armed = null;
  $('rules').replaceChildren();
  $('rules').hidden = true;
  $('proposals').replaceChildren();
  $('dao-list').replaceChildren();
  $('older-daos').hidden = true;
  state.daosFrom = null;
  $('risk-row').hidden = true;
  $('share-box').hidden = true;
  $('older').hidden = true;
  state.older = null;
  say('vote-status', '');
  unreviewPropose();
}

function daoNumber() {
  const text = $('dao').value.trim();
  if (!/^\d{1,19}$/.test(text) || BigInt(text) === 0n) throw new Error('Type a DAO number, like 1 (or press Show the list).');
  return BigInt(text);
}

// Opens DAO number N in the shared contract: checks the contract is the Koinos Tools build nobody can change, and shows the rules.
async function openDao() {
  const net = pickNetwork();
  const address = contractAddress();
  const id = daoNumber();
  const d = await readDao({ nodeUrl: net.rpc, provider: provider(net), address, dao: id });
  if (!d.ok) throw new Error(`${d.reason} Its votes are not shown.`);
  const meta = await tokenMeta(d.settings.token, net).catch(() => undefined);
  const risky = unverifiedTokens([d.settings.token], net.network, verifiedList()).length > 0;
  state.dao = { net, address, id, settings: d.settings, meta, risky };
  const box = el('div', { class: risky ? 'answer danger' : 'answer good' }, el('p', {}, el('strong', { text: `DAO ${id}, ${plain(d.settings.name)}: rules nobody can change.` })),
    el('p', { text: `Votes so far: ${d.settings.proposalCount}.` }));
  const said = describeSettings(d.settings, meta);
  const all = el('details', {}, el('summary', { text: 'Its rules' }),
    el('ul', {}, ...said.slice(0, -1).map((l) => el('li', { text: l })), el('li', { text: `Token: ${d.settings.token}` }), el('li', { text: `Made by: ${d.settings.creator} (no special powers)` })));
  if (risky) all.setAttribute('open', '');
  box.append(el('p', { class: 'hint', text: said.at(-1) }), all); // who could move locked tokens stays in sight
  if (risky) box.append(el('p', { class: 'hint', text: `Warning: the DAO's token is not on the verified token list. ${UNVERIFIED_RISK}` }));
  $('rules').replaceChildren(box);
  $('rules').hidden = false;
  $('risk-row').hidden = !risky;
  return state.dao;
}

async function currentDao() {
  const net = pickNetwork();
  const address = $('dao-contract').value.trim();
  const id = $('dao').value.trim();
  if (state.dao && state.dao.net.rpc === net.rpc && state.dao.address === address && String(state.dao.id) === id) return state.dao;
  return openDao();
}

async function loadTokenList() {
  try {
    const res = await fetch('../token-list/mainnet.json');
    if (!res.ok) return;
    const list = await res.json();
    const options = [];
    for (const t of Array.isArray(list?.tokens) ? list.tokens : []) {
      if (!ADDRESS.test(String(t?.address)) || (t.tier && t.tier !== 'verified')) continue;
      state.verified[t.address] = plain(t.symbol, 12);
      options.push(el('option', { value: t.address, label: `${state.verified[t.address]} (verified)` }));
    }
    $('known-tokens').replaceChildren(...options);
  } catch {
    // The list only helps people pick: without it they paste addresses.
  }
}

// ---------- Kondor ----------

function kondorSigner(address, dao) {
  const inner = walletSigner(address);
  const abis = dao ? { [dao]: JSON.parse(JSON.stringify(DAO_VOTING_ABI)) } : {};
  return {
    getAddress: () => address,
    async signTransaction(transaction) {
      try {
        const signed = await inner.signTransaction(JSON.parse(JSON.stringify(transaction)), abis);
        return JSON.parse(JSON.stringify(signed));
      } catch (error) {
        throw fromWallet(error);
      }
    },
    async sendTransaction() {
      throw new Error('not used: the page sends the signed transaction itself');
    },
  };
}

function fillAccounts() {
  for (const [id, first] of [['wallet', 'Pick your wallet'], ['deploy-account', 'Pick the NEW account']]) {
    const select = $(id);
    const before = select.value;
    select.replaceChildren(el('option', { value: '', text: first }));
    for (const a of state.accounts) select.append(el('option', { value: a.address, text: `${a.name ? `${a.name}: ` : ''}${a.address}` }));
    if (state.accounts.some((a) => a.address === before)) select.value = before;
    else if (id === 'wallet' && state.accounts.length === 1) select.value = state.accounts[0].address;
  }
}

$('connect').addEventListener('click', async () => {
  if (!walletReady()) {
    say('setup-status', 'Kondor was not found. Install the Kondor extension (link above), reload this page, and try again.', 'bad');
    return;
  }
  setBusy(true);
  say('setup-status', 'Waiting for Kondor…');
  try {
    const accounts = await withTimeout(kondorAccounts().catch((e) => { throw fromWallet(e); }), 120_000, 'Kondor did not answer. Install or unlock Kondor, reload this page and try again.');
    state.accounts = (Array.isArray(accounts) ? accounts : [])
      .filter((a) => ADDRESS.test(String(a?.address)))
      .map((a) => ({ address: String(a.address), name: String(a.name ?? '').replace(/[^\x20-\x7e]/g, '').slice(0, 40) }));
    if (!state.accounts.length) throw new Error('Kondor did not share an account.');
    fillAccounts();
    payers.fill(state.accounts);
    $('connected').textContent = `${state.accounts.length} account${state.accounts.length === 1 ? '' : 's'} shared.`;
    say('setup-status', 'Connected. Pick your wallet.', 'ok');
  } catch (e) {
    say('setup-status', describeError(e, 'connect'), 'bad');
  } finally {
    setBusy(false);
  }
});

function wallet() {
  const w = $('wallet').value;
  if (!w || !walletReady() || !state.accounts.some((a) => a.address === w)) throw new Error('Press Connect Kondor and pick your wallet first (section 1).');
  return w;
}

const STEPS = {
  check: 'Checking the network, the DAO and its token…',
  estimate: 'Kondor opens for a free test run: the node tries a signed test copy and does not put it in a block. Accept it to measure the Mana…',
  sign: 'Kondor opens again: this is the real one. Accept it…',
  send: 'Sending…',
  wait: 'Sent. Waiting for the next block…',
  confirm: 'Reading the vote back from the chain…',
};

function shareLink(net, contract, dao, id) {
  const u = new URL(location.href);
  u.search = '';
  u.hash = '';
  if (net.key === 'local') u.searchParams.set('network', 'local');
  if (net.key === 'custom') u.searchParams.set('rpc', net.rpc);
  if (!(net.key === 'mainnet' && contract === DEPLOYMENTS.mainnet)) u.searchParams.set('contract', contract);
  u.searchParams.set('dao', String(dao));
  if (id) u.searchParams.set('proposal', String(id));
  return u.toString();
}

// ---------- proposals ----------

// Yes against no as one bar. No yes and no "no" yet: nothing to draw.
function voteBar(p) {
  const decided = p.yes + p.no;
  if (decided === 0n) return '';
  const yes = el('span', { class: 'yes' });
  yes.style.width = `${Number((p.yes * 1000n) / decided) / 10}%`;
  return el('div', { class: 'dw-votebar', 'aria-hidden': 'true' }, yes);
}

async function proposalCard(p, now, ctx) {
  const { settings, meta, risky } = ctx.dao;
  const w = describeProposal(p, settings, meta, now);
  const open = now >= p.start && now < p.end;
  const card = el('div', { class: `answer ${open ? 'good' : p.result === 'passed' ? 'good' : ''}` },
    el('p', { class: 'answer-big' }, el('strong', { text: plain(p.title, 100) })),
    el('p', {}, el('strong', { text: w.status })), voteBar(p),
    el('ul', {}, ...w.lines.map((l) => el('li', { text: l }))));
  let ballot = { choice: 'none', locked: 0n };
  if (ctx.viewer) {
    ballot = await readBallot({ provider: provider(ctx.dao.net), address: ctx.dao.address, dao: ctx.dao.id, id: p.id, voter: ctx.viewer }).catch(() => ballot);
    const amount = meta ? `${formatAmount(ballot.locked, meta.decimals)} ${meta.symbol}` : `${ballot.locked} base units`;
    card.append(el('p', { class: 'hint', text: ballot.locked > 0n ? `You locked ${amount} and vote ${ballot.choice}.` : ballot.choice !== 'none' ? `You voted ${ballot.choice} and took your tokens back.` : 'You have not voted on this one.' }));
  }
  const row = el('div', { class: 'row' });
  if (open && ctx.viewer) {
    const choice = el('select', { class: 'choice', 'aria-label': 'Your vote' },
      el('option', { value: 'yes', text: 'Yes' }), el('option', { value: 'no', text: 'No' }), el('option', { value: 'abstain', text: 'Abstain' }));
    if (ballot.choice !== 'none') choice.value = ballot.choice;
    const amount = el('input', { class: 'amount', type: 'text', inputmode: 'decimal', placeholder: ballot.locked > 0n ? 'more tokens (optional)' : 'tokens to lock', autocomplete: 'off', maxlength: '30', 'aria-label': 'Tokens to lock' });
    row.append(choice, amount, actionButton('Vote', 'vote', p, ctx, () => ({ choice: choice.value, amount: amount.value.trim() })));
  }
  if (ctx.viewer && ballot.locked > 0n) {
    row.append(actionButton('Take tokens back', 'withdraw', p, ctx, () => ({})));
  }
  if (row.childNodes.length) card.append(row);
  return card;
}

function actionButton(label, action, p, ctx, read) {
  const b = el('button', { type: 'button', class: action === 'withdraw' ? 'secondary' : '', text: label });
  b.addEventListener('click', async () => {
    if (state.busy) return;
    const input = read();
    const meta = ctx.dao.meta;
    if (action === 'vote' && input.amount && input.amount !== '0') {
      try {
        if (!meta) throw new Error('the DAO token could not be read');
        input.add = parseAmount(input.amount, meta.decimals);
      } catch (e) {
        say('vote-status', `Tokens to lock: ${e.message}.`, 'bad');
        return;
      }
    } else if (action === 'vote') input.add = 0n;
    if (ctx.dao.risky && !$('unverified-ok').checked) {
      say('vote-status', `Tick "I understand the risk" under the DAO's rules first. ${UNVERIFIED_RISK}`, 'bad');
      return;
    }
    const key = JSON.stringify([ctx.dao.net.rpc, ctx.dao.address, String(ctx.dao.id), ctx.viewer, action, String(p.id), input.choice ?? '', String(input.add ?? '')]);
    if (state.armed !== key) {
      state.armed = key;
      b.textContent = `${label}: press again to send`;
      const words = action === 'vote'
        ? `You vote ${input.choice} on vote ${p.id}${input.add ? ` and lock ${formatAmount(input.add, meta.decimals)} ${meta.symbol} more` : ''}. Locked tokens come back with "Take tokens back".`
        : ctx.now + (Date.now() - ctx.fetchedAt) < p.end ? `Your tokens come back and your vote on ${p.id} is removed.` : `Your tokens come back. Your vote on ${p.id} still counts.`;
      say('vote-status', `${words} Press "${label}" again to open Kondor.`, 'ok');
      return;
    }
    state.armed = null;
    let step = 'start';
    setBusy(true);
    try {
      const me = wallet();
      if (me !== ctx.viewer) throw new Error('The wallet changed since this vote was shown. Read it again.');
      const { net, address, id: daoId, settings } = ctx.dao;
      const r = await sendDaoAction({
        provider: provider(net), nodeUrl: net.rpc, signer: kondorSigner(me, address), contract: address, dao: daoId, network: net.network,
        action, id: p.id, choice: input.choice, amount: input.amount,
        expect: { dao: daoId, token: settings.token, title: p.title, ...(action === 'vote' ? { add: input.add } : {}) },
        verified: verifiedList(), allowUnverified: $('unverified-ok').checked,
        onStep: (s) => { step = s; say('vote-status', STEPS[s] ?? s); },
      });
      if (r.proposal) await showProposals([r.proposal], ctx.dao);
      say('vote-status', action === 'vote' ? `Done: your vote on ${p.id} is in (block ${r.blockNumber}).` : `Done: your tokens are back (block ${r.blockNumber}).`, 'ok');
    } catch (e) {
      say('vote-status', describeError(e, step), 'bad');
      b.textContent = label;
    } finally {
      setBusy(false);
    }
  });
  return b;
}

async function showProposals(list, dao) {
  state.armed = null;
  const head = await provider(dao.net).getHeadInfo().catch(() => null);
  const now = Number(head?.head_block_time ?? Date.now());
  const ctx = { dao, now, fetchedAt: Date.now(), viewer: state.accounts.some((a) => a.address === $('wallet').value) ? $('wallet').value : '' };
  const cards = [];
  for (const p of list) cards.push(await proposalCard(p, now, ctx));
  $('proposals').replaceChildren(...(cards.length ? cards : [el('p', { text: 'No votes yet.' })]));
  // "Older votes" continues below the lowest number shown
  state.older = list.length > 1 && list.at(-1).id > 1n ? { dao, from: list.at(-1).id - 1n } : null;
  $('older').hidden = !state.older;
  $('share-box').hidden = list.length !== 1;
  if (list.length === 1) {
    $('share-link').textContent = shareLink(dao.net, dao.address, dao.id, list[0].id);
    $('share-box').hidden = false;
  }
}

// A read that failed. On the local test chain, no answer nearly always means none is running: say that, and where to get one.
function sayReadFailed(id, error) {
  if ($('network').value !== 'local' || !isNetworkError(error)) return say(id, describeError(error, 'check'), 'bad');
  say(id, 'No test chain is answering on this computer. ', 'bad');
  $(id).append(el('a', { href: '../local-chain/', text: 'Start one here' }), ', then try again.');
}

async function run(id, fn) {
  if (state.busy) return;
  setBusy(true);
  say(id, 'Reading the chain…');
  try {
    await fn();
    say(id, '');
  } catch (e) {
    sayReadFailed(id, e);
  } finally {
    setBusy(false);
  }
}

$('open-dao').addEventListener('click', () => run('setup-status', async () => {
  forgetDao();
  const dao = await openDao();
  await showProposals(await listProposals({ provider: provider(dao.net), address: dao.address, dao: dao.id, limit: 10 }), dao);
}));

// All DAOs in the shared contract, newest first: one button each opens it.
$('list-daos').addEventListener('click', () => run('setup-status', async () => {
  forgetDao();
  const net = pickNetwork();
  const address = contractAddress();
  const c = await readDaoContract({ nodeUrl: net.rpc, provider: provider(net), address });
  if (!c.ok) throw new Error(c.reason);
  await showDaos(net, address, false);
}));

// AB-139: 50 junk DAOs made in one go can't hide the real ones: "Older DAOs" reads on from the last one shown.
$('older-daos').addEventListener('click', () => run('setup-status', async () => {
  if (!state.daosFrom) throw new Error('Press Show the list first.');
  await showDaos(state.daosFrom.net, state.daosFrom.address, true);
}));

async function showDaos(net, address, older) {
  const list = await listDaos({ provider: provider(net), address, start: older ? state.daosFrom.from : 0n, limit: 50 });
  state.daosFrom = list.length === 50 && list.at(-1).id > 1n ? { net, address, from: list.at(-1).id - 1n } : null;
  $('older-daos').hidden = !state.daosFrom;
  const mine = new Set(state.accounts.map((a) => a.address));
  // Anyone can make a DAO with any name, so each one shows its token address, whether that token is on the
  // verified list, and who made it: a look-alike DAO's token would run its own code in a voter's transaction.
  const rows = list.map((d) => {
    const b = el('button', { type: 'button', class: 'secondary', text: `Open ${d.id}` });
    b.addEventListener('click', () => {
      $('dao').value = String(d.id);
      $('open-dao').click();
    });
    const risky = unverifiedTokens([d.token], net.network, verifiedList()).length > 0;
    const known = state.verified[d.token];
    return el('li', { class: risky ? 'dao-row risky' : 'dao-row' },
      el('strong', { text: `${d.id}. ${plain(d.name)} ` }), b,
      el('br'), el('span', { class: 'hint', text: `Token: ${d.token}${known ? ` (${known}, verified)` : ''}` }),
      risky ? el('span', { class: 'bad', text: ' ⚠️ Not on the verified token list.' }) : null,
      el('br'), el('span', { class: 'hint', text: `Made by: ${d.creator}${mine.has(d.creator) ? ' (one of your wallets)' : ''}` }));
  });
  if (older) {
    const ul = $('dao-list').querySelector('ul.dao-list');
    if (ul) ul.append(...rows);
    else $('dao-list').replaceChildren(el('ul', { class: 'dao-list' }, ...rows));
    return;
  }
  $('dao-list').replaceChildren(rows.length ? el('ul', { class: 'dao-list' }, ...rows) : el('p', { class: 'hint', text: 'No DAOs yet. Make the first one at the bottom of the page.' }));
}

$('recent').addEventListener('click', () => run('vote-status', async () => {
  const dao = await currentDao();
  await showProposals(await listProposals({ provider: provider(dao.net), address: dao.address, dao: dao.id, limit: 20 }), dao);
}));

$('older').addEventListener('click', () => run('vote-status', async () => {
  const dao = await currentDao();
  if (!state.older || state.older.dao !== dao) throw new Error('Press Newest votes first.');
  await showProposals(await listProposals({ provider: provider(dao.net), address: dao.address, dao: dao.id, start: state.older.from, limit: 20 }), dao);
}));

$('read-proposal').addEventListener('click', () => run('vote-status', async () => {
  const text = $('proposal-id').value.trim();
  if (!/^\d{1,19}$/.test(text) || text === '0') throw new Error('Type a vote number, like 3.');
  const dao = await currentDao();
  await showProposals([await readProposal({ provider: provider(dao.net), address: dao.address, dao: dao.id, id: BigInt(text) })], dao);
}));

// ---------- start a vote ----------

function proposeForm() {
  return { title: $('title').value, link: $('link').value, days: $('days').value, startDelayHours: $('delay').value };
}

function unreviewPropose() {
  state.proposeReviewed = null;
  $('propose-review').replaceChildren();
  $('propose-review').className = '';
  $('propose').textContent = 'Review';
}

$('propose').addEventListener('click', async () => {
  if (state.busy) return;
  let step = 'start';
  setBusy(true);
  try {
    const dao = await currentDao();
    const me = wallet();
    const form = proposeForm();
    const { args, problems } = readProposeForm({ ...form, proposer: me }, dao.settings);
    if (dao.risky && !$('unverified-ok').checked) problems.push(`${UNVERIFIED_RISK} Tick the box under the DAO's rules if you are sure.`);
    if (problems.length) throw new Error(problems.join(' '));
    const key = JSON.stringify({ net: dao.net.rpc, contract: dao.address, dao: String(dao.id), me, form });
    if (state.proposeReviewed !== key) {
      state.proposeReviewed = key;
      const box = $('propose-review');
      box.className = 'answer good';
      box.replaceChildren(el('p', {}, el('strong', { text: `You are about to start this vote in DAO ${dao.id}, ${plain(dao.settings.name)}:` })), el('ul', {},
        el('li', { text: `"${args.title}"` }),
        args.link ? el('li', { text: `Details: ${args.link}` }) : null,
        el('li', { text: `Voting starts ${args.start_delay_hours ? `in ${args.start_delay_hours} hour${args.start_delay_hours === 1 ? '' : 's'}` : 'now'} and lasts ${args.days} day${args.days === 1 ? '' : 's'}.` }),
        el('li', { text: 'Nobody can change or delete it afterwards, including you.' })));
      $('propose').textContent = 'Send';
      say('propose-status', 'Read the summary, then press Send. Kondor opens twice.', 'ok');
      return;
    }
    const r = await sendDaoAction({
      provider: provider(dao.net), nodeUrl: dao.net.rpc, signer: kondorSigner(me, dao.address), contract: dao.address, dao: dao.id, network: dao.net.network,
      action: 'propose', form, expect: { dao: dao.id, token: dao.settings.token }, verified: verifiedList(), allowUnverified: $('unverified-ok').checked,
      onStep: (s) => { step = s; say('propose-status', STEPS[s] ?? s); },
    });
    unreviewPropose();
    if (r.proposal) {
      $('proposal-id').value = String(r.proposal.id);
      await showProposals([r.proposal], dao);
      say('propose-status', `Done: vote ${r.proposal.id} is on the chain (block ${r.blockNumber}). Share the link under step 3.`, 'ok');
    } else {
      say('propose-status', `Sent (block ${r.blockNumber}). Press Newest votes to see it.`, 'ok');
    }
  } catch (e) {
    say('propose-status', describeError(e, step), 'bad');
    unreviewPropose();
  } finally {
    setBusy(false);
  }
});

// ---------- make a new DAO ----------

function setupForm() {
  return {
    name: $('new-name').value, token: $('new-token').value.trim(), threshold: $('new-threshold').value, quorum: $('new-quorum').value,
    minDays: $('new-min').value, maxDays: $('new-max').value, passPercent: $('new-pass').value,
  };
}

function unreviewCreate() {
  state.createReviewed = null;
  $('create-review').replaceChildren();
  $('create-review').className = '';
  $('create').textContent = 'Review';
}

async function loadCode() {
  const res = await fetch('../lib/dao-voting/dao-voting.wasm');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (await sha256Hex(bytes) !== TEMPLATE_SHA256) throw new Error('its fingerprint does not match');
  return bytes;
}

$('new-token').addEventListener('change', async () => {
  const box = $('new-token-note');
  const address = $('new-token').value.trim();
  box.textContent = '';
  if (!address) return;
  if (!ADDRESS.test(address)) {
    box.textContent = 'That is not a Koinos address. Paste the token\'s contract address (it starts with 1).';
    return;
  }
  try {
    const net = pickNetwork();
    const m = await tokenMeta(address, net);
    const trust = net.key === 'mainnet' ? (state.verified[address] ? ' On the verified token list.' : ` NOT on the verified token list. ${UNVERIFIED_RISK}`) : '';
    box.textContent = `${m.name} (${m.symbol}), ${m.decimals} decimals.${trust}`;
  } catch {
    box.textContent = 'This address could not be read as a token on this network.';
  }
});

$('create').addEventListener('click', async () => {
  if (state.busy) return;
  let step = 'start';
  setBusy(true);
  try {
    const net = pickNetwork();
    const contract = contractAddress();
    const me = wallet();
    const form = setupForm();
    const meta = ADDRESS.test(form.token) ? await tokenMeta(form.token, net).catch(() => undefined) : undefined;
    const { args, problems } = readSetupForm(form, meta);
    const risky = unverifiedTokens([form.token], net.network, verifiedList()).length > 0;
    if (risky && !$('create-unverified-ok').checked) problems.push(`The token is not on the verified list. ${UNVERIFIED_RISK} Tick the box above the button if you are sure.`);
    if (problems.length) throw new Error(problems.join(' '));
    const key = JSON.stringify({ net: net.rpc, contract, me, form });
    if (state.createReviewed !== key) {
      state.createReviewed = key;
      state.createReviewedArgs = args;
      const settings = { id: 0n, name: args.name, token: args.token, proposalThreshold: BigInt(args.proposal_threshold), quorum: BigInt(args.quorum), minDays: args.min_days, maxDays: args.max_days, passBps: args.pass_bps };
      const box = $('create-review');
      box.className = 'answer good';
      box.replaceChildren(el('p', {}, el('strong', { text: 'You are about to make this DAO. Its rules can never change, not even by you:' })),
        el('ul', {}, ...describeSettings(settings, meta).slice(0, -1).map((l) => el('li', { text: l.replace(/^DAO 0 /, '') })),
          el('li', { text: `Token: ${args.token}` })));
      $('create').textContent = 'Make the DAO';
      say('create-status', 'Read the rules, then press Make the DAO. Kondor opens twice.', 'ok');
      return;
    }
    const r = await createDao({
      provider: provider(net), nodeUrl: net.rpc, signer: kondorSigner(me, contract), contract, network: net.network, form,
      verified: verifiedList(), allowUnverified: $('create-unverified-ok').checked, expect: state.createReviewedArgs,
      onStep: (s) => { step = s; say('create-status', { ...STEPS, check: 'Checking the network, the DAO contract and the token…', confirm: 'Finding your new DAO on the chain…' }[s] ?? s); },
    });
    unreviewCreate();
    $('dao').value = String(r.dao);
    forgetDao();
    await openDao();
    await showProposals([], state.dao);
    $('share-link').textContent = shareLink(net, contract, r.dao);
    $('share-box').hidden = false;
    say('create-status', `Done: your DAO is number ${r.dao} (block ${r.blockNumber}). It is open now: see its votes in step 3 and share the link there with your holders.`, 'ok');
  } catch (e) {
    say('create-status', describeError(e, step), 'bad');
    unreviewCreate();
  } finally {
    setBusy(false);
  }
});

// Who pays the set-up's Mana, and whether that wallet has enough (read from the chain, before Kondor opens).
const payers = payerPicker({
  select: $('setup-payer'), wallet: $('wallet'), account: $('deploy-account'), cost: $('setup-cost'),
  readCost: async (payer) => {
    state.bytecode ??= await loadCode();
    return readSetupMana({ provider: provider(pickNetwork()), payer, bytecode: state.bytecode, abi: DAO_VOTING_ABI });
  },
});
// Another node: read the Mana there.
$('custom-url').addEventListener('change', () => payers.refresh());

$('deploy').addEventListener('click', async () => {
  if (state.busy) return;
  let step = 'start';
  setBusy(true);
  try {
    const net = pickNetwork();
    const account = $('deploy-account').value;
    if (!account || !state.accounts.some((a) => a.address === account)) throw new Error('Press Connect Kondor, share the NEW account, and pick it.');
    if (!$('deploy-confirm').checked) throw new Error('Tick "I understand this account can never be used for anything else" first.');
    if (account === $('wallet').value) throw new Error('Pick a NEW account, not your own wallet.');
    if (net.key === 'mainnet' && DEPLOYMENTS.mainnet) throw new Error('The shared DAO contract is already on Koinos mainnet. Make a DAO in it instead.');
    const payer = payers.payer();
    if (!state.bytecode) state.bytecode = await loadCode();
    const r = await deployDaoContract({
      provider: provider(net), nodeUrl: net.rpc, signer: kondorSigner(account, account), payerSigner: payer ? kondorSigner(payer, account) : undefined, bytecode: state.bytecode, network: net.network,
      onStep: (s) => { step = s; say('deploy-status', { ...STEPS, ...signSteps(Boolean(payer)), check: 'Checking the network and the new account…', confirm: 'Checking the contract on the chain…' }[s] ?? s); },
    });
    $('dao-contract').value = r.contract;
    forgetDao();
    say('deploy-status', `Done: the shared DAO contract is at ${r.contract} (block ${r.blockNumber}). It is filled in above. Now make a DAO in it.`, 'ok');
  } catch (e) {
    say('deploy-status', describeError(e, step), 'bad');
  } finally {
    setBusy(false);
  }
});

// ---------- start ----------

$('network').addEventListener('change', () => {
  $('custom-row').hidden = $('network').value !== 'custom';
  fillContract();
  forgetDao();
  unreviewCreate();
  payers.refresh();
});
for (const id of ['dao-contract', 'dao', 'custom-url', 'wallet']) $(id).addEventListener('input', forgetDao);
for (const id of ['dao-contract', 'custom-url', 'wallet']) $(id).addEventListener('input', unreviewCreate);
for (const id of ['title', 'link', 'days', 'delay', 'unverified-ok']) $(id).addEventListener('input', unreviewPropose);
for (const id of ['new-name', 'new-token', 'new-threshold', 'new-quorum', 'new-min', 'new-max', 'new-pass', 'create-unverified-ok']) $(id).addEventListener('input', unreviewCreate);
$('practise').addEventListener('click', () => {
  state.practising = true; // the steps stay, whichever network is picked next
  $('network').value = 'local';
  $('network').dispatchEvent(new Event('change', { bubbles: true }));
  document.querySelector('nav.jobs').scrollIntoView({ block: 'start' });
});
$('fingerprint').textContent = TEMPLATE_SHA256;

// ?network=local or ?rpc=http://127.0.0.1:port; ?contract=1... (test chains); ?dao=3; ?proposal=3 opens a vote.
const params = new URLSearchParams(location.search);
if (params.get('network') === 'local') $('network').value = 'local';
if (params.get('rpc')) {
  $('network').value = 'custom';
  $('custom-url').value = params.get('rpc').slice(0, 200);
}
$('custom-row').hidden = $('network').value !== 'custom';
fillContract();
// on mainnet only the contract Koinos Tools lists is used: a link can't swap in a look-alike copy
if (ADDRESS.test(params.get('contract') ?? '') && $('network').value !== 'mainnet') $('dao-contract').value = params.get('contract');
if (/^\d{1,19}$/.test(params.get('dao') ?? '')) $('dao').value = params.get('dao');
if (/^\d{1,19}$/.test(params.get('proposal') ?? '')) $('proposal-id').value = params.get('proposal');
loadTokenList();
if ($('dao').value) {
  // A link to someone else's node is not opened by itself (it would tell that node you visited): press Open.
  let local = $('network').value !== 'custom';
  try {
    local ||= ['127.0.0.1', 'localhost'].includes(new URL($('custom-url').value).hostname);
  } catch {
    local = false;
  }
  if (!local) say('setup-status', 'This link uses another node. Check its address in section 1, then press Open.');
  else if ($('proposal-id').value) {
    run('vote-status', async () => {
      const dao = await currentDao();
      await showProposals([await readProposal({ provider: provider(dao.net), address: dao.address, dao: dao.id, id: BigInt($('proposal-id').value) })], dao);
    });
  }
  else $('open-dao').click();
}
