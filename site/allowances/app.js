// The allowance checker page. Reads allowances from a Koinos node, and cancels them by asking
// the person's own Kondor wallet to sign. This file never sees a private key.
// Everything from the chain or the person is shown with textContent, never as HTML.

import { TimeoutProvider } from '../lib/tools/koilib-fixes/src/index.js';
import {
  MAX_REVOKES_IN_ONE_GO, MAX_REVOKES_PER_TX, NETWORKS, assertNetwork, checkWallet, describeError, formatAmount, isAddress,
  parseAddressList, parseNodeUrl, revokeInBatches, MAINNET_CHAIN_ID,
} from '../lib/tools/allowances/src/allowances.js';
import { utils } from 'koilib';
import { showRelated } from '../assets/related.js';
import { report } from '../assets/viewer.js';
import { kondorAccounts, lastAnswerFromMemory, walletReady, walletSigner } from '../assets/wallet.js';
import { isMainnetChainId } from '../lib/tools/kit/src/chain-id.js';

const $ = (id) => document.getElementById(id);
const el = {
  network: $('network'), customRow: $('custom-row'), customUrl: $('custom-url'), owner: $('owner'),
  connect: $('connect'), tokens: $('tokens'), check: $('check'), status: $('status'), results: $('results'),
  summary: $('summary'), rows: $('rows'), revokeSelected: $('revoke-selected'), notes: $('notes'),
  pickAll: $('pick-all'), pickUnlimited: $('pick-unlimited'), pickNone: $('pick-none'),
};

const state = {
  connected: null, // the address Kondor gave us, if any
  view: null, // { provider, network, owner, rows } from the last check
  busy: false,
};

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
    return { provider, network, knownTokens: network === 'mainnet' ? [...NETWORKS.mainnet.knownTokens] : [], label: url, custom: true };
  }
  const preset = NETWORKS[choice];
  if (!preset) throw new Error('pick a network');
  const provider = new TimeoutProvider([...preset.rpc]);
  await assertNetwork(provider, preset.network);
  return { provider, network: preset.network, knownTokens: [...preset.knownTokens], label: preset.label };
}

el.network.addEventListener('change', () => {
  el.customRow.hidden = el.network.value !== 'custom';
});

el.connect.addEventListener('click', async () => {
  let runAfter = false;
  if (!walletReady()) {
    say('Kondor was not found. Install the Kondor extension (link above), reload this page, and try again.', 'bad');
    return;
  }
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
    say(`Connected: ${address}`, 'ok');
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
  if (runAfter && !state.view && isAddress(el.owner.value.trim())) check();
});

el.check.addEventListener('click', () => check());

async function check() {
  const owner = el.owner.value.trim();
  if (!isAddress(owner)) {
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
      onProgress: (p) => say(p.step === 'history' ? 'Reading the wallet history…' : `Checking token ${p.index + 1} of ${p.total}…`),
    });
    state.view = { ...node, owner, ...result, ignored: extra.invalid };
    render(state.view);
    const problems = result.failed.length + (result.history.error ? 1 : 0);
    const partial = result.skipped > 0 || result.incomplete.length > 0 || (result.history.available && !result.history.complete);
    if (problems) say(`Found ${result.rows.length} allowance(s), but ${problems} check(s) failed, so the list may be incomplete. See the notes below the list.`, 'bad');
    else if (partial) say(`Found ${result.rows.length} allowance(s) so far. Not everything could be checked: see the notes below the list.`, 'bad');
    else say(result.rows.length ? `Found ${result.rows.length} allowance(s).` : 'No allowances found.', result.rows.length ? '' : 'ok');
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
  // Item 75: an email alert for new approvals, set up for this wallet.
  const alertLink = document.getElementById('approval-alert');
  if (alertLink) alertLink.href = `../event-recipes/?recipe=approvals&address=${encodeURIComponent(view.owner)}`;
  el.results.hidden = false;
  el.rows.replaceChildren();
  const network = view.network === 'mainnet' ? 'Koinos mainnet' : 'a test chain';
  el.summary.textContent = `Wallet ${view.owner} on ${network}. ${view.checked.length} token(s) checked.` +
    (canRevoke() ? '' : ' To cancel, connect this wallet with Kondor.');
  // Big numbers, what they mean, and the action right here: cancel (Carl, 2026-12-06).
  const open = view.rows.map((r, i) => [r, i]).filter(([r]) => !r.done);
  const unlimited = open.filter(([r]) => r.unlimited).length;
  const reportBox = document.getElementById('report');
  report(reportBox, {
    items: [
      { value: open.length, label: `spending right${open.length === 1 ? '' : 's'} given`, tone: open.length ? 'warn' : 'good' },
      { value: unlimited, label: 'unlimited (can take everything)', tone: unlimited ? 'bad' : 'good' },
      { value: view.checked.length, label: 'tokens checked', tone: 'info' },
    ],
    says: !open.length ? 'No app or wallet can spend tokens from this wallet. Nothing to do.'
      : `${open.length === 1 ? 'One app or wallet' : `${open.length} apps or wallets`} can spend tokens from this wallet without asking again${unlimited ? `, ${unlimited} of them with no limit` : ''}. Cancel the ones you no longer use: it costs only a little Mana.`,
    mood: unlimited ? 'bad' : open.length ? 'warn' : 'good',
    next: !open.length ? [] : canRevoke()
      ? [{ label: `Cancel ${open.length === 1 ? 'it' : open.length > MAX_REVOKES_IN_ONE_GO ? `the first ${MAX_REVOKES_IN_ONE_GO}` : `all ${open.length}`} now${batchWords(Math.min(open.length, MAX_REVOKES_IN_ONE_GO))}`, primary: true, onClick: () => revoke(open.slice(0, MAX_REVOKES_IN_ONE_GO).map(([, i]) => i)) }]
      : [{ label: '👛 Connect Kondor to cancel', primary: true, onClick: () => document.getElementById('connect')?.click() }],
  });
  if (reportBox && state.busy) reportBox.querySelectorAll('button').forEach((b) => { b.disabled = true; });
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
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Cancel';
    button.disabled = state.busy || !canRevoke();
    button.addEventListener('click', () => revoke([i]));
    const cells = [pick, tokenLabel(row.token), code(row.spender), amount, button];
    for (const c of cells) {
      const td = document.createElement('td');
      td.append(c);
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
  if (view.unsupported.length) {
    note(`Cannot list allowances (older token, or no token at that address): ${view.unsupported.map((t) => t.symbol ?? t.address).join(', ')}.`);
  }
  for (const f of view.failed) note(`Could not check ${f.address}: ${f.message}`);
  if (view.history.error) note(`Could not read the wallet history: ${view.history.error} Only KOIN, VHP, the tokens you typed and tokens found so far were checked.`);
  else if (!view.history.available) note('This node has no account history, so only KOIN, VHP and the tokens you typed were checked.');
  else if (!view.history.complete) note(`Only the newest ${view.history.scanned} history entries were read. Type older tokens under "Also check these tokens".`);
  if (view.incomplete.length) note(`Some tokens have more allowances than this page reads (1,000): ${view.incomplete.join(', ')}.`);
  if (view.skipped) note(`${view.skipped} more token(s) were not checked (limit 100).`);
  if (view.ignored?.length) note(`Not token addresses, so skipped: ${view.ignored.join(', ')}.`);
  updateSelected();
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
    if (left.length) say(`Cancelled ${cancelled}, but ${left.length} allowance(s) still show (last transaction ${last.transactionId}). Check again in a minute.`, 'bad');
    else if (blocks.length > 1) say(`Cancelled ${cancelled} allowance(s) in ${blocks.length} transactions. Last one in block ${last.blockNumber}: ${last.transactionId}.`, 'ok');
    else say(`Cancelled ${cancelled} allowance(s) in block ${last.blockNumber}. Transaction ${last.transactionId}.`, 'ok');
  } catch (error) {
    // A batch that failed while waiting for its block may still land: never say it was not sent.
    const maybeSent = step === 'wait' || step === 'confirm';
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

// A wallet address in the link (?address=1..., like every wallet page; the old ?owner= still works) is filled in,
// but nothing runs until a click.
const linkParams = new URLSearchParams(location.search);
const fromLink = linkParams.get('address') ?? linkParams.get('owner');
if (fromLink && isAddress(fromLink)) el.owner.value = fromLink;
const networkFromLink = new URLSearchParams(location.search).get('network');
if (networkFromLink === 'local') {
  el.network.value = 'local';
  el.network.closest('details')?.setAttribute('open', ''); // never hide a non-mainnet choice under Advanced
}
