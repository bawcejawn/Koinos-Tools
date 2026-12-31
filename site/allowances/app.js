// The allowance checker page. Reads allowances from a Koinos node, and cancels them by asking
// the person's own Kondor wallet to sign. This file never sees a private key.
// Everything from the chain or the person is shown with textContent, never as HTML.

import { TimeoutProvider } from '../lib/tools/koilib-fixes/src/index.js';
import {
  MAX_REVOKES_IN_ONE_GO, MAX_REVOKES_PER_TX, NETWORKS, assertNetwork, checkWallet, describeError, formatAmount, isAddress,
  parseAddressList, parseNodeUrl, revokeInBatches, MAINNET_CHAIN_ID,
  coverageGaps,
} from '../lib/tools/allowances/src/allowances.js';
import { buildKnowledge, checkFiles, describeSpender, KNOWN_APPS, loadSiteFiles, lookUpContract } from '../lib/tools/wallet-scanner/src/scanner.js';
import { utils } from 'koilib';
import { showRelated } from '../assets/related.js';
import { report } from '../assets/viewer.js';
import { kondorAccounts, lastAnswerFromMemory, remembered, walletReady, walletSigner } from '../assets/wallet.js';
import { isMainnetChainId } from '../lib/tools/kit/src/chain-id.js';

const $ = (id) => document.getElementById(id);
const el = {
  network: $('network'), customRow: $('custom-row'), customUrl: $('custom-url'), owner: $('owner'),
  connect: $('connect'), tokens: $('tokens'), check: $('check'), status: $('status'), results: $('results'),
  summary: $('summary'), rows: $('rows'), revokeSelected: $('revoke-selected'), notes: $('notes'),
  zero: $('zero'), table: $('table'), report: $('report'), cancelTools: $('cancel-tools'),
  pickAll: $('pick-all'), pickUnlimited: $('pick-unlimited'), pickNone: $('pick-none'),
};

const state = {
  connected: null, // the address Kondor gave us, if any
  view: null, // { provider, network, owner, rows } from the last check
  busy: false,
};

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const allowances = (n) => count(n, 'allowance');

function say(text, kind = '') {
  el.status.replaceChildren();
  const span = document.createElement('span');
  if (kind) span.className = kind;
  span.textContent = text;
  el.status.append(span);
}

function plain(error, step) {
  return describeError(error, step);
}

function setBusy(busy) {
  state.busy = busy;
  for (const b of [el.check, el.connect]) b.disabled = busy;
  for (const b of el.rows.querySelectorAll('button')) b.disabled = busy || !canRevoke();
  for (const box of el.rows.querySelectorAll('input.pick')) box.disabled = busy || !canRevoke() || box.dataset.done === '1';
  // The big button in the report too: it is drawn while the check still runs, so it must wake up here.
  for (const b of el.report.querySelectorAll('button')) b.disabled = busy;
  updateSelected();
}

// Which node and network the person picked. For "another node", the chain id decides.
async function pickNode() {
  const choice = el.network.value;
  if (choice === 'custom') {
    const url = parseNodeUrl(el.customUrl.value);
    const provider = new TimeoutProvider([url]);
    const chainId = await provider.getChainId();
    const network = isMainnetChainId(chainId) ? 'mainnet' : 'test';
    return { provider, network, knownTokens: network === 'mainnet' ? [...NETWORKS.mainnet.knownTokens] : [], label: url, custom: true, url, chainId };
  }
  const preset = NETWORKS[choice];
  if (!preset) throw new Error('pick a network');
  const provider = new TimeoutProvider([...preset.rpc]);
  await assertNetwork(provider, preset.network);
  return { provider, network: preset.network, knownTokens: [...preset.knownTokens], label: preset.label, url: preset.rpc[0], chainId: preset.network === 'mainnet' ? MAINNET_CHAIN_ID : await provider.getChainId() };
}

el.network.addEventListener('change', () => {
  el.customRow.hidden = el.network.value !== 'custom';
});

el.connect.addEventListener('click', async () => {
  let runAfter = false;
  if (!walletReady()) {
    say('No wallet found. On a computer, install Kondor (link above) and reload this page. On a phone, tap the wallet button at the top and pick Pocket Signer.', 'bad');
    return;
  }
  const before = [...el.status.childNodes]; // the result of the last check, if there is one
  setBusy(true);
  say('Waiting for Kondor… pick an account in the Kondor window.');
  // kondor-js is always on the page; only the extension answers. Say so if nothing happens.
  const hint = setTimeout(() => say('Waiting for Kondor… If no Kondor window opened, Kondor is not installed or is locked: install it (link above), unlock it, reload this page.'), 8000);
  try {
    const accounts = await withTimeout(kondorAccounts().catch((e) => { throw fromWallet(e); }), 120_000, 'Kondor did not answer. Install or unlock Kondor, reload this page and try again.');
    const address = Array.isArray(accounts) ? accounts.map((a) => a?.address).find(isAddress) : undefined;
    if (!address) throw new Error('Kondor did not share an account.');
    state.connected = address;
    // Reconnected from memory: an address already there (from a link or typed) is kept.
    if (!(lastAnswerFromMemory() && el.owner.value.trim())) el.owner.value = address;
    // Reconnected from memory while a result is on the page: keep what it says (it may say a check failed).
    if (state.view && lastAnswerFromMemory()) el.status.replaceChildren(...before);
    else say(`Connected: ${address}`, 'ok');
    if (state.view) render(state.view);
    else runAfter = true;
  } catch (error) {
    say(plain(error, 'connect'), 'bad');
  } finally {
    clearTimeout(hint);
    setBusy(false);
  }
  // Connected (or reconnected from memory on load) and nothing shown yet: show this wallet's allowances at
  // once, instead of a page that seems to do nothing until Check is pressed (Carl, 2026-12-09).
  if ((runAfter || linkWaiting) && !state.view && isAddress(el.owner.value.trim())) check();
});

el.check.addEventListener('click', () => check());

let linkWaiting = false; // an address from the link, waiting for the remembered wallet to reconnect first
async function check() {
  linkWaiting = false;
  const owner = el.owner.value.trim();
  if (!isAddress(owner)) {
    el.results.hidden = true; // never the last wallet's answer under a new address
    say('Type or paste a valid Koinos wallet address, or click Connect Kondor.', 'bad');
    return;
  }
  let extra;
  try {
    extra = parseAddressList(el.tokens.value);
  } catch (error) {
    say(plain(error), 'bad');
    return;
  }
  setBusy(true);
  el.results.hidden = true;
  say('Connecting to the node…');
  try {
    const node = await pickNode();
    const result = await checkWallet(node.provider, owner, {
      knownTokens: node.knownTokens,
      extraTokens: extra.addresses,
      askEach: true, // tokens that can't list their allowances are asked about each past spender
      onProgress: (p) => say(p.step === 'history' ? 'Reading the wallet history…' : `Checking token ${p.index + 1} of ${p.total}…`),
    });
    state.view = { ...node, owner, ...result, ignored: extra.invalid };
    render(state.view);
    nameSpenders(state.view);
    const problems = result.failed.length + (result.history.error ? 1 : 0);
    if (problems) say(`Found ${allowances(result.rows.length)}, but ${count(problems, 'check')} failed, so the list may be incomplete. See the notes below the list.`, 'bad');
    else if (coverageGaps(result).any) say(`Found ${allowances(result.rows.length)} so far. Not everything could be checked: see the notes below the list.`, 'bad');
    else say(result.rows.length ? `Found ${allowances(result.rows.length)}.` : 'No allowances found.', result.rows.length ? '' : 'ok');
  } catch (error) {
    say(plain(error), 'bad');
  } finally {
    setBusy(false);
  }
}

function canRevoke() {
  return Boolean(state.view && state.connected && state.connected === state.view.owner && walletReady());
}

function tokenLabel(token) {
  const wrap = document.createElement('div');
  const strong = document.createElement('strong');
  strong.textContent = token.symbol ?? 'Unknown token';
  wrap.append(strong);
  if (token.name) wrap.append(` ${token.name}`);
  wrap.append(document.createElement('br'), code(token.address));
  return wrap;
}

function code(text) {
  const c = document.createElement('code');
  c.textContent = text;
  return c;
}

function render(view) {
  showRelated(document.getElementById('related'), view.owner, 'allowances', view.network === 'mainnet' ? 'mainnet' : el.network.value);
  el.results.hidden = false;
  el.rows.replaceChildren();
  const network = view.network === 'mainnet' ? 'Koinos mainnet' : 'a test chain';
  el.summary.textContent = `Wallet ${view.owner} on ${network}. ${count(view.checked.length, 'token')} checked.`;
  // Big numbers, what they mean, and the action right here: cancel (Carl, 2026-12-06).
  const open = view.rows.map((r, i) => [r, i]).filter(([r]) => !r.done);
  const unlimited = open.filter(([r]) => r.unlimited).length;
  const spenders = new Set(open.map(([r]) => r.spender)).size;
  // Someone else's wallet: looking is fine, cancelling is not possible, so offer the person's own.
  const otherWallet = Boolean(state.connected && state.connected !== view.owner);
  el.cancelTools.hidden = !open.length || !canRevoke();
  document.getElementById('connect-row').hidden = otherWallet || !open.length || canRevoke();
  el.table.hidden = !view.rows.length;
  el.zero.hidden = view.rows.length > 0 || coverageGaps(view).any;
  // Some reads failed, were cut short or are not possible on this node: never a green "nothing to do".
  const gaps = coverageGaps(view);
  // The answer first, big; the numbers behind it come after.
  const who = spenders === 1 ? 'One app or wallet' : `${spenders} apps or wallets`;
  const [answer, more] = !open.length && gaps.any
    ? ['Nothing found so far, but not everything could be checked.', gaps.retry ? 'Click Check allowances again in a minute.' : 'See the notes below for what is missing.']
    : !open.length ? ['No app or wallet can spend tokens from this wallet.', 'Nothing to do.']
    : [unlimited ? `${who} can spend from this wallet, ${unlimited === open.length ? 'with no limit' : 'some with no limit'}.` : `${who} can spend tokens from this wallet.`,
      `They never have to ask again.${unlimited ? ' No limit means they can take all of that token.' : ''}${gaps.any ? ' Not everything could be checked, so there may be more.' : ''} ${otherWallet ? 'This is not the wallet you connected, so you can look but not cancel.' : 'Cancel the ones you no longer use: it costs only a little Mana.'}`];
  report(el.report, {
    items: [
      { value: open.length, label: `spending right${open.length === 1 ? '' : 's'} given`, tone: open.length || gaps.any ? 'warn' : 'good' },
      { value: unlimited, label: 'unlimited (can take everything)', tone: unlimited ? 'bad' : 'good' },
      { value: view.checked.length, label: 'tokens checked', tone: 'info' },
    ],
    next: otherWallet ? [{ label: 'Check my own wallet', primary: true, onClick: () => { el.owner.value = state.connected; check(); } }] : !open.length ? [] : canRevoke()
      ? [{ label: `Cancel ${open.length === 1 ? 'it' : open.length > MAX_REVOKES_IN_ONE_GO ? `the first ${MAX_REVOKES_IN_ONE_GO}` : `all ${open.length}`} now${batchWords(Math.min(open.length, MAX_REVOKES_IN_ONE_GO))}`, primary: true, onClick: () => revoke(open.slice(0, MAX_REVOKES_IN_ONE_GO).map(([, i]) => i)) }]
      : [], // not connected: the Connect button right below
  });
  const colour = unlimited ? 'danger' : open.length || gaps.any ? 'unsure' : 'good';
  for (const c of ['danger', 'unsure', 'good']) el.report.classList.toggle(c, c === colour);
  const big = document.createElement('p');
  big.className = 'answer-big';
  const strong = document.createElement('strong');
  strong.textContent = answer;
  big.append(strong);
  const rest = document.createElement('p');
  rest.textContent = more;
  el.report.prepend(big, ' ', rest);
  if (state.busy) el.report.querySelectorAll('button').forEach((b) => { b.disabled = true; });
  for (const [i, row] of view.rows.entries()) {
    const tr = document.createElement('tr');
    tr.dataset.index = String(i);
    const pick = document.createElement('input');
    pick.type = 'checkbox';
    pick.className = 'pick';
    pick.setAttribute('aria-label', `Pick ${row.token.symbol ?? row.token.address} for ${row.spender}`);
    pick.disabled = state.busy || !canRevoke();
    pick.addEventListener('change', updateSelected);
    const amount = document.createElement('span');
    amount.textContent = formatAmount(row.value, row.token.decimals ?? 0) + (row.token.decimals === null && !row.unlimited ? ' (raw units)' : '');
    if (row.unlimited) amount.className = 'bad';
    const spender = document.createElement('div');
    spender.className = 'spender';
    drawSpender(spender, row);
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Cancel';
    button.disabled = state.busy || !canRevoke();
    button.addEventListener('click', () => revoke([i]));
    // Nothing to tick or press when this wallet cannot cancel here: no greyed-out buttons.
    const mine = canRevoke();
    const cells = [[mine || row.done ? pick : null, ''], [tokenLabel(row.token), 'Token'], [spender, 'Who may spend it'], [amount, 'Amount'], [mine || row.done ? button : null, '']];
    for (const [c, label] of cells) {
      const td = document.createElement('td');
      if (label) td.dataset.label = label;
      if (c) td.append(c);
      tr.append(td);
    }
    if (row.unlimited) tr.dataset.unlimited = '1';
    if (row.done) {
      button.replaceWith(Object.assign(document.createElement('span'), { className: 'ok', textContent: 'Cancelled' }));
      pick.disabled = true;
      pick.dataset.done = '1';
    }
    el.rows.append(tr);
  }
  el.notes.replaceChildren();
  const note = (text) => el.notes.append(Object.assign(document.createElement('li'), { textContent: text }));
  for (const t of gaps.unreadable) note(`Not checked: you approved an app on ${t.symbol ?? t.address} before, and this token does not say who may still spend it. If you hold it and do not trust that app, move the tokens to a new wallet.`);
  const asked = view.checked.filter((t) => t.asked).map((t) => t.symbol ?? t.address);
  if (asked.length) note(`${asked.join(', ')} can't list approvals, so we asked about every app or wallet this wallet's history shows it approved there.`);
  const others = view.unsupported.filter((t) => !gaps.unreadable.includes(t));
  if (others.length) {
    note(`Cannot list allowances (older token, or no token at that address): ${others.map((t) => t.symbol ?? t.address).join(', ')}.`);
  }
  for (const f of view.failed) note(`Could not check ${f.address}: ${f.message}`);
  if (view.history.error) note(`Could not read the wallet history: ${view.history.error} Only KOIN, VHP, the tokens you typed and tokens found so far were checked.`);
  else if (!view.history.available) note('This node has no account history, so only KOIN, VHP and the tokens you typed were checked.');
  else if (!view.history.complete) note(`Only the newest ${view.history.scanned} history entries were read. Type older tokens under "Also check these tokens".`);
  if (view.incomplete.length) note(`Some tokens have more allowances than this page reads (1,000): ${view.incomplete.join(', ')}.`);
  if (view.skipped) note(`${count(view.skipped, 'more token')} ${view.skipped === 1 ? 'was' : 'were'} not checked (limit 100).`);
  if (view.ignored?.length) note(`Not token addresses, so skipped: ${view.ignored.join(', ')}.`);
  updateSelected();
}

// Who each spender is. The address is always there; the name and the advice come a moment later.
function drawSpender(box, row) {
  const who = row.who;
  box.replaceChildren();
  if (who) {
    const name = document.createElement('strong');
    name.className = who.level === 'danger' ? 'bad' : who.level === 'warning' ? 'warn' : '';
    name.textContent = who.who;
    box.append(name, document.createElement('br'));
  }
  box.append(code(row.spender));
  if (who) box.append(Object.assign(document.createElement('div'), { className: 'hint', textContent: who.note }));
}

// Looks up every spender (what it is, our lists, scam reports). Extra help only: a list or a node that
// does not answer changes nothing about what can be cancelled, and the rows stay as they are.
async function nameSpenders(view) {
  if (!view.rows.length) return;
  try {
    const { files } = await loadSiteFiles(new URL('../', location.href).href);
    const knowledge = buildKnowledge({ chainId: view.chainId, ...checkFiles(files).files, apps: KNOWN_APPS });
    const todo = [...new Set(view.rows.map((r) => r.spender))];
    const worker = async () => {
      while (todo.length && state.view === view) {
        const spender = todo.shift();
        const found = describeSpender(spender, await lookUpContract(view.url, spender, knowledge, {}), knowledge);
        if (state.view !== view) return;
        for (const [i, row] of view.rows.entries()) {
          if (row.spender !== spender) continue;
          row.who = found;
          const box = el.rows.querySelector(`tr[data-index="${i}"] .spender`);
          if (box) drawSpender(box, row);
        }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
  } catch {
    // The addresses are already on the page.
  }
}

function selected() {
  return [...el.rows.querySelectorAll('input.pick:checked')].map((box) => Number(box.closest('tr').dataset.index));
}

// " in 3 transactions" when more than one transaction is needed (item 72).
function batchWords(n) {
  const k = Math.ceil(n / MAX_REVOKES_PER_TX);
  return k > 1 ? `, in ${k} transactions` : '';
}

function updateSelected() {
  const n = selected().length;
  el.revokeSelected.disabled = state.busy || !canRevoke() || n === 0 || n > MAX_REVOKES_IN_ONE_GO;
  el.revokeSelected.textContent = n > MAX_REVOKES_IN_ONE_GO ? `Pick at most ${MAX_REVOKES_IN_ONE_GO}` : `Cancel the ones ticked (${n})${batchWords(n)}`;
  for (const b of [el.pickAll, el.pickUnlimited, el.pickNone]) b.disabled = state.busy || !canRevoke();
}

// Quick picks (item 72): tick every open line, every unlimited one, or none.
function tick(which) {
  for (const box of el.rows.querySelectorAll('input.pick')) {
    if (box.disabled) continue;
    box.checked = which === 'all' || (which === 'unlimited' && box.closest('tr').dataset.unlimited === '1');
  }
  updateSelected();
}

el.revokeSelected.addEventListener('click', () => revoke(selected()));
el.pickAll.addEventListener('click', () => tick('all'));
el.pickUnlimited.addEventListener('click', () => tick('unlimited'));
el.pickNone.addEventListener('click', () => tick('none'));

// Kondor's signer, wrapped so koilib's transaction is handed over as plain data (the extension
// cannot receive class instances) with the token ABI, so Kondor shows "approve" in words.
function kondorSigner(address, tokens) {
  const inner = walletSigner(address);
  const abis = Object.fromEntries(tokens.map((t) => [t, JSON.parse(JSON.stringify(utils.tokenAbi))]));
  return {
    getAddress: () => address,
    async signTransaction(transaction) {
      const plainTx = JSON.parse(JSON.stringify(transaction));
      let signed;
      try {
        try {
          signed = await inner.signTransaction(plainTx, abis);
        } catch (error) {
          if (!/clone|serializ/i.test(String(error?.message ?? error))) throw error;
          signed = await inner.signTransaction(JSON.parse(JSON.stringify(transaction)));
        }
      } catch (error) {
        throw fromWallet(error);
      }
      return JSON.parse(JSON.stringify(signed));
    },
    async sendTransaction() {
      throw new Error('not used: the page sends the signed transaction itself');
    },
  };
}

async function revoke(indexes) {
  const view = state.view;
  if (!canRevoke() || state.busy || indexes.length === 0) return;
  const rows = indexes.map((i) => view.rows[i]).filter((r) => r && !r.done);
  if (rows.length === 0 || rows.length > MAX_REVOKES_IN_ONE_GO) return;
  setBusy(true);
  let step = 'start';
  let where = { batch: 1, of: 1 };
  let cancelled = 0;
  try {
    const items = rows.map((r) => ({ token: r.token.address, spender: r.spender }));
    const signer = kondorSigner(view.owner, [...new Set(items.map((i) => i.token))]);
    const steps = {
      estimate: 'Kondor opens for a free test run: the node tries a signed test copy and does not put it in a block. Accept it to measure the Mana…',
      sign: 'Kondor opens again: this is the real cancel. Check it says approve with value 0…',
      send: 'Sending…',
      wait: 'Sent. Waiting for the next block…',
      confirm: 'Reading the allowance back from the chain…',
    };
    const prefix = () => `${view.custom ? 'Using your own node. ' : ''}${where.of > 1 ? `Batch ${where.batch} of ${where.of}: ` : ''}`;
    const blocks = [];
    const left = [];
    // Each batch is its own transaction: the rows it cancelled are marked as soon as it is in a block,
    // so stopping half way (a "no" in Kondor, a busy node) never hides what was already done.
    const markDone = (result) => {
      const still = result.confirmed.filter((c) => c.value !== 0n);
      left.push(...still);
      for (const c of result.confirmed) {
        const r = rows.find((x) => x.token.address === c.token && x.spender === c.spender);
        if (r && c.value === 0n) { r.done = true; cancelled += 1; }
      }
      blocks.push(result);
      render(view);
    };
    await revokeInBatches({
      provider: view.provider, signer, owner: view.owner, items, network: view.network,
      onBatch: (w) => { where = w; step = 'start'; },
      onDone: markDone,
      onStep: (s) => { step = s; say(prefix() + (steps[s] ?? s)); },
    });
    const last = blocks[blocks.length - 1];
    if (left.length) say(`Cancelled ${cancelled}, but ${allowances(left.length)} still ${left.length === 1 ? 'shows' : 'show'} (last transaction ${last.transactionId}). Check again in a minute.`, 'bad');
    else if (blocks.length > 1) say(`Cancelled ${allowances(cancelled)} in ${blocks.length} transactions. Last one in block ${last.blockNumber}: ${last.transactionId}.`, 'ok');
    else say(`Cancelled ${allowances(cancelled)} in block ${last.blockNumber}. Transaction ${last.transactionId}.`, 'ok');
  } catch (error) {
    // A batch that failed while waiting for its block may still land: never say it was not sent.
    const maybeSent = Boolean(error?.unconfirmed) || step === 'confirm';
    const earlier = cancelled ? ` ${cancelled} were already cancelled in earlier batches.` : '';
    const done = where.of > 1
      ? `${earlier}${maybeSent ? ` Batch ${where.batch} was sent but not confirmed; later batches were not sent. Click Check allowances again.` : cancelled ? ' The rest were not sent.' : ''}`
      : '';
    say(`${where.of > 1 ? `Batch ${where.batch} of ${where.of}: ` : ''}${plain(error, step)}${done}`, 'bad');
  } finally {
    setBusy(false);
  }
}

// Marks an error the wallet threw, so "you said no" is only ever said about the wallet.
function fromWallet(error) {
  const e = error instanceof Error ? error : new Error(String(error));
  e.fromWallet = true;
  return e;
}

function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); }),
  ]).finally(() => clearTimeout(timer));
}

// A wallet address in the link (?address=1..., like every wallet page; the old ?owner= still works) is filled in
// and checked: looking only reads public data. Nothing is ever cancelled without a click and the wallet's yes.
const linkParams = new URLSearchParams(location.search);
const fromLink = linkParams.get('address') ?? linkParams.get('owner');
if (linkParams.get('network') === 'local') {
  el.network.value = 'local';
  el.network.closest('details')?.setAttribute('open', ''); // never hide a non-mainnet choice under Advanced
}
if (fromLink && isAddress(fromLink)) {
  el.owner.value = fromLink;
  if (remembered('koinos')) {
    // The remembered wallet reconnects first (no pop-up) and then this check runs, so Cancel works at once.
    linkWaiting = true;
    setTimeout(() => { if (linkWaiting && !state.busy) check(); }, 2500);
  } else check();
}
