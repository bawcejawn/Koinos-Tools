// Community polls page. Builds each action here, has the person's own Kondor wallet sign it, checks what was signed,
// and sends it. This file never sees a private key. Everything from the chain, a file or the person is shown with
// textContent, never as HTML.

import { TimeoutProvider } from '../lib/tools/koilib-fixes/src/index.js';
import {
  ADDRESS, NETWORKS, NEW_POLLS_ON_MAINNET, PAUSED_NOTE, POLLS_ABI, TEMPLATE_SHA256, UNVERIFIED_RISK, deployPoll, describeError, describeItem, describePoll,
  listItems, readItem, readOpenForm, readPoll, readSetupForm, readTokenMeta, readVote, sendPollAction, sha256Hex, unverifiedTokens,
} from '../lib/tools/community-polls/src/polls.js';
import { countAgain, describeRecount } from '../lib/tools/community-polls/src/recount.js';
import { createReader } from '../lib/tools/kit/src/chain-read.js';
import { kondorAccounts, walletReady, walletSigner } from '../assets/wallet.js';
import { isNetworkError, OFFLINE } from '../assets/errors.js';
import { networkLine, payerPicker, signSteps, nextNeeds } from '../assets/setup-help.js';
import { readSetupMana } from '../lib/tools/token-lock/src/setup-mana.js';

const $ = (id) => document.getElementById(id);
const state = { accounts: [], busy: false, bytecode: null, metas: {}, verified: {}, poll: null, armed: null, openReviewed: null, deployReviewed: null, ownerArmed: null, older: null };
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

const LOCKED_WHILE_BUSY = ['connect', 'open-poll', 'recent', 'older', 'read-item', 'open-item', 'deploy', 'network', 'poll', 'custom-url', 'wallet',
  'deploy-account', 'new-owner', 'set-rule', 'propose-owner', 'accept-owner'];
// Making a new poll is off on mainnet until the next build of the poll code (deployPoll refuses it too).
const paused = () => !NEW_POLLS_ON_MAINNET && $('network').value === 'mainnet';
function showPaused() {
  $('paused-note').textContent = paused() ? PAUSED_NOTE : '';
  $('paused-note').hidden = !paused();
  $('deploy').disabled = state.busy || paused();
}

function setBusy(busy) {
  state.busy = busy;
  for (const id of LOCKED_WHILE_BUSY) $(id).disabled = busy;
  showPaused();
  for (const b of document.querySelectorAll('#items button')) b.disabled = busy;
}

// ---------- network and poll ----------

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

// Everything shown or armed belongs to one network, poll and wallet: when one changes, forget it.
function forgetPoll() {
  state.poll = null;
  state.armed = null;
  state.ownerArmed = null;
  state.older = null;
  $('about').replaceChildren();
  $('items').replaceChildren();
  $('risk-row').hidden = true;
  $('share-box').hidden = true;
  $('older').hidden = true;
  say('vote-status', '');
  unreviewOpen();
}

// Opens the poll at the address: checks it is a Koinos Tools poll set up the safe way, and shows who runs it.
async function openPoll() {
  const net = pickNetwork();
  const address = $('poll').value.trim();
  if (!ADDRESS.test(address)) throw new Error('Paste the poll address first (step 1).');
  const p = await readPoll({ nodeUrl: net.rpc, provider: provider(net), address });
  if (!p.ok) throw new Error(`${p.reason} Its questions are not shown.`);
  state.poll = { net, address, settings: p.settings };
  const box = el('div', { class: `answer ${p.proven ? 'good' : 'unsure'}` },
    el('p', {}, el('strong', { text: `${plain(p.settings.name)}: a Koinos Tools community poll.` })),
    el('ul', {}, ...describePoll(p.settings, p.proven).map((l) => el('li', { text: l }))));
  $('about').replaceChildren(box);
  $('poll-sample')?.remove(); // a real one from here on
  $('poll-try')?.remove();
  return state.poll;
}

async function currentPoll() {
  const net = pickNetwork();
  const address = $('poll').value.trim();
  if (state.poll && state.poll.net.rpc === net.rpc && state.poll.address === address) return state.poll;
  return openPoll();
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

function kondorSigner(address, poll) {
  const inner = walletSigner(address);
  const abis = poll ? { [poll]: JSON.parse(JSON.stringify(POLLS_ABI)) } : {};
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
  for (const [id, first] of [['wallet', 'Pick your wallet'], ['deploy-account', 'Pick the NEW account'], ['new-owner', 'Pick the owner wallet']]) {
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
  if (!w || !walletReady() || !state.accounts.some((a) => a.address === w)) throw new Error('Press Connect Kondor and pick your wallet first (step 1).');
  return w;
}

const STEPS = {
  check: 'Checking the network, the poll and the question…',
  estimate: 'Kondor opens for a free test run: the node tries a signed test copy and does not put it in a block. Accept it to measure the Mana…',
  sign: 'Kondor opens again: this is the real one. Accept it…',
  send: 'Sending…',
  wait: 'Sent. Waiting for the next block…',
  confirm: 'Reading it back from the chain…',
};

function shareLink(net, poll, id) {
  const u = new URL(location.href);
  u.search = '';
  u.hash = '';
  if (net.key === 'local') u.searchParams.set('network', 'local');
  if (net.key === 'custom') u.searchParams.set('rpc', net.rpc);
  u.searchParams.set('poll', poll);
  if (id) u.searchParams.set('item', String(id));
  return u.toString();
}

const verified = (token) => unverifiedTokens([token], state.poll?.net.network ?? 'mainnet', verifiedList()).length === 0;

// ---------- questions ----------

async function itemCard(item, ctx) {
  const net = ctx.poll.net;
  const meta = item.mode === 1 ? await tokenMeta(item.token, net).catch(() => undefined) : undefined;
  const words = describeItem(item, meta);
  const card = el('div', { class: 'answer good' }, el('p', {}, el('strong', { text: words.title })),
    ...words.bars.map((b) => el('p', { class: 'poll-bar', text: `${b.text} ` }, el('progress', { max: '100', value: String(b.percent), 'aria-label': b.text }))),
    el('ul', {}, ...[words.voted, ...words.lines.slice(1)].map((l) => el('li', { text: l }))));
  if (item.mode === 1 && !verified(item.token)) {
    card.append(el('p', { class: 'hint', text: `Warning: the token this question counts is not on the verified token list. Voting runs its code in your transaction. ${UNVERIFIED_RISK}` }));
    $('risk-row').hidden = false;
  }
  let vote = { choice: 'none', weight: 0n };
  if (ctx.viewer) {
    vote = await readVote({ provider: provider(net), address: ctx.poll.address, id: item.id, voter: ctx.viewer }).catch(() => vote);
    card.append(el('p', { class: 'hint', text: vote.choice === 'none' ? 'You have not voted on this one.' : `You voted ${vote.choice === 'up' ? '👍 thumbs up' : '👎 thumbs down'}.` }));
    const row = el('div', { class: 'next-actions' });
    if (vote.choice !== 'up' || item.mode === 1) row.append(actionButton(vote.choice === 'up' ? '👍 Count my balance again' : '👍 Thumbs up', 'vote', item, ctx, { choice: 'up' }));
    if (vote.choice !== 'down' || item.mode === 1) row.append(actionButton(vote.choice === 'down' ? '👎 Count my balance again' : '👎 Thumbs down', 'vote', item, ctx, { choice: 'down' }));
    if (vote.choice !== 'none') row.append(actionButton('Take my vote back', 'vote', item, ctx, { choice: 'none' }));
    card.append(row);
  }
  if (item.mode === 1 && item.voters > 0) {
    card.append(el('p', { class: 'notice not-final' }, el('strong', { text: 'Not a final result. ' }),
      'Tokens passed on after a vote can be counted twice. Count everyone again before you act on it: it is free, and nobody signs.'));
    const found = el('div', { class: 'recounted' });
    card.append(el('div', { class: 'next-actions' }, countButton(item, ctx, meta, found)), found);
    const who = el('input', { class: 'recount-voter', type: 'text', placeholder: 'Voter address to recount', autocomplete: 'off', spellcheck: 'false', maxlength: '40', 'aria-label': 'Voter address to recount' });
    card.append(el('details', {}, el('summary', { text: 'Correct one vote on the chain' }),
      el('p', { class: 'hint', text: 'Anyone can do this. It costs a little Mana.' }),
      el('div', { class: 'row' }, who, actionButton('Recount', 'recount', item, ctx, () => ({ voter: who.value.trim() })))));
  }
  return card;
}

// Reads every voter's balance again and shows the true count under the question. Nothing is signed or sent.
function countButton(item, ctx, meta, box) {
  const b = el('button', { type: 'button', class: 'count-again', text: 'Count everyone again' });
  b.addEventListener('click', async () => {
    if (state.busy) return;
    // The buttons under an older count are replaced: a first press on one of them no longer counts.
    state.armed = null;
    say('vote-status', '');
    setBusy(true);
    const line = el('p', { role: 'status', text: 'Finding the voters…' });
    box.replaceChildren(line);
    try {
      const { net, address } = ctx.poll;
      const result = await countAgain({
        reader: createReader({ network: 'custom', nodes: [net.rpc] }), poll: address,
        readItem: () => readItem({ provider: provider(net), address, id: item.id }), onStep: (text) => { line.textContent = text; },
      });
      const words = describeRecount(result, meta, item);
      const list = el('ul', { class: 'findings' }, ...result.changed.slice(0, 50).map((v) => el('li', { class: 'finding' },
        `${v.choice === 'up' ? '👍' : '👎'} ${v.voter}: counted ${words.amount(v.was)}, holds ${words.amount(v.now)} now. `,
        actionButton('Correct it', 'recount', item, ctx, { voter: v.voter }))));
      box.replaceChildren(el('div', { class: `answer ${words.same ? 'good' : 'unsure'}` }, ...words.lines.map((t, i) => (i ? el('p', { text: t }) : el('p', {}, el('strong', { text: t }))))), list);
      if (result.changed.length > 50) box.append(el('p', { class: 'hint', text: `And ${result.changed.length - 50} more.` }));
    } catch (e) {
      box.replaceChildren(el('p', { class: 'result bad', text: describeError(e, 'check') }));
    } finally {
      setBusy(false);
    }
  });
  return b;
}

const VOTE_WORDS = { up: 'This will vote 👍 thumbs up', down: 'This will vote 👎 thumbs down', none: 'This will take your vote back' };

function actionButton(label, action, item, ctx, input) {
  const b = el('button', { type: 'button', class: action === 'vote' && input.choice !== 'none' ? '' : 'secondary', text: label });
  b.addEventListener('click', async () => {
    if (state.busy) return;
    if (!ctx.viewer && action === 'vote') {
      say('vote-status', 'Press Connect Kondor and pick your wallet first (step 1).', 'bad');
      return;
    }
    const args = typeof input === 'function' ? input() : input;
    if (action === 'recount' && !ADDRESS.test(args.voter ?? '')) {
      say('vote-status', 'Type the address of a wallet that voted on this question.', 'bad');
      return;
    }
    const tokenRuns = item.mode === 1 && (action === 'recount' || args.choice !== 'none');
    if (tokenRuns && !verified(item.token) && !$('unverified-ok').checked) {
      say('vote-status', `Tick "I understand the risk" in step 1 first. ${UNVERIFIED_RISK}`, 'bad');
      return;
    }
    const key = JSON.stringify([ctx.poll.net.rpc, ctx.poll.address, ctx.viewer, action, String(item.id), args.choice ?? '', args.voter ?? '']);
    if (state.armed !== key) {
      state.armed = key;
      b.textContent = `${label}: press again to send`;
      const words = action === 'vote' ? `${VOTE_WORDS[args.choice]} on question ${item.id}.` : `This will read the balance of ${args.voter} again on question ${item.id}.`;
      say('vote-status', `${words} Nothing is sent yet: press it again to open Kondor (it costs a little Mana, no tokens).`, 'warn');
      return;
    }
    state.armed = null;
    let step = 'start';
    setBusy(true);
    try {
      const me = wallet();
      if (me !== ctx.viewer) throw new Error('The wallet changed since this question was shown. Read it again.');
      const { net, address, settings } = ctx.poll;
      const r = await sendPollAction({
        provider: provider(net), nodeUrl: net.rpc, signer: kondorSigner(me, address), poll: address, network: net.network,
        action, id: item.id, choice: args.choice, voter: args.voter,
        expect: { poll: address, owner: settings.owner, question: item.question, mode: item.mode, token: item.token },
        verified: verifiedList(), allowUnverified: $('unverified-ok').checked,
        onStep: (s) => { step = s; say('vote-status', STEPS[s] ?? s); },
      });
      if (r.item) await showItems([r.item], ctx.poll);
      say('vote-status', action === 'recount' ? `Done: recounted (block ${r.blockNumber}).` : `Done: ${args.choice === 'none' ? 'your vote is taken back' : `your vote on ${item.id} is in`} (block ${r.blockNumber}).`, 'ok');
    } catch (e) {
      say('vote-status', describeError(e, step), 'bad');
      b.textContent = label;
    } finally {
      setBusy(false);
    }
  });
  return b;
}

async function showItems(list, poll) {
  state.armed = null;
  const ctx = { poll, viewer: state.accounts.some((a) => a.address === $('wallet').value) ? $('wallet').value : '' };
  const cards = [];
  for (const item of list) cards.push(await itemCard(item, ctx));
  $('items').replaceChildren(...(cards.length ? cards : [el('p', { text: 'No questions yet.' })]));
  state.older = list.length > 1 && list.at(-1).id > 1n ? { poll, from: list.at(-1).id - 1n } : null;
  $('older').hidden = !state.older;
  $('share-box').hidden = list.length !== 1;
  if (list.length === 1) {
    $('share-link').textContent = shareLink(poll.net, poll.address, list[0].id);
    $('share-box').hidden = false;
  }
}

// A read that failed, in the plain words every page uses. On the local test chain, no answer nearly always means none is running.
function sayReadFailed(id, error) {
  if (!isNetworkError(error)) return say(id, describeError(error, 'check'), 'bad');
  if ($('network').value !== 'local') return say(id, OFFLINE, 'bad');
  say(id, 'No test chain is answering on this computer. ', 'bad');
  $(id).append(el('a', { href: '../local-chain/', text: 'Start one here' }), ', then try again.');
}
// Another job: what went wrong in the last one is not about this one.
for (const tile of document.querySelectorAll('nav.jobs [data-name]')) tile.addEventListener('click', () => { if (!state.busy && $('setup-status').classList.contains('bad')) say('setup-status', ''); });

// Try the example: the bars move, nothing is sent.
for (const b of document.querySelectorAll('#poll-try [data-try]')) {
  b.addEventListener('click', () => {
    const votes = { up: 18, down: 7 };
    votes[b.dataset.try] += 1;
    for (const side of ['up', 'down']) {
      $(`try-${side}`).textContent = String(votes[side]);
      const bar = $(`try-${side}-bar`);
      bar.max = votes.up + votes.down;
      bar.value = votes[side];
      bar.setAttribute('aria-label', `${votes[side]} of ${votes.up + votes.down} ${side}`);
    }
    $('try-says').textContent = `You voted ${b.dataset.try === 'up' ? '👍' : '👎'}. This is only the example: nothing was sent.`;
  });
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

$('open-poll').addEventListener('click', () => run('setup-status', async () => {
  forgetPoll();
  const poll = await openPoll();
  await showItems(await listItems({ provider: provider(poll.net), address: poll.address, limit: 10 }), poll);
}));

$('recent').addEventListener('click', () => run('vote-status', async () => {
  const poll = await currentPoll();
  await showItems(await listItems({ provider: provider(poll.net), address: poll.address, limit: 20 }), poll);
}));

$('older').addEventListener('click', () => run('vote-status', async () => {
  const poll = await currentPoll();
  if (!state.older || state.older.poll !== poll) throw new Error('Press Newest questions first.');
  await showItems(await listItems({ provider: provider(poll.net), address: poll.address, start: state.older.from, limit: 20 }), poll);
}));

$('read-item').addEventListener('click', () => run('vote-status', async () => {
  const text = $('item-id').value.trim();
  if (!/^\d{1,19}$/.test(text) || text === '0') throw new Error('Type a question number, like 3.');
  const poll = await currentPoll();
  await showItems([await readItem({ provider: provider(poll.net), address: poll.address, id: BigInt(text) })], poll);
}));

// ---------- ask a question ----------

function openForm() {
  return { question: $('question').value, link: $('link').value, mode: $('mode').value, token: $('token').value.trim() };
}

function unreviewOpen() {
  state.openReviewed = null;
  $('open-review').replaceChildren();
  $('open-review').className = '';
  $('open-item').textContent = 'Review';
}

$('mode').addEventListener('change', () => { $('token-row').hidden = $('mode').value !== '1'; });

$('open-item').addEventListener('click', async () => {
  if (state.busy) return;
  let step = 'start';
  setBusy(true);
  try {
    const poll = await currentPoll();
    const me = wallet();
    if (me !== poll.settings.owner) throw new Error('Only the poll\'s owner can ask questions. Pick the owner wallet in step 1.');
    const form = openForm();
    const { args, problems } = readOpenForm(form);
    let meta;
    if (!problems.length && args.mode === 1) {
      meta = await tokenMeta(args.token, poll.net).catch(() => undefined);
      if (!meta) problems.push('Token: that address could not be read as a token on this network.');
      else if (!verified(args.token) && !$('unverified-ok').checked) {
        $('risk-row').hidden = false;
        problems.push(`The token is not on the verified list. ${UNVERIFIED_RISK} Tick the box in step 1 if you are sure.`);
      }
    }
    if (problems.length) throw new Error(problems.join(' '));
    const key = JSON.stringify({ net: poll.net.rpc, poll: poll.address, me, form });
    if (state.openReviewed !== key) {
      state.openReviewed = key;
      const box = $('open-review');
      box.className = 'answer good';
      box.replaceChildren(el('p', {}, el('strong', { text: `You are about to ask this in ${plain(poll.settings.name)} (${poll.address}):` })), el('ul', {},
        el('li', { text: `"${args.question}"` }),
        args.link ? el('li', { text: `Details: ${args.link}` }) : null,
        el('li', { text: args.mode === 1 ? `Votes count each wallet's ${meta.symbol} balance (advisory: anyone can recount).` : 'One wallet, one vote.' }),
        el('li', { text: 'Nobody can delete it. Its rule can change only until the first vote.' })));
      $('open-item').textContent = 'Send';
      say('open-status', 'Read the summary, then press Send. Kondor opens twice.', 'ok');
      return;
    }
    const r = await sendPollAction({
      provider: provider(poll.net), nodeUrl: poll.net.rpc, signer: kondorSigner(me, poll.address), poll: poll.address, network: poll.net.network,
      action: 'open', form, expect: { poll: poll.address, owner: poll.settings.owner }, verified: verifiedList(), allowUnverified: $('unverified-ok').checked,
      onStep: (s) => { step = s; say('open-status', STEPS[s] ?? s); },
    });
    unreviewOpen();
    if (r.poll) state.poll = { ...poll, settings: r.poll.settings };
    if (r.item) {
      $('item-id').value = String(r.item.id);
      await showItems([r.item], state.poll);
      say('open-status', `Done: question ${r.item.id} is open for votes (block ${r.blockNumber}). Share the link shown under it.`, 'ok');
    } else {
      say('open-status', `Sent (block ${r.blockNumber}). Press Newest questions to see it.`, 'ok');
    }
  } catch (e) {
    say('open-status', describeError(e, step), 'bad');
    unreviewOpen();
  } finally {
    setBusy(false);
  }
});

// ---------- owner tools ----------

const OWNER_WORDS = {
  rule: 'The question\'s rule changes (only possible before its first vote).',
  propose_owner: 'The owner role is offered to that wallet; it changes when that wallet accepts.',
  accept_owner: 'You take the owner role of this poll.',
};

function ownerButton(id, action, read = () => ({})) {
  $(id).addEventListener('click', async () => {
    if (state.busy) return;
    let step = 'start';
    const label = $(id).dataset.label ?? $(id).textContent;
    $(id).dataset.label = label;
    setBusy(true);
    try {
      const poll = await currentPoll();
      const me = wallet();
      const args = read();
      const key = JSON.stringify([poll.net.rpc, poll.address, me, action, args]);
      if (state.ownerArmed !== key) {
        state.ownerArmed = key;
        $(id).textContent = `${label}: press again to send`;
        say('owner-status', `${OWNER_WORDS[action]} Press it again to open Kondor.`, 'ok');
        return;
      }
      state.ownerArmed = null;
      const r = await sendPollAction({
        provider: provider(poll.net), nodeUrl: poll.net.rpc, signer: kondorSigner(me, poll.address), poll: poll.address, network: poll.net.network,
        action, ...args, expect: { poll: poll.address, owner: poll.settings.owner }, verified: verifiedList(), allowUnverified: $('unverified-ok').checked,
        onStep: (s) => { step = s; say('owner-status', STEPS[s] ?? s); },
      });
      $(id).textContent = label;
      forgetPoll();
      await openPoll();
      if (r.item) await showItems([r.item], state.poll);
      say('owner-status', `Done (block ${r.blockNumber}).`, 'ok');
    } catch (e) {
      state.ownerArmed = null;
      $(id).textContent = label;
      say('owner-status', describeError(e, step), 'bad');
    } finally {
      setBusy(false);
    }
  });
}

ownerButton('set-rule', 'rule', () => {
  const text = $('rule-item').value.trim();
  if (!/^\d{1,19}$/.test(text) || text === '0') throw new Error('Type a question number, like 3.');
  return { id: BigInt(text).toString(), mode: Number($('rule-mode').value), token: $('rule-token').value.trim() };
});
ownerButton('propose-owner', 'propose_owner', () => ({ newOwner: $('new-owner-address').value.trim() }));
ownerButton('accept-owner', 'accept_owner');

// ---------- make a new poll ----------

function unreviewDeploy() {
  $('new-share-box').hidden = true;
  state.deployReviewed = null;
  $('deploy-review').replaceChildren();
  $('deploy-review').className = '';
  $('deploy').textContent = 'Review';
}

async function loadCode() {
  const res = await fetch('../lib/community-polls/community-polls.wasm');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (await sha256Hex(bytes) !== TEMPLATE_SHA256) throw new Error('its fingerprint does not match');
  return bytes;
}

// Who pays the set-up's Mana, and whether that wallet has enough (read from the chain, before Kondor opens).
const payers = payerPicker({
  select: $('setup-payer'), wallet: $('wallet'), account: $('deploy-account'), cost: $('setup-cost'),
  readCost: async (payer) => {
    state.bytecode ??= await loadCode();
    return readSetupMana({ provider: provider(pickNetwork()), payer, bytecode: state.bytecode, abi: POLLS_ABI });
  },
});
// Another node: read the Mana there.
$('custom-url').addEventListener('change', () => payers.refresh());

$('deploy').addEventListener('click', async () => {
  if (state.busy || paused()) return;
  let step = 'start';
  setBusy(true);
  try {
    const net = pickNetwork();
    const account = $('deploy-account').value;
    if (!account || !state.accounts.some((a) => a.address === account)) throw new Error('Press Connect Kondor, share the NEW account, and pick it.');
    if (!$('deploy-confirm').checked) throw new Error('Tick "I understand this account can never be used for anything else" first.');
    const form = { name: $('new-name').value, owner: $('new-owner').value };
    const { args, problems } = readSetupForm(form);
    if (args.owner === account) problems.push('Pick your own wallet as the owner, and the NEW account as the poll.');
    if (problems.length) throw new Error(problems.join(' '));
    const payer = payers.payer();
    const key = JSON.stringify({ net: net.rpc, account, payer, form });
    if (state.deployReviewed !== key) {
      state.deployReviewed = key;
      const box = $('deploy-review');
      box.className = 'answer good';
      box.replaceChildren(el('p', {}, el('strong', { text: `You are about to make the poll "${args.name}" at ${account}:` })), el('ul', {},
        el('li', { text: `Owner (asks the questions, can hand the role over): ${args.owner}.` }),
        el('li', { text: payer ? `Your wallet ${payer} pays the Mana. Its KOIN stays there; all of it can be sent again once the Mana refills, about 5 days.` : 'The new account pays the Mana, and any KOIN in it stays there for good.' }),
        el('li', { text: 'The poll\'s code is then sealed for good: nobody can change it, not even you.' })));
      $('deploy').textContent = 'Make the poll';
      say('deploy-status', `Read it, then press Make the poll. Kondor asks ${payer ? 4 : 2} times: a free test run, then the real one${payer ? ', each for both accounts' : ''}.`, 'ok');
      return;
    }
    if (!state.bytecode) state.bytecode = await loadCode();
    const r = await deployPoll({
      provider: provider(net), nodeUrl: net.rpc, signer: kondorSigner(account, account), payerSigner: payer ? kondorSigner(payer, account) : undefined, bytecode: state.bytecode, network: net.network, form,
      onStep: (s) => { step = s; say('deploy-status', { ...STEPS, ...signSteps(Boolean(payer)), check: 'Checking the network and the new account…', confirm: 'Checking the poll on the chain…' }[s] ?? s); },
    });
    unreviewDeploy();
    $('poll').value = r.poll;
    forgetPoll();
    await openPoll();
    await showItems([], state.poll);
    $('new-share-link').textContent = shareLink(net, r.poll); // here, so the step and its "Done" stay in sight
    $('new-share-box').hidden = false;
    say('deploy-status', `Done: the poll is at ${r.poll} (block ${r.blockNumber}). Share the link below with your community, and pick Ask a question at the top to ask the first one.`, 'ok');
  } catch (e) {
    say('deploy-status', describeError(e, step), 'bad');
    unreviewDeploy();
  } finally {
    setBusy(false);
  }
});

// ---------- start ----------

nextNeeds('poll', (job) => (job === 'make' || state.poll ? '' : 'Paste a poll address and press Open first. Your community shares it as a link.'));
if (!NEW_POLLS_ON_MAINNET) $('make-tile-note').textContent = 'Opens soon on mainnet, practise now';


$('network').addEventListener('change', () => {
  $('custom-row').hidden = $('network').value !== 'custom';
  forgetPoll();
  unreviewDeploy();
  payers.refresh();
  showPaused();
});
for (const id of ['poll', 'custom-url', 'wallet']) $(id).addEventListener('input', forgetPoll);
for (const id of ['question', 'link', 'mode', 'token', 'unverified-ok']) $(id).addEventListener('input', unreviewOpen);
for (const id of ['new-name', 'new-owner', 'deploy-account', 'deploy-confirm', 'setup-payer']) $(id).addEventListener('input', unreviewDeploy);
$('fingerprint').textContent = TEMPLATE_SHA256;

// ?network=local or ?rpc=http://127.0.0.1:port; ?poll=1...; ?item=3 opens a question.
const params = new URLSearchParams(location.search);
if (params.get('network') === 'local') $('network').value = 'local';
if (params.get('rpc')) {
  $('network').value = 'custom';
  $('custom-url').value = params.get('rpc').slice(0, 200);
}
$('custom-row').hidden = $('network').value !== 'custom';
networkLine($('network'), $('where'));
showPaused();
if (ADDRESS.test(params.get('poll') ?? '')) $('poll').value = params.get('poll');
if (/^\d{1,19}$/.test(params.get('item') ?? '')) {
  $('item-id').value = params.get('item');
  $('poll-step').removeAttribute('data-wizard-param'); // a link to one question opens the questions
}
loadTokenList();
if ($('poll').value) {
  // A link to someone else's node is not opened by itself (it would tell that node you visited): press Open.
  let local = $('network').value !== 'custom';
  try {
    local ||= ['127.0.0.1', 'localhost'].includes(new URL($('custom-url').value).hostname);
  } catch {
    local = false;
  }
  if (!local) say('setup-status', 'This link uses another node. Check its address in step 1, then press Open.');
  else if ($('item-id').value) {
    run('vote-status', async () => {
      const poll = await currentPoll();
      await showItems([await readItem({ provider: provider(poll.net), address: poll.address, id: BigInt($('item-id').value) })], poll);
    });
  }
  else $('open-poll').click();
}
