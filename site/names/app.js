// Name lookup and @names page. Lookups read the Koinos Nicknames contract on two public mainnet
// nodes with plain JSON-RPC (read only). Creating a name builds one mint here, has the person's own
// Kondor wallet sign it, checks what was signed, and sends it. This file never sees a private key.
// Everything from the chain, a file or the person is shown with textContent, never as HTML.

import { TimeoutProvider } from '../lib/tools/koilib-fixes/src/index.js';
import { ADDRESS, DEFAULT_NODES, checkAvailable, cleanName, lookupEverywhere, nameProblem, nameWarnings, namesOf } from '../lib/tools/names/src/names.js';
import { NETWORKS, createName, describeError } from '../lib/tools/names/src/create.js';
import { jobs } from '../assets/live.js';
import { keepInAddress } from '../assets/url-state.js';
import { kondorAccounts, lastAnswerFromMemory, walletReady, walletSigner } from '../assets/wallet.js';

const $ = (id) => document.getElementById(id);
const EXPLORER = (a) => `https://koinosscan.com/address/${encodeURIComponent(a)}`;
const state = { connected: null, busy: false, known: [], abi: null, checked: null };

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

// An address shown in full, with Copy and an explorer link.
function addressLine(address) {
  const copy = el('button', { type: 'button', class: 'copy-small', text: 'Copy' });
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(address);
      copy.textContent = 'Copied ✓';
    } catch {
      copy.textContent = 'Select and press Ctrl+C';
    }
    setTimeout(() => { copy.textContent = 'Copy'; }, 2000);
  });
  return el('p', {}, el('code', { class: 'addr', text: address }), ' ', copy, ' ',
    el('a', { href: EXPLORER(address), rel: 'noopener noreferrer', target: '_blank', text: 'explorer' }));
}

function warningList(warnings) {
  if (!warnings.length) return null;
  return el('ul', {}, ...warnings.map((w) => el('li', { class: 'warn', text: w.text })));
}

// Names of verified tokens (from the token list on this site), to warn about look-alikes.
async function loadKnown() {
  try {
    const res = await fetch('../token-list/mainnet.json');
    const list = await res.json();
    const tokens = (list.tokens ?? []).filter((t) => (t.tier ?? 'verified') === 'verified');
    state.known = tokens.flatMap((t) => [{ name: String(t.symbol ?? ''), note: 'a verified token' }, { name: String(t.name ?? ''), note: 'a verified token' }])
      .filter((k) => k.name.length >= 3 && k.name.length <= 40);
  } catch {
    state.known = [];
  }
}

const pickJob = jobs(document.querySelector('.paths.jobs'));
for (const b of document.querySelectorAll('.paths.jobs button')) b.addEventListener('click', () => keepInAddress({ job: b.dataset.name === 'mine' ? 'mine' : '' }));
if (new URLSearchParams(location.search).get('job') === 'mine') pickJob('mine');

async function lookup(text) {
  pickJob('find');
  $('look').hidden = true;
  const box = $('look-result');
  box.replaceChildren();
  box.className = '';
  const q = String(text ?? '').trim();
  if (!q) {
    say('look-status', 'Type an @name or paste an address first.');
    return;
  }
  say('look-status', 'Reading the chain…');
  try {
    if (ADDRESS.test(q)) {
      const r = await namesOf(DEFAULT_NODES[0], q).catch((e) => (e.kind ? namesOf(DEFAULT_NODES[1], q) : Promise.reject(e)));
      say('look-status', '');
      box.className = 'answer good';
      box.append(addressLine(r.address));
      if (!r.names.length) {
        box.append(el('p', { text: 'This address has no @name.' }));
        return;
      }
      box.append(el('p', {}, 'Main name: ', el('strong', { text: r.main ? `@${r.main}` : '(none set)' })));
      const others = r.names.filter((n) => n !== r.main);
      if (others.length) box.append(el('p', { text: `Also owns: ${others.map((n) => `@${n}`).join(', ')}` }));
      const warnings = r.names.flatMap((n) => nameWarnings(n, { known: state.known }).map((w) => ({ text: `@${n}: ${w.text}` })));
      if (warnings.length) {
        box.className = 'answer unsure';
        box.append(warningList(warnings));
      }
      return;
    }
    const name = cleanName(q);
    const warnings = nameWarnings(name, { known: state.known });
    const problem = nameProblem(name);
    if (problem) {
      say('look-status', '');
      box.className = 'answer danger';
      box.append(el('p', {}, el('strong', { text: 'This cannot be a real @name. ' }), problem));
      box.append(warningList(warnings) ?? '');
      return;
    }
    const { result, agree, answered, asked } = await lookupEverywhere(DEFAULT_NODES, name);
    say('look-status', '');
    if (!agree) {
      box.className = 'answer danger';
      box.append(el('p', {}, el('strong', { text: 'The nodes do not agree on this name. ' }), 'Do not use it now. Try again in a few minutes.'));
      return;
    }
    if (!result.address) {
      box.className = 'answer unsure';
      box.append(el('p', {}, el('strong', { text: `Nobody has @${name}.` }), ' It can be yours.'));
      const get = el('button', { type: 'button', class: 'secondary', text: `Get @${name}` });
      get.addEventListener('click', () => {
        pickJob('mine');
        $('new-name').value = name;
        $('create-warnings').replaceChildren();
        $('new-name').scrollIntoView({ behavior: 'smooth', block: 'center' });
        $('check-name').click();
      });
      box.append(el('p', { class: 'actions' }, get));
      box.append(warningList(warnings) ?? '');
      return;
    }
    box.className = `answer ${warnings.length ? 'unsure' : 'good'}`;
    box.append(el('p', {}, el('strong', { text: `@${name}` }), ' points to:'));
    box.append(addressLine(result.address));
    box.append(warningList(warnings) ?? '');
    box.append(el('p', { class: 'hint', text: answered === asked
      ? 'Both public nodes agree. Always send to the address, and check it with the person.'
      : 'Only one public node answered, so this could not be cross-checked. Look it up again later before sending anything.' }));
    if (answered !== asked) box.className = 'answer unsure';
  } catch (e) {
    say('look-status', e.kind ? `Could not read the chain: ${e.message}. Try again in a minute.` : e.message, 'bad');
  }
}

// ---------- Creating a name ----------

function pickNetwork() {
  const choice = $('network').value;
  if (choice === 'mainnet') return { ...NETWORKS.mainnet };
  const rpc = choice === 'custom' ? $('custom-url').value.trim() : NETWORKS.local.rpc;
  let url;
  try {
    url = new URL(rpc);
  } catch {
    throw new Error('Type the node address, like http://127.0.0.1:8280.');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('The node address must start with http:// or https://, with no name or password in it.');
  const contract = $('contract').value.trim();
  if (!ADDRESS.test(contract)) throw new Error('Paste the Nicknames contract address of that chain.');
  // A custom node is only for test chains: createName refuses it if it is mainnet with another contract.
  return { label: rpc, rpc: `${url.origin}${url.pathname}`.replace(/\/+$/, ''), contract, network: 'test' };
}

function updateRows() {
  const choice = $('network').value;
  $('custom-row').hidden = choice !== 'custom';
  $('contract-row').hidden = choice === 'mainnet';
  $('where').className = `where ${choice === 'mainnet' ? 'good' : 'unsure'}`;
  $('where').textContent = choice === 'mainnet' ? 'Names on Koinos mainnet. You sign in your own Kondor wallet; it costs a little Mana, no fee.' : 'A test chain. Names made here are only practice.';
  state.checked = null;
  updateCreate();
}

function updateCreate() {
  const name = cleanName($('new-name').value);
  $('create').disabled = state.busy || !state.connected || !state.checked || state.checked !== name;
  $('create').textContent = name && !nameProblem(name) ? `Create @${name}` : 'Create';
}

function setBusy(busy) {
  state.busy = busy;
  for (const id of ['connect', 'check-name', 'network']) $(id).disabled = busy;
  updateCreate();
}

function fromWallet(error) {
  const e = error instanceof Error ? error : new Error(String(error));
  e.fromWallet = true;
  return e;
}

function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); })]).finally(() => clearTimeout(timer));
}

$('connect').addEventListener('click', async (event) => {
  if (!event.walletRestore) pickJob('mine');
  if (!walletReady()) {
    say('create-status', 'Kondor was not found. On a computer, install the Kondor extension (link above) and reload this page. On a phone, press Connect wallet at the top and pick Use Pocket Signer.', 'bad');
    return;
  }
  setBusy(true);
  say('create-status', 'Waiting for Kondor… pick an account in the Kondor window.');
  const hint = setTimeout(() => say('create-status', 'Waiting for Kondor… If no Kondor window opened, Kondor is not installed or is locked: install it, unlock it, reload this page.'), 8000);
  try {
    const accounts = await withTimeout(kondorAccounts().catch((e) => { throw fromWallet(e); }), 120_000, 'Kondor did not answer. Install or unlock Kondor, reload this page and try again.');
    const address = Array.isArray(accounts) ? accounts.map((a) => a?.address).find((a) => ADDRESS.test(String(a))) : undefined;
    if (!address) throw new Error('Kondor did not share an account.');
    // Connect wallet in the header presses this too: show the part it connects. Not when the page only remembers.
    if (!lastAnswerFromMemory()) pickJob('mine');
    state.connected = address;
    $('connected').textContent = `Connected: ${address}`;
    say('create-status', 'Connected. Type the name you want and press Check name.', 'ok');
  } catch (e) {
    say('create-status', describeError(e, 'connect'), 'bad');
  } finally {
    clearTimeout(hint);
    setBusy(false);
  }
});

$('network').addEventListener('change', updateRows);
// A new node or contract needs a new check.
for (const id of ['custom-url', 'contract']) $(id).addEventListener('input', () => { state.checked = null; updateCreate(); });
$('new-name').addEventListener('input', () => {
  $('create-warnings').replaceChildren();
  updateCreate();
});

$('check-name').addEventListener('click', async () => {
  const name = cleanName($('new-name').value);
  const box = $('create-warnings');
  box.replaceChildren();
  state.checked = null;
  setBusy(true);
  try {
    const net = pickNetwork();
    const problem = nameProblem(name);
    if (problem) throw new Error(problem);
    say('create-status', 'Asking the contract…');
    const answer = await checkAvailable(net.rpc, name, { contract: net.contract });
    say('create-status', answer.text, answer.ok ? 'ok' : 'bad');
    if (answer.ok) {
      state.checked = name;
      const warnings = nameWarnings(name, { known: state.known });
      if (warnings.length) box.append(el('p', { class: 'hint', text: 'You can create it, but others may find it confusing:' }), warningList(warnings));
      if (!state.connected) say('create-status', `${answer.text} Press Connect Kondor to create it.`, 'ok');
    }
  } catch (e) {
    say('create-status', e.kind ? `Could not read the chain: ${e.message}` : e.message, 'bad');
  } finally {
    setBusy(false);
  }
});

// Kondor's signer, handed plain data (the extension cannot receive class instances) and the
// contract's ABI, so Kondor shows "mint" with its details in words.
function kondorSigner(address, contract) {
  const inner = walletSigner(address);
  const abis = state.abi ? { [contract]: JSON.parse(JSON.stringify(state.abi)) } : {};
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

$('create').addEventListener('click', async () => {
  const name = cleanName($('new-name').value);
  if (!state.connected || state.checked !== name || state.busy) return;
  let step = 'start';
  setBusy(true);
  try {
    const net = pickNetwork();
    const steps = {
      check: 'Checking the name and the network…',
      estimate: 'Kondor opens for a free test run: the node tries a signed test copy and does not put it in a block. Accept it to measure the Mana…',
      sign: `Kondor opens again: this is the real one. Check it says mint, to your address, and accept…`,
      send: 'Sending…',
      wait: 'Sent. Waiting for the next block…',
      confirm: 'Reading the name back from the chain…',
    };
    const result = await createName({
      provider: new TimeoutProvider([net.rpc]),
      nodeUrl: net.rpc,
      signer: kondorSigner(state.connected, net.contract),
      owner: state.connected,
      name,
      contract: net.contract,
      network: net.network,
      onStep: (s) => { step = s; say('create-status', steps[s] ?? s); },
    });
    state.checked = null;
    say('create-status', `Done: @${result.name} is yours (block ${result.blockNumber}, transaction ${result.transactionId}).`, 'ok');
  } catch (e) {
    if (e?.unconfirmed) state.checked = null; // it may have gone out: check the name again first
    say('create-status', describeError(e, step), 'bad');
  } finally {
    setBusy(false);
  }
});

async function loadAbi() {
  try {
    const res = await fetch('../lib/@koinosbox/contracts/nicknames-abi.json');
    if (res.ok) state.abi = await res.json();
  } catch {
    state.abi = null;
  }
}

$('lookup').addEventListener('submit', (e) => {
  e.preventDefault();
  lookup($('q').value);
});

updateRows();
loadAbi();
const known = loadKnown();
// ?q=@name or ?q=1... opens straight to a lookup (links from other pages).
const fromLink = new URLSearchParams(location.search).get('q');
if (fromLink && fromLink.length <= 64) {
  $('q').value = fromLink;
  known.then(() => lookup(fromLink));
}
if (new URLSearchParams(location.search).get('network') === 'local') {
  $('network').value = 'local';
  $('network').closest('details')?.setAttribute('open', '');
  pickJob('mine');
  updateRows();
}
