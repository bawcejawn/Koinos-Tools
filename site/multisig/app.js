// 2-of-3 multisig wallet page. Builds each action here, has the person's own Kondor wallet sign it, checks
// what was signed, and sends it. This file never sees a private key. Everything from the chain or the person
// is shown with textContent, never as HTML. koilib only ever gets the ABIs built into this repo (the
// multisig's own and the standard token ABI); any other call is shown as unknown, never decoded.

import { TimeoutProvider } from '../lib/tools/koilib-fixes/src/index.js';
import {
  ADDRESS, KOIN_MAINNET, MULTISIG_ABI, NETWORKS, TEMPLATE_SHA256, TOKEN_APPROVE_ENTRY, TRANSFER_ENTRY, buildAction, checkAllowances, describeCall,
  describeError, formatAmount, listProposals, proposalState, readBalance, readMultisig, readProposal, readToken, runProposal, sendAction, setupMultisig, sha256Hex, hasBlockKey,
} from '../lib/tools/multisig/src/multisig.js';
import { plainError } from '../assets/errors.js';
import { isLocalNode } from '../lib/tools/kit/src/link-node.js';
import { kondorAccounts, walletReady, walletSigner } from '../assets/wallet.js';
import { clearSaidAt, networkLine, payerPicker, sayAt, signSteps, nextNeeds } from '../assets/setup-help.js';
import { readSetupMana } from '../lib/tools/token-lock/src/setup-mana.js';

const $ = (id) => document.getElementById(id);
const state = { accounts: [], busy: false, bytecode: null, wallet: null, info: null, tokens: new Map(), built: null, verified: null, allowances: [] };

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

// ---------- network ----------

function pickNetwork() {
  const choice = $('network').value;
  if (choice === 'mainnet') return { ...NETWORKS.mainnet };
  if (choice === 'local') return { ...NETWORKS.local };
  let url;
  try {
    url = new URL($('custom-url').value.trim());
  } catch {
    throw new Error('Type the node address, like http://127.0.0.1:8280.');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('The node address must start with http:// or https://, with no name or password in it.');
  return { label: url.origin, rpc: `${url.origin}${url.pathname}`.replace(/\/+$/, ''), network: 'test' };
}

function conn() {
  const net = pickNetwork();
  return { net, provider: new TimeoutProvider([net.rpc]), nodeUrl: net.rpc };
}

async function tokenInfo(address) {
  const key = `${$('network').value}|${$('custom-url').value}|${address}`;
  if (!state.tokens.has(key)) state.tokens.set(key, readToken(conn().provider, address).catch((e) => { state.tokens.delete(key); throw e; }));
  const t = await state.tokens.get(key);
  // On mainnet, say whether the token is on the verified token list: any contract can call itself KOIN.
  if ($('network').value !== 'mainnet') return t;
  return { ...t, verified: Boolean((await verifiedTokens())[address]) };
}

async function verifiedTokens() {
  if (!state.verified) {
    state.verified = {};
    try {
      const res = await fetch('../token-list/mainnet.json');
      if (res.ok) {
        const list = await res.json();
        for (const t of Array.isArray(list?.tokens) ? list.tokens : []) {
          if (ADDRESS.test(String(t?.address)) && (!t.tier || t.tier === 'verified')) state.verified[t.address] = true;
        }
      }
    } catch { /* without the list every token shows as unverified */ }
  }
  return state.verified;
}

// Tokens to check for allowances besides KOIN, VHP and the address's history: on mainnet the verified list,
// plus the token typed in the send form.
async function tokensToCheck() {
  const typed = $('send-token').value.trim();
  const list = $('network').value === 'mainnet' ? Object.keys(await verifiedTokens()) : [];
  return [...new Set([...list, typed].filter((t) => ADDRESS.test(t)))].slice(0, 90);
}

// Token details for every token call in these proposals' calls.
async function tokensOf(calls) {
  const tokens = {};
  for (const c of calls) {
    if ((c.entry_point === TRANSFER_ENTRY || c.entry_point === TOKEN_APPROVE_ENTRY) && c.contract_id !== state.wallet && !tokens[c.contract_id]) {
      try { tokens[c.contract_id] = await tokenInfo(c.contract_id); } catch { /* shown in base units */ }
    }
  }
  return tokens;
}

// ---------- Kondor ----------

function kondorSigner(address) {
  const inner = walletSigner(address);
  const abis = state.wallet ? { [state.wallet]: JSON.parse(JSON.stringify(MULTISIG_ABI)) } : {};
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
  for (const [id, first] of [['me', 'Pick your wallet'], ['setup-account', 'Pick the NEW account']]) {
    const select = $(id);
    const before = select.value;
    select.replaceChildren(el('option', { value: '', text: first }));
    for (const a of state.accounts) select.append(el('option', { value: a.address, text: `${a.name ? `${a.name}: ` : ''}${a.address}` }));
    if (state.accounts.some((a) => a.address === before)) select.value = before;
  }
  pickOwner();
}

// Picks the first shared account that owns the open multisig, when none is picked yet.
function pickOwner() {
  if ($('me').value || !state.info) return;
  const owner = state.accounts.find((a) => state.info.owners.includes(a.address));
  if (owner) $('me').value = owner.address;
}

function setBusy(busy) {
  state.busy = busy;
  for (const id of ['connect', 'open', 'send-review', 'sw-review', 'cu-review']) $(id).disabled = busy;
  $('confirm-send').disabled = busy || !state.built;
  $('setup').disabled = busy || !state.bytecode;
}

$('connect').addEventListener('click', async () => {
  if (!walletReady()) {
    say('ms-status', 'Kondor was not found. Install the Kondor extension (link above), reload this page, and try again.', 'bad');
    return;
  }
  setBusy(true);
  say('ms-status', 'Waiting for Kondor… share your wallet.');
  try {
    const accounts = await withTimeout(kondorAccounts().catch((e) => { throw fromWallet(e); }), 120_000, 'Kondor did not answer. Install or unlock Kondor, reload this page and try again.');
    state.accounts = (Array.isArray(accounts) ? accounts : [])
      .filter((a) => ADDRESS.test(String(a?.address)))
      .map((a) => ({ address: String(a.address), name: String(a.name ?? '').slice(0, 40) }));
    if (!state.accounts.length) throw new Error('Kondor did not share an account.');
    fillAccounts();
    payers.fill(state.accounts);
    $('connected').textContent = `${state.accounts.length} account${state.accounts.length === 1 ? '' : 's'} shared.`;
    if (state.info) await showWallet();
    else say('ms-status', 'Connected. Open your multisig.', 'ok');
  } catch (e) {
    say('ms-status', describeError(e, 'connect'), 'bad');
  } finally {
    setBusy(false);
  }
});

// ---------- the multisig ----------

async function openWallet() {
  clearReview();
  state.wallet = null;
  state.info = null;
  $('ms-owners').replaceChildren();
  $('proposals-list').replaceChildren();
  $('sw-old').replaceChildren(el('option', { value: '', text: 'Open the multisig first' }));
  const address = $('ms-address').value.trim();
  if (!ADDRESS.test(address)) {
    say('ms-status', 'Paste the multisig wallet\'s address first.', 'bad');
    return;
  }
  say('ms-status', 'Reading the chain…');
  try {
    const { provider, nodeUrl } = conn();
    const read = await readMultisig({ provider, nodeUrl }, address);
    if (!read.exists || !read.isMultisig || read.notSetUp || !read.sealed || !read.proven) throw new Error(read.reason);
    state.wallet = address;
    state.info = read.info;
    $('ms-sample')?.remove(); // a real one from here on
    pickOwner();
    await showWallet();
  } catch (e) {
    say('ms-status', plainError(e, 'Could not open it: '), 'bad');
  }
}

$('open').addEventListener('click', openWallet);

async function showWallet() {
  const info = state.info;
  const me = $('me').value;
  const owner = info.owners.includes(me);
  say('ms-status', `Open: "${info.name}", a Koinos Tools 2-of-3 multisig wallet. Checked: its own records are clean and its code can never change. `
    + 'Any 2 owners together can do anything with it, including swapping out the third owner. '
    + `${me ? (owner ? 'Your wallet is one of its owners.' : 'The wallet you picked is NOT one of its owners: you can only look.') : 'Connect Kondor and pick an owner\'s wallet to act.'}`, owner ? 'ok' : '');
  const list = $('ms-owners');
  list.replaceChildren(el('li', { class: 'finding' }, el('strong', { text: 'Owners (any 2 must agree)' }),
    ...info.owners.map((o, i) => el('p', {}, `${i + 1}. `, el('code', { class: 'addr', text: o }), o === me ? ' (you)' : ''))));
  if ($('network').value === 'mainnet') {
    try {
      const koin = await readBalance(conn().provider, KOIN_MAINNET, state.wallet);
      list.append(el('li', { class: 'finding', text: `Holds ${formatAmount(koin, 8)} KOIN (other tokens: check its address in a wallet or the portfolio page).` }));
    } catch { /* balance is extra */ }
  }
  const swap = $('sw-old');
  swap.replaceChildren(el('option', { value: '', text: 'Pick the owner to remove' }), ...info.owners.map((o) => el('option', { value: o, text: o })));
  await showAllowances();
  await showBlockKey();
  await showProposals();
}

// A block-producing key registered for this address before the set-up stays, and would use up VHP kept here.
async function showBlockKey() {
  if ($('network').value !== 'mainnet') return;
  const wallet = state.wallet;
  let line;
  try {
    if (!await hasBlockKey(conn().provider, wallet)) return;
    line = el('li', { class: 'finding level-danger' }, el('strong', { text: 'DANGER: this wallet\'s address has a block-producing key' }),
      el('p', { text: 'It was registered before the shared wallet was set up, and nothing can remove it. Do not send VHP here. If there is VHP here, propose sending it to another wallet.' }));
  } catch {
    line = el('li', { class: 'finding level-warning', text: 'Could not check whether this wallet\'s address has a block-producing key. Open it again in a minute before you send VHP to it.' });
  }
  if (wallet === state.wallet) $('ms-owners').append(line);
}

// Allowances the wallet's address gave (only possible before it was set up): their spenders can take
// tokens with no owner's approval. Shown loudly, with a proposal that cancels them.
async function showAllowances() {
  state.allowances = [];
  const list = $('ms-owners');
  try {
    const net = $('network').value === 'mainnet' ? 'mainnet' : 'test';
    const found = await checkAllowances(conn().provider, state.wallet, { network: net, extraTokens: await tokensToCheck() });
    state.allowances = found.rows;
    if (found.rows.length) {
      const li = el('li', { class: 'finding level-danger' }, el('strong', { text: `DANGER: this wallet's address gave ${found.rows.length} token allowance(s)` }),
        el('p', { text: 'Each spender below can take these tokens from the multisig at any time, without any owner. This can only have been set up before the multisig existed. Do not keep funds here until they are cancelled.' }),
        el('ul', {}, ...found.rows.map((r) => el('li', { text: `${r.spender} may take ${r.unlimited ? 'ALL' : `up to ${formatAmount(r.value, r.token.decimals)}`} ${r.token.symbol || ''} (token ${r.token.address})` }))));
      const b = el('button', { type: 'button', id: 'revoke-allowances', class: 'secondary', text: 'Propose cancelling them' });
      b.addEventListener('click', () => review('propose_revoke_allowances', { days: '7' }));
      li.append(el('div', { class: 'entry-actions' }, b));
      list.append(li);
    }
    if (!found.complete) {
      list.append(el('li', { class: 'finding level-warning', text: `Token allowances of this wallet could not all be checked on this node${found.rows.length ? ', so there may be more than those above' : ''}. Check it on the allowance checker page before you send funds to it.` }));
    } else if (!found.rows.length) {
      list.append(el('li', { class: 'finding', text: `No token allowances found (checked: ${net === 'mainnet' ? 'KOIN, VHP, the verified tokens, and ' : ''}every token its history shows an allowance for). Approvals of NFTs or other contracts' own permissions given before it was set up can not be checked: only trust a multisig whose set-up you or a co-owner watched.` }));
    }
  } catch (e) {
    list.append(el('li', { class: 'finding level-warning', text: `${plainError(e, 'Token allowances of this wallet could not be checked: ')} Check it on the allowance checker page before you send funds to it.` }));
  }
}

async function proposalItem(p) {
  const info = state.info;
  const me = $('me').value;
  const st = proposalState(p, info, Date.now());
  const level = st.state === 'waiting' || st.state === 'ready' ? 'warning' : st.state === 'done' ? 'ok' : 'info';
  const li = el('li', { class: `finding level-${level}` });
  li.append(el('strong', { text: `Proposal #${p.id}` }));
  li.append(el('p', { text: `The proposer's note (their own words, not checked): "${p.title}"` }));
  li.append(el('p', { text: st.text }));
  const tokens = await tokensOf(p.calls);
  const calls = el('ul');
  for (const c of p.calls) {
    const d = await describeCall(c, { wallet: state.wallet, tokens });
    calls.append(el('li', { text: d.warn ? `⚠ ${d.text}` : d.text }));
  }
  li.append(el('p', { text: 'What it does:' }), calls);
  li.append(el('p', {}, 'Proposed by ', el('code', { class: 'addr', text: p.proposer }), p.proposer === me ? ' (you)' : '', '.'));
  if (p.approvals.length) {
    li.append(el('p', { text: `Approved by: ${p.approvals.map((a) => `${a}${a === me ? ' (you)' : ''}${info.owners.includes(a) ? '' : ' (no longer an owner, does not count)'}`).join(', ')}.` }));
  }
  const actions = el('div', { class: 'entry-actions' });
  const button = (text, kind) => {
    const b = el('button', { type: 'button', class: 'secondary', text });
    b.addEventListener('click', async () => review(kind, {}, p, await tokensOf(p.calls)));
    actions.append(b);
  };
  if (info.owners.includes(me) && st.state === 'waiting') {
    if (!p.approvals.includes(me)) button('Approve', 'approve');
    else button('Take back my approval', 'revoke');
  }
  if (info.owners.includes(me) && st.state === 'ready' && p.approvals.includes(me)) button('Take back my approval', 'revoke');
  if (p.status === 0 && p.proposer === me) button('Cancel', 'cancel');
  if (st.state === 'ready') {
    // Anyone may run it, owner or not: the multisig pays, and a one-time key (never yours) signs. Kondor does not open.
    const run = el('button', { type: 'button', text: 'Run it now' });
    run.addEventListener('click', () => runIt(p));
    actions.append(run);
  }
  li.append(actions);
  return li;
}

async function showProposals() {
  const list = $('proposals-list');
  list.replaceChildren();
  if (!state.wallet) return;
  try {
    const proposals = await listProposals(conn().provider, state.wallet);
    if (!proposals.length) list.append(el('li', { class: 'finding', text: 'Nothing is waiting for you. A payment another owner asks for shows here.' }));
    for (const p of proposals) list.append(await proposalItem(p));
    $('older-row').hidden = BigInt(proposals.length) >= state.info.proposalCount;
  } catch (e) {
    list.append(el('li', { class: 'finding level-warning', text: plainError(e, 'Could not read the proposals: ') }));
  }
}

$('me').addEventListener('change', () => { clearReview(); if (state.info) showWallet(); });

// ---------- review and send ----------

// The button pressed last: a message about it shows right there (sayAt), not only on the last step.
let pressed = null;
document.addEventListener('click', (e) => { pressed = e.target.closest?.('button') ?? null; }, true);

function clearReview() {
  clearSaidAt();
  state.built = null;
  $('review').replaceChildren();
  $('review').className = '';
  $('confirm-row').hidden = true;
  $('confirm').checked = false;
  $('confirm-send').disabled = true;
}

async function review(kind, params, proposal = null, tokens = {}, button = pressed) {
  clearReview();
  try {
    if (!state.wallet) throw new Error('Open the multisig first (step 1).');
    const me = $('me').value;
    if (!me) throw new Error('Connect Kondor and pick your wallet first (step 1).');
    const ctx = { wallet: state.wallet, me, info: state.info, proposal, tokens, allowances: state.allowances, nowMs: Date.now() };
    if (kind === 'propose_send') {
      if (!ADDRESS.test(params.token)) throw new Error('Token: paste a Koinos token address.');
      ctx.token = await tokenInfo(params.token);
      ctx.balance = await readBalance(conn().provider, params.token, state.wallet);
    }
    const built = await buildAction(kind, params, ctx);
    state.built = { ...built, me };
    const box = $('review');
    box.className = `answer ${built.warn ? 'bad' : built.oneWay ? 'unsure' : 'good'}`;
    box.replaceChildren(el('p', {}, el('strong', { text: 'You are about to:' })), el('ul', {}, ...built.lines.map((l) => el('li', { text: l }))));
    $('confirm-row').hidden = !built.oneWay;
    $('confirm-send').disabled = state.busy;
    say('status', 'Read what will happen, then press Send. Kondor opens twice: a free test run, then the real one.', 'ok');
    box.scrollIntoView({ block: 'nearest' });
  } catch (e) {
    sayAt(button, $('status'), e.message, 'bad');
  }
}

$('open-id-go').addEventListener('click', async () => {
  const list = $('proposals-list');
  const button = $('open-id-go');
  clearSaidAt();
  try {
    if (!state.wallet) throw new Error('Open the multisig first (step 1).');
    const id = String($('open-id').value).trim();
    if (!/^[1-9][0-9]{0,18}$/.test(id) || BigInt(id) > state.info.proposalCount) throw new Error(`Type a proposal number from 1 to ${state.info.proposalCount}.`);
    list.replaceChildren(await proposalItem(await readProposal(conn().provider, state.wallet, BigInt(id))));
  } catch (e) {
    sayAt(button, $('status'), e.message, 'bad');
  }
});

$('send-koin').addEventListener('click', () => {
  if ($('network').value === 'mainnet') $('send-token').value = KOIN_MAINNET;
  else sayAt($('send-koin'), $('status'), 'On a test chain, paste that chain\'s KOIN address.', 'bad');
});
$('send-review').addEventListener('click', () => review('propose_send', {
  token: $('send-token').value.trim(), to: $('send-to').value.trim(), amount: $('send-amount').value, title: $('send-title').value, days: $('send-days').value,
}));
$('sw-review').addEventListener('click', () => review('propose_swap_owner', { oldOwner: $('sw-old').value, newOwner: $('sw-new').value.trim(), days: $('sw-days').value }));
$('cu-review').addEventListener('click', () => review('propose_custom', {
  contract: $('cu-contract').value.trim(), entryPoint: $('cu-entry').value, args: $('cu-args').value, title: $('cu-title').value, days: $('cu-days').value,
}));
for (const id of ['send-token', 'send-to', 'send-amount', 'send-days', 'sw-new', 'cu-contract', 'cu-entry', 'cu-args', 'network', 'custom-url', 'ms-address']) $(id).addEventListener('input', clearReview);

$('confirm-send').addEventListener('click', async () => {
  if (!state.built || state.busy) return;
  if (state.built.oneWay && !$('confirm').checked) {
    say('status', 'Tick "I have read it and understand it can not be undone" first.', 'bad');
    return;
  }
  const built = state.built;
  let step = 'start';
  setBusy(true);
  try {
    if (!walletReady() || !state.accounts.some((a) => a.address === built.me)) throw new Error('Press Connect Kondor and share your wallet first.');
    const { provider, nodeUrl, net } = conn();
    const steps = {
      check: 'Checking the network and the multisig…',
      estimate: 'Kondor opens for a free test run: the node tries a signed test copy and does not put it in a block. Accept it…',
      sign: 'Kondor opens again: this is the real one. Check it, and accept…',
      send: 'Sending…',
      wait: 'Sent. Waiting for the next block…',
      confirm: 'Done. Reading again…',
    };
    const sent = await sendAction({ provider, nodeUrl, signer: kondorSigner(built.me), wallet: state.wallet, built, network: net.network, onStep: (s) => { step = s; say('status', steps[s] ?? s); } });
    clearReview();
    say('status', `Done (block ${sent.blockNumber}). Tell the other owners if it needs their approval.`, 'ok');
    state.info = (await readMultisig({ provider, nodeUrl }, state.wallet)).info ?? state.info;
    await showWallet();
  } catch (e) {
    say('status', describeError(e, step), 'bad');
    clearReview();
  } finally {
    setBusy(false);
  }
});

async function runIt(p) {
  if (state.busy) return;
  setBusy(true);
  let step = 'start';
  try {
    const { provider, nodeUrl, net } = conn();
    const steps = { check: 'Checking the network, the multisig and the proposal…', send: 'Sending the run (the multisig pays; Kondor does not open)…', wait: 'Sent. Waiting for the next block…', confirm: 'Done. Reading again…' };
    const sent = await runProposal({ provider, nodeUrl, wallet: state.wallet, id: p.id, network: net.network, onStep: (s) => { step = s; say('status', steps[s] ?? s); } });
    say('status', `Proposal #${p.id} ran (block ${sent.blockNumber}).`, 'ok');
    state.info = (await readMultisig({ provider, nodeUrl }, state.wallet)).info ?? state.info;
    await showWallet();
  } catch (e) {
    say('status', describeError(e, step), 'bad');
  } finally {
    setBusy(false);
  }
}

// ---------- set up ----------

// Who pays the set-up's Mana, and whether that wallet has enough (read from the chain, before Kondor opens).
const payers = payerPicker({
  select: $('setup-payer'), wallet: $('me'), account: $('setup-account'), cost: $('setup-cost'),
  after: 'its KOIN then belongs to the multisig: 2 owners can send it',
  readCost: async (payer) => {
    if (!state.bytecode) await loadCode();
    return readSetupMana({ provider: conn().provider, payer, bytecode: state.bytecode, abi: MULTISIG_ABI });
  },
});
// Another node: read the Mana there.
$('custom-url').addEventListener('change', () => payers.refresh());

$('setup').addEventListener('click', async () => {
  if (state.busy) return;
  const account = $('setup-account').value;
  if (!account) {
    say('setup-status', 'Connect Kondor, share a NEW account, and pick it.', 'bad');
    return;
  }
  let payer;
  try {
    payer = payers.payer();
  } catch (e) {
    say('setup-status', e.message, 'bad');
    return;
  }
  let step = 'start';
  setBusy(true);
  try {
    const { provider, nodeUrl, net } = conn();
    const steps = {
      check: 'Checking the network and the new account…',
      ...signSteps(Boolean(payer), 'below'),
      send: 'Sending…',
      wait: 'Sent. Waiting for the next block…',
      confirm: 'Reading the multisig back…',
    };
    const owners = ['setup-owner1', 'setup-owner2', 'setup-owner3'].map((id) => $(id).value.trim());
    const done = await setupMultisig({
      provider, nodeUrl, signer: kondorSigner(account), payerSigner: payer ? kondorSigner(payer) : undefined, bytecode: state.bytecode, name: $('setup-name').value, owners, network: net.network,
      extraTokens: await tokensToCheck(),
      onStep: (s) => { step = s; say('setup-status', steps[s] ?? s); },
    });
    say('setup-status', `Done: your multisig wallet is at ${done.wallet}. Next: send it your funds, with at least 10 KOIN among them (its own Mana pays when an approved send runs), and share the address with the other owners.`, 'ok');
    $('ms-address').value = done.wallet;
    await openWallet();
  } catch (e) {
    say('setup-status', describeError(e, step), 'bad');
  } finally {
    setBusy(false);
  }
});

nextNeeds('ms-address', (job) => (job === 'make' || state.wallet ? '' : 'Paste the shared wallet\'s address and press Open first. No shared wallet yet? Press Set one up.'));
nextNeeds('proposals-list', () => (state.built ? '' : 'Pick a payment above first. If none is there, nothing is waiting for you.'));
nextNeeds('send-review', () => (state.built ? '' : 'Fill in the boxes and press Review first.'));

async function loadCode() {
  try {
    const res = await fetch('../lib/multisig/multisig.wasm');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (await sha256Hex(bytes) !== TEMPLATE_SHA256) throw new Error('its fingerprint does not match');
    state.bytecode = bytes;
  } catch (e) {
    state.bytecode = null;
    say('setup-status', `The multisig code could not be loaded (${e.message}), so setting up is off. Reload the page.`, 'bad');
  }
  setBusy(state.busy);
}

$('network').addEventListener('change', () => { $('custom-row').hidden = $('network').value !== 'custom'; clearReview(); payers.refresh(); });
$('fingerprint').textContent = TEMPLATE_SHA256;

const OTHER_NODE_LINK = 'This link names its own node, and that node could show you anything, so it was not opened. Pick Koinos mainnet or your own test chain, then press Open.';
const params = new URLSearchParams(location.search);
if (params.get('network') === 'local') $('network').value = 'local';
if (isLocalNode(params.get('rpc'))) { // a stranger's node is never picked, so nothing on the page reads from it
  $('network').value = 'custom';
  $('custom-url').value = params.get('rpc').slice(0, 200);
}
$('custom-row').hidden = $('network').value !== 'custom';
networkLine($('network'), $('where'));
setBusy(false);
loadCode();
if (ADDRESS.test(params.get('wallet') ?? '')) {
  $('ms-address').value = params.get('wallet');
  // A stranger's node named in the link is never opened by itself: it could describe a real contract falsely.
  if (!params.get('rpc') || isLocalNode(params.get('rpc'))) openWallet();
  else say('ms-status', OTHER_NODE_LINK, 'bad');
}
