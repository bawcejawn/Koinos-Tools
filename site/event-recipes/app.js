// Event alerts: makes the workflow file someone pastes into their own GitHub repository. Pure text
// made in the browser; the only network calls are the token list (this site) and, when asked, one
// read of a contract's code fingerprint from api.koinos.io. Nothing is signed or sent.

import { RECIPES, KOIN } from '../lib/tools/event-recipes/src/recipes.js';
import { makeWorkflow } from '../lib/tools/event-recipes/src/workflow.js';
import { tierOf, validateList } from '../lib/tools/token-list/src/token-list.js';
import { readContractState } from '../lib/tools/upgrade-transparency/src/upgrades.js';

const $ = (id) => document.getElementById(id);
let ref = null;

function option(value, text) {
  const o = document.createElement('option');
  o.value = value;
  o.textContent = text;
  return o;
}

const say = (text, cls = '') => {
  $('status').className = `result ${cls}`.trim();
  $('status').textContent = text;
};

function showInputs() {
  const r = $('recipe').value;
  const recipe = RECIPES[r];
  $('recipe-help').textContent = recipe.help;
  for (const box of document.querySelectorAll('[data-input]')) box.hidden = !recipe.inputs.includes(box.dataset.input);
  $('address-label').textContent = { 'code-changed': 'Contract address', 'producer-quiet': 'Producer address' }[r] ?? 'Address';
  $('below-label').textContent = r === 'mana-below' ? 'Alert when Mana is lower than' : 'Alert when the balance is lower than';
  $('hours-label').textContent = r === 'producer-quiet' ? 'Alert after this many hours without a block (1 to 4)' : 'How far back each hourly check looks (hours, 1 to 24; 2 is fine)';
  // "Any token" makes sense for transfers only.
  const any = $('token').querySelector('option[value="any"]');
  if (any) any.hidden = r !== 'transfers';
  if (r !== 'transfers' && $('token').value === 'any') $('token').value = KOIN;
  $('result').hidden = true;
}

function tokenValue() {
  const v = $('token').value;
  return v === 'other' ? $('token-other').value.trim() : v;
}

async function make(e) {
  e.preventDefault();
  const r = $('recipe').value;
  const raw = {
    recipe: r,
    address: $('address').value.trim(),
    name: $('name').value.trim(),
    hours: $('hours').value.trim(),
    direction: $('direction').value,
    token: RECIPES[r].inputs.includes('token') ? tokenValue() : '',
    'min-amount': $('min-amount').value.trim(),
    below: $('below').value.trim(),
    'code-sha256': $('code-sha256').value.trim(),
  };
  if (!ref) {
    say('The page could not tell which version of Koinos Tools to use. Reload the page and try again.', 'bad');
    return;
  }
  try {
    $('workflow').textContent = await makeWorkflow(raw, { ref });
    $('pin-note').textContent = `It runs Koinos Tools exactly as of version ${ref.slice(0, 12)} (pinned).`;
    $('result').hidden = false;
    say('Done. Copy it, then follow steps 3 to 5 above.', 'ok');
  } catch (err) {
    $('result').hidden = true;
    say(`Please check: ${err.message}.`, 'bad');
  }
}

async function readSha() {
  const address = $('address').value.trim();
  say('Reading the contract…');
  try {
    const state = await readContractState('https://api.koinos.io', address);
    if (!state.exists) throw new Error('no contract runs at this address');
    $('code-sha256').value = state.codeSha256;
    say('Filled in the fingerprint of the code it runs now.', 'ok');
  } catch (err) {
    say(`Could not read it: ${err.message}.`, 'bad');
  }
}

async function start() {
  for (const [id, r] of Object.entries(RECIPES)) $('recipe').append(option(id, r.title));
  $('token').append(option('any', 'Any token'), option(KOIN, 'KOIN'));
  try {
    const list = await (await fetch('../token-list/mainnet.json', { cache: 'no-cache' })).json();
    if (validateList(list).length === 0) {
      for (const t of list.tokens.filter((x) => tierOf(x) === 'verified' && x.address !== KOIN)) $('token').append(option(t.address, `${t.symbol} (${t.name})`));
    }
  } catch {
    // KOIN and "other" still work
  }
  $('token').append(option('other', 'Another token (paste its address)'));
  $('token').addEventListener('change', () => {
    $('token-other').hidden = $('token').value !== 'other';
  });
  // A link can pick the recipe and the address (e.g. from the allowance checker: ?recipe=approvals&address=1...).
  const params = new URLSearchParams(location.search);
  if (RECIPES[params.get('recipe')] && Object.hasOwn(RECIPES, params.get('recipe'))) $('recipe').value = params.get('recipe');
  if (/^1[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(params.get('address') ?? '')) $('address').value = params.get('address');
  $('recipe').addEventListener('change', showInputs);
  $('form').addEventListener('submit', make);
  $('read-sha').addEventListener('click', readSha);
  showInputs();
  try {
    const v = await (await fetch('../lib/version.json', { cache: 'no-cache' })).json();
    if (/^[0-9a-f]{40}$/.test(v?.commit ?? '')) ref = v.commit;
  } catch {
    // stays null: make() says so
  }
}

start();
