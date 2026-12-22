// Contract playground: the page. READ ONLY: it never signs or sends anything and never sees a key.
// Everything from the chain or the person is shown as text (textContent), never as HTML.
// Reads go through the starter kit's read-only client (tools/kit/src/chain-read.js). Calls are built and answers
// decoded only with the site's checked ABIs (ABI registry + standard token ABI), never with an ABI from the chain.

import { createReader } from '../lib/tools/kit/src/chain-read.js';
import { loadAbiRegistry } from '../lib/tools/tx-explainer/src/explain.js';
import { loadSiteFiles } from '../lib/tools/wallet-scanner/src/scanner.js';
import {
  answerText, argumentsTemplate, callRead, checkedAbiFor, codeExample, parseArguments, playgroundContracts, readFunctions,
} from '../lib/tools/contract-playground/src/contract-playground.js';
import { plainError } from '../assets/errors.js';

const $ = (id) => document.getElementById(id);
const ui = {
  contract: $('contract'), address: $('address'), open: $('open'), network: $('network'), status: $('status'), result: $('result'),
  name: $('contract-name'), fn: $('function'), about: $('function-about'), args: $('args'), fields: $('fields'), ask: $('ask'),
  askStatus: $('ask-status'), answerBox: $('answer-box'), answer: $('answer'), code: $('code-example'),
};
const state = { lists: null, picked: null };

// Ready questions: a press asks, and the answer is one sentence. The steps under it show how it was asked.
const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const VHP = '12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq';
const FUND = '1A5BmMqV5jN5zBrdkhQumAfDZBzXLPBeN9';
const whole = (units) => (BigInt(units ?? 0) / 100_000_000n).toLocaleString('en-US'); // KOIN and VHP have 8 decimals
const QUESTIONS = {
  'koin-supply': { address: KOIN, fn: 'total_supply', says: (v) => `${whole(v)} KOIN exist right now.` },
  'vhp-supply': { address: VHP, fn: 'total_supply', says: (v) => `${whole(v)} VHP exist right now.` },
  'fund-koin': { address: KOIN, fn: 'balance_of', args: { owner: FUND }, says: (v) => `The Koinos Fund holds ${whole(v)} KOIN right now.` },
};

const params = new URLSearchParams(location.search);
if (params.get('network') === 'local') {
  ui.network.value = 'local';
  ui.network.closest('details')?.setAttribute('open', '');
}

function say(node, text, kind = '') {
  node.textContent = text;
  node.className = kind ? `result ${kind}` : 'result';
}
function option(value, text) {
  const o = document.createElement('option');
  o.value = value;
  o.textContent = text;
  return o;
}

async function lists() {
  if (!state.lists) {
    const base = new URL('../', location.href).href;
    const [site, abi] = await Promise.all([loadSiteFiles(base), loadAbiRegistry(base)]);
    // Not kept, so the next press asks again: "no checked ABI" is only true when the list was read.
    if (!abi.registry) throw new Error('our list of checked ABIs did not load. Try again in a minute.');
    state.lists = { registry: abi.registry, abis: abi.abis, tokens: site.files.tokenList?.tokens ?? [] };
  }
  return state.lists;
}

function showCode() {
  const p = state.picked;
  if (!p) return;
  let args = {};
  try {
    args = parseArguments(ui.args.value);
  } catch {
    args = {};
  }
  ui.code.textContent = codeExample({ address: p.address, abiId: p.abiId, method: ui.fn.value, args });
}

function pickFunction(name) {
  const p = state.picked;
  const m = p.functions.find((f) => f.name === name) ?? p.functions[0];
  ui.fn.value = m.name;
  ui.about.textContent = m.description || `Answers with ${m.returns || 'nothing'}.`;
  const t = argumentsTemplate(p.abi, m.name);
  ui.args.value = t.text;
  ui.fields.textContent = t.fields.length
    ? `Fill in: ${t.fields.map((f) => `${f.name} (${f.kind})`).join(', ')}.`
    : 'This function needs no arguments: just press Ask.';
  ui.answerBox.hidden = true;
  say(ui.askStatus, '');
  showCode();
}

async function openContract(address, fn) {
  if (!asking) $('big-answer').hidden = true;
  ui.result.hidden = true;
  say(ui.status, 'Loading the checked ABIs…');
  try {
    const l = await lists();
    const hit = checkedAbiFor(address, l);
    if (!hit) {
      return say(ui.status, 'This site has no checked ABI for that address, so the playground will not call it. Pick one from the list, or check the ABI registry.', 'bad');
    }
    const functions = readFunctions(hit.abi);
    if (!functions.length) return say(ui.status, `${hit.name} has no read functions.`, 'bad');
    state.picked = { address: String(address).trim(), ...hit, functions };
    ui.name.textContent = `${hit.name} · ${state.picked.address}`;
    ui.fn.replaceChildren(...functions.map((f) => option(f.name, f.name)));
    pickFunction(fn);
    ui.result.hidden = false;
    say(ui.status, `${functions.length} read functions. Nothing here can change or spend anything.`, 'good');
  } catch (e) {
    say(ui.status, plainError(e, 'Could not open: '), 'bad');
  }
}

async function ask() {
  const p = state.picked;
  if (!p) return;
  ui.answerBox.hidden = true;
  let args;
  try {
    args = parseArguments(ui.args.value);
  } catch (e) {
    return say(ui.askStatus, e.message, 'bad');
  }
  ui.ask.disabled = true;
  say(ui.askStatus, 'Asking the contract…');
  try {
    const r = await callRead(createReader({ network: ui.network.value }), { address: p.address, abi: p.abi, method: ui.fn.value, args });
    ui.answer.textContent = answerText(r.answer);
    ui.answerBox.hidden = false;
    say(ui.askStatus, Object.keys(r.answer).length ? 'The contract answered:' : 'The contract answered with nothing (an empty or default answer).', 'good');
    showCode();
    return r.answer;
  } catch (e) {
    say(ui.askStatus, plainError(e, 'Could not ask: '), 'bad');
  } finally {
    ui.ask.disabled = false;
  }
}

function bigAnswer(text, kind) {
  $('big-answer').textContent = text;
  $('big-answer').className = `dev-answer dev-big ${kind}`;
  $('big-answer').hidden = false;
}

let asking = false;
async function askReady(q) {
  if (asking) return;
  asking = true;
  try {
    bigAnswer('Asking the contract…', '');
    ui.network.value = 'mainnet'; // these are mainnet contracts
    ui.address.value = q.address;
    ui.contract.value = q.address;
    await openContract(q.address, q.fn);
    if (ui.result.hidden) return bigAnswer(ui.status.textContent, 'bad');
    if (q.args) ui.args.value = JSON.stringify(q.args, null, 2);
    const answer = await ask();
    if (!answer) return bigAnswer(ui.askStatus.textContent, 'bad');
    bigAnswer(q.says(answer.value), 'good');
  } finally {
    asking = false;
  }
}
for (const b of document.querySelectorAll('[data-question]')) b.addEventListener('click', () => askReady(QUESTIONS[b.dataset.question]));

ui.contract.addEventListener('change', () => {
  if (!ui.contract.value) return;
  ui.address.value = ui.contract.value;
  openContract(ui.contract.value);
});
ui.open.addEventListener('click', () => openContract(ui.address.value));
ui.address.addEventListener('keydown', (e) => { if (e.key === 'Enter') openContract(ui.address.value); });
ui.fn.addEventListener('change', () => pickFunction(ui.fn.value));
ui.args.addEventListener('input', showCode);
ui.ask.addEventListener('click', ask);

(async () => {
  try {
    const l = await lists();
    const all = playgroundContracts(l);
    ui.contract.replaceChildren(option('', 'Pick a contract…'), ...all.map((c) => option(c.address, c.name)));
  } catch (e) {
    ui.contract.replaceChildren(option('', 'The list did not load'));
    say(ui.status, plainError(e, 'Could not load the list: '), 'bad');
  }
  const start = params.get('address');
  if (start) {
    ui.address.value = start.slice(0, 40);
    await openContract(ui.address.value, params.get('fn')?.slice(0, 80));
  }
})();
