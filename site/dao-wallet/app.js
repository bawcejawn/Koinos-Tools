// DAO wallet page. Builds each action here, has the person's own wallet (Kondor or Pocket Signer) sign it, checks
// what was signed, and sends it. This file never sees a private key. Everything from the chain, a file or the person
// is shown with textContent, never as HTML. Mainnet stays off until the contract passed its audits (MAINNET_READY).

import { TimeoutProvider } from '../lib/tools/koilib-fixes/src/index.js';
import {
  ADDRESS, DAO_WALLET_ABI, MAINNET_OFF, MAINNET_READY, NETWORKS, TEMPLATE_SHA256, UNVERIFIED_RISK, capProblem, deployDaoWallet, describeError,
  describeProposal, describeRules, formatAmount, largestPayment, listProposals, parseAmount, readBallot, readDaoWallet, readProposal,
  readProposeForm, readSetupForm, readSpending, readTokenMeta, readTreasury, sendAction, sha256Hex, unlocksAt, unverifiedTokens, HOUR_MS,
} from '../lib/tools/dao-wallet/src/dao-wallet.js';
import { kondorAccounts, walletReady, walletSigner } from '../assets/wallet.js';

const $ = (id) => document.getElementById(id);
const timeLeftWords = (ms) => (ms >= 2 * HOUR_MS ? `about ${Math.ceil(ms / HOUR_MS)} hours` : `about ${Math.max(1, Math.ceil(ms / 60_000))} minutes`);
const state = { accounts: [], busy: false, bytecode: null, metas: {}, verified: {}, dw: null, armed: null, proposeReviewed: null, setupReviewed: null, older: null };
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

const LOCKED_WHILE_BUSY = ['connect', 'open', 'recent', 'older', 'read-proposal', 'propose', 'setup', 'network', 'dao-wallet', 'custom-url', 'wallet', 'setup-account'];
function setBusy(busy) {
  state.busy = busy;
  for (const id of LOCKED_WHILE_BUSY) $(id).disabled = busy;
  for (const b of document.querySelectorAll('#proposals button')) b.disabled = busy;
}

// ---------- network and DAO wallet ----------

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

function showWhere() {
  const mainnet = $('network').value === 'mainnet';
  const line = document.querySelector('.where');
  if (mainnet && !MAINNET_READY) {
    line.replaceChildren('🔌 The DAO wallet is ', el('strong', { text: 'not open on Koinos mainnet yet' }),
      ': its contract is waiting for its audits. Pick ', el('em', { text: 'Local test chain' }), ' in step 1 to try it with fake coins (',
      el('a', { href: '../local-chain/', text: 'how to start one' }), ').');
  } else {
    line.replaceChildren('🔌 Works on ', el('strong', { text: mainnet ? 'Koinos mainnet' : 'a test chain' }), ' with your own wallet.',
      mainnet ? ' Want to practise first? Pick Local test chain in step 1.' : '');
  }
}

function walletAddress() {
  const address = $('dao-wallet').value.trim();
  if (!ADDRESS.test(address)) throw new Error('Paste the DAO wallet address first (step 1), or make one in step 2.');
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

// Everything shown or armed belongs to one network, DAO wallet and person: when one changes, forget it.
function forget() {
  state.dw = null;
  state.armed = null;
  state.older = null;
  for (const id of ['rules', 'treasury', 'proposals']) $(id).replaceChildren();
  $('risk-row').hidden = true;
  $('share-box').hidden = true;
  $('older').hidden = true;
  say('vote-status', '');
  unreviewPropose();
}

async function showTreasury(dw) {
  const t = await readTreasury({ provider: provider(dw.net), address: dw.address, token: dw.info.token });
  const payments = await readSpending({ provider: provider(dw.net), address: dw.address, token: dw.info.token }).catch(() => []);
  const head = await provider(dw.net).getHeadInfo().catch(() => null);
  const now = Number(head?.head_block_time ?? Date.now());
  const amount = (v) => (dw.meta ? `${formatAmount(v, dw.meta.decimals)} ${dw.meta.symbol}` : `${v} base units`);
  const most = largestPayment({ treasury: t.treasury, payments, info: dw.info, now });
  $('treasury').replaceChildren(el('div', { class: 'answer' },
    el('p', {}, el('strong', { text: `Treasury: ${amount(t.treasury)}` })),
    el('ul', {},
      el('li', { text: `Locked for votes (never spendable): ${amount(t.locked)}.` }),
      el('li', { text: `The biggest payment of it a vote could pay now: ${amount(most)}.` }),
      el('li', { text: `Send tokens to ${dw.address} to fill it. Other tokens it holds can be paid out the same way.` }))));
}

async function openWallet() {
  const net = pickNetwork();
  const address = walletAddress();
  const d = await readDaoWallet({ nodeUrl: net.rpc, provider: provider(net), address });
  if (!d.ok) throw new Error(`${d.reason} Its votes are not shown.`);
  const meta = await tokenMeta(d.info.token, net).catch(() => undefined);
  const risky = unverifiedTokens([d.info.token], net.network, verifiedList()).length > 0;
  state.dw = { net, address, info: d.info, meta, risky };
  const box = el('div', { class: risky ? 'answer danger' : 'answer good' }, el('p', {}, el('strong', { text: `${plain(d.info.name)}: a DAO wallet nobody can change.` })),
    el('ul', {}, ...describeRules(d.info, meta).map((l) => el('li', { text: l })), el('li', { text: `Token that votes: ${d.info.token}` }),
      el('li', { text: `Payments asked for so far: ${d.info.proposalCount}.` })));
  if (risky) box.append(el('p', { class: 'hint', text: `Warning: the voting token is not on the verified token list. ${UNVERIFIED_RISK}` }));
  $('rules').replaceChildren(box);
  $('risk-row').hidden = !risky;
  await showTreasury(state.dw).catch(() => $('treasury').replaceChildren(el('p', { class: 'hint', text: 'The treasury did not load: press Open again.' })));
  return state.dw;
}

async function current() {
  const net = pickNetwork();
  const address = $('dao-wallet').value.trim();
  if (state.dw && state.dw.net.rpc === net.rpc && state.dw.address === address) return state.dw;
  return openWallet();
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

// ---------- the wallet ----------

function signerFor(address, contract) {
  const inner = walletSigner(address);
  const abis = contract ? { [contract]: JSON.parse(JSON.stringify(DAO_WALLET_ABI)) } : {};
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
  for (const [id, first] of [['wallet', 'Pick your wallet'], ['setup-account', 'Pick the NEW account']]) {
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
    say('open-status', 'Kondor was not found. Install the Kondor extension, reload this page, and try again.', 'bad');
    return;
  }
  setBusy(true);
  say('open-status', 'Waiting for Kondor…');
  try {
    const accounts = await withTimeout(kondorAccounts().catch((e) => { throw fromWallet(e); }), 120_000, 'Kondor did not answer. Install or unlock Kondor, reload this page and try again.');
    state.accounts = (Array.isArray(accounts) ? accounts : [])
      .filter((a) => ADDRESS.test(String(a?.address)))
      .map((a) => ({ address: String(a.address), name: String(a.name ?? '').replace(/[^\x20-\x7e]/g, '').slice(0, 40) }));
    if (!state.accounts.length) throw new Error('Kondor did not share an account.');
    fillAccounts();
    $('connected').textContent = `${state.accounts.length} account${state.accounts.length === 1 ? '' : 's'} shared.`;
    say('open-status', 'Connected. Pick your wallet.', 'ok');
  } catch (e) {
    say('open-status', describeError(e, 'connect'), 'bad');
  } finally {
    setBusy(false);
  }
});

function me() {
  const w = $('wallet').value;
  if (!w || !walletReady() || !state.accounts.some((a) => a.address === w)) throw new Error('Press Connect Kondor and pick your wallet first (step 1).');
  return w;
}

const STEPS = {
  check: 'Checking the network, the DAO wallet and its token…',
  estimate: 'Your wallet opens for a free test run: the node tries a signed test copy and does not put it in a block. Accept it to measure the Mana…',
  sign: 'Your wallet opens again: this is the real one. Accept it…',
  send: 'Sending…',
  wait: 'Sent. Waiting for the next block…',
  confirm: 'Reading it back from the chain…',
};

function shareLink(net, address, id) {
  const u = new URL(location.href);
  u.search = '';
  u.hash = '';
  if (net.key === 'local') u.searchParams.set('network', 'local');
  if (net.key === 'custom') u.searchParams.set('rpc', net.rpc);
  u.searchParams.set('wallet', address);
  if (id) u.searchParams.set('proposal', String(id));
  return u.toString();
}

// ---------- proposals ----------

async function proposalCard(p, ctx) {
  const { info, meta, net, address } = ctx.dw;
  const payMeta = await tokenMeta(p.payToken, net).catch(() => undefined);
  const w = describeProposal(p, info, meta, payMeta, ctx.now);
  const card = el('div', { class: `answer ${['voting', 'waiting', 'payable', 'paid'].includes(w.stage) ? 'good' : ''}` },
    el('p', {}, el('strong', { text: w.status })),
    el('ul', {}, ...w.lines.map((l) => el('li', { text: l }))));
  if (p.payToken !== info.token && !state.verified[p.payToken] && net.key === 'mainnet') card.append(el('p', { class: 'hint', text: `The token to pay is not on the verified token list. ${UNVERIFIED_RISK}` }));
  if (w.stage === 'payable' || w.stage === 'voting' || w.stage === 'waiting') {
    const t = await readTreasury({ provider: provider(net), address, token: p.payToken }).catch(() => null);
    const payments = await readSpending({ provider: provider(net), address, token: p.payToken }).catch(() => null);
    if (t && payments) {
      const problem = capProblem({ amount: p.payAmount, treasury: t.treasury, payments, info, now: ctx.now });
      if (problem) card.append(el('p', { class: 'hint bad', text: `Pay would be refused now: ${problem}` }));
    }
  }
  let ballot = { choice: 'none', locked: 0n };
  const mine = ctx.viewer === p.proposer && p.bond > 0n; // the bond is still locked
  if (ctx.viewer) {
    ballot = await readBallot({ provider: provider(net), address, id: p.id, voter: ctx.viewer }).catch(() => ballot);
    const amount = meta ? `${formatAmount(ballot.locked, meta.decimals)} ${meta.symbol}` : `${ballot.locked} base units`;
    card.append(el('p', { class: 'hint', text: ballot.locked > 0n ? `You locked ${amount} and vote ${ballot.choice}.` : ballot.choice !== 'none' ? `You voted ${ballot.choice} and took your tokens back.` : 'You have not voted on this one.' }));
    if (mine) card.append(el('p', { class: 'hint', text: `Your bond of ${meta ? `${formatAmount(p.bond, meta.decimals)} ${meta.symbol}` : p.bond} comes back after the waiting time.` }));
  }
  const row = el('div', { class: 'row' });
  if (ctx.viewer && (w.stage === 'voting' || w.stage === 'waiting')) {
    const choice = el('select', { class: 'choice', 'aria-label': 'Your vote' }, ...(w.stage === 'waiting'
      ? [el('option', { value: 'no', text: 'No (stop this payment)' })]
      : [el('option', { value: 'yes', text: 'Yes' }), el('option', { value: 'no', text: 'No' }), el('option', { value: 'abstain', text: 'Abstain' })]));
    if (w.stage === 'voting' && ballot.choice !== 'none') choice.value = ballot.choice;
    const amount = el('input', { class: 'amount', type: 'text', inputmode: 'decimal', placeholder: ballot.locked > 0n ? 'more tokens (optional)' : 'tokens to lock', autocomplete: 'off', maxlength: '30', 'aria-label': 'Tokens to lock' });
    row.append(choice, amount, actionButton('Vote', 'vote', p, ctx, () => ({ choice: choice.value, amount: amount.value.trim() })));
  }
  const unlocked = ctx.now < p.end ? ctx.now + HOUR_MS < p.end : ctx.now >= unlocksAt(p, info, ballot);
  if (ctx.viewer && unlocked && (ballot.locked > 0n || (mine && ctx.now >= p.end))) row.append(actionButton('Take tokens back', 'withdraw', p, ctx, () => ({})));
  else if (ctx.viewer && (ballot.locked > 0n || mine) && ctx.now >= p.end) card.append(el('p', { class: 'hint', text: `Your tokens can come back in ${timeLeftWords(unlocksAt(p, info, ballot) - ctx.now)}.` }));
  if (ctx.viewer && w.stage === 'payable') row.append(actionButton('Pay', 'pay', p, ctx, () => ({})));
  if (row.childNodes.length) card.append(row);
  return card;
}

function actionButton(label, action, p, ctx, read) {
  const b = el('button', { type: 'button', class: action === 'withdraw' ? 'secondary' : '', text: label });
  b.addEventListener('click', async () => {
    if (state.busy) return;
    const input = read();
    const { meta, net, address, info, risky } = ctx.dw;
    if (action === 'vote' && input.amount && input.amount !== '0') {
      try {
        if (!meta) throw new Error('the voting token could not be read');
        input.add = parseAmount(input.amount, meta.decimals);
      } catch (e) {
        say('vote-status', `Tokens to lock: ${e.message}.`, 'bad');
        return;
      }
    } else if (action === 'vote') input.add = 0n;
    if (risky && !$('unverified-ok').checked) {
      say('vote-status', `Tick "I understand the risk" under the rules first. ${UNVERIFIED_RISK}`, 'bad');
      return;
    }
    const key = JSON.stringify([net.rpc, address, ctx.viewer, action, String(p.id), input.choice ?? '', String(input.add ?? '')]);
    if (state.armed !== key) {
      state.armed = key;
      b.textContent = `${label}: press again to send`;
      const payMeta = await tokenMeta(p.payToken, net).catch(() => undefined);
      const pay = payMeta ? `${formatAmount(p.payAmount, payMeta.decimals)} ${payMeta.symbol}` : `${p.payAmount} base units of ${p.payToken}`;
      const words = {
        vote: `You vote ${input.choice} on proposal ${p.id}${input.add ? ` and lock ${formatAmount(input.add, meta.decimals)} ${meta.symbol} more` : ''}. Locked tokens stay locked until the vote is over (on a passed vote, until its waiting time ends). In the last hour of a vote they can't be taken back.`,
        withdraw: ctx.now < p.end ? `Your tokens come back and your vote on ${p.id} is removed.` : `Your tokens come back. Your vote on ${p.id} still counts.`,
        pay: `The DAO wallet sends ${pay} to ${p.payTo}, as proposal ${p.id} asked. You pay only the Mana.`,
      }[action];
      say('vote-status', `Check before you sign: ${words} Press "${label}" again to open your wallet.`, 'ok');
      return;
    }
    state.armed = null;
    let step = 'start';
    setBusy(true);
    try {
      const who = me();
      if (who !== ctx.viewer) throw new Error('The wallet changed since this proposal was shown. Read it again.');
      const r = await sendAction({
        provider: provider(net), nodeUrl: net.rpc, signer: signerFor(who, address), contract: address, network: net.network,
        action, id: p.id, choice: input.choice, amount: input.amount,
        expect: { token: info.token, title: p.title, payTo: p.payTo, payToken: p.payToken, payAmount: p.payAmount, ...(action === 'vote' ? { add: input.add } : {}) },
        verified: verifiedList(), allowUnverified: $('unverified-ok').checked,
        onStep: (s) => { step = s; say('vote-status', STEPS[s] ?? s); },
      });
      if (r.proposal) await showProposals([r.proposal], ctx.dw);
      await showTreasury(ctx.dw).catch(() => {});
      say('vote-status', {
        vote: `Done: your vote on ${p.id} is in (block ${r.blockNumber}).`,
        withdraw: `Done: your tokens are back (block ${r.blockNumber}).`,
        pay: `Done: paid, as proposal ${p.id} asked (block ${r.blockNumber}).`,
      }[action], 'ok');
    } catch (e) {
      say('vote-status', describeError(e, step), 'bad');
      b.textContent = label;
    } finally {
      setBusy(false);
    }
  });
  return b;
}

async function showProposals(list, dw) {
  state.armed = null;
  const head = await provider(dw.net).getHeadInfo().catch(() => null);
  const now = Number(head?.head_block_time ?? Date.now());
  const ctx = { dw, now, viewer: state.accounts.some((a) => a.address === $('wallet').value) ? $('wallet').value : '' };
  const cards = [];
  for (const p of list) cards.push(await proposalCard(p, ctx));
  $('proposals').replaceChildren(...(cards.length ? cards : [el('p', { text: 'No payments asked for yet.' })]));
  state.older = list.length > 1 && list.at(-1).id > 1n ? { dw, from: list.at(-1).id - 1n } : null;
  $('older').hidden = !state.older;
  $('share-box').hidden = list.length !== 1;
  if (list.length === 1) $('share-link').textContent = shareLink(dw.net, dw.address, list[0].id);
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

$('open').addEventListener('click', () => run('open-status', async () => {
  forget();
  const dw = await openWallet();
  await showProposals(await listProposals({ provider: provider(dw.net), address: dw.address, limit: 10 }), dw);
}));

$('recent').addEventListener('click', () => run('vote-status', async () => {
  const dw = await current();
  await showProposals(await listProposals({ provider: provider(dw.net), address: dw.address, limit: 20 }), dw);
}));

$('older').addEventListener('click', () => run('vote-status', async () => {
  const dw = await current();
  if (!state.older || state.older.dw !== dw) throw new Error('Press Newest first.');
  await showProposals(await listProposals({ provider: provider(dw.net), address: dw.address, start: state.older.from, limit: 20 }), dw);
}));

$('read-proposal').addEventListener('click', () => run('vote-status', async () => {
  const text = $('proposal-id').value.trim();
  if (!/^\d{1,19}$/.test(text) || text === '0') throw new Error('Type a proposal number, like 3.');
  const dw = await current();
  await showProposals([await readProposal({ provider: provider(dw.net), address: dw.address, id: BigInt(text) })], dw);
}));

// ---------- ask for a payment ----------

function proposeForm() {
  return {
    title: $('title').value, link: $('link').value, payToken: $('pay-token').value.trim(), payTo: $('pay-to').value.trim(), amount: $('pay-amount').value,
    days: $('days').value, startDelayHours: $('delay').value,
  };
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
    const dw = await current();
    if (dw.net.key === 'mainnet' && !MAINNET_READY) throw new Error(MAINNET_OFF);
    const who = me();
    const form = proposeForm();
    const payMeta = ADDRESS.test(form.payToken) ? await tokenMeta(form.payToken, dw.net).catch(() => undefined) : undefined;
    const { args, problems } = readProposeForm({ ...form, proposer: who }, dw.info, payMeta, dw.address);
    if (dw.risky && !$('unverified-ok').checked) problems.push(`${UNVERIFIED_RISK} Tick the box under the rules if you are sure.`);
    if (problems.length) throw new Error(problems.join(' '));
    const key = JSON.stringify({ net: dw.net.rpc, address: dw.address, who, form });
    if (state.proposeReviewed !== key) {
      state.proposeReviewed = key;
      state.proposeArgs = args;
      const bond = dw.info.proposalThreshold;
      const box = $('propose-review');
      box.className = 'answer good';
      box.replaceChildren(el('p', {}, el('strong', { text: `Check before you sign: you ask ${plain(dw.info.name)} to vote on this payment:` })), el('ul', {},
        el('li', { text: `"${args.title}"` }),
        el('li', { text: `Pays ${formatAmount(BigInt(args.pay_amount), payMeta.decimals)} ${payMeta.symbol} to ${args.pay_to}.` }),
        args.link ? el('li', { text: `Details: ${args.link}` }) : null,
        el('li', { text: `Voting starts ${args.start_delay_hours ? `in ${args.start_delay_hours} hour${args.start_delay_hours === 1 ? '' : 's'}` : 'now'} and lasts ${args.days} day${args.days === 1 ? '' : 's'}; then a ${dw.info.delayHours}-hour waiting time.` }),
        bond > 0n ? el('li', { text: `You lock ${dw.meta ? `${formatAmount(bond, dw.meta.decimals)} ${dw.meta.symbol}` : bond} as a bond; it comes back after the waiting time.` }) : null,
        el('li', { text: 'Nobody can change or delete it afterwards, including you.' })));
      $('propose').textContent = 'Send';
      say('propose-status', 'Read the summary, then press Send. Your wallet opens twice.', 'ok');
      return;
    }
    const r = await sendAction({
      provider: provider(dw.net), nodeUrl: dw.net.rpc, signer: signerFor(who, dw.address), contract: dw.address, network: dw.net.network,
      action: 'propose', form, expect: { token: dw.info.token, args: state.proposeArgs }, verified: verifiedList(), allowUnverified: $('unverified-ok').checked,
      onStep: (s) => { step = s; say('propose-status', STEPS[s] ?? s); },
    });
    unreviewPropose();
    if (r.proposal) {
      $('proposal-id').value = String(r.proposal.id);
      await showProposals([r.proposal], dw);
      say('propose-status', `Done: proposal ${r.proposal.id} is on the chain (block ${r.blockNumber}). Share the link under step 3.`, 'ok');
    } else {
      say('propose-status', `Sent (block ${r.blockNumber}). Press Newest to see it.`, 'ok');
    }
  } catch (e) {
    say('propose-status', describeError(e, step), 'bad');
    unreviewPropose();
  } finally {
    setBusy(false);
  }
});

// ---------- make a new DAO wallet ----------

function setupForm() {
  return {
    name: $('new-name').value, token: $('new-token').value.trim(), threshold: $('new-threshold').value, quorum: $('new-quorum').value,
    minDays: $('new-min').value, maxDays: $('new-max').value, passPercent: $('new-pass').value, delayHours: $('new-delay').value,
    payWindowDays: $('new-window').value, capPercent: $('new-cap').value, monthCapPercent: $('new-month').value,
  };
}

function unreviewSetup() {
  state.setupReviewed = null;
  $('setup-review').replaceChildren();
  $('setup-review').className = '';
  $('setup').textContent = 'Review';
}

async function loadCode() {
  const res = await fetch('../lib/dao-wallet/dao-wallet.wasm');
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

$('setup').addEventListener('click', async () => {
  if (state.busy) return;
  let step = 'start';
  setBusy(true);
  try {
    const net = pickNetwork();
    if (net.key === 'mainnet' && !MAINNET_READY) throw new Error(MAINNET_OFF);
    const account = $('setup-account').value;
    if (!account || !state.accounts.some((a) => a.address === account)) throw new Error('Press Connect Kondor, share the NEW account, and pick it.');
    if (account === $('wallet').value) throw new Error('Pick a NEW account, not your own wallet.');
    if (!$('setup-confirm').checked) throw new Error('Tick "I understand this new account can never be used for anything else" first.');
    const form = setupForm();
    const meta = ADDRESS.test(form.token) ? await tokenMeta(form.token, net).catch(() => undefined) : undefined;
    const { args, problems } = readSetupForm(form, meta);
    const risky = unverifiedTokens([form.token], net.network, verifiedList()).length > 0;
    if (risky && !$('setup-unverified-ok').checked) problems.push(`The token is not on the verified list. ${UNVERIFIED_RISK} Tick the box above the button if you are sure.`);
    if (problems.length) throw new Error(problems.join(' '));
    const key = JSON.stringify({ net: net.rpc, account, form });
    if (state.setupReviewed !== key) {
      state.setupReviewed = key;
      state.setupArgs = args;
      const info = {
        name: args.name, token: args.token, proposalThreshold: BigInt(args.proposal_threshold), quorum: BigInt(args.quorum), minDays: args.min_days, maxDays: args.max_days,
        passBps: args.pass_bps, delayHours: args.delay_hours, payWindowDays: args.pay_window_days, capBps: args.cap_bps, monthCapBps: args.month_cap_bps,
      };
      const box = $('setup-review');
      box.className = 'answer good';
      box.replaceChildren(el('p', {}, el('strong', { text: `Check before you sign: ${account} becomes this DAO wallet. Its rules can never change, not even by you:` })),
        el('ul', {}, ...describeRules(info, meta).map((l) => el('li', { text: l })), el('li', { text: `Token that votes: ${args.token}` })));
      $('setup').textContent = 'Set up';
      say('setup-status', 'Read the rules, then press Set up. Your wallet opens twice, for the new account.', 'ok');
      return;
    }
    if (!state.bytecode) state.bytecode = await loadCode();
    const r = await deployDaoWallet({
      provider: provider(net), nodeUrl: net.rpc, signer: signerFor(account, account), bytecode: state.bytecode, network: net.network, form,
      expect: state.setupArgs, verified: verifiedList(), allowUnverified: $('setup-unverified-ok').checked,
      onStep: (s) => { step = s; say('setup-status', { ...STEPS, check: 'Checking the network, the new account and the token…', confirm: 'Checking the DAO wallet on the chain…' }[s] ?? s); },
    });
    unreviewSetup();
    $('dao-wallet').value = r.contract;
    forget();
    await openWallet();
    await showProposals([], state.dw);
    $('share-link').textContent = shareLink(net, r.contract);
    $('share-box').hidden = false;
    say('setup-status', `Done: your DAO wallet is at ${r.contract} (block ${r.blockNumber}). It is open in step 1: send it tokens and share the link in step 3.`, 'ok');
  } catch (e) {
    say('setup-status', describeError(e, step), 'bad');
    unreviewSetup();
  } finally {
    setBusy(false);
  }
});

// ---------- start ----------

$('network').addEventListener('change', () => {
  $('custom-row').hidden = $('network').value !== 'custom';
  showWhere();
  forget();
  unreviewSetup();
});
for (const id of ['dao-wallet', 'custom-url', 'wallet']) $(id).addEventListener('input', forget);
for (const id of ['custom-url', 'setup-account']) $(id).addEventListener('input', unreviewSetup);
for (const id of ['title', 'link', 'pay-token', 'pay-to', 'pay-amount', 'days', 'delay', 'unverified-ok']) $(id).addEventListener('input', unreviewPropose);
for (const id of ['new-name', 'new-token', 'new-threshold', 'new-quorum', 'new-min', 'new-max', 'new-pass', 'new-delay', 'new-window', 'new-cap', 'new-month', 'setup-unverified-ok', 'setup-confirm']) $(id).addEventListener('input', unreviewSetup);
$('fingerprint').textContent = TEMPLATE_SHA256;

// ?network=local or ?rpc=http://127.0.0.1:port; ?wallet=1... opens a DAO wallet; ?proposal=3 reads one proposal.
const params = new URLSearchParams(location.search);
if (params.get('network') === 'local') $('network').value = 'local';
if (params.get('rpc')) {
  $('network').value = 'custom';
  $('custom-url').value = params.get('rpc').slice(0, 200);
}
$('custom-row').hidden = $('network').value !== 'custom';
showWhere();
if (ADDRESS.test(params.get('wallet') ?? '')) $('dao-wallet').value = params.get('wallet');
if (/^\d{1,19}$/.test(params.get('proposal') ?? '')) $('proposal-id').value = params.get('proposal');
loadTokenList();
if ($('dao-wallet').value) {
  // A link to someone else's node is not opened by itself (it would tell that node you visited): press Open.
  let local = $('network').value !== 'custom';
  try {
    local ||= ['127.0.0.1', 'localhost'].includes(new URL($('custom-url').value).hostname);
  } catch {
    local = false;
  }
  if (!local) say('open-status', 'This link uses another node. Check its address in step 1, then press Open.');
  else if ($('proposal-id').value) {
    run('vote-status', async () => {
      const dw = await current();
      await showProposals([await readProposal({ provider: provider(dw.net), address: dw.address, id: BigInt($('proposal-id').value) })], dw);
    });
  } else $('open').click();
}
