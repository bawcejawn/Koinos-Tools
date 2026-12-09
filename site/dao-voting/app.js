// DAO voting page. Builds each action here, has the person's own Kondor wallet sign it, checks what was signed,
// and sends it. This file never sees a private key. Everything from the chain, a file or the person is shown with
// textContent, never as HTML.

import { TimeoutProvider } from '../lib/tools/koilib-fixes/src/index.js';
import {
  ADDRESS, DAO_VOTING_ABI, NETWORKS, TEMPLATE_SHA256, UNVERIFIED_RISK, deployDao, describeError, describeProposal, describeSettings,
  formatAmount, listProposals, parseAmount, readBallot, readDao, readProposal, readProposeForm, readSetupForm, readTokenMeta, sendDaoAction,
  sha256Hex, unverifiedTokens,
} from '../lib/tools/dao-voting/src/dao.js';
import { kondorAccounts } from '../assets/wallet.js';

const $ = (id) => document.getElementById(id);
const state = { accounts: [], busy: false, bytecode: null, metas: {}, verified: {}, dao: null, armed: null, proposeReviewed: null, deployReviewed: null };
const plain = (text, max = 40) => String(text ?? '').replace(/[^\x20-\x7e]/g, '?').slice(0, max);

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

const LOCKED_WHILE_BUSY = ['connect', 'open-dao', 'recent', 'older', 'read-proposal', 'propose', 'deploy', 'network', 'dao', 'custom-url', 'wallet', 'deploy-account'];
function setBusy(busy) {
  state.busy = busy;
  for (const id of LOCKED_WHILE_BUSY) $(id).disabled = busy;
  for (const b of document.querySelectorAll('#proposals button')) b.disabled = busy;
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
  $('proposals').replaceChildren();
  $('risk-row').hidden = true;
  $('share-box').hidden = true;
  $('older').hidden = true;
  state.older = null;
  say('vote-status', '');
  unreviewPropose();
}

// Opens the DAO at the address: checks it is a Koinos Tools DAO nobody can change, and shows its rules.
async function openDao() {
  const net = pickNetwork();
  const address = $('dao').value.trim();
  if (!ADDRESS.test(address)) throw new Error('Paste the DAO address first (section 1).');
  const d = await readDao({ nodeUrl: net.rpc, provider: provider(net), address });
  if (!d.ok) throw new Error(`${d.reason} Its votes are not shown.`);
  const meta = await tokenMeta(d.settings.token, net).catch(() => undefined);
  const risky = unverifiedTokens([d.settings.token], net.network, verifiedList()).length > 0;
  state.dao = { net, address, settings: d.settings, meta, risky };
  const box = el('div', { class: 'answer good' }, el('p', {}, el('strong', { text: `${plain(d.settings.name)}: a Koinos Tools DAO nobody can change.` })),
    el('ul', {}, ...describeSettings(d.settings, meta).map((l) => el('li', { text: l })), el('li', { text: `Token: ${d.settings.token}` }),
      el('li', { text: `Votes so far: ${d.settings.proposalCount}.` })));
  if (risky) box.append(el('p', { class: 'hint', text: `Warning: the DAO's token is not on the verified token list. ${UNVERIFIED_RISK}` }));
  $('rules').replaceChildren(box);
  $('risk-row').hidden = !risky;
  return state.dao;
}

async function currentDao() {
  const net = pickNetwork();
  const address = $('dao').value.trim();
  if (state.dao && state.dao.net.rpc === net.rpc && state.dao.address === address) return state.dao;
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
  const inner = window.kondor.getSigner(address);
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
  if (!window.kondor) {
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
  if (!w || !window.kondor || !state.accounts.some((a) => a.address === w)) throw new Error('Press Connect Kondor and pick your wallet first (section 1).');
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

function shareLink(net, dao, id) {
  const u = new URL(location.href);
  u.search = '';
  u.hash = '';
  if (net.key === 'local') u.searchParams.set('network', 'local');
  if (net.key === 'custom') u.searchParams.set('rpc', net.rpc);
  u.searchParams.set('dao', dao);
  if (id) u.searchParams.set('proposal', String(id));
  return u.toString();
}

// ---------- proposals ----------

async function proposalCard(p, now, ctx) {
  const { settings, meta, risky } = ctx.dao;
  const w = describeProposal(p, settings, meta, now);
  const open = now >= p.start && now < p.end;
  const card = el('div', { class: `answer ${open ? 'good' : p.result === 'passed' ? 'good' : ''}` },
    el('p', {}, el('strong', { text: w.status })),
    el('ul', {}, ...w.lines.map((l) => el('li', { text: l }))));
  let ballot = { choice: 'none', locked: 0n };
  if (ctx.viewer) {
    ballot = await readBallot({ provider: provider(ctx.dao.net), address: ctx.dao.address, id: p.id, voter: ctx.viewer }).catch(() => ballot);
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
    const key = JSON.stringify([ctx.dao.net.rpc, ctx.dao.address, ctx.viewer, action, String(p.id), input.choice ?? '', String(input.add ?? '')]);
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
      const { net, address, settings } = ctx.dao;
      const r = await sendDaoAction({
        provider: provider(net), nodeUrl: net.rpc, signer: kondorSigner(me, address), dao: address, network: net.network,
        action, id: p.id, choice: input.choice, amount: input.amount,
        expect: { dao: address, token: settings.token, title: p.title, ...(action === 'vote' ? { add: input.add } : {}) },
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
    $('share-link').textContent = shareLink(dao.net, dao.address, list[0].id);
    $('share-box').hidden = false;
  }
}

async function run(id, fn) {
  if (state.busy) return;
  setBusy(true);
  say(id, 'Reading the chain…');
  try {
    await fn();
    say(id, '');
  } catch (e) {
    say(id, describeError(e, 'check'), 'bad');
  } finally {
    setBusy(false);
  }
}

$('open-dao').addEventListener('click', () => run('setup-status', async () => {
  forgetDao();
  const dao = await openDao();
  await showProposals(await listProposals({ provider: provider(dao.net), address: dao.address, limit: 10 }), dao);
}));

$('recent').addEventListener('click', () => run('vote-status', async () => {
  const dao = await currentDao();
  await showProposals(await listProposals({ provider: provider(dao.net), address: dao.address, limit: 20 }), dao);
}));

$('older').addEventListener('click', () => run('vote-status', async () => {
  const dao = await currentDao();
  if (!state.older || state.older.dao !== dao) throw new Error('Press Newest votes first.');
  await showProposals(await listProposals({ provider: provider(dao.net), address: dao.address, start: state.older.from, limit: 20 }), dao);
}));

$('read-proposal').addEventListener('click', () => run('vote-status', async () => {
  const text = $('proposal-id').value.trim();
  if (!/^\d{1,19}$/.test(text) || text === '0') throw new Error('Type a vote number, like 3.');
  const dao = await currentDao();
  await showProposals([await readProposal({ provider: provider(dao.net), address: dao.address, id: BigInt(text) })], dao);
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
    const key = JSON.stringify({ net: dao.net.rpc, dao: dao.address, me, form });
    if (state.proposeReviewed !== key) {
      state.proposeReviewed = key;
      const box = $('propose-review');
      box.className = 'answer good';
      box.replaceChildren(el('p', {}, el('strong', { text: `You are about to start this vote in ${plain(dao.settings.name)} (${dao.address}):` })), el('ul', {},
        el('li', { text: `"${args.title}"` }),
        args.link ? el('li', { text: `Details: ${args.link}` }) : null,
        el('li', { text: `Voting starts ${args.start_delay_hours ? `in ${args.start_delay_hours} hour${args.start_delay_hours === 1 ? '' : 's'}` : 'now'} and lasts ${args.days} day${args.days === 1 ? '' : 's'}.` }),
        el('li', { text: 'Nobody can change or delete it afterwards, including you.' })));
      $('propose').textContent = 'Send';
      say('propose-status', 'Read the summary, then press Send. Kondor opens twice.', 'ok');
      return;
    }
    const r = await sendDaoAction({
      provider: provider(dao.net), nodeUrl: dao.net.rpc, signer: kondorSigner(me, dao.address), dao: dao.address, network: dao.net.network,
      action: 'propose', form, expect: { dao: dao.address, token: dao.settings.token }, verified: verifiedList(), allowUnverified: $('unverified-ok').checked,
      onStep: (s) => { step = s; say('propose-status', STEPS[s] ?? s); },
    });
    unreviewPropose();
    if (r.proposal) {
      $('proposal-id').value = String(r.proposal.id);
      await showProposals([r.proposal], dao);
      say('propose-status', `Done: vote ${r.proposal.id} is on the chain (block ${r.blockNumber}). Share the link under section 2.`, 'ok');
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

function unreviewDeploy() {
  state.deployReviewed = null;
  $('deploy-review').replaceChildren();
  $('deploy-review').className = '';
  $('deploy').textContent = 'Review';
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
    const form = setupForm();
    const meta = ADDRESS.test(form.token) ? await tokenMeta(form.token, net).catch(() => undefined) : undefined;
    const { args, problems } = readSetupForm(form, meta);
    const risky = unverifiedTokens([form.token], net.network, verifiedList()).length > 0;
    if (risky && !$('deploy-unverified-ok').checked) problems.push(`The token is not on the verified list. ${UNVERIFIED_RISK} Tick the box above the button if you are sure.`);
    if (problems.length) throw new Error(problems.join(' '));
    const key = JSON.stringify({ net: net.rpc, account, form });
    if (state.deployReviewed !== key) {
      state.deployReviewed = key;
      const settings = { name: args.name, token: args.token, proposalThreshold: BigInt(args.proposal_threshold), quorum: BigInt(args.quorum), minDays: args.min_days, maxDays: args.max_days, passBps: args.pass_bps };
      const box = $('deploy-review');
      box.className = 'answer good';
      box.replaceChildren(el('p', {}, el('strong', { text: `You are about to make this DAO at ${account}. These rules can never change:` })),
        el('ul', {}, ...describeSettings(settings, meta).map((l) => el('li', { text: l }))));
      $('deploy').textContent = 'Make the DAO';
      say('deploy-status', 'Read the rules, then press Make the DAO. Kondor opens twice.', 'ok');
      return;
    }
    if (!state.bytecode) state.bytecode = await loadCode();
    const r = await deployDao({
      provider: provider(net), nodeUrl: net.rpc, signer: kondorSigner(account, account), bytecode: state.bytecode, network: net.network, form,
      verified: verifiedList(), allowUnverified: $('deploy-unverified-ok').checked,
      onStep: (s) => { step = s; say('deploy-status', { ...STEPS, check: 'Checking the network, the new account and the token…', confirm: 'Checking the DAO on the chain…' }[s] ?? s); },
    });
    unreviewDeploy();
    $('dao').value = r.dao;
    forgetDao();
    await openDao();
    await showProposals([], state.dao);
    $('share-link').textContent = shareLink(net, r.dao);
    $('share-box').hidden = false;
    say('deploy-status', `Done: the DAO is at ${r.dao} (block ${r.blockNumber}). Its address is filled in above. Share the link under section 2 with your holders.`, 'ok');
  } catch (e) {
    say('deploy-status', describeError(e, step), 'bad');
    unreviewDeploy();
  } finally {
    setBusy(false);
  }
});

// ---------- start ----------

$('network').addEventListener('change', () => {
  $('custom-row').hidden = $('network').value !== 'custom';
  forgetDao();
  unreviewDeploy();
});
for (const id of ['dao', 'custom-url', 'wallet']) $(id).addEventListener('input', forgetDao);
for (const id of ['title', 'link', 'days', 'delay', 'unverified-ok']) $(id).addEventListener('input', unreviewPropose);
for (const id of ['new-name', 'new-token', 'new-threshold', 'new-quorum', 'new-min', 'new-max', 'new-pass', 'deploy-account', 'deploy-confirm', 'deploy-unverified-ok']) $(id).addEventListener('input', unreviewDeploy);
$('fingerprint').textContent = TEMPLATE_SHA256;

// ?network=local or ?rpc=http://127.0.0.1:port; ?dao=1...; ?proposal=3 opens a vote.
const params = new URLSearchParams(location.search);
if (params.get('network') === 'local') $('network').value = 'local';
if (params.get('rpc')) {
  $('network').value = 'custom';
  $('custom-url').value = params.get('rpc').slice(0, 200);
}
$('custom-row').hidden = $('network').value !== 'custom';
if (ADDRESS.test(params.get('dao') ?? '')) $('dao').value = params.get('dao');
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
      await showProposals([await readProposal({ provider: provider(dao.net), address: dao.address, id: BigInt($('proposal-id').value) })], dao);
    });
  }
  else $('open-dao').click();
}
