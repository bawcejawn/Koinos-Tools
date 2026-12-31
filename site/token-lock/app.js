// Token lock page. Builds each action here, has the person's own Kondor wallet sign it, checks what was
// signed, and sends it. This file never sees a private key. Everything from the chain or the person is
// shown with textContent, never as HTML. koilib only ever gets the ABIs built into this repo.

import { utils } from 'koilib';
import { TimeoutProvider } from '../lib/tools/koilib-fixes/src/index.js';
import {
  ADDRESS, NETWORKS, OLD_BUILD_WARNING, TEMPLATE_SHA256, checkLockerAllowances, TOKEN_LOCK_ABI, buildAction, describeError, describeLock, formatAmount, listLocks, listPools,
  readLock, readPool, readStake, readToken, readTokenLock, depositStyle, tokenHasApprove, rewardsPerDay, bonusPerDay, describePoolOptions, sendAction, setupTokenLock, sha256Hex,
  UNVERIFIED_RISK, unverifiedActionTokens, hasBlockKey, needsPoolTotal,
} from '../lib/tools/token-lock/src/lock.js';
import { readLaunchToken } from '../lib/tools/token-launch/src/settings.js';
import { plainError } from '../assets/errors.js';
import { isLocalNode } from '../lib/tools/kit/src/link-node.js';
import { kondorAccounts, walletReady, walletSigner } from '../assets/wallet.js';
import { clearSaidAt, networkLine, payerPicker, sayAt, signSteps, nextNeeds } from '../assets/setup-help.js';
import { readSetupMana } from '../lib/tools/token-lock/src/setup-mana.js';

const $ = (id) => document.getElementById(id);
const state = { accounts: [], busy: false, bytecode: null, locker: null, tokens: new Map(), pending: null, built: null, verified: null };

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

const when = (ms) => new Date(Number(ms)).toLocaleString();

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
  return state.tokens.get(key);
}

async function show(amount, token) {
  try {
    const t = await tokenInfo(token);
    return `${formatAmount(amount, t.decimals)} ${t.symbol}`;
  } catch {
    return `${amount} (base units)`;
  }
}

// ---------- Kondor ----------

function kondorSigner(address) {
  const inner = walletSigner(address);
  const abis = state.locker ? { [state.locker]: JSON.parse(JSON.stringify(TOKEN_LOCK_ABI)) } : {};
  return {
    getAddress: () => address,
    async signTransaction(transaction) {
      try {
        for (const op of transaction.operations ?? []) {
          const id = op.call_contract?.contract_id;
          if (id && !abis[id]) abis[id] = JSON.parse(JSON.stringify(utils.tokenAbi));
        }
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

function setBusy(busy) {
  state.busy = busy;
  for (const id of ['connect', 'open', 'lk-review', 'pl-review', 'act-review', 'find-token-go', 'find-mine', 'find-all']) $(id).disabled = busy;
  $('send').disabled = busy || !state.built;
  $('setup').disabled = busy || !state.bytecode;
}

$('connect').addEventListener('click', async () => {
  if (!walletReady()) {
    say('lock-status', 'Kondor was not found. Install the Kondor extension (link above), reload this page, and try again.', 'bad');
    return;
  }
  setBusy(true);
  say('lock-status', 'Waiting for Kondor… share your wallet.');
  try {
    const accounts = await withTimeout(kondorAccounts().catch((e) => { throw fromWallet(e); }), 120_000, 'Kondor did not answer. Install or unlock Kondor, reload this page and try again.');
    state.accounts = (Array.isArray(accounts) ? accounts : [])
      .filter((a) => ADDRESS.test(String(a?.address)))
      .map((a) => ({ address: String(a.address), name: String(a.name ?? '').slice(0, 40) }));
    if (!state.accounts.length) throw new Error('Kondor did not share an account.');
    fillAccounts();
    payers.fill(state.accounts);
    $('connected').textContent = `${state.accounts.length} account${state.accounts.length === 1 ? '' : 's'} shared.`;
    say('lock-status', 'Connected. Pick your wallet.', 'ok');
  } catch (e) {
    say('lock-status', describeError(e, 'connect'), 'bad');
  } finally {
    setBusy(false);
  }
});

// ---------- open a token lock ----------

async function openLocker() {
  clearReview();
  state.locker = null;
  $('locks-list').replaceChildren();
  $('pools-list').replaceChildren();
  $('lock-safety').replaceChildren();
  const address = $('locker').value.trim();
  if (!ADDRESS.test(address)) {
    say('lock-status', 'Paste the token lock\'s address first.', 'bad');
    return;
  }
  say('lock-status', 'Reading the chain…');
  try {
    const { provider, nodeUrl } = conn();
    const read = await readTokenLock({ provider, nodeUrl }, address);
    if (!read.exists || !read.isTokenLock || read.notSetUp || !read.sealed || !read.proven) throw new Error(read.reason);
    state.locker = address;
    $('lock-sample')?.remove(); // a real one from here on
    state.template = read.info.template;
    say('lock-status', `Open: "${read.info.name}", a Koinos Tools token lock (${read.knownTemplate}), checked: set up cleanly, code locked forever, no owner. ${read.info.lockCount} lock(s), ${read.info.poolCount} staking pool(s).`, 'ok');
    if (read.oldBuild) $('lock-safety').append(el('li', { class: 'finding level-warning', 'data-keep': 'yes', text: OLD_BUILD_WARNING }));
    await Promise.all([showLocks('all'), showPools(), showAllowances(address, read.info)]);
  } catch (e) {
    say('lock-status', plainError(e, 'Could not open it: '), 'bad');
  }
}

// Verified tokens from this site's token list (mainnet only).
async function verifiedTokens() {
  if (!state.verified) {
    state.verified = [];
    try {
      const res = await fetch('../token-list/mainnet.json');
      if (res.ok) {
        const list = await res.json();
        for (const t of Array.isArray(list?.tokens) ? list.tokens : []) {
          if (ADDRESS.test(String(t?.address)) && (!t.tier || t.tier === 'verified')) state.verified.push(t.address);
        }
      }
    } catch { /* KOIN, VHP, the history and the lock's own tokens are still checked */ }
  }
  return state.verified;
}

// AB-122: on mainnet, tokens that are not on the verified token list (their code runs in your transaction).
async function riskyTokens(tokens) {
  const network = conn().net.network;
  return unverifiedActionTokens(tokens.filter((t) => ADDRESS.test(String(t))), network, network === 'mainnet' ? await verifiedTokens() : []);
}
const riskNote = (tokens) => el('p', { class: 'warn' }, el('strong', { text: 'Not on the verified token list: ' }),
  `${tokens.join(', ')}. ${UNVERIFIED_RISK} Anyone can make a lock or pool in any token, for any wallet. Only use it if you know who made it.`);

// Allowances the token lock's address gave (only possible before it was set up): nothing can cancel them,
// and their spenders can take the tokens held here. Only its history up to the proven set-up is read.
let allowanceCheck = 0;
async function showAllowances(locker, info) {
  const run = ++allowanceCheck;
  const list = $('lock-safety');
  const items = [];
  try {
    const { provider } = conn();
    const net = $('network').value === 'mainnet' ? 'mainnet' : 'test';
    const max = 500;
    const [locks, pools] = await Promise.all([listLocks(provider, locker, { max }), listPools(provider, locker, { max })]);
    // Its own tokens first; checkWallet marks the check incomplete if there are too many to read.
    const own = [...locks.map((l) => l.token), ...pools.flatMap((p) => [p.stakeToken, p.rewardToken])];
    const extra = [...new Set([...own, ...(net === 'mainnet' ? await verifiedTokens() : [])].filter((t) => ADDRESS.test(String(t))))];
    const found = await checkLockerAllowances(provider, locker, { network: net, extraTokens: extra, info });
    const complete = found.complete && locks.length < max && pools.length < max;
    if (found.rows.length) {
      const li = el('li', { class: 'finding level-danger' }, el('strong', { text: `DANGER: this token lock's address gave ${found.rows.length} token allowance(s) before it was set up` }),
        el('p', { text: 'Nothing can cancel them, and each spender below can take that token from this token lock. Do not put tokens in it. If you have tokens here, claim them as soon as they unlock.' }));
      for (const r of found.rows) li.append(el('p', {}, `${r.unlimited ? 'Unlimited' : await show(r.value, r.token.address)} of ${r.token.symbol || 'a token'} (`, el('code', { class: 'addr', text: r.token.address }), ') can be taken by ', el('code', { class: 'addr', text: r.spender }), '.'));
      items.push(li);
    }
    if (!complete) {
      items.push(el('li', { class: 'finding level-warning', text: `Token allowances of this token lock could not all be checked on this node${found.rows.length ? ', so there may be more than those above' : ''}. Check its address on the allowance checker page before you put tokens in it.` }));
    } else if (!found.rows.length) {
      items.push(el('li', { class: 'finding', text: `No token allowances from this token lock's address (checked: ${net === 'mainnet' ? 'KOIN, VHP, the verified tokens, ' : ''}every token it holds and every token its history before set-up shows an allowance for).` }));
    }
  } catch (e) {
    items.push(el('li', { class: 'finding level-warning', text: `${plainError(e, 'Token allowances of this token lock could not be checked: ')} Check its address on the allowance checker page before you put tokens in it.` }));
  }
  if ($('network').value === 'mainnet') {
    try {
      if (await hasBlockKey(conn().provider, locker)) {
        items.unshift(el('li', { class: 'finding level-danger' }, el('strong', { text: 'DANGER: this token lock\'s address has a block-producing key' }),
          el('p', { text: 'It was registered before the token lock was set up, and nothing can remove it. Do not put VHP in it. If you have VHP here, take it out as soon as it unlocks.' })));
      }
    } catch {
      items.push(el('li', { class: 'finding level-warning', text: 'Could not check whether this token lock\'s address has a block-producing key. Open it again in a minute before you put VHP in it.' }));
    }
  }
  if (run !== allowanceCheck || locker !== state.locker) return;
  // The older-build note (if any) stays first.
  list.replaceChildren(...[...list.children].filter((c) => c.dataset.keep === 'yes'), ...items);
}

$('open').addEventListener('click', openLocker);

// ---------- locks ----------

async function lockItem(lock) {
  const now = Date.now();
  const d = describeLock(lock, now);
  const li = el('li', { class: `finding level-${d.status === 'locked' || d.status === 'unlocking' ? 'ok' : 'warning'}` });
  li.append(el('strong', { text: `Lock #${lock.id}: ${await show(lock.amount, lock.token)}` }));
  if (lock.title) li.append(el('p', { text: `Title, written by whoever made the lock: "${lock.title}"` }));
  li.append(el('p', {
    text: d.kind === 'all at once'
      ? `Unlocks all at once on ${when(lock.endMs)}. Status: ${d.status}.`
      : `Vesting from ${when(lock.startMs)} to ${when(lock.endMs)}${lock.cliffMs > lock.startMs ? `, nothing before ${when(lock.cliffMs)}` : ''}. Status: ${d.status}.`,
  }));
  li.append(el('p', { text: `Claimed ${await show(lock.claimed, lock.token)}; can be claimed now: ${await show(lock.claimable, lock.token)}.` }));
  li.append(el('p', {}, 'Token ', el('code', { class: 'addr', text: lock.token }), '. Pays ', el('code', { class: 'addr', text: lock.beneficiary }), '.'));
  const risky = await riskyTokens([lock.token]);
  if (risky.length) {
    li.className = 'finding level-danger';
    li.append(riskNote(risky));
  }
  const actions = el('div', { class: 'entry-actions' });
  const button = (text, fn) => {
    const b = el('button', { type: 'button', class: 'secondary', text });
    b.addEventListener('click', fn);
    actions.append(b);
  };
  // An unverified token is never offered as a plain Claim: the label says so and the review asks for the risk tick.
  if (lock.claimable > 0n) button(risky.length ? 'Claim (unverified token)' : 'Claim', () => prepare('claim_lock', { lock }));
  const mine = state.accounts.some((a) => a.address === lock.beneficiary);
  if (mine && d.left > 0n) {
    button('Hand over', () => prepare('set_beneficiary', { lock }));
    if (d.kind === 'all at once') button('Lock longer', () => prepare('extend_lock', { lock }));
  }
  if (risky.length) button('Hide', () => li.remove());
  li.append(actions);
  return li;
}

async function showLocks(by, address = '') {
  const list = $('locks-list');
  list.replaceChildren();
  if (!state.locker) {
    say('find-token-result', 'Open a token lock first (step 1).', 'bad');
    return;
  }
  say('find-token-result', 'Reading…');
  try {
    const max = 500;
    // A search by token shows only that token's locks, whatever the index says.
    const locks = (await listLocks(conn().provider, state.locker, { by, address, max })).filter((l) => by !== 'token' || l.token === address);
    for (const lock of locks) list.append(await lockItem(lock));
    const total = new Map();
    for (const l of locks) total.set(l.token, (total.get(l.token) ?? 0n) + l.amount - l.claimed);
    let text = `${locks.length} lock(s)`;
    if (by === 'token' && locks.length) text += `, still holding ${await show(total.get(address) ?? 0n, address)}`;
    if (locks.length >= max) text += ` (only the first ${max} are shown; anyone can make small locks, so check the amounts)`;
    say('find-token-result', `${text}.`, locks.length ? 'ok' : '');
  } catch (e) {
    say('find-token-result', plainError(e, 'Could not read the locks: '), 'bad');
  }
}

$('find-token-go').addEventListener('click', () => {
  const t = $('find-token').value.trim();
  if (!ADDRESS.test(t)) {
    say('find-token-result', 'Paste a token address first.', 'bad');
    return;
  }
  showLocks('token', t);
});
$('find-mine').addEventListener('click', () => {
  const w = $('wallet').value;
  if (!w) {
    say('find-token-result', 'Connect Kondor and pick your wallet first.', 'bad');
    return;
  }
  showLocks('beneficiary', w);
});
$('find-all').addEventListener('click', () => showLocks('all'));

// ---------- pools ----------

async function poolItem(pool) {
  const li = el('li', { class: 'finding level-ok' });
  li.append(el('strong', { text: `Pool #${pool.id}${pool.title ? `: "${pool.title}"` : ''}` }));
  const stakeT = await tokenInfo(pool.stakeToken).catch(() => ({ symbol: '?' }));
  const rewardT = await tokenInfo(pool.rewardToken).catch(() => ({ symbol: '?' }));
  li.append(el('p', { text: `Stake ${stakeT.symbol}, earn ${rewardT.symbol}. Staked now: ${await show(pool.totalStaked, pool.stakeToken)}. ${pool.stakers} wallet(s) have staked here so far.` }));
  const active = pool.periodEndMs > BigInt(Date.now());
  const notYet = pool.startMs > BigInt(Date.now());
  const from = notYet ? ` from ${when(pool.startMs)}` : '';
  li.append(el('p', {
    text: active
      ? `${notYet ? 'Will pay' : 'Paying'} about ${await show(rewardsPerDay(pool), pool.rewardToken)} a day in all${from}, until about ${when(pool.periodEndMs)}${pool.totalStaked === 0n ? ' (waiting: nobody stakes yet)' : ''}.`
      : 'No rewards are being paid right now.',
  }));
  li.append(el('p', { text: `Rewards added ${await show(pool.rewardsFunded, pool.rewardToken)}, paid ${await show(pool.rewardsPaid, pool.rewardToken)}.` }));
  if (pool.bonusToken) {
    const bonusT = await tokenInfo(pool.bonusToken).catch(() => ({ symbol: '?' }));
    li.append(el('p', {
      text: pool.bonusPeriodEndMs > BigInt(Date.now())
        ? `Bonus: about ${await show(bonusPerDay(pool), pool.bonusToken)} ${bonusT.symbol} a day in all${from}, until about ${when(pool.bonusPeriodEndMs)}.`
        : `Bonus token ${bonusT.symbol}: no bonus is being paid right now.`,
    }));
  }
  // Every option in plain words, so stakers know the rules before they stake.
  const amounts = new Map();
  for (const v of [pool.minStake, pool.maxPerWallet, pool.maxTotal]) amounts.set(v, await show(v, pool.stakeToken));
  li.append(el('ul', {}, ...describePoolOptions(pool, Date.now(), (v) => amounts.get(v) ?? String(v)).map((o) => el('li', { text: `${o.label}: ${o.value}` }))));
  const wallet = $('wallet').value;
  let stake = null;
  if (wallet) {
    try {
      stake = await readStake(conn().provider, state.locker, pool.id, wallet);
      li.append(el('p', { text: `Your wallet: staked ${await show(stake.staked, pool.stakeToken)}, rewards to collect ${await show(stake.earned, pool.rewardToken)}${pool.bonusToken ? `, bonus to collect ${await show(stake.bonusEarned, pool.bonusToken)}` : ''}.${stake.unlockMs > BigInt(Date.now()) ? ` Locked until ${when(stake.unlockMs)}.` : ''}` }));
    } catch { /* shown without the wallet's part */ }
  }
  const poolRisky = await riskyTokens([pool.stakeToken, pool.rewardToken, pool.bonusToken].filter(Boolean));
  if (poolRisky.length) {
    li.className = 'finding level-danger';
    li.append(riskNote(poolRisky));
  }
  const actions = el('div', { class: 'entry-actions' });
  const button = (text, fn) => {
    const b = el('button', { type: 'button', class: 'secondary', text });
    b.addEventListener('click', fn);
    actions.append(b);
  };
  button('Stake', () => prepare('stake', { pool }));
  if (stake?.staked > 0n) button('Take stake back', () => prepare('unstake', { pool, stake }));
  if (stake?.earned > 0n) button('Collect rewards', () => prepare('claim_rewards', { pool, stake }));
  if (stake?.bonusEarned > 0n) button('Collect bonus', () => prepare('claim_bonus', { pool, stake }));
  if (wallet && wallet === pool.admin) {
    button('Add rewards', () => prepare('fund_pool', { pool }));
    if (pool.bonusToken) button('Add bonus', () => prepare('fund_bonus', { pool }));
    button('Loosen limits', () => prepare('loosen_pool_limits', { pool }));
    button('Hand over admin', () => prepare('set_pool_admin', { pool }));
  }
  if (poolRisky.length) button('Hide', () => li.remove());
  li.append(actions);
  return li;
}

async function showPools() {
  const list = $('pools-list');
  list.replaceChildren();
  if (!state.locker) return;
  try {
    const pools = await listPools(conn().provider, state.locker);
    if (!pools.length) list.append(el('li', { class: 'finding', text: 'No staking pools yet.' }));
    for (const pool of pools) list.append(await poolItem(pool));
  } catch (e) {
    list.append(el('li', { class: 'finding level-warning', text: plainError(e, 'Could not read the pools: ') }));
  }
}

$('wallet').addEventListener('change', () => { clearReview(); if (state.locker) showPools(); });

// ---------- actions: fields, review, send ----------

const FIELDS = {
  claim_lock: { title: 'Claim what has unlocked. Anyone may press it: the tokens only ever go to the lock\'s wallet.' },
  set_beneficiary: { title: 'Hand this lock to another wallet.', address: 'New wallet' },
  extend_lock: { title: 'Keep this lock locked for longer. It can never be shortened again.', date: true },
  stake: { title: 'Stake tokens in this pool. Read its lock time above first.', amount: 'Amount to stake' },
  unstake: { title: 'Take your stake back. Rewards stay for you: collect them with Collect rewards (leaving before a lock time ends may give them up: the review says).', amount: 'Amount to take back' },
  claim_rewards: { title: 'Collect the rewards you have earned.' },
  claim_bonus: { title: 'Collect the bonus rewards you have earned.' },
  fund_bonus: { title: 'Add bonus rewards. They are paid out evenly over the days you pick. You can not take them back.', amount: 'Bonus rewards to add', days: true },
  loosen_pool_limits: { title: 'Make the pool easier to join. Limits can never be made tighter again.', limits: true },
  fund_pool: { title: 'Add rewards. They are paid out evenly over the days you pick. You can not take them back.', amount: 'Rewards to add', days: true },
  set_pool_admin: { title: 'Hand this pool to another admin.', address: 'New admin' },
};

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
  $('risk-row').hidden = true;
  $('risk-ok').checked = false;
  $('send').disabled = true;
}

function prepare(kind, ctx) {
  clearReview();
  state.pending = { kind, ctx };
  const f = FIELDS[kind] ?? {};
  $('act-fields').hidden = false;
  $('act-title').textContent = f.title ?? '';
  $('act-amount-row').hidden = !f.amount;
  $('act-amount-label').textContent = f.amount ?? 'Amount';
  $('act-days-row').hidden = !f.days;
  $('act-address-row').hidden = !f.address;
  $('act-address-label').textContent = f.address ?? 'Address';
  $('act-date-row').hidden = !f.date;
  $('act-limits-row').hidden = !f.limits;
  for (const id of ['act-amount', 'act-address', 'act-date', 'act-min', 'act-max-wallet', 'act-max-total']) $(id).value = '';
  say('status', 'Fill in what is asked (if anything), then press Review.');
  $('act-fields').scrollIntoView({ block: 'nearest' });
  if (!f.amount && !f.address && !f.date && !f.days && !f.limits) review();
}

function tokenOf(kind, ctx) {
  if (ctx.lock) return ctx.lock.token;
  if (kind === 'fund_pool' || kind === 'claim_rewards') return ctx.pool.rewardToken;
  if (kind === 'fund_bonus' || kind === 'claim_bonus') return ctx.pool.bonusToken;
  if (ctx.pool) return ctx.pool.stakeToken;
  return null;
}

async function review() {
  const button = pressed;
  clearReview();
  if (!state.pending) {
    sayAt(button, $('status'), 'First pick something to do: lock tokens, or open a lock or pool and press one of its buttons.', 'bad');
    return;
  }
  const { kind, ctx } = state.pending;
  try {
    if (!state.locker) throw new Error('Open a token lock first (step 1).');
    const wallet = $('wallet').value;
    if (!wallet) throw new Error('Connect Kondor and pick your wallet first (step 1).');
    const params = {
      amount: $('act-amount').value, days: $('act-days').value, beneficiary: $('act-address').value, admin: $('act-address').value, end: $('act-date').value,
      minStake: $('act-min').value, maxPerWallet: $('act-max-wallet').value, maxTotal: $('act-max-total').value,
    };
    if (state.pending.params) Object.assign(params, state.pending.params);
    const token = state.pending.token ?? tokenOf(kind, ctx);
    const info = token ? await tokenInfo(token) : null;
    const depositStyleNow = token ? await depositStyle(state.template, token, (t) => tokenHasApprove(conn().provider, t)) : undefined;
    const poolTotal = ['create_pool', 'loosen_pool_limits'].includes(kind) && await needsPoolTotal(conn().provider, token);
    const built = await buildAction(kind, params, { ...ctx, poolTotal, locker: state.locker, wallet, nowMs: Date.now(), token: info, depositStyle: depositStyleNow });
    if (token) {
      try {
        const lt = await readLaunchToken(conn().nodeUrl, token);
        if (lt.isLaunchToken && (lt.pools ?? []).includes(state.locker)) {
          built.lines.push(`Warning: this token's owner marked the token lock as a pool, so tokens coming out of it pay the token's buy tax (${lt.settings.buy_tax_bps / 100}%), and tokens going in cost the sell tax on top.`);
        }
      } catch { /* not a launch token, or not readable: nothing to add */ }
    }
    const risky = await riskyTokens(built.tokens);
    if (risky.length) built.lines.push(`Warning: ${risky.join(', ')} is not on the verified token list. ${UNVERIFIED_RISK}`);
    state.built = { ...built, kind, wallet, risky };
    const box = $('review');
    box.className = `answer ${built.oneWay || risky.length ? 'unsure' : 'good'}`;
    box.replaceChildren(el('p', {}, el('strong', { text: 'You are about to:' })), el('ul', {}, ...built.lines.map((l) => el('li', { text: l }))));
    $('confirm-row').hidden = !built.oneWay;
    $('risk-row').hidden = !risky.length;
    $('send').disabled = state.busy;
    say('status', 'Read what will happen, then press Send. Kondor opens twice: a free test run, then the real one.', 'ok');
  } catch (e) {
    sayAt(button, $('status'), e.message, 'bad');
  }
}

$('act-review').addEventListener('click', review);
for (const id of ['act-amount', 'act-days', 'act-address', 'act-date', 'act-min', 'act-max-wallet', 'act-max-total', 'network', 'custom-url', 'locker']) $(id).addEventListener('input', clearReview);
$('pl-schedule').addEventListener('change', () => { $('pl-steps-row').hidden = $('pl-schedule').value !== 'decaying'; });

$('lk-mode').addEventListener('change', () => {
  const vesting = $('lk-mode').value === 'vesting';
  $('lk-vesting-row').hidden = !vesting;
  $('lk-end-label').textContent = vesting ? 'End date (everything unlocked)' : 'Unlock date';
});

$('lk-review').addEventListener('click', () => {
  state.pending = {
    kind: 'create_lock',
    ctx: {},
    token: $('lk-token').value.trim(),
    params: {
      token: $('lk-token').value.trim(), amount: $('lk-amount').value, mode: $('lk-mode').value, start: $('lk-start').value,
      cliff: $('lk-cliff').value, end: $('lk-end').value, beneficiary: $('lk-beneficiary').value.trim(), title: $('lk-title').value,
    },
  };
  $('act-fields').hidden = true;
  if (!ADDRESS.test(state.pending.token)) {
    clearReview();
    sayAt($('lk-review'), $('status'), 'Token: paste a Koinos token address.', 'bad');
    return;
  }
  review();
});

$('pl-review').addEventListener('click', () => {
  const stakeToken = $('pl-stake').value.trim();
  state.pending = {
    kind: 'create_pool',
    ctx: {},
    // Amounts (minimum, most per wallet, most in all) are in the stake token's decimals.
    token: stakeToken,
    params: {
      stakeToken, rewardToken: $('pl-reward').value.trim(), title: $('pl-title').value, startDays: $('pl-start').value, schedule: $('pl-schedule').value,
      decaySteps: $('pl-steps').value, lockDays: $('pl-lock').value, earlyExit: $('pl-early').checked, minStake: $('pl-min').value,
      maxPerWallet: $('pl-max-wallet').value, maxTotal: $('pl-max-total').value, bonusToken: $('pl-bonus').value.trim(),
    },
  };
  $('act-fields').hidden = true;
  if (!ADDRESS.test(stakeToken)) {
    clearReview();
    sayAt($('pl-review'), $('status'), 'Token people stake: paste a Koinos token address.', 'bad');
    return;
  }
  review();
});

$('send').addEventListener('click', async () => {
  if (!state.built || state.busy) return;
  if (state.built.oneWay && !$('confirm').checked) {
    say('status', 'Tick "I understand this can never be undone" first.', 'bad');
    return;
  }
  if (state.built.risky?.length && !$('risk-ok').checked) {
    say('status', `Tick "I understand the risk" first. ${UNVERIFIED_RISK}`, 'bad');
    return;
  }
  const built = state.built;
  let step = 'start';
  setBusy(true);
  try {
    if (!walletReady() || !state.accounts.some((a) => a.address === built.wallet)) throw new Error('Press Connect Kondor and share your wallet first.');
    const { provider, nodeUrl, net } = conn();
    const steps = {
      check: 'Checking the network and the token lock…',
      estimate: 'Kondor opens for a free test run: the node tries a signed test copy and does not put it in a block. Accept it…',
      sign: 'Kondor opens again: this is the real one. Check it, and accept…',
      send: 'Sending…',
      wait: 'Sent. Waiting for the next block…',
      confirm: 'Done. Reading again…',
    };
    const sent = await sendAction({ provider, nodeUrl, signer: kondorSigner(built.wallet), locker: state.locker, built, network: net.network,
      verified: net.network === 'mainnet' ? await verifiedTokens() : [], allowUnverified: $('risk-ok').checked, onStep: (s) => { step = s; say('status', steps[s] ?? s); } });
    clearReview();
    $('act-fields').hidden = true;
    say('status', `Done (block ${sent.blockNumber}).`, 'ok');
    await Promise.all([showLocks('all'), showPools()]);
  } catch (e) {
    say('status', describeError(e, step), 'bad');
    clearReview();
  } finally {
    setBusy(false);
  }
});

// ---------- set up ----------

// Who pays the set-up's Mana, and whether that wallet has enough (read from the chain, before Kondor opens).
const payers = payerPicker({
  select: $('setup-payer'), wallet: $('wallet'), account: $('setup-account'), cost: $('setup-cost'),
  readCost: async (payer) => {
    if (!state.bytecode) await loadCode();
    return readSetupMana({ provider: conn().provider, payer, bytecode: state.bytecode, abi: TOKEN_LOCK_ABI });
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
      confirm: 'Reading the token lock back…',
    };
    const done = await setupTokenLock({ provider, nodeUrl, signer: kondorSigner(account), payerSigner: payer ? kondorSigner(payer) : undefined, bytecode: state.bytecode, name: $('setup-name').value, network: net.network, extraTokens: net.network === 'mainnet' ? (await verifiedTokens()).slice(0, 90) : [], onStep: (s) => { step = s; say('setup-status', steps[s] ?? s); } });
    say('setup-status', `Done: your token lock is at ${done.locker}. Share this address with your community.`, 'ok');
    $('locker').value = done.locker;
    await openLocker();
  } catch (e) {
    say('setup-status', describeError(e, step), 'bad');
  } finally {
    setBusy(false);
  }
});

nextNeeds('locker', (job) => (job === 'make' || state.locker ? '' : 'Paste the token lock\'s address and press Open first. No address? Press Set up my own.'));
nextNeeds('lk-review', () => (state.built ? '' : 'Fill in the boxes and press Review first.'));
nextNeeds('locks-list', () => (state.built ? '' : 'Find a lock and press one of its buttons first. Only looking? Then you are done here.'));
nextNeeds('pl-review', () => (state.built ? '' : 'Open a pool and press one of its buttons, or fill in a new pool and press Review.'));

async function loadCode() {
  try {
    const res = await fetch('../lib/token-lock/token-lock.wasm');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (await sha256Hex(bytes) !== TEMPLATE_SHA256) throw new Error('its fingerprint does not match');
    state.bytecode = bytes;
  } catch (e) {
    state.bytecode = null;
    say('setup-status', `The token lock code could not be loaded (${e.message}), so setting up is off. Reload the page.`, 'bad');
  }
  setBusy(state.busy);
}

// ---------- start ----------

$('network').addEventListener('change', () => { $('custom-row').hidden = $('network').value !== 'custom'; clearReview(); payers.refresh(); });
$('fingerprint').textContent = TEMPLATE_SHA256;

// ?network=local, or ?rpc=http://127.0.0.1:port for another test node; ?lock=1... opens a token lock.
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
if (ADDRESS.test(params.get('lock') ?? '')) {
  $('locker').value = params.get('lock');
  // A stranger's node named in the link is never opened by itself: it could describe a real contract falsely.
  if (!params.get('rpc') || isLocalNode(params.get('rpc'))) openLocker();
  else say('lock-status', OTHER_NODE_LINK, 'bad');
}
