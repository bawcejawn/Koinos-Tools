// The airdrop page. Checks a token with the audit gate, builds the list of recipients, and sends
// the transfers in batches, each signed by the person's own Kondor wallet. This file never sees a
// private key. Everything from the chain, a file or the person is shown with textContent, never as HTML.

import { networkLine, nextNeeds, sayAt } from '../assets/setup-help.js';
import { TimeoutProvider, getMana, formatMana } from '../lib/tools/koilib-fixes/src/index.js';
import { MAINNET_CHAIN_ID, NETWORKS, parseNodeUrl } from '../lib/tools/allowances/src/allowances.js';
import { FAIL, PASS, auditToken, loadSiteFiles, senderBalance } from '../lib/tools/airdrop/src/audit.js';
import {
  LIMITS, formatAmount, fromHolders, holdersFromFile, parseAmount, parseRecipients, planId, reportCsv, toBatches, totalOf,
} from '../lib/tools/airdrop/src/plan.js';
import {
  AirdropError, batchRcLimit, batchSizeFor, describeSendError, manaNeeded, measureBatch, readBlockLimits, resolveUnknown, sendAirdrop,
} from '../lib/tools/airdrop/src/send.js';
import { newProgress, readToken } from '../lib/tools/token-holders/src/holders.js';
import { readAllHolders } from '../lib/tools/airdrop/src/holders.js';
import { addressBytes, mapLimit, readContractState } from '../lib/tools/upgrade-transparency/src/upgrades.js';
import { CLAIMS_ABI } from '../lib/tools/airdrop-claims/src/abi.js';
import { CLAIMS_CONTRACTS, ClaimsError, checkClaimsContract, checkExpiry, checkTitle, findDrafts, planClaimTransactions, tokenHasApprove, transactionCount } from '../lib/tools/airdrop-claims/src/claims.js';
import { SetupError, describeTransactions, manaEstimate, setupClaims } from '../lib/tools/airdrop-claims/src/setup.js';
import { utils } from 'koilib';
import { plainError } from '../assets/errors.js';
import { kondorAccounts, walletReady, walletSigner } from '../assets/wallet.js';
import { isMainnetChainId } from '../lib/tools/kit/src/chain-id.js';

const $ = (id) => document.getElementById(id);
const SHOWN = 50; // recipients shown in the table
const HOLDER_ENTRIES = 100_000; // token history entries read for a holder list
const SAVE_KEY = (id) => `koinos-tools-airdrop:${id}`;
const CLAIM_KEY = (id) => `koinos-tools-airdrop-claims:${id}`;

const state = {
  sender: null, // the address Kondor gave
  node: null, // { provider, url, network, chainId }
  audit: null, // the passing audit for state.audit.address on state.node
  holders: null, // { token, decimals, holders: [{ address, balance }], source }
  plan: null, // { id, rows, batchSize, batches, total, saved: { rcPerTransfer, progress } }
  busy: false,
  stop: null,
  // chainId/token -> { rcPerTransfer, batchSize } from a free test run (also kept in this browser).
  measured: {
    key: (k) => `koinos-tools-airdrop-measured:${k}`,
    get(k) {
      try {
        const m = JSON.parse(localStorage.getItem(this.key(k)) ?? 'null');
        if (!m || !/^[1-9]\d{0,18}$/.test(String(m.rcPerTransfer)) || !Number.isInteger(m.batchSize) || m.batchSize < LIMITS.minBatch || m.batchSize > LIMITS.batch) return undefined;
        return { rcPerTransfer: BigInt(m.rcPerTransfer), batchSize: m.batchSize };
      } catch {
        return undefined;
      }
    },
    set(k, { rcPerTransfer, batchSize }) {
      try {
        localStorage.setItem(this.key(k), JSON.stringify({ rcPerTransfer: rcPerTransfer.toString(), batchSize }));
      } catch { /* private window */ }
    },
  },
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
  sayAt(pressed, $('status'), text, kind); // under the pressed button when the status line is in another step
}
let pressed = null;
document.addEventListener('click', (e) => { pressed = e.target.closest?.('button') ?? pressed; }, true);

const n = (x) => Number(x).toLocaleString('en-US');
const sym = () => state.audit?.info?.symbol ?? '';
const dec = () => state.audit?.info?.decimals ?? 0;

function setBusy(on) {
  state.busy = on;
  for (const id of ['connect', 'audit', 'plan', 'read-holders', 'recheck', 'network']) $(id).disabled = on;
  $('stop').hidden = !on || !state.stop;
  updateStart();
}

function updateStart() {
  const ready = state.sender && state.audit?.pass && state.plan && state.plan.rows.length > 0 && $('confirm').checked;
  $('start').disabled = state.busy || !ready;
  const claim = deliverMode() === 'claim';
  const p = claim ? loadClaim(state.plan?.id)?.progress : state.plan?.saved?.progress;
  const started = p?.some((x) => x);
  $('start').textContent = claim ? (started ? 'Continue setting up the claims' : 'Set up the claim airdrop') : (started ? 'Continue the airdrop' : 'Start the airdrop');
  $('recheck').hidden = !started;
  $('report').hidden = !state.plan || claim;
  for (const r of document.querySelectorAll('input[name="deliver"]')) r.disabled = state.busy || Boolean(state.plan?.saved?.progress?.some((x) => x) || loadClaim(state.plan?.id)?.progress?.some((x) => x));
}

// The top line says which network this is. Your own node may be mainnet: it says so once the node has told its chain id.
const showNetwork = networkLine($('network'), $('where'), { custom: '❓ Your own node. Check a token first: then this line says if it is Koinos mainnet or a test chain.' });

// Which node and network the person picked. For "another node", its chain id decides.
async function pickNode() {
  const choice = $('network').value;
  let urls;
  if (choice === 'custom') urls = [parseNodeUrl($('custom-url').value)];
  else if (NETWORKS[choice]) urls = [...NETWORKS[choice].rpc];
  else throw new Error('Pick a network.');
  const provider = new TimeoutProvider(urls);
  const chainId = await provider.getChainId();
  if (typeof chainId !== 'string' || !chainId) throw new Error('The node did not give its chain id.');
  const network = isMainnetChainId(chainId) ? 'mainnet' : 'test';
  if (choice === 'mainnet' && network !== 'mainnet') throw new Error('This node is not Koinos mainnet.');
  if (choice === 'local' && network !== 'test') throw new Error('This node is on Koinos mainnet, not a test chain.');
  showNetwork(network);
  return { provider, url: urls[0], network, chainId, custom: choice === 'custom' };
}

// Anything that depends on the network starts over when it changes.
function resetFromNetwork() {
  showNetwork();
  state.node = null;
  state.audit = null;
  state.plan = null;
  state.holders = null;
  $('audit-box').hidden = true;
  $('plan-box').hidden = true;
  $('send-box').hidden = true;
  $('holders-status').textContent = '';
  updateStart();
}

$('network').addEventListener('change', () => {
  $('custom-row').hidden = $('network').value !== 'custom';
  resetFromNetwork();
  showDeliver();
});
$('custom-url').addEventListener('change', resetFromNetwork);
$('confirm').addEventListener('change', updateStart);
$('token').addEventListener('input', () => {
  state.audit = null;
  state.plan = null;
  $('audit-box').hidden = true;
  $('plan-box').hidden = true;
  updateStart();
});
for (const r of document.querySelectorAll('input[name="source"]')) {
  r.addEventListener('change', () => {
    const holders = document.querySelector('input[name="source"]:checked').value === 'holders';
    $('list-box').hidden = holders;
    $('holders-box').hidden = !holders;
    state.plan = null;
    $('plan-box').hidden = true;
    updateStart();
  });
}
$('split').addEventListener('change', () => {
  $('holders-amount-label').textContent = $('split').value === 'share' ? 'Total to split' : 'Amount each';
});

// ---- 1. wallet ----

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

$('connect').addEventListener('click', async () => {
  if (!walletReady()) {
    say('Kondor was not found. Install the Kondor extension (link above), reload this page, and try again.', 'bad');
    return;
  }
  setBusy(true);
  say('Waiting for Kondor… pick an account in the Kondor window.');
  try {
    const accounts = await withTimeout(kondorAccounts().catch((e) => { throw fromWallet(e); }), 120_000, 'Kondor did not answer. Install or unlock Kondor, reload this page and try again.');
    let address;
    for (const a of Array.isArray(accounts) ? accounts : []) {
      try {
        await addressBytes(a?.address);
        address = a.address;
        break;
      } catch { /* not an address */ }
    }
    if (!address) throw new Error('Kondor did not share an account.');
    if (state.sender !== address) state.plan = null;
    state.sender = address;
    $('sender').value = address;
    say(`Connected: ${address}`, 'ok');
  } catch (error) {
    say(describeSendError(error), 'bad');
  } finally {
    setBusy(false);
  }
});

// Kondor's signer, wrapped so koilib's transaction is handed over as plain data (the extension
// cannot receive class instances) with the token ABI built into koilib, so Kondor shows "transfer".
function kondorSigner(address, token, more = {}) {
  const inner = walletSigner(address);
  const abis = { [token]: JSON.parse(JSON.stringify(utils.tokenAbi)), ...JSON.parse(JSON.stringify(more)) };
  return {
    getAddress: () => address,
    async signTransaction(transaction) {
      let signed;
      try {
        try {
          signed = await inner.signTransaction(JSON.parse(JSON.stringify(transaction)), abis);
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

// ---- 2. token ----

async function runAudit(token) {
  const node = state.node ?? (state.node = await pickNode());
  const { files, notes } = await loadSiteFiles(new URL('../', location.href).href);
  const result = await auditToken({ url: node.url, token, files, network: node.network });
  result.notes = [...notes, ...result.notes];
  return result;
}

function showAudit(result, balance) {
  $('audit-box').hidden = false;
  $('audit-box').className = `answer ${result.pass ? 'good' : 'danger'}`;
  $('audit-verdict').replaceChildren(el('strong', {
    class: result.pass ? 'ok' : 'bad',
    text: result.pass ? `✓ ${result.info.symbol} passed the checks. It can be sent.` : '✗ This token did not pass the checks, so it cannot be sent here.',
  }));
  const list = $('audit-checks');
  list.replaceChildren();
  for (const c of result.checks) {
    const mark = c.level === PASS ? '✓' : c.level === FAIL ? '✗' : '!';
    const cls = c.level === PASS ? 'ok' : c.level === FAIL ? 'bad' : 'warn';
    const li = el('li', {}, el('span', { class: cls, text: `${mark} ${c.title}` }));
    if (c.detail) li.append(' ', el('span', { class: 'notes', text: c.detail }));
    if (c.action) {
      const params = new URLSearchParams(c.action.tool === 'token-list' ? { q: result.address } : { address: result.address });
      li.append(' ', el('a', { href: `../${c.action.tool}/?${params}`, text: c.action.text }));
    }
    list.append(li);
  }
  for (const note of result.notes ?? []) list.append(el('li', { class: 'notes', text: note }));
  $('audit-balance').textContent = balance === null ? '' : `Your wallet holds ${formatAmount(balance, result.info.decimals)} ${result.info.symbol}.`;
}

$('audit').addEventListener('click', async () => {
  const token = $('token').value.trim();
  try {
    await addressBytes(token);
  } catch (error) {
    say(`Token address: ${error.message}`, 'bad');
    return;
  }
  setBusy(true);
  say('Checking the token…');
  try {
    const result = await runAudit(token);
    const balance = result.pass && state.sender ? await senderBalance({ url: state.node.url, token, sender: state.sender }) : null;
    state.audit = result.pass ? result : null;
    state.plan = null;
    showAudit(result, balance);
    say(result.pass ? 'The token passed. Now pick who gets it (step 2).' : 'The token did not pass. See why above.', result.pass ? 'ok' : 'bad');
  } catch (error) {
    state.audit = null;
    say(plainError(error, 'Could not check the token: '), 'bad');
  } finally {
    setBusy(false);
  }
});

// ---- 3. recipients ----

$('list-file').addEventListener('change', async () => {
  const file = $('list-file').files?.[0];
  if (!file) return;
  if (file.size > LIMITS.listBytes) {
    say('That file is too big (more than 1 MB).', 'bad');
    return;
  }
  $('list').value = await file.text();
  say(`Loaded ${file.name}. Click "Check the list".`);
});

$('holders-file').addEventListener('change', async () => {
  const file = $('holders-file').files?.[0];
  if (!file) return;
  try {
    if (file.size > 20_000_000) throw new Error('That file is too big.');
    const parsed = holdersFromFile(JSON.parse(await file.text()));
    state.holders = { token: parsed.token, decimals: null, holders: parsed.holders, source: file.name };
    $('holders-token').value = parsed.token;
    $('holders-status').textContent = `${n(parsed.holders.length)} holders of ${parsed.token} from ${file.name}.`;
  } catch (error) {
    state.holders = null;
    $('holders-status').textContent = `Could not use that file: ${error.message}`;
  }
});

$('read-holders').addEventListener('click', async () => {
  const token = $('holders-token').value.trim() || $('token').value.trim();
  try {
    await addressBytes(token);
  } catch (error) {
    $('holders-status').textContent = `Token address: ${error.message}`;
    return;
  }
  setBusy(true);
  const controller = new AbortController();
  state.stop = controller;
  $('stop').hidden = false;
  try {
    const node = state.node ?? (state.node = await pickNode());
    const progress = newProgress(token, node.chainId);
    $('holders-status').textContent = 'Reading the token\'s history…';
    await readAllHolders(node.url, progress, {
      maxEntries: HOLDER_ENTRIES,
      signal: controller.signal,
      onProgress: (p) => { $('holders-status').textContent = `Read ${n(Object.keys(p.balances).length)} holders so far…`; },
    });
    if (controller.signal.aborted) throw new Error('stopped before the list was finished, so it was not used');
    const holders = Object.entries(progress.balances).map(([address, balance]) => ({ address, balance }));
    const complete = progress.hi !== null && progress.hi <= progress.lo;
    state.holders = { token, decimals: null, holders, source: 'chain' };
    $('holders-status').textContent = `${n(holders.length)} holders of ${token}${complete ? '' : ` (only the newest ${n(HOLDER_ENTRIES)} history entries were read, so some older holders may be missing)`}.`;
  } catch (error) {
    $('holders-status').textContent = plainError(error, 'Could not read the holders: ');
  } finally {
    state.stop = null;
    setBusy(false);
  }
});

async function recipientsFromHolders(node) {
  const h = state.holders;
  if (!h) throw new Error('Click "Read the holders" (or open a holders file) first.');
  if (h.decimals === null) h.decimals = (await readToken(node.url, h.token)).decimals;
  const exclude = [state.sender, state.audit.address, h.token];
  const minText = $('min-held').value.trim();
  const minBalance = minText ? parseAmount(minText, h.decimals) : 0n;
  let candidates = h.holders.filter((x) => !exclude.includes(x.address) && BigInt(x.balance) >= minBalance);
  let contracts = 0;
  if ($('skip-contracts').checked) {
    let done = 0;
    const checked = await mapLimit(candidates, 4, async (x) => {
      const s = await readContractState(node.url, x.address);
      say(`Checking which holders are contracts… ${n(++done)} of ${n(candidates.length)}`);
      return s.exists ? null : x;
    });
    contracts = checked.filter((x) => x === null).length;
    candidates = checked.filter(Boolean);
  }
  const mode = $('split').value;
  const amountText = $('holders-amount').value.trim();
  if (!amountText) throw new Error(mode === 'share' ? 'Type the total to split.' : 'Type the amount each holder gets.');
  const value = parseAmount(amountText, dec());
  const { rows, left } = fromHolders(candidates, { mode, amount: value, total: value, exclude, minBalance });
  const notes = [];
  if (contracts) notes.push(`${n(contracts)} contracts were left out.`);
  if (left.zero) notes.push(`${n(left.zero)} holders would get less than the smallest unit, so they were left out.`);
  if (left.overLimit) notes.push(`Only the ${n(LIMITS.recipients)} biggest holders are included (${n(left.overLimit)} more were left out). Send another airdrop for the rest.`);
  return { rows, errors: [], notes };
}

$('plan').addEventListener('click', async () => {
  if (!state.audit?.pass) {
    say('Check the token first (step 1). It must pass.', 'bad');
    return;
  }
  if (!state.sender) {
    say('Connect Kondor first (the button above Check the list): the airdrop is sent from that wallet.', 'bad');
    return;
  }
  setBusy(true);
  say('Checking the list…');
  try {
    const node = state.node;
    const holdersMode = document.querySelector('input[name="source"]:checked').value === 'holders';
    const result = holdersMode
      ? await recipientsFromHolders(node)
      : await parseRecipients($('list').value, { decimals: dec(), sameAmount: $('same-amount').value, exclude: [state.sender, state.audit.address] });
    const rows = result.rows;
    const id = await planId({ chainId: node.chainId, token: state.audit.address, sender: state.sender, rows });
    const saved = loadSaved(id);
    const measured = state.measured.get(`${node.chainId}/${state.audit.address}`);
    const batchSize = saved?.batchSize ?? measured?.batchSize ?? LIMITS.batch;
    state.plan = { id, rows, batchSize, batches: toBatches(rows, batchSize), total: totalOf(rows), saved: saved ?? { rcPerTransfer: measured?.rcPerTransfer ?? null, progress: null } };
    const balance = await senderBalance({ url: node.url, token: state.audit.address, sender: state.sender });
    showPlan(result, balance);
    renderSend();
    showDeliver();
    if (result.errors.length) say(`${n(result.errors.length)} line(s) have a problem: fix them, then check the list again.`, 'bad');
    else if (rows.length === 0) say('Nobody to send to.', 'bad');
    else if (state.plan.total > balance) say('Your wallet does not hold enough of the token for this list.', 'bad');
    else if (!canSave()) say('This browser does not let the page save its progress (a private window?). Open the page in a normal window before sending.', 'bad');
    else if (saved?.progress?.some((x) => x)) say('This airdrop was started before. Click "Check what was sent", then continue.', 'warn');
    else say('The list is ready. Read the summary, then go to step 3.', 'ok');
    if (result.errors.length || rows.length === 0 || state.plan.total > balance) {
      state.plan = null;
      $('send-box').hidden = true;
    }
  } catch (error) {
    state.plan = null;
    say(error.message, 'bad');
  } finally {
    setBusy(false);
  }
});

function showPlan(result, balance) {
  const p = state.plan;
  $('plan-box').hidden = false;
  const txs = p.batches.length;
  const after = balance - p.total;
  const opens = p.saved.rcPerTransfer ? `Kondor opens ${n(txs)} times` : `Kondor opens ${n(txs + 1)} times; the free test run may split them into smaller ones`;
  $('plan-summary').textContent = `${n(p.rows.length)} recipients, ${formatAmount(p.total, dec())} ${sym()} in total, in ${n(txs)} transaction${txs === 1 ? '' : 's'} (${opens}). ` +
    (after >= 0n ? `You will have ${formatAmount(after, dec())} ${sym()} left.` : `You only hold ${formatAmount(balance, dec())} ${sym()}.`);
  const errors = $('plan-errors');
  errors.replaceChildren();
  for (const e of result.errors.slice(0, 50)) errors.append(el('li', { class: 'bad', text: `Line ${e.line}: ${e.why}${e.text ? ` (${e.text})` : ''}` }));
  if (result.errors.length > 50) errors.append(el('li', { text: `…and ${n(result.errors.length - 50)} more.` }));
  for (const note of result.notes ?? []) errors.append(el('li', { text: note }));
  const body = $('plan-rows');
  body.replaceChildren();
  for (const [i, r] of p.rows.slice(0, SHOWN).entries()) {
    body.append(el('tr', {}, el('td', { text: String(i + 1) }), el('td', { class: 'addr', text: r.address }), el('td', { text: `${formatAmount(r.amount, dec())} ${sym()}` })));
  }
  $('plan-more').textContent = p.rows.length > SHOWN ? `Showing the first ${SHOWN}. The report lists everyone.` : '';
}

// ---- 3. send ----

function loadSaved(id) {
  try {
    const s = JSON.parse(localStorage.getItem(SAVE_KEY(id)) ?? 'null');
    if (!s || !Number.isInteger(s.batchSize) || s.batchSize < 1 || !Array.isArray(s.progress)) return null;
    return { batchSize: s.batchSize, rcPerTransfer: s.rcPerTransfer ? BigInt(s.rcPerTransfer) : null, progress: s.progress };
  } catch {
    return null;
  }
}

// Saves progress in this browser and reads it back. Throws when it cannot: the sender then refuses
// to send, because a page that forgets which transaction numbers it used could pay people twice.
function save() {
  const p = state.plan;
  if (!p) return;
  const text = JSON.stringify({ batchSize: p.batchSize, rcPerTransfer: p.saved.rcPerTransfer?.toString() ?? null, progress: p.saved.progress });
  try {
    localStorage.setItem(SAVE_KEY(p.id), text);
  } catch { /* checked below */ }
  let back = null;
  try {
    back = localStorage.getItem(SAVE_KEY(p.id));
  } catch { /* checked below */ }
  if (back !== text) throw new Error('this browser does not let the page save its progress (a private window, or storage is full or blocked). Use a normal window.');
}

function canSave() {
  try {
    const k = 'koinos-tools-airdrop-test';
    localStorage.setItem(k, '1');
    const ok = localStorage.getItem(k) === '1';
    localStorage.removeItem(k);
    return ok;
  } catch {
    return false;
  }
}

const STATUS_WORDS = {
  sent: 'Sent, waiting for a block',
  confirmed: 'Done',
  failed: 'Failed in its block: will be sent again',
  retry: 'Not sent: will be sent again',
  unknown: 'Not sure yet: click "Check what was sent"',
  check: 'Check by hand: its transaction number was used by another transaction',
};
// Batches that "Continue" may still send.
const toSend = (x) => !x || x.status === 'retry' || x.status === 'failed';

function renderSend() {
  const p = state.plan;
  if (!p) return;
  const progress = p.saved.progress ?? p.batches.map(() => null);
  $('send-box').hidden = false;
  $('send-progress').max = p.batches.length;
  $('send-progress').value = progress.filter((x) => x?.status === 'confirmed').length;
  const body = $('send-rows');
  body.replaceChildren();
  for (const [i, batch] of p.batches.entries()) {
    const x = progress[i];
    const status = el('td', { text: x ? STATUS_WORDS[x.status] ?? x.status : 'Not sent yet' });
    if (x?.transactionId) status.append(el('br'), el('span', { class: 'addr', text: x.transactionId }));
    if (x?.short?.length) status.append(el('br'), el('span', { class: 'warn', text: `${x.short.length} got less than sent (the token took a tax).` }));
    if (x?.error) status.append(el('br'), el('span', { class: 'bad', text: x.error }));
    body.append(el('tr', {}, el('td', { text: String(i + 1) }), el('td', { text: String(batch.length) }), status));
  }
  updateStart();
}

$('stop').addEventListener('click', () => {
  state.stop?.abort();
  say('Stopping after this transaction…');
});

$('start').addEventListener('click', async () => {
  if (!state.plan || state.busy) return;
  if (!canSave()) {
    say('This browser does not let the page save its progress (a private window, or storage is blocked). Open the page in a normal window: without saving, a reload could send the airdrop twice.', 'bad');
    return;
  }
  await withAirdropLock(deliverMode() === 'claim' ? runClaimSetup : runAirdrop);
});

// One run (or check) per airdrop at a time, across all tabs of this browser. Without locks (a very
// old browser), nothing is sent: two tabs could otherwise send the same batch.
async function withAirdropLock(fn) {
  if (!navigator.locks?.request) {
    say('This browser is too old for the airdrop (it cannot stop two tabs sending the same airdrop). Use a recent Chrome, Brave or Edge.', 'bad');
    return;
  }
  await navigator.locks.request(`koinos-tools-airdrop:${state.plan.id}`, { ifAvailable: true }, async (lock) => {
    if (!lock) say('This airdrop is busy in another tab. Use that tab, or close it and try again.', 'bad');
    else await fn();
  });
}

// What another tab (or an earlier visit) saved wins over what this tab remembers.
function reloadSaved(p) {
  const stored = loadSaved(p.id);
  if (!stored) return;
  p.batchSize = stored.batchSize;
  p.batches = toBatches(p.rows, p.batchSize);
  p.saved = { rcPerTransfer: stored.rcPerTransfer, progress: stored.progress };
}

async function runAirdrop() {
  const p = state.plan;
  if (!p || state.busy) return;
  reloadSaved(p);
  setBusy(true);
  const controller = new AbortController();
  state.stop = controller;
  $('stop').hidden = false;
  try {
    const node = state.node;
    const token = state.audit.address;
    // The gate is checked again right now: the token may have changed since step 1.
    say('Checking the token again…');
    const again = await runAudit(token);
    if (!again.pass || again.codeSha256 !== state.audit.codeSha256) {
      state.audit = null;
      showAudit(again, null);
      throw new Error('The token no longer passes the checks. Nothing was sent.');
    }
    p.saved.progress ??= p.batches.map(() => null);
    if (p.saved.progress.every((x) => x?.status === 'confirmed')) {
      say('Nothing is left to send: every transaction is Done.', 'ok');
      return;
    }
    const left = p.batches.flatMap((b, i) => (toSend(p.saved.progress[i]) ? b : []));
    const balance = await senderBalance({ url: node.url, token, sender: state.sender });
    if (totalOf(left) > balance) throw new Error('Your wallet does not hold enough of the token for what is left to send. Nothing was sent.');
    const signer = kondorSigner(state.sender, token);

    if (!p.saved.rcPerTransfer) {
      // One free test run of the first batch measures this token's Mana per transfer. If the batch
      // does not fit in one transaction, try smaller batches (only before anything was sent).
      for (;;) {
        const first = p.batches.find((_, i) => toSend(p.saved.progress[i]));
        say(`Kondor opens for a free test run of ${first.length} transfers: the node tries a signed test copy and does not put it in a block. Accept it to measure the Mana…`);
        try {
          const m = await measureBatch({ provider: node.provider, signer, network: node.network, token, sender: state.sender, batch: first });
          p.saved.rcPerTransfer = m.rcPerTransfer;
          // Keep each transaction to about a third of a block, so it gets into a block quickly.
          const size = batchSizeFor(m.rcPerTransfer, await readBlockLimits(node.provider));
          if (size < p.batchSize && !p.saved.progress.some((x) => x)) {
            p.batchSize = size;
            p.batches = toBatches(p.rows, p.batchSize);
            p.saved.progress = p.batches.map(() => null);
            renderSend();
          }
          state.measured.set(`${node.chainId}/${token}`, { rcPerTransfer: m.rcPerTransfer, batchSize: p.batchSize });
          break;
        } catch (error) {
          const sentAny = p.saved.progress.some((x) => x);
          if (!(error instanceof AirdropError && error.kind === 'too_big') || sentAny || p.batchSize <= LIMITS.minBatch) throw error;
          p.batchSize = Math.max(LIMITS.minBatch, Math.floor(p.batchSize / 2));
          p.batches = toBatches(p.rows, p.batchSize);
          p.saved.progress = p.batches.map(() => null);
          renderSend();
        }
      }
      save();
    }

    const remaining = p.batches.filter((_, i) => toSend(p.saved.progress[i]));
    const need = manaNeeded(p.saved.rcPerTransfer, remaining);
    const mana = await getMana(node.provider, state.sender);
    const firstLimit = batchRcLimit(p.saved.rcPerTransfer, remaining[0]?.length ?? 1);
    if (mana.mana < firstLimit) throw new Error(`Not enough Mana: one transaction needs about ${formatMana(firstLimit)} Mana and you have ${formatMana(mana.mana)}. Mana refills over time; try later.`);
    const manaNote = mana.mana < need ? ` You have less Mana (${formatMana(mana.mana)}) than the whole airdrop needs (about ${formatMana(need)}), so it may stop part way: continue when your Mana has refilled.` : '';

    const words = {
      settle: () => 'Asking the chain about the transactions sent before…',
      check: (b) => `Transaction ${b + 1} of ${p.batches.length}: checking the token still runs the same code…`,
      mana: (b) => `Transaction ${b + 1}: waiting for enough free Mana…`,
      slot: (b) => `Transaction ${b + 1}: waiting for a free place at the node…`,
      sign: (b) => `Kondor opens for transaction ${b + 1} of ${p.batches.length} (${p.batches[b].length} transfers). Check it says transfer, then accept.${manaNote}`,
      send: (b) => `Sending transaction ${b + 1}…`,
      sent: (b) => `Transaction ${b + 1} sent.`,
      wait: (b) => `Waiting for transaction ${b + 1} to be in a block…`,
    };
    await sendAirdrop({
      provider: node.provider, signer, network: node.network, token, sender: state.sender, batches: p.batches,
      codeSha256: state.audit.codeSha256, readUrl: node.url, rcPerTransfer: p.saved.rcPerTransfer,
      progress: p.saved.progress, signal: controller.signal,
      onProgress: () => { save(); renderSend(); },
      onStep: ({ step, batch }) => { if (words[step]) say(words[step](batch)); },
    });
    const after = await senderBalance({ url: node.url, token, sender: state.sender });
    const short = p.saved.progress.reduce((s, x) => s + (x?.short?.length ?? 0), 0);
    const spent = balance - after;
    let text = `Done: ${n(p.rows.length)} recipients, ${n(p.batches.length)} transactions. Your wallet now holds ${formatAmount(after, dec())} ${sym()}. The blocks become final in about 3 minutes; "Check what was sent" confirms it.`;
    if (short) text += ` ${n(short)} recipients got less than sent: this token takes a tax on transfers.`;
    if (spent < totalOf(left)) text += ' Your balance went down by less than was sent: check the report and the recipients.';
    say(text, short ? 'warn' : 'ok');
  } catch (error) {
    say(describeSendError(error), 'bad');
  } finally {
    state.stop = null;
    renderSend();
    setBusy(false);
  }
}

$('recheck').addEventListener('click', () => {
  if (state.plan && !state.busy) withAirdropLock(deliverMode() === 'claim' ? recheckClaims : recheck);
});

async function recheck() {
  const p = state.plan;
  if (!p) return;
  reloadSaved(p);
  if (!p.saved.progress) return;
  setBusy(true);
  say('Asking the chain which transactions went through…');
  try {
    const { waiting, check } = await resolveUnknown({ provider: state.node.provider, sender: state.sender, progress: p.saved.progress });
    save();
    renderSend();
    if (check) say(`${check} transaction(s) need a check by hand (see the list). Nothing will be sent for them. Look at those recipients' balances, and send to them in a new airdrop only if they got nothing.`, 'bad');
    else if (waiting) say('Some transactions are still waiting for a block (or for their block to be final). Check again in a minute or two.', 'warn');
    else say('Checked. Transactions not marked Done will be sent when you continue.', 'ok');
  } catch (error) {
    say(describeSendError(error), 'bad');
  } finally {
    setBusy(false);
  }
}

$('report').addEventListener('click', () => {
  const p = state.plan;
  if (!p) return;
  const csv = reportCsv({ rows: p.rows, batches: p.batches, results: p.saved.progress ?? [], decimals: dec(), symbol: sym() });
  const a = el('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), download: `airdrop-${sym().replace(/[^A-Za-z0-9]/g, '') || 'token'}-${p.id.slice(0, 8)}.csv` });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
});

// ---- 4b. let people claim ----

function deliverMode() {
  return document.querySelector('input[name="deliver"]:checked')?.value === 'claim' ? 'claim' : 'send';
}

function showDeliver() {
  // A choice that can not work yet is not offered: claims need their shared contract on mainnet.
  const onlySend = $('network').value === 'mainnet' && !CLAIMS_CONTRACTS.mainnet;
  $('deliver-choice').hidden = onlySend;
  if (onlySend) document.querySelector('input[name="deliver"][value="send"]').checked = true;
  const claim = deliverMode() === 'claim';
  $('claim-box').hidden = !claim;
  $('expiry-row').hidden = document.querySelector('input[name="expiry"]:checked')?.value !== 'date';
  $('claims-contract-row').hidden = !claim || $('network').value === 'mainnet';
  $('send-box').hidden = claim || !state.plan;
  if (claim && state.plan) {
    const est = manaEstimate(state.plan.rows.length);
    $('claim-cost').textContent = `Mana for you: about ${formatMana(est.claims)} to set it up, in ${n(Math.ceil(state.plan.rows.length / 200) || 1)} or so transactions (sending to everyone now would use about ${formatMana(est.send)}). Each person pays about 0.02 Mana for their own claim.`;
  } else $('claim-cost').textContent = '';
  const saved = claim ? loadClaim(state.plan?.id) : null;
  if (saved?.progress) renderClaimProgress(saved, saved.progress.length);
  updateStart();
}
for (const r of document.querySelectorAll('input[name="deliver"], input[name="expiry"]')) r.addEventListener('change', showDeliver);

function claimsAddress() {
  const node = state.node;
  if (node?.network === 'mainnet') {
    if (!CLAIMS_CONTRACTS.mainnet) throw new Error('Claim airdrops are not live on Koinos mainnet yet: the shared claims contract has not been uploaded. Use "Send to everyone now" for now.');
    return CLAIMS_CONTRACTS.mainnet;
  }
  const a = $('claims-contract').value.trim();
  if (!/^1[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(a)) throw new Error('Type the claims contract address for this test chain.');
  return a;
}

function loadClaim(id) {
  if (!id) return null;
  try {
    const s = JSON.parse(localStorage.getItem(CLAIM_KEY(id)) ?? 'null');
    if (!s || !/^[1-9]\d*$/.test(String(s.nextId)) || !Array.isArray(s.progress) || typeof s.contract !== 'string') return null;
    return s;
  } catch {
    return null;
  }
}

function saveClaim(id, s) {
  const text = JSON.stringify(s);
  try {
    localStorage.setItem(CLAIM_KEY(id), text);
  } catch { /* checked below */ }
  let back = null;
  try {
    back = localStorage.getItem(CLAIM_KEY(id));
  } catch { /* checked below */ }
  if (back !== text) throw new Error('this browser does not let the page save its progress (a private window, or storage is full or blocked). Use a normal window.');
}

function expiryChoice(nowMs, rowsCount) {
  if (document.querySelector('input[name="expiry"]:checked')?.value !== 'date') return 0;
  const v = $('expiry-date').value;
  const ms = v ? new Date(v).getTime() : NaN;
  if (!Number.isFinite(ms)) throw new Error('Pick the end date and time, or choose "Never ends".');
  return checkExpiry(ms, nowMs, transactionCount(rowsCount));
}

const SETUP_WORDS = {
  settle: () => 'Asking the chain about the transactions sent before…',
  check: () => 'Checking the token still runs the same code…',
  sign: (i, total) => `Kondor opens for transaction ${i + 1} of ${total}. Check it, then accept.`,
  send: (i) => `Sending transaction ${i + 1}…`,
  wait: (i) => `Waiting for transaction ${i + 1} to be in a block…`,
};

function renderClaimProgress(saved, total) {
  const body = $('send-rows');
  body.replaceChildren();
  $('send-box').hidden = false;
  $('send-progress').max = total;
  $('send-progress').value = saved.progress.filter((x) => x?.status === 'confirmed').length;
  const infos = saved.infos ?? [];
  for (let i = 0; i < total; i += 1) {
    const x = saved.progress[i];
    const what = infos[i] ? [infos[i].create ? 'lock the tokens' : '', infos[i].addresses ? `${n(infos[i].addresses)} addresses` : '', infos[i].open ? 'open it' : ''].filter(Boolean).join(', ') : '';
    const status = el('td', { text: x ? STATUS_WORDS[x.status] ?? x.status : 'Not sent yet' });
    if (x?.transactionId) status.append(el('br'), el('span', { class: 'addr', text: x.transactionId }));
    if (x?.error) status.append(el('br'), el('span', { class: 'bad', text: x.error }));
    body.append(el('tr', {}, el('td', { text: String(i + 1) }), el('td', { text: what }), status));
  }
}

async function runClaimSetup() {
  const p = state.plan;
  if (!p || state.busy) return;
  setBusy(true);
  try {
    const node = state.node;
    const token = state.audit.address;
    const claimsId = claimsAddress();
    say('Checking the token again…');
    const again = await runAudit(token);
    if (!again.pass || again.codeSha256 !== state.audit.codeSha256) {
      state.audit = null;
      showAudit(again, null);
      throw new Error('The token no longer passes the checks. Nothing was sent.');
    }
    const info = await checkClaimsContract(node.url, claimsId, node.provider, { tokens: [token], network: node.network });
    let saved = loadClaim(p.id);
    if (saved && saved.contract !== claimsId) throw new Error('This list was already set up with another claims contract. Nothing was sent.');
    if (saved?.progress?.[0]?.status === 'failed') {
      saved = null; // the first transaction failed for good: no tokens moved, plan again with a fresh number
    }
    if (!saved) {
      const head = await node.provider.getHeadInfo();
      const title = checkTitle($('claim-title').value.trim());
      const expires = expiryChoice(Number(head.head_block_time), p.rows.length);
      const balance = await senderBalance({ url: node.url, token, sender: state.sender });
      if (p.total > balance) throw new Error('Your wallet does not hold enough of the token for this list. Nothing was sent.');
      // A draft of this token from this wallet (for example from a browser that lost its saved progress):
      // never lock the tokens a second time without the person knowing.
      const drafts = (await findDrafts(node.provider, claimsId, { creator: state.sender, token })).filter((d) => d.total === p.total);
      if (drafts.length && !$('status').dataset.draftsSeen?.includes(String(drafts[0].id))) {
        $('status').dataset.draftsSeen = drafts.map((d) => d.id).join(',');
        $('status').className = 'result bad';
        $('status').replaceChildren('This wallet already has a draft airdrop of this token with the same total that never opened: ',
          el('a', { href: claimLink(node, claimsId, drafts[0].id).href, text: `airdrop #${drafts[0].id}` }),
          '. Its tokens are still locked. Cancel it there to get them back. Click the button again only if you really want a second one.');
        return;
      }
      saved = { contract: claimsId, nextId: info.nextId.toString(), expires, title, progress: null };
    }
    // the claims contract pulls the total itself (audit AB-012): tokens with allowances get an approve first
    const approve = await tokenHasApprove(node.provider, token);
    const plan = await planClaimTransactions({ contract: claimsId, token, creator: state.sender, rows: p.rows, nextId: BigInt(saved.nextId), expires: saved.expires, title: saved.title, approve });
    saved.progress ??= plan.transactions.map(() => null);
    saved.infos = describeTransactions(plan, p.rows.length);
    saveClaim(p.id, saved);
    renderClaimProgress(saved, plan.transactions.length);
    const signer = kondorSigner(state.sender, token, { [claimsId]: CLAIMS_ABI });
    const c = await setupClaims({
      provider: node.provider, signer, network: node.network, creator: state.sender, plan, rows: p.rows, claimsId, token,
      codeSha256: state.audit.codeSha256, readUrl: node.url, progress: saved.progress,
      onProgress: () => { saveClaim(p.id, saved); renderClaimProgress(saved, plan.transactions.length); },
      onStep: ({ step, index }) => { if (SETUP_WORDS[step]) say(SETUP_WORDS[step](index, plan.transactions.length)); },
    });
    const link = claimLink(node, claimsId, c.id);
    $('status').className = 'result ok';
    $('status').replaceChildren(
      `Done: airdrop number ${c.id} is open. ${n(c.recipients)} addresses can claim ${formatAmount(c.total, dec())} ${sym()} in total. Share this link: `,
      el('a', { href: link.href, text: link.href }),
    );
  } catch (error) {
    if (error instanceof SetupError && error.kind === 'replan') {
      const s = loadClaim(p.id);
      if (s) {
        s.progress[0] = { ...s.progress[0], status: 'failed' };
        saveClaim(p.id, s);
      }
    }
    if (error instanceof SetupError && error.kind === 'cancelled') {
      try { localStorage.removeItem(CLAIM_KEY(p.id)); } catch { /* nothing saved */ }
    }
    say(error instanceof SetupError || error instanceof ClaimsError ? error.message : describeSendError(error), 'bad');
    // Tokens already locked in a draft: point to where it can be checked or cancelled.
    const s = loadClaim(p.id);
    if (s?.progress?.[0]?.status === 'confirmed' && state.node) {
      $('status').append(' The tokens are in a draft airdrop that is not open yet: ',
        el('a', { href: claimLink(state.node, s.contract, s.nextId).href, text: 'look at it on the claim page' }),
        ' (you can finish it here with Continue, or cancel it there and get every token back).');
    }
  } finally {
    setBusy(false);
  }
}

function claimLink(node, claimsId, id) {
  const link = new URL(`../airdrop-claims/?id=${id}`, location.href);
  if (node.network !== 'mainnet') {
    link.searchParams.set('contract', claimsId);
    if (node.custom) link.searchParams.set('node', node.url);
    else link.searchParams.set('network', 'local');
  }
  return link;
}

async function recheckClaims() {
  const p = state.plan;
  const saved = loadClaim(p?.id);
  if (!saved?.progress) return;
  setBusy(true);
  say('Asking the chain which transactions went through…');
  try {
    const { waiting, check } = await resolveUnknown({ provider: state.node.provider, sender: state.sender, progress: saved.progress });
    saveClaim(p.id, saved);
    renderClaimProgress(saved, saved.progress.length);
    if (check) say('A transaction number of this setup was used by another transaction from this wallet. Look up the airdrop on the claim page before doing anything else.', 'bad');
    else if (waiting) say('Some transactions are still waiting for a block (or for their block to be final). Check again in a minute or two.', 'warn');
    else say('Checked. Click Continue to finish setting it up.', 'ok');
  } catch (error) {
    say(describeSendError(error), 'bad');
  } finally {
    setBusy(false);
  }
}

// A token address in the link (?token=1...) is filled in; nothing runs until a click.
const params = new URLSearchParams(location.search);
const linked = params.get('token');
if (linked && /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(linked)) $('token').value = linked;
if (params.get('network') === 'local') $('network').value = 'local';
// A browser may restore the form after a reload: show the fields that go with what is picked.
$('custom-row').hidden = $('network').value !== 'custom';
showNetwork();
{
  const holders = document.querySelector('input[name="source"]:checked')?.value === 'holders';
  $('list-box').hidden = holders;
  $('holders-box').hidden = !holders;
}
showDeliver();
nextNeeds('token', () => (state.audit ? '' : 'Paste a token address and press Check the token first.'));
nextNeeds('list', () => (state.plan ? '' : 'Connect Kondor and press Check the list first.'));
