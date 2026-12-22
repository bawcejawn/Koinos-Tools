// Launch a token page. Builds the launch (upload + set up) here, has the person's own Kondor wallet sign
// it, checks what was signed, and sends it. Reads use plain JSON-RPC. This file never sees a private key.
// Everything from the chain, a file or the person is shown with textContent, never as HTML.

import { TimeoutProvider, getMana } from '../lib/tools/koilib-fixes/src/index.js';
import { ACTIONS, ADDRESS, LAUNCH_TOKEN_ABI, NETWORKS, ONE_WAY, buildOwnerAction, describeError, poolCode, launchSummary, launchToken, mainnetProblems, readLaunchForm, sendOwnerAction, sha256Hex } from '../lib/tools/token-launch/src/launch.js';
import { AFP_POOL, afpLaunchLink, liquidityChecks, lockTable } from '../lib/tools/token-launch/src/liquidity.js';
import { ALL_OPTIONS_ON_MAINNET, PAUSED_NOTE, TEMPLATE_SHA256, describeLaunchToken, estimateLaunchMana, formatAmount, percentToBps, readLaunchToken, taxPreview } from '../lib/tools/token-launch/src/settings.js';
import { networkLine, payerPicker, signSteps, nextNeeds } from '../assets/setup-help.js';
import { kondorAccounts, walletReady, walletSigner } from '../assets/wallet.js';

// Optional options: a tick shows its fields.
const OPTIONS = { 'opt-team': 'row-team', 'opt-mint': 'row-mint', 'opt-limits': 'row-limits', 'opt-start': 'row-start', 'opt-about': 'row-about' };

const $ = (id) => document.getElementById(id);
const state = { accounts: [], busy: false, bytecode: null, reviewed: null, token: null, actionReviewed: null, markReviewed: null };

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
  // Another node is only for test chains: the launch refuses it if it turns out to be mainnet.
  return { label: url.origin, rpc: `${url.origin}${url.pathname}`.replace(/\/+$/, ''), network: 'test' };
}

// ---------- the form ----------

function formValues() {
  const owner = $('owner').value;
  return {
    name: $('name').value,
    symbol: $('symbol').value,
    decimals: $('decimals').value,
    supply: $('supply').value,
    owner,
    buyTax: $('buy-tax').value,
    sellTax: $('sell-tax').value,
    taxTo: $('tax-to').value.trim() || owner,
    burnTax: $('burn-tax').checked,
    taxBurnPercent: $('tax-burn-share').value,
    lockCode: $('lock-code').checked,
    token: $('token-account').value,
    team: $('opt-team').checked,
    teamAmount: $('team-amount').value,
    teamWallet: $('team-wallet').value.trim(),
    teamDays: $('team-days').value,
    teamCliffDays: $('team-cliff').value,
    mintable: $('opt-mint').checked,
    mintCap: $('mint-cap').value,
    mintDays: $('mint-days').value,
    limits: $('opt-limits').checked,
    maxWalletPercent: $('max-wallet').value,
    maxTxPercent: $('max-tx').value,
    limitsDays: $('limits-days').value,
    tradingDelay: $('opt-start').checked,
    tradingHours: $('trading-hours').value,
    logoUrl: $('opt-about').checked ? $('logo-url').value : '',
    website: $('opt-about').checked ? $('website').value : '',
    description: $('opt-about').checked ? $('description').value : '',
  };
}

// Options that only test chains offer for now: switched off while mainnet is picked.
const paused = () => !ALL_OPTIONS_ON_MAINNET && $('network').value === 'mainnet';

function updateOptions() {
  const off = paused();
  for (const id of ['opt-team', 'opt-mint']) {
    if (off) $(id).checked = false;
    $(id).disabled = off;
  }
  if (off) $('lock-code').checked = true;
  $('lock-code').disabled = off;
  $('paused-note').textContent = off ? `⏸️ ${PAUSED_NOTE}` : '';
  $('paused-note').hidden = !off;
  for (const [box, row] of Object.entries(OPTIONS)) $(row).hidden = !$(box).checked;
}

function updateTaxExample() {
  const box = $('tax-example');
  try {
    const p = taxPreview(1000n, { buy_tax_bps: percentToBps($('buy-tax').value), sell_tax_bps: percentToBps($('sell-tax').value) });
    const n = (v) => v.toLocaleString('en-US');
    box.textContent = `Example with 1,000 tokens: a buyer receives ${n(p.buyReceives)} (tax ${n(p.buyTax)}). A seller sells 1,000 and pays ${n(p.sellCosts)} in all (tax ${n(p.sellTax)}).`;
  } catch (e) {
    box.textContent = e.message;
  }
  $('tax-to').disabled = $('burn-tax').checked;
  $('tax-burn-share').disabled = $('burn-tax').checked;
}

function unreview() {
  state.reviewed = null;
  $('summary').replaceChildren();
  updateButtons();
}

function updateButtons() {
  $('launch').disabled = state.busy || !state.reviewed || !state.bytecode;
  for (const id of ['connect', 'review', 'network', 'read-token', 'do-action', 'lq-mark', 'kdx-mark']) $(id).disabled = state.busy;
}

function setBusy(busy) {
  state.busy = busy;
  updateButtons();
}

// ---------- Kondor ----------

function kondorSigner(address, token) {
  const inner = walletSigner(address);
  const abis = token ? { [token]: JSON.parse(JSON.stringify(LAUNCH_TOKEN_ABI)) } : {};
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
  for (const id of ['token-account', 'owner']) {
    const select = $(id);
    const before = select.value;
    select.replaceChildren(el('option', { value: '', text: id === 'owner' ? 'Pick your main wallet' : 'Pick the NEW account' }));
    for (const a of state.accounts) select.append(el('option', { value: a.address, text: `${a.name ? `${a.name}: ` : ''}${a.address}` }));
    if (state.accounts.some((a) => a.address === before)) select.value = before;
  }
}

$('connect').addEventListener('click', async () => {
  if (!walletReady()) {
    say('connect-status', 'Kondor was not found. Install the Kondor extension (link above), reload this page, and try again.', 'bad');
    return;
  }
  setBusy(true);
  say('connect-status', 'Waiting for Kondor… share your main wallet AND the new token account.');
  try {
    const accounts = await withTimeout(kondorAccounts().catch((e) => { throw fromWallet(e); }), 120_000, 'Kondor did not answer. Install or unlock Kondor, reload this page and try again.');
    state.accounts = (Array.isArray(accounts) ? accounts : [])
      .filter((a) => ADDRESS.test(String(a?.address)))
      .map((a) => ({ address: String(a.address), name: String(a.name ?? '').slice(0, 40) }));
    if (!state.accounts.length) throw new Error('Kondor did not share an account.');
    fillAccounts();
    payers.fill(state.accounts);
    $('connected').textContent = `${state.accounts.length} account${state.accounts.length === 1 ? '' : 's'} shared.`;
    say('connect-status', state.accounts.length < 2
      ? 'Only one account was shared. Share both your main wallet and a NEW account for the token (Connect again).'
      : 'Connected. Pick the token account and your main wallet, then press Review.', state.accounts.length < 2 ? 'bad' : 'ok');
  } catch (e) {
    say('connect-status', describeError(e, 'connect'), 'bad');
  } finally {
    setBusy(false);
  }
});

// ---------- checks as the person types (UX fix 7) ----------

// Which form problems belong to which box: only boxes the person has typed in are checked, so an empty
// form does not open with a wall of red.
const LIVE_CHECKS = Object.freeze({
  name: /^Name:/, symbol: /^Symbol:/, decimals: /^Decimals:/, supply: /^Total supply/,
  'buy-tax': /^Buy tax:/, 'sell-tax': /^Sell tax:/, 'tax-burn-share': /burn/i,
});
const touched = new Set();

function liveCheck() {
  const { problems } = readLaunchForm(formValues());
  const shown = [];
  for (const [id, pattern] of Object.entries(LIVE_CHECKS)) {
    const mine = touched.has(id) ? problems.filter((p) => pattern.test(p)) : [];
    $(id).setAttribute('aria-invalid', mine.length ? 'true' : 'false');
    shown.push(...mine);
  }
  const box = $('form-check');
  box.textContent = [...new Set(shown)].join(' ');
  box.hidden = shown.length === 0;
}

for (const id of Object.keys(LIVE_CHECKS)) {
  $(id).addEventListener('input', () => { touched.add(id); liveCheck(); });
}

nextNeeds('name', () => {
  for (const id of Object.keys(LIVE_CHECKS)) touched.add(id);
  liveCheck();
  return $('form-check').hidden ? '' : 'Something above still needs filling in: see the line in red.';
});
nextNeeds('manage-token', () => (state.token ? '' : 'Paste your token\'s address and press Read first.'));

// "You will need about N KOIN", at the top, from mainnet's prices today (read only).
async function showLaunchCost() {
  try {
    const net = pickNetwork();
    const need = await estimateLaunchMana(net.rpc);
    const koin = Math.ceil(Number(String(need.koin).replace(/,/g, '')));
    if (!Number.isFinite(koin)) return;
    $('launch-cost').textContent = `💡 You will need about ${koin.toLocaleString('en-US')} KOIN in your main wallet: a launch uses about that much Mana on ${net.label} today, and 1 KOIN gives up to 1 Mana. Your KOIN stays yours; you can send all of it again once the Mana refills, about 5 days. `;
    $('launch-cost').append(Object.assign(document.createElement('a'), { href: '../mana-calculator/', textContent: 'What is Mana?' }));
  } catch {
    // The text in the page (about 70 KOIN) stays; the free test run checks the real need before anything is sent.
  }
}
showLaunchCost();

// Who pays the launch's Mana (the owner's wallet unless another is picked), and whether it has enough. The new account
// can pay too: only its code is locked, so its own key can still send its KOIN back out.
const payers = payerPicker({
  select: $('setup-payer'), wallet: $('owner'), account: $('token-account'), cost: $('mana-need'),
  after: 'its KOIN can be sent back out as its Mana refills, about 5 days for all of it',
  readCost: async (payer) => {
    const net = pickNetwork();
    const [{ mana: need }, { available }] = await Promise.all([estimateLaunchMana(net.rpc), getMana(new TimeoutProvider([net.rpc]), payer)]);
    return { need, available, enough: available >= need };
  },
});
// Another node: read the Mana there.
$('custom-url').addEventListener('change', () => payers.refresh());

// ---------- review and launch ----------

$('review').addEventListener('click', () => {
  unreview();
  const values = formValues();
  const { args, problems } = readLaunchForm(values);
  if (!values.token) problems.unshift('Token account: connect Kondor and pick the NEW account for the token.');
  else if (values.token === values.owner) problems.unshift('The token account and the owner must be two different accounts.');
  let payer = '';
  try {
    problems.push(...mainnetProblems(args, pickNetwork().network));
    payer = payers.payer();
  } catch (e) {
    problems.push(e.message);
  }
  if (!state.bytecode) problems.unshift('The token code did not load. Reload the page.');
  if (problems.length) {
    say('launch-status', problems.join(' '), 'bad');
    return;
  }
  state.reviewed = { values, args, payer };
  const box = $('summary');
  box.className = 'answer good';
  box.replaceChildren(el('p', {}, el('strong', { text: 'You are about to launch:' })),
    el('ul', {}, ...launchSummary(args).map((line) => el('li', { text: line }))),
    el('p', { text: `Mana paid by: ${payer ? `${payer} (Kondor asks for both accounts)` : 'the new token account'}.` }),
    el('p', { text: `Token address: ${values.token}. Code fingerprint Kondor should show: ${TEMPLATE_SHA256}.` }));
  say('launch-status', 'Read the summary, then press Launch.', 'ok');
  updateButtons();
});

$('launch').addEventListener('click', async () => {
  if (!state.reviewed || state.busy) return;
  let step = 'start';
  setBusy(true);
  const { values, payer } = state.reviewed;
  try {
    const net = pickNetwork();
    const steps = {
      check: 'Checking the network and the token account…',
      ...signSteps(Boolean(payer)),
      send: 'Sending…',
      wait: 'Sent. Waiting for the next block…',
      confirm: 'Reading the new token back from the chain…',
    };
    const result = await launchToken({
      provider: new TimeoutProvider([net.rpc]),
      nodeUrl: net.rpc,
      signer: kondorSigner(values.token, values.token),
      payerSigner: payer ? kondorSigner(payer, values.token) : undefined,
      bytecode: state.bytecode,
      form: values,
      network: net.network,
      onStep: (s) => { step = s; say('launch-status', steps[s] ?? s); },
    });
    unreview();
    say('launch-status', `Done: ${result.info.settings.name} (${result.info.settings.symbol}) is live at ${result.token} (block ${result.blockNumber}). Next: add liquidity on KoinDX or A Few Pools (the last step).`, 'ok');
    $('manage-token').value = result.token;
    await readToken();
  } catch (e) {
    say('launch-status', describeError(e, step), 'bad');
  } finally {
    setBusy(false);
  }
});

// ---------- manage ----------

function addressList(title, list) {
  if (!list.length) return el('p', { text: `${title}: none.` });
  return el('div', {}, el('p', { text: `${title}:` }), el('ul', {}, ...list.map((a) => el('li', {}, el('code', { class: 'addr', text: a })))));
}

async function readToken() {
  const box = $('token-report');
  box.replaceChildren();
  box.className = '';
  $('actions').hidden = true;
  state.token = null;
  const address = $('manage-token').value.trim();
  if (!ADDRESS.test(address)) {
    say('action-status', 'Paste a token address first.', 'bad');
    return;
  }
  say('action-status', 'Reading the chain…');
  try {
    const net = pickNetwork();
    const info = await readLaunchToken(net.rpc, address);
    const d = describeLaunchToken(info);
    say('action-status', '');
    box.className = `answer ${{ ok: 'good', info: 'good', warning: 'unsure', danger: 'danger' }[d.level]}`;
    box.append(el('p', {}, el('strong', { text: d.title })), el('ul', {}, ...d.lines.map((l) => el('li', { text: l }))));
    if (info.isLaunchToken && !info.notSetUp) {
      box.append(addressList('Pools that pay the tax', info.pools), addressList('Tax-free addresses', info.exempt));
      // Links are shown as plain text, never opened or loaded: nobody checks them.
      const s = info.settings;
      if (s.logo_url || s.website || s.description) {
        box.append(el('div', {}, el('p', { text: 'Set by the owner (not checked by anyone):' }), el('ul', {},
          s.description ? el('li', { text: `Description: ${s.description}` }) : null,
          s.website ? el('li', {}, 'Website: ', el('code', { class: 'addr', text: s.website })) : null,
          s.logo_url ? el('li', {}, 'Logo link: ', el('code', { class: 'addr', text: s.logo_url })) : null)));
      }
      state.token = { address, info, network: net.network };
      $('actions').hidden = !info.settings.owner;
      $('action-buy').value = String(info.settings.buy_tax_bps / 100);
      $('action-sell').value = String(info.settings.sell_tax_bps / 100);
      $('action-percent').value = String((info.settings.tax_burn_bps ?? 0) / 100);
      $('action-logo').value = info.settings.logo_url ?? '';
      $('action-website').value = info.settings.website ?? '';
      $('action-description').value = info.settings.description ?? '';
      updateAction();
    }
  } catch (e) {
    say('action-status', `Could not read the token: ${e.message}`, 'bad');
  }
  showLiquidity();
}

const HELP = {
  set_pool: 'Paste the pool contract\'s address (for A Few Pools, the pool contract that holds your pair). Buys from it and sells to it then pay the tax. On mainnet only the A Few Pools pool contract or a KoinDX pair can be marked.',
  set_taxes: 'Type the new taxes. They can only go down.',
  set_tax_exempt: 'Tax-free addresses never pay the tax, for example your own wallets that add liquidity.',
  set_tax_to: 'Paste the wallet that should receive the tax, or leave it empty to burn the tax.',
  lock_code: 'Nobody, not even you, can ever change the token\'s code again.',
  transfer_ownership: 'Paste the new owner, or leave it empty to give up ownership forever (nobody can change anything after that).',
  mint: 'Paste the wallet that gets the new tokens. Only up to the cap, and only before minting ends. Everyone sees it.',
  limit_minting: 'Lower the cap, end minting sooner, or end it forever now. Never higher or later.',
  set_tax_burn: 'Burn a bigger share of every tax from now on. It can never go back down.',
  loosen_limits: 'Raise the limits (in % of all tokens) or remove them. They can never be made tighter.',
  set_trading_start: 'Open buying and selling with pools now, instead of at the planned time.',
  set_metadata: 'Change the logo link, website and description. Each change is counted and public.',
};

// An owner action is reviewed first: the plain words show, then the same button sends.
function unreviewAction() {
  state.actionReviewed = null;
  $('action-review').replaceChildren();
  $('action-review').className = '';
  $('do-action').textContent = 'Review';
}

function updateAction() {
  unreviewAction();
  const action = $('action').value;
  $('row-taxes').hidden = action !== 'set_taxes';
  $('row-address').hidden = !['set_pool', 'set_tax_exempt', 'set_tax_to', 'transfer_ownership', 'mint'].includes(action);
  $('row-amount').hidden = action !== 'mint';
  $('row-mintcap').hidden = action !== 'limit_minting';
  $('row-percent').hidden = action !== 'set_tax_burn';
  $('row-limits-action').hidden = action !== 'loosen_limits';
  $('row-about-action').hidden = action !== 'set_metadata';
  $('row-enabled').hidden = !['set_pool', 'set_tax_exempt'].includes(action);
  $('row-confirm').hidden = !ONE_WAY.includes(action);
  $('action-confirm').checked = false;
  $('action-address-label').textContent = { set_pool: 'Pool address', set_tax_exempt: 'Address', set_tax_to: 'Tax wallet (empty = burn)', transfer_ownership: 'New owner (empty = nobody)', mint: 'Wallet that gets the new tokens' }[action] ?? 'Address';
  $('action-help').textContent = HELP[action] ?? '';
}

$('action').addEventListener('change', updateAction);
for (const id of ['action-buy', 'action-sell', 'action-address', 'action-enabled', 'manage-token', 'network', 'custom-url', 'action-amount', 'action-cap', 'action-days',
  'action-close', 'action-percent', 'action-max-wallet', 'action-max-tx', 'action-remove-limits', 'action-logo', 'action-website', 'action-description']) $(id).addEventListener('input', unreviewAction);

// Review, then send, one owner action. ui = { button, review, status, confirm (checkbox or null), reset }.
async function runOwnerAction(action, params, ui) {
  if (!state.token || state.busy) return;
  let step = 'start';
  setBusy(true);
  try {
    const { address, info } = state.token;
    // Checked here first, so a mistake never opens Kondor.
    const poolCodeSha256 = action === 'set_pool' && state.token.network === 'mainnet' ? await poolCode(pickNetwork().rpc, params.address) : undefined;
    const { words } = await buildOwnerAction(address, action, { ...params, network: state.token.network, poolCodeSha256 }, info.settings);
    if (ONE_WAY.includes(action) && !ui.confirm?.checked) throw new Error('Tick "I understand this can never be undone" first.');
    const key = JSON.stringify({ address, action, params });
    if (ui.reviewed() !== key) {
      ui.setReviewed(key);
      const box = $(ui.review);
      box.className = `answer ${ONE_WAY.includes(action) ? 'unsure' : 'good'}`;
      box.replaceChildren(el('p', {}, el('strong', { text: `${ACTIONS[action]}: ` }), words));
      $(ui.button).textContent = 'Send';
      say(ui.status, 'Read what will happen, then press Send. Kondor opens twice.', 'ok');
      return;
    }
    const owner = info.settings.owner;
    if (!walletReady() || !state.accounts.some((a) => a.address === owner)) {
      throw new Error(`Only the owner can do this. Press Connect Kondor above and share the owner account (${owner}).`);
    }
    const net = pickNetwork();
    const steps = {
      check: `${words} Checking…`,
      estimate: 'Kondor opens for a free test run (the node tries a signed test copy and does not put it in a block). Accept it…',
      sign: `Kondor opens again: the real one. Check it says ${action}, and accept…`,
      send: 'Sending…',
      wait: 'Sent. Waiting for the next block…',
      confirm: 'Reading the token again…',
    };
    await sendOwnerAction({
      provider: new TimeoutProvider([net.rpc]),
      nodeUrl: net.rpc,
      signer: kondorSigner(owner, address),
      token: address,
      action,
      params,
      network: net.network,
      onStep: (s) => { step = s; say(ui.status, steps[s] ?? s); },
    });
    await readToken();
    say(ui.status, `Done: ${words}`, 'ok');
    ui.reset();
  } catch (e) {
    say(ui.status, describeError(e, step), 'bad');
    ui.reset();
  } finally {
    setBusy(false);
  }
}

$('do-action').addEventListener('click', () => runOwnerAction($('action').value, {
  buyTax: $('action-buy').value,
  sellTax: $('action-sell').value,
  address: $('action-address').value.trim(),
  enabled: $('action-enabled').value !== 'off',
  amount: $('action-amount').value,
  cap: $('action-cap').value,
  days: $('action-days').value,
  close: $('action-close').checked,
  percent: $('action-percent').value,
  maxWalletPercent: $('action-max-wallet').value,
  maxTxPercent: $('action-max-tx').value,
  removeAll: $('action-remove-limits').checked,
  logoUrl: $('action-logo').value,
  website: $('action-website').value,
  description: $('action-description').value,
}, {
  button: 'do-action', review: 'action-review', status: 'action-status', confirm: $('action-confirm'),
  reviewed: () => state.actionReviewed, setReviewed: (k) => { state.actionReviewed = k; }, reset: unreviewAction,
}));

// ---------- add liquidity: KoinDX (anyone can make a pair) or A Few Pools (pairs on request) ----------
// A Few Pools makes the pool and takes the deposit on its own page; here the token gets ready for it.

function unreviewMark() {
  state.markReviewed = null;
  $('lq-mark-review').replaceChildren();
  $('lq-mark-review').className = '';
  $('lq-mark').textContent = 'Mark A Few Pools as a pool';
}

function showLiquidity() {
  unreviewMark();
  say('lq-status', '');
  const box = $('lq-checks');
  box.replaceChildren();
  $('lq-mark-row').hidden = true;
  $('lq-go').hidden = true;
  const token = state.token;
  if (pickNetwork().network !== 'mainnet') {
    box.className = 'answer unsure';
    box.append(el('p', { text: 'A Few Pools is on Koinos mainnet. Pick "Koinos mainnet" under "Advanced: network" at the top, then read your token in "Manage a token".' }));
    return;
  }
  if (!token || token.network !== 'mainnet') {
    box.className = 'answer unsure';
    box.append(el('p', { text: 'Launch a token first, or read your mainnet token in "Manage a token".' }));
    return;
  }
  const checks = liquidityChecks(token.info);
  const blocked = checks.some((c) => c.ok === false);
  box.className = `answer ${blocked ? 'unsure' : 'good'}`;
  box.append(el('p', {}, el('strong', { text: `${token.info.settings.symbol} on A Few Pools` })),
    el('ul', {}, ...checks.map((c) => el('li', { text: `${c.ok === true ? '✓' : c.ok === false ? '✗' : '•'} ${c.text}` }))));
  const marked = checks.find((c) => c.key === 'pool')?.ok === true;
  $('lq-mark-row').hidden = marked || !token.info.settings.owner;
  try {
    $('lq-go').href = afpLaunchLink(token.address, $('lq-pair').value);
    $('lq-go').hidden = false;
  } catch (e) {
    say('lq-status', e.message, 'bad');
  }
}

$('lq-pair').addEventListener('change', showLiquidity);
$('lq-mark').addEventListener('click', () => runOwnerAction('set_pool', { address: AFP_POOL, enabled: true }, {
  button: 'lq-mark', review: 'lq-mark-review', status: 'lq-status', confirm: null,
  reviewed: () => state.markReviewed, setReviewed: (k) => { state.markReviewed = k; }, reset: unreviewMark,
}));
$('lq-rules').replaceChildren(...lockTable().map((l) => el('li', { text: l })));

// A KoinDX pair: the owner pastes its address and marks it (checked against KoinDX's pair code on mainnet).
function unreviewKdx() {
  state.kdxReviewed = null;
  $('kdx-mark-review').replaceChildren();
  $('kdx-mark-review').className = '';
  $('kdx-mark').textContent = 'Mark this KoinDX pair as a pool';
}
$('kdx-pair').addEventListener('input', unreviewKdx);
$('kdx-mark').addEventListener('click', () => {
  if (!state.token) {
    say('kdx-status', 'Read your token first ("Manage a token").', 'bad');
    return;
  }
  runOwnerAction('set_pool', { address: $('kdx-pair').value.trim(), enabled: true }, {
    button: 'kdx-mark', review: 'kdx-mark-review', status: 'kdx-status', confirm: null,
    reviewed: () => state.kdxReviewed, setReviewed: (k) => { state.kdxReviewed = k; }, reset: unreviewKdx,
  });
});

$('read-token').addEventListener('click', readToken);

// ---------- start ----------

for (const id of ['name', 'symbol', 'decimals', 'supply', 'buy-tax', 'sell-tax', 'tax-to', 'burn-tax', 'tax-burn-share', 'lock-code', 'owner', 'network', 'custom-url',
  'team-amount', 'team-wallet', 'team-days', 'team-cliff', 'mint-cap', 'mint-days', 'max-wallet', 'max-tx', 'limits-days', 'trading-hours', 'logo-url', 'website', 'description',
  ...Object.keys(OPTIONS)]) {
  $(id).addEventListener('input', () => { updateTaxExample(); updateOptions(); unreview(); });
}
for (const id of ['token-account', 'setup-payer']) $(id).addEventListener('input', unreview);
$('network').addEventListener('change', () => {
  $('custom-row').hidden = $('network').value !== 'custom';
  // A token read on another network is forgotten: owner actions always go to the network it was read on.
  state.token = null;
  $('actions').hidden = true;
  $('token-report').replaceChildren();
  payers.refresh();
  showLaunchCost();
  showLiquidity();
});
$('fingerprint').textContent = TEMPLATE_SHA256;

async function loadCode() {
  try {
    const res = await fetch('../lib/token-launch/launch-token.wasm');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (await sha256Hex(bytes) !== TEMPLATE_SHA256) throw new Error('its fingerprint does not match');
    state.bytecode = bytes;
  } catch (e) {
    state.bytecode = null;
    say('launch-status', `The token code could not be loaded (${e.message}), so launching is off. Reload the page.`, 'bad');
  }
  updateButtons();
}

// ?network=local, or ?rpc=http://127.0.0.1:port for another test node; ?token=1... opens a token.
const params = new URLSearchParams(location.search);
if (params.get('network') === 'local') $('network').value = 'local';
// Only a node on this computer can be picked from a link: a link must never switch the page to
// someone else's node, which could describe a real token falsely.
const LOCAL_NODE = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d{1,5})?(?:\/[\w./-]{0,100})?$/;
if (LOCAL_NODE.test(params.get('rpc') ?? '')) {
  $('network').value = 'custom';
  $('custom-url').value = params.get('rpc').slice(0, 200);
}
$('custom-row').hidden = $('network').value !== 'custom';
networkLine($('network'), $('where'));
updateTaxExample();
updateOptions();
updateAction();
showLiquidity();
updateButtons();
loadCode();
if (ADDRESS.test(params.get('token') ?? '')) {
  $('manage-token').value = params.get('token');
  readToken();
}
