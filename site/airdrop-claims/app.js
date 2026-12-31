// The airdrop claims page: finds every airdrop waiting for an address in the shared claims contract,
// shows when each ends, and claims with the person's own Kondor wallet. This file never sees a private
// key. Everything from the chain or the person is shown with textContent, never as HTML.

import { networkLine } from '../assets/setup-help.js';
import { TimeoutProvider } from '../lib/tools/koilib-fixes/src/index.js';
import { MAINNET_CHAIN_ID, NETWORKS, parseNodeUrl } from '../lib/tools/allowances/src/allowances.js';
import { assertSameCode, auditToken, loadSiteFiles } from '../lib/tools/airdrop/src/audit.js';
import { formatAmount, parseAmount } from '../lib/tools/airdrop/src/plan.js';
import { CLAIMS_ABI } from '../lib/tools/airdrop-claims/src/abi.js';
import {
  CLAIMS_CONTRACTS, CLAIMS_SHA256, UPGRADE_CODES, burnExpiredOperation, cancelOperation, checkClaimsContract, checkExpiry, checkFirstCome, claimOperation, describeClaim, describeExpiry,
  firstComeSchedule, isFirstCome, nextAmount, percentToPpm, planFirstComeTransaction, ppmToPercent, readCampaign, readClaims, readFirstCome, readInfo,
  shrinkingFirstRange, tokenHasApprove,
} from '../lib/tools/airdrop-claims/src/claims.js';
import { RC_FIRST_COME_CLAIM, RC_FIRST_COME_CREATE, RC_PER_CLAIM, claimRcLimit, sendOperations } from '../lib/tools/airdrop-claims/src/setup.js';
import { utils } from 'koilib';
import { kondorAccounts, lastAnswerFromMemory, walletReady, walletSigner } from '../assets/wallet.js';
import { claimsUploadKoin, deployClaims } from '../lib/tools/airdrop-claims/src/deploy.js';
import { describeError } from '../lib/tools/escrow/src/escrow.js';
import { isNetworkError, OFFLINE } from '../assets/errors.js';
import { isMainnetChainId } from '../lib/tools/kit/src/chain-id.js';
import { mountUpgradePanel } from '../assets/upgrade-panel.js';

const $ = (id) => document.getElementById(id);
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const MAX_PER_TX = 10; // claims in one "Claim all" transaction

const state = { node: null, claimsId: null, busy: false, tokens: new Map(), claims: [], address: null, campaign: null, files: null };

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
  $('status').className = `result ${kind}`.trim();
  $('status').textContent = text;
}

function setBusy(on) {
  state.busy = on;
  for (const id of ['find', 'connect', 'network', 'claim-all', 'burn', 'cancel', 'more', 'fc-check']) $(id).disabled = on;
  for (const b of document.querySelectorAll('button.claim')) b.disabled = on;
  $('fc-start').disabled = on || !fc.ready;
}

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
  // AB-016: another node (typed, or named in a link) is for test chains only. One that says it is mainnet could
  // vouch for a harmful token while Kondor signs a real claim: for mainnet the page uses only its own nodes.
  if (choice === 'custom' && network === 'mainnet') throw new Error('"Another node" is for test chains only, and this one says it is Koinos mainnet. To use mainnet, pick Koinos mainnet: the page then uses the official nodes. Nothing was sent.');
  let claimsId;
  if (network === 'mainnet') {
    if (!CLAIMS_CONTRACTS.mainnet) throw new Error('Claim airdrops are not live on Koinos mainnet yet: the shared claims contract has not been uploaded. Nothing is waiting there.');
    claimsId = CLAIMS_CONTRACTS.mainnet;
  } else {
    claimsId = $('contract').value.trim();
    if (!ADDRESS.test(claimsId)) throw new Error('Type the claims contract address for this test chain.');
  }
  // exitOnly: during an announced upgrade to code this site did not publish, claims, cancels and burns still work
  // (people take out what is theirs); starting an airdrop is refused by its own check below (audit 2026-12-19)
  const info = await checkClaimsContract(urls[0], claimsId, provider, { network, exitOnly: true });
  // who can upgrade the claims contract, for everyone to see (Carl, 2026-12-16)
  $('upgrade-note').textContent = info.upgradeText ? `${info.exitOnly ? '⚠️' : '🔧'} ${info.upgradeText}` : '';
  $('upgrade-note').hidden = !info.upgradeText;
  $('upgrade-note').className = info.exitOnly ? 'bad' : 'hint';
  return { provider, url: urls[0], network, chainId, claimsId, firstCome: info.firstCome === true };
}

async function node() {
  state.node ??= await pickNode();
  return state.node;
}

function reset() {
  state.node = null;
  state.tokens.clear();
  $('claims-box').hidden = true;
  $('campaign-box').hidden = true;
  $('open-box').hidden = true;
  fc.token = null;
  fcPreview();
}

function showRows() {
  $('contract-row').hidden = $('network').value === 'mainnet';
  $('custom-row').hidden = $('network').value !== 'custom';
}
$('network').addEventListener('change', () => { showRows(); reset(); });
$('custom-url').addEventListener('change', reset);
$('contract').addEventListener('change', reset);

// The token's name and whether it passes our checks (the same checks as the airdrop tool), once per token.
async function tokenFacts(token) {
  if (state.tokens.has(token)) return state.tokens.get(token);
  const n = await node();
  state.files ??= (await loadSiteFiles(new URL('../', location.href).href)).files;
  let facts;
  try {
    const r = await auditToken({ url: n.url, token, files: state.files, network: n.network });
    const up = r.checks.find((c) => c.id === 'upgrades');
    facts = { pass: r.pass, symbol: r.info?.symbol ?? '?', decimals: r.info?.decimals ?? 0, codeSha256: r.codeSha256, upgrade: up && up.level !== 'pass' ? up.title : '' };
  } catch {
    facts = { pass: false, symbol: '?', decimals: 0 };
  }
  state.tokens.set(token, facts);
  return facts;
}

const STATE_WORDS = {
  ready: 'Ready to claim',
  claimed: 'Claimed',
  ended: 'Ended: can no longer be claimed',
  cancelled: 'Cancelled by the sender',
  'not-open': 'Not open yet',
  'all-taken': 'Every claim is taken',
};

async function headTime() {
  const h = await (await node()).provider.getHeadInfo();
  return Number(h.head_block_time);
}

async function render() {
  const now = await headTime();
  const body = $('claims-rows');
  body.replaceChildren();
  let ready = 0;
  for (const c of state.claims) {
    const t = await tokenFacts(c.campaign.token);
    const d = describeClaim(c, now);
    // The name is chosen by the sender: shown only for tokens that pass, and marked as theirs.
    const name = el('td', {}, el('strong', { text: `#${c.campaign.id}` }),
      t.pass && c.campaign.title ? el('span', { text: ` "${c.campaign.title}" (name chosen by the sender)` }) : '', el('br'),
      el('span', { class: 'addr', text: c.campaign.token }), el('br'),
      el('span', { class: t.pass ? 'ok' : 'bad', text: t.pass ? `✓ ${t.symbol}: passed our checks` : `✗ ${t.symbol}: did not pass our checks` }));
    if (t.pass && t.upgrade) name.append(el('br'), el('span', { class: 'warn', text: `${t.upgrade} So whoever can replace the token's code could still move these tokens.` }));
    const status = el('td', { text: STATE_WORDS[d.state] ?? d.state });
    if (d.state === 'ready') {
      if (t.pass) {
        ready += 1;
        const b = el('button', { type: 'button', class: 'claim', text: 'Claim' });
        b.addEventListener('click', () => claim([c]));
        status.append(el('br'), b);
      } else status.append(el('br'), el('span', { class: 'bad', text: 'This page will not claim it: a claim runs the token\'s own code.' }));
    }
    body.append(el('tr', {}, name, el('td', { text: `${formatAmount(c.amount, t.decimals)} ${t.symbol}` }),
      el('td', { class: d.expiry.kind === 'never' ? '' : 'warn', text: d.expiry.text }), status));
  }
  $('claims-box').hidden = false;
  $('claim-all').hidden = ready < 2;
  return ready;
}

$('connect').addEventListener('click', async () => {
  if (!walletReady()) {
    say('Kondor was not found. Install the Kondor extension (link above), reload this page, and try again.', 'bad');
    return;
  }
  setBusy(true);
  say('Waiting for Kondor… pick an account in the Kondor window.');
  try {
    const accounts = await kondorAccounts();
    const a = (Array.isArray(accounts) ? accounts : []).map((x) => x?.address).find((x) => ADDRESS.test(String(x)));
    if (!a) throw new Error('Kondor did not share an account.');
    // Reconnected from memory: an address already there (from a link or typed) is kept.
    if (!(lastAnswerFromMemory() && $('address').value.trim())) $('address').value = a;
    say(`Connected: ${a}. Click Find claims.`, 'ok');
  } catch (error) {
    say(String(error?.message ?? error), 'bad');
  } finally {
    setBusy(false);
  }
});

async function find() {
  if (state.linkedId && $('campaign-box').hidden) await showCampaign(state.linkedId);
  const address = $('address').value.trim();
  if (!ADDRESS.test(address) || !utils.isChecksumAddress(address)) {
    say('Type a valid Koinos address.', 'bad');
    return;
  }
  setBusy(true);
  say('Looking for claims…');
  try {
    const n = await node();
    state.address = address;
    $('claims-sample')?.remove(); // a real answer from here on
    const r = await readClaims(n.provider, n.claimsId, address);
    await showOpen().catch(() => {});
    state.claims = r.claims;
    state.next = r.more ? r.next : null;
    $('more').hidden = !r.more;
    if (state.claims.length === 0 && !r.more) {
      $('claims-box').hidden = true;
      say('No airdrop claims for this address.', 'ok');
      return;
    }
    const ready = await render();
    if (state.claims.length === 0) {
      $('claims-box').hidden = false;
      say('Nothing found yet: this address is listed in very many airdrops that are not open. Click Show more to keep looking.', 'warn');
      return;
    }
    say(`${state.claims.length} airdrop${state.claims.length === 1 ? '' : 's'} for this address; ${ready} ready to claim.${r.more ? ' There are more: click Show more.' : ''}`, r.more ? 'warn' : 'ok');
  } catch (error) {
    say(String(error?.message ?? error), 'bad');
  } finally {
    setBusy(false);
  }
}
$('find').addEventListener('click', find);

// The next airdrops for the same address, after the last one read.
$('more').addEventListener('click', async () => {
  if (state.busy || !state.next || !state.address) return;
  setBusy(true);
  say('Looking for more claims…');
  try {
    const n = await node();
    const r = await readClaims(n.provider, n.claimsId, state.address, { after: state.next });
    state.claims = [...state.claims, ...r.claims];
    state.next = r.more ? r.next : null;
    $('more').hidden = !r.more;
    const ready = await render();
    say(`${state.claims.length} airdrops shown; ${ready} ready to claim.${r.more ? ' There are more: click Show more.' : ''}`, 'ok');
  } catch (error) {
    say(String(error?.message ?? error), 'bad');
  } finally {
    setBusy(false);
  }
});

// Kondor's signer, handed plain data and the claims contract's own ABI, so Kondor shows "claim".
function kondorSigner(address, claimsId) {
  const inner = walletSigner(address);
  const abis = { [claimsId]: JSON.parse(JSON.stringify(CLAIMS_ABI)) };
  return {
    getAddress: () => address,
    async signTransaction(transaction) {
      let signed;
      try {
        signed = await inner.signTransaction(JSON.parse(JSON.stringify(transaction)), abis);
      } catch (error) {
        if (!/clone|serializ/i.test(String(error?.message ?? error))) throw error;
        signed = await inner.signTransaction(JSON.parse(JSON.stringify(transaction)));
      }
      return JSON.parse(JSON.stringify(signed));
    },
    async sendTransaction() {
      throw new Error('not used: the page sends the signed transaction itself');
    },
  };
}

async function connectedAddress() {
  if (!walletReady()) throw new Error('Kondor was not found. Install the Kondor extension (link above), reload this page, and try again.');
  // Kondor says which account signs and pays (it may not be the one remembered in the header).
  const accounts = await kondorAccounts();
  const a = (Array.isArray(accounts) ? accounts : []).map((x) => x?.address).find((x) => ADDRESS.test(String(x)));
  if (!a) throw new Error('Kondor did not share an account.');
  return a;
}

// Right before each send the claims contract is checked again (review 2026-12-19): a tab left open must never sign
// for code that landed since, and the take-out-only window closes an hour before an unknown upgrade can land.
async function recheck(n) {
  await checkClaimsContract(n.url, n.claimsId, n.provider, { network: n.network, exitOnly: true });
}

async function claim(list) {
  if (state.busy || list.length === 0) return;
  setBusy(true);
  try {
    const n = await node();
    const payer = await connectedAddress();
    if (list.some((c) => isFirstCome(c.campaign)) && payer !== state.address) {
      throw new Error(`A first-come airdrop can only be claimed by the wallet itself. Pick ${state.address} in Kondor, or look up the address Kondor uses.`);
    }
    // Every token is checked again right before: a claim runs the token's code (and the holders' token's).
    for (const c of list) {
      for (const token of [c.campaign.token, c.campaign.eligibleToken].filter(Boolean)) {
        state.tokens.delete(token);
        if (!(await tokenFacts(token)).pass) throw new Error(`A token of airdrop #${c.campaign.id} no longer passes our checks. Nothing was claimed.`);
      }
    }
    const operations = [];
    // First come: the amount shown is the least the person accepts (if someone claims first, the chain refuses).
    for (const c of list) operations.push(await claimOperation(n.claimsId, c.campaign.id, state.address, isFirstCome(c.campaign) ? c.amount : 0n));
    say(`Kondor opens: check it says claim${list.length > 1 ? ` (${list.length} claims)` : ''}, then accept.${payer !== state.address ? ' You pay the Mana; the tokens go to the address you looked up.' : ''}`);
    const rcLimit = list.some((c) => isFirstCome(c.campaign)) ? RC_FIRST_COME_CLAIM * BigInt(list.length) + 500_000n : claimRcLimit(list.length);
    await recheck(n);
    await sendOperations({ provider: n.provider, signer: kondorSigner(payer, n.claimsId), network: n.network, operations, rcLimit, beforeSend: () => recheck(n) });
    await showOpen().catch(() => {});
    const fresh = (await readClaims(n.provider, n.claimsId, state.address, { max: 100000 })).claims;
    const byId = new Map(fresh.map((x) => [String(x.campaign.id), x]));
    state.claims = state.claims.map((x) => byId.get(String(x.campaign.id)) ?? x);
    await render();
    say(`Claimed ${list.length} airdrop${list.length === 1 ? '' : 's'}. The tokens are in ${state.address}.`, 'ok');
  } catch (error) {
    const text = String(error?.message ?? error);
    say(text, 'bad');
    // Someone claimed first: show the new amounts, so the next try asks for what the chain gives now.
    if (/someone claimed first/.test(text)) {
      await showOpen().then(() => say(`${text} The list below shows the new amounts.`, 'warn')).catch(() => {});
    }
  } finally {
    setBusy(false);
  }
}

$('claim-all').addEventListener('click', async () => {
  const now = await headTime().catch(() => Date.now());
  const ready = state.claims.filter((c) => describeClaim(c, now).state === 'ready' && !isFirstCome(c.campaign) && state.tokens.get(c.campaign.token)?.pass);
  await claim(ready.slice(0, MAX_PER_TX));
});

// One airdrop, from a link (?id=N): its facts, and the burn button once it has ended.
async function showCampaign(id) {
  setBusy(true);
  try {
    const n = await node();
    const c = await readCampaign(n.provider, n.claimsId, id);
    state.campaign = c;
    const t = await tokenFacts(c.token);
    const now = await headTime();
    const e = describeExpiry(c, now);
    $('claims-sample')?.remove();
    $('campaign-box').hidden = false;
    $('campaign-title').textContent = `Airdrop #${c.id}${c.title && t.pass ? `: "${c.title}" (name chosen by the sender)` : ''}`;
    const left = c.total - c.claimed - c.burned;
    const facts = [
      `Token: ${t.symbol} (${c.token}) — ${t.pass ? 'passed our checks' : 'did NOT pass our checks'}${t.pass && t.upgrade ? `. ${t.upgrade} So whoever can replace the token's code could still move these tokens.` : ''}`,
      `Status: ${c.status === 'open' ? 'open for claims' : c.status === 'draft' ? 'being set up (not open yet)' : 'cancelled (the tokens went back to the sender)'}`,
      isFirstCome(c) ? firstComeWords(c, t) : `${c.recipients} addresses, ${c.claims} claimed so far`,
      `Total ${formatAmount(c.total, t.decimals)} ${t.symbol}; claimed ${formatAmount(c.claimed, t.decimals)}; burned ${formatAmount(c.burned, t.decimals)}; waiting ${formatAmount(left, t.decimals)}`,
      e.text,
      `Sender: ${c.creator}`,
    ];
    $('campaign-facts').replaceChildren(...facts.map((f) => el('li', { text: f })));
    if (isFirstCome(c) && c.eligibleToken) {
      const h = await tokenFacts(c.eligibleToken);
      facts.splice(1, 0, `Only wallets holding at least ${formatAmount(c.minHolding, h.decimals)} ${h.symbol} (${c.eligibleToken}) can claim — ${h.pass ? 'passed our checks' : 'did NOT pass our checks'}`);
      $('campaign-facts').replaceChildren(...facts.map((f) => el('li', { text: f })));
    }
    $('burn').hidden = !(c.status === 'open' && e.kind === 'ended' && left > 0n && t.pass);
    $('cancel').hidden = c.status !== 'draft';
  } catch (error) {
    say(String(error?.message ?? error), 'bad');
  } finally {
    setBusy(false);
  }
}

// A draft (set up but never opened) can be cancelled by its sender: every token goes back to them.
$('cancel').addEventListener('click', async () => {
  const c = state.campaign;
  if (!c || state.busy) return;
  setBusy(true);
  try {
    const n = await node();
    const payer = await connectedAddress();
    if (payer !== c.creator) throw new Error('Only the wallet that sent this airdrop can cancel it. Pick that account in Kondor.');
    say('Kondor opens: check it says cancel, then accept. Every token of this airdrop goes back to your wallet.');
    await recheck(n);
    await sendOperations({ provider: n.provider, signer: kondorSigner(payer, n.claimsId), network: n.network, operations: [await cancelOperation(n.claimsId, c.id)], rcLimit: RC_PER_CLAIM * 2n + 500_000n, beforeSend: () => recheck(n) });
    say('Cancelled: the tokens are back in your wallet.', 'ok');
  } catch (error) {
    say(String(error?.message ?? error), 'bad');
  } finally {
    setBusy(false);
    await showCampaign(c.id);
  }
});

$('burn').addEventListener('click', async () => {
  const c = state.campaign;
  if (!c || state.busy) return;
  setBusy(true);
  try {
    const n = await node();
    const payer = await connectedAddress();
    say('Kondor opens: check it says burn_expired, then accept. If this token has no burn, the chain refuses it and the tokens simply stay locked forever.');
    await recheck(n);
    await sendOperations({ provider: n.provider, signer: kondorSigner(payer, n.claimsId), network: n.network, operations: [await burnExpiredOperation(n.claimsId, c.id)], rcLimit: RC_PER_CLAIM * 2n + 500_000n, beforeSend: () => recheck(n) });
    say('Burned: the unclaimed tokens are destroyed for good.', 'ok');
  } catch (error) {
    say(String(error?.message ?? error), 'bad');
  } finally {
    setBusy(false);
    await showCampaign(c.id);
  }
});

// ---- first-come airdrops: the list of open ones, and starting one ----

function firstComeWords(c, t) {
  const next = nextAmount(c);
  const rule = c.mode === 'shrinking'
    ? `First come, ${c.maxClaims.toLocaleString('en-US')} claims: the first got ${formatAmount(c.firstAmount, t.decimals)} ${t.symbol}, each next a little less`
    : `First come: each claim gets ${ppmToPercent(c.ratePpm)} of what is left${c.maxClaims ? `, at most ${c.maxClaims.toLocaleString('en-US')} claims` : ''}`;
  return `${rule}. ${c.claims.toLocaleString('en-US')} claimed so far${next > 0n ? `; the next claim gets ${formatAmount(next, t.decimals)} ${t.symbol}` : '; no claims left'}.`;
}

// Open first-come airdrops (newest first), each with a Claim button for the address typed in step 1.
async function showOpen() {
  const n = await node();
  if (!n.firstCome) {
    $('open-box').hidden = true;
    return;
  }
  const list = await readFirstCome(n.provider, n.claimsId, { nowMs: await headTime() });
  const body = $('open-rows');
  body.replaceChildren();
  for (const { campaign: c, next } of list.slice(0, 20)) {
    const t = await tokenFacts(c.token);
    const h = c.eligibleToken ? await tokenFacts(c.eligibleToken) : null;
    const pass = t.pass && (!h || h.pass);
    const name = el('td', {}, el('strong', { text: `#${c.id}` }),
      pass && c.title ? el('span', { text: ` "${c.title}" (name chosen by the sender)` }) : '', el('br'),
      el('span', { class: t.pass ? 'ok' : 'bad', text: t.pass ? `✓ ${t.symbol}: passed our checks` : `✗ ${t.symbol}: did not pass our checks` }), el('br'),
      el('span', { class: 'hint', text: c.mode === 'shrinking' ? `${(c.maxClaims - c.claims).toLocaleString('en-US')} of ${c.maxClaims.toLocaleString('en-US')} claims left` : `Each claim: ${ppmToPercent(c.ratePpm)} of what is left` }));
    const who = el('td', { text: h ? `Holders of at least ${formatAmount(c.minHolding, h.decimals)} ${h.symbol}${h.pass ? '' : ' (that token did not pass our checks)'}` : 'Any wallet, once' });
    const action = el('td');
    if (pass) {
      const b = el('button', { type: 'button', class: 'claim', text: 'Claim' });
      b.addEventListener('click', () => {
        if (!ADDRESS.test(state.address ?? '')) {
          say('Type your address (or click Use my Kondor address) and click Find claims first.', 'bad');
          return;
        }
        claim([{ campaign: c, amount: next, claimed: false }]);
      });
      action.append(b);
    } else action.append(el('span', { class: 'bad', text: 'This page will not claim it.' }));
    body.append(el('tr', {}, name, el('td', { text: `${formatAmount(next, t.decimals)} ${t.symbol}` }), who, action));
  }
  $('open-box').hidden = list.length === 0;
}

const fc = { token: null, hold: null, plan: null, ready: false, timer: null };
const radio = (name) => document.querySelector(`input[name="${name}"]:checked`)?.value;

function fcSay(text, kind = '') {
  $('fc-status').className = `result ${kind}`.trim();
  $('fc-status').textContent = text;
}

function fcToggle() {
  $('fc-shrinking').hidden = radio('fc-mode') !== 'shrinking';
  $('fc-share').hidden = radio('fc-mode') !== 'share';
  $('fc-holders').hidden = radio('fc-who') !== 'holders';
  $('fc-date').hidden = radio('fc-expiry') !== 'date';
}

// A token for this form: its facts, checked once (the same audit as the airdrop tool).
async function fcFacts(id, label) {
  const token = $(id).value.trim();
  if (!ADDRESS.test(token) || !utils.isChecksumAddress(token)) throw new Error(`${label}: type a valid token address.`);
  const t = await tokenFacts(token);
  if (!t.pass) throw new Error(`${label} ${token} did not pass our checks, so this page will not use it.`);
  return { token, ...t };
}

$('fc-check').addEventListener('click', async () => {
  if (state.busy) return;
  setBusy(true);
  fcSay('Checking the token…');
  try {
    fc.token = await fcFacts('fc-token', 'The token');
    $('fc-token-facts').textContent = `✓ ${fc.token.symbol}: passed our checks (${fc.token.decimals} decimals).${fc.token.upgrade ? ` ${fc.token.upgrade}` : ''}`;
    fcSay('');
  } catch (error) {
    fc.token = null;
    $('fc-token-facts').textContent = '';
    fcSay(String(error?.message ?? error), 'bad');
  } finally {
    setBusy(false);
    fcPreview();
  }
});

// The form -> checked settings (amounts in the smallest unit). Throws plain words.
async function fcSettings() {
  if (!fc.token || fc.token.token !== $('fc-token').value.trim()) throw new Error('Type the token and click Check token.');
  const d = fc.token.decimals;
  const amount = (id, what) => {
    try {
      return parseAmount($(id).value, d);
    } catch (e) {
      throw new Error(`${what}: ${e.message}.`);
    }
  };
  const whole = (id, what, empty = null) => {
    const v = $(id).value.trim().replace(/[,_ ]/g, '');
    if (v === '' && empty !== null) return empty;
    if (!/^\d{1,6}$/.test(v)) throw new Error(`${what}: type a whole number.`);
    return Number(v);
  };
  const total = amount('fc-total', 'Total');
  const out = { total };
  if (radio('fc-mode') === 'shrinking') {
    Object.assign(out, { mode: 'shrinking', maxClaims: whole('fc-count', 'Number of claims') });
    out.firstAmount = amount('fc-first', 'First claim');
  } else {
    Object.assign(out, { mode: 'share', ratePpm: percentToPpm($('fc-rate').value), maxClaims: whole('fc-max', 'Most claims', 0) });
  }
  if (radio('fc-who') === 'holders') {
    const holdId = $('fc-hold-token').value.trim();
    if (!fc.hold || fc.hold.token !== holdId) fc.hold = await fcFacts('fc-hold-token', 'The token they must hold');
    out.eligibleToken = fc.hold.token;
    try {
      out.minHolding = parseAmount($('fc-hold-min').value, fc.hold.decimals);
    } catch (e) {
      throw new Error(`At least this many: ${e.message}.`);
    }
  }
  return checkFirstCome(out);
}

function fcRange() {
  $('fc-range').textContent = '';
  if (!fc.token || radio('fc-mode') !== 'shrinking') return;
  try {
    const total = parseAmount($('fc-total').value, fc.token.decimals);
    const n = Number($('fc-count').value.trim().replace(/[,_ ]/g, ''));
    if (!Number.isSafeInteger(n) || n < 2) return;
    const r = shrinkingFirstRange(total, n);
    const f = (v) => formatAmount(v, fc.token.decimals);
    $('fc-range').textContent = r
      ? `With ${n.toLocaleString('en-US')} claims, the first claim can be from ${f(r.min)} (everyone the same) to ${f(r.max)} (the last gets almost nothing).`
      : 'That total is too small for that many claims.';
  } catch { /* not filled in yet */ }
}

function fcPreview() {
  clearTimeout(fc.timer);
  fc.timer = setTimeout(async () => {
    fc.ready = false;
    $('fc-start').disabled = true;
    fcRange();
    let s;
    try {
      s = await fcSettings();
    } catch (error) {
      $('fc-preview').hidden = true;
      if (fc.token) fcSay(String(error?.message ?? error), 'warn');
      return;
    }
    fcSay('');
    draw(s);
    fc.ready = !state.busy;
    $('fc-start').disabled = !fc.ready;
  }, 250);
}

// 1234567.5 -> 1,234,567.5 (the whole part grouped; every digit kept).
const group = (text) => text.replace(/^\d+/, (w) => w.replace(/\B(?=(\d{3})+(?!\d))/g, ','));

const SVG = 'http://www.w3.org/2000/svg';
function svg(tag, attrs = {}, text = '') {
  const n = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  if (text) n.textContent = text;
  return n;
}

// The curve: amount per claim (up) by claim number (across), with a dot to hover on each sample.
function draw(s) {
  const t = fc.token;
  const f = (v) => group(formatAmount(v, t.decimals));
  const r = firstComeSchedule(s, { points: 80 });
  const W = 640;
  const H = 240;
  const L = 70;
  const R = 16;
  const T = 14;
  const B = 34;
  const maxY = Number(r.first) || 1;
  const maxX = Math.max(1, r.claims - 1);
  const x = (claim) => L + ((claim - 1) / maxX) * (W - L - R);
  const y = (amount) => T + (1 - Number(amount) / maxY) * (H - T - B);
  const chart = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Amount per claim, from ${f(r.first)} for the first claim to ${f(r.last)} for claim ${r.claims.toLocaleString('en-US')}` });
  for (const frac of [0, 0.5, 1]) {
    const gy = y(maxY * frac);
    chart.append(svg('line', { x1: L, x2: W - R, y1: gy, y2: gy, class: 'grid' }));
    chart.append(svg('text', { x: L - 6, y: gy + 4, 'text-anchor': 'end', class: 'tick' }, frac === 0 ? '0' : f(BigInt(Math.round(maxY * frac)))));
  }
  const line = r.points.map((p) => `${x(p.claim).toFixed(1)},${y(p.amount).toFixed(1)}`).join(' ');
  if (r.points.length) {
    chart.append(svg('polygon', { points: `${x(1)},${y(0)} ${line} ${x(r.points.at(-1).claim)},${y(0)}`, class: 'area' }));
    chart.append(svg('polyline', { points: line, class: 'line' }));
  }
  for (const p of r.points) {
    const dot = svg('circle', { cx: x(p.claim), cy: y(p.amount), r: 5, class: 'dot', tabindex: 0 });
    dot.append(svg('title', {}, `Claim ${p.claim.toLocaleString('en-US')} gets ${f(p.amount)} ${t.symbol}`));
    chart.append(dot);
  }
  chart.append(svg('text', { x: L, y: H - 10, class: 'tick' }, 'claim 1'));
  chart.append(svg('text', { x: W - R, y: H - 10, 'text-anchor': 'end', class: 'tick' }, `claim ${r.claims.toLocaleString('en-US')}`));
  $('fc-chart').replaceChildren(chart);
  $('fc-caption').textContent = `Each dot is one claim (hover for its amount). Amount in ${t.symbol} per claim.`;
  // Example claims, exactly: 1st, 2nd, 3rd, 10th, 100th, 1,000th, the middle one and the last.
  const nth = (k) => (k === 1 ? '1st' : k === 2 ? '2nd' : k === 3 ? '3rd' : `${k.toLocaleString('en-US')}th`);
  $('fc-rows').replaceChildren(...r.examples.map((p) => el('tr', {},
    el('td', { text: p.claim === r.claims ? `${nth(p.claim)} (last)` : nth(p.claim) }),
    el('td', { text: `${f(p.amount)} ${t.symbol}` }),
    el('td', { text: `${f(p.given)} ${t.symbol}` }))));
  const facts = [
    `${r.claims.toLocaleString('en-US')}${s.mode === 1 || s.maxClaims ? '' : ' or more'} claims in all; the first gets ${f(r.first)} ${t.symbol}, the last ${f(r.last)}.`,
    r.half ? `Half of the ${f(s.total)} ${t.symbol} is gone after ${r.half.toLocaleString('en-US')} claims${r.ninety ? `, 90% after ${r.ninety.toLocaleString('en-US')}` : ''}.` : '',
    r.left > 0n ? `${f(r.left)} ${t.symbol} would be left after the last claim shown: it can only be burned, never sent back to you.` : 'Every token is given out, exactly.',
    s.eligibleToken ? `Only wallets holding at least ${formatAmount(s.minHolding, fc.hold.decimals)} ${fc.hold.symbol} can claim.` : 'Any wallet can claim, once.',
    radio('fc-expiry') === 'never' ? '⚠ No end date: if not every claim is taken, the rest stays locked in the claims contract for good. An end date lets anyone burn it afterwards.' : '',
  ].filter(Boolean);
  $('fc-facts').replaceChildren(...facts.map((x) => el('li', { text: x })));
  $('fc-preview').hidden = false;
}

for (const id of ['fc-total', 'fc-first', 'fc-count', 'fc-rate', 'fc-max', 'fc-hold-token', 'fc-hold-min', 'fc-date']) $(id).addEventListener('input', fcPreview);
for (const name of ['fc-mode', 'fc-who', 'fc-expiry']) {
  for (const r of document.querySelectorAll(`input[name="${name}"]`)) r.addEventListener('change', () => { fcToggle(); fcPreview(); });
}
$('fc-token').addEventListener('input', () => { fc.token = null; $('fc-token-facts').textContent = ''; fcPreview(); });

$('fc-start').addEventListener('click', async () => {
  if (state.busy || !fc.ready) return;
  setBusy(true);
  try {
    const n = await node();
    if (!n.firstCome) throw new Error('This claims contract is an older build without first-come airdrops.');
    const s = await fcSettings();
    const creator = await connectedAddress();
    // The claims contract is checked again with this airdrop's tokens (allowances it gave before it was sealed).
    // (Only the token it will hold: the holders' token never sits in the claims contract.)
    await checkClaimsContract(n.url, n.claimsId, n.provider, { network: n.network, tokens: [fc.token.token] });
    const now = await headTime();
    let expires = 0;
    if (radio('fc-expiry') === 'date') {
      const ms = new Date($('fc-date').value).getTime();
      if (!Number.isFinite(ms)) throw new Error('Pick the end date.');
      expires = checkExpiry(ms, now, 1);
    }
    const info = await readInfo(n.provider, n.claimsId);
    // the claims contract pulls the total itself (audit AB-012): tokens with allowances get an approve first
    const approve = await tokenHasApprove(n.provider, fc.token.token);
    const plan = await planFirstComeTransaction({
      contract: n.claimsId, token: fc.token.token, creator, nextId: info.nextId, title: $('fc-title').value.trim(), expires, approve,
      mode: s.mode === 1 ? 'shrinking' : 'share', total: s.total, firstAmount: s.firstAmount, maxClaims: s.maxClaims, ratePpm: s.ratePpm,
      eligibleToken: s.eligibleToken, minHolding: s.minHolding,
    });
    // The token (and the holders' token) must still run the code that passed the checks.
    await assertSameCode({ url: n.url, token: fc.token.token, codeSha256: fc.token.codeSha256 });
    if (s.eligibleToken) await assertSameCode({ url: n.url, token: fc.hold.token, codeSha256: fc.hold.codeSha256 });
    fcSay(`Kondor opens: check it lets ${n.claimsId} take ${formatAmount(s.total, fc.token.decimals)} ${fc.token.symbol}, then create (which takes them) and open. You can never take them back.`);
    await sendOperations({ provider: n.provider, signer: kondorSigner(creator, n.claimsId), network: n.network, operations: plan.transactions[0], rcLimit: RC_FIRST_COME_CREATE });
    const link = new URL(location.href);
    link.search = '';
    link.searchParams.set('id', String(plan.id));
    if (n.network !== 'mainnet') link.searchParams.set('contract', n.claimsId);
    fcSay(`Started: airdrop #${plan.id} is open. Share this link: ${link.href}`, 'ok');
    await showOpen().catch(() => {});
  } catch (error) {
    fcSay(String(error?.message ?? error), 'bad');
  } finally {
    setBusy(false);
  }
});
// An end date 30 days away by default (people can still pick none).
{
  const d = new Date(Date.now() + 30 * 86400000);
  $('fc-date').value = new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
fcToggle();

// Links: ?address=1...&id=N&network=local&contract=1...&node=http... fill the form. Reading starts by
// itself only on mainnet or the local chain, never for a node named in the link (it could be anyone's).
const params = new URLSearchParams(location.search);
if (params.get('network') === 'local') $('network').value = 'local';
const linkedNode = params.get('node');
if (linkedNode) {
  try {
    $('custom-url').value = parseNodeUrl(linkedNode);
    $('network').value = 'custom';
  } catch { /* not a node address: ignored */ }
}
const linkedContract = params.get('contract');
if (linkedContract && ADDRESS.test(linkedContract)) $('contract').value = linkedContract;
const linkedAddress = params.get('address');
if (linkedAddress && ADDRESS.test(linkedAddress)) $('address').value = linkedAddress;
const linkedId = params.get('id');
state.linkedId = linkedId && /^[1-9]\d{0,18}$/.test(linkedId) ? linkedId : null;
showRows();
if (CLAIMS_CONTRACTS.mainnet) { // once the contract is up, the top line says so by itself
  $('where').className = 'where good';
  $('where').textContent = '✅ Works on Koinos mainnet. Looking needs no wallet; you approve a claim in your own.';
}
networkLine($('network'), $('where'));
if ($('network').value !== 'custom') {
  (async () => {
    if (state.linkedId) await showCampaign(state.linkedId);
    if ($('address').value) await find();
  })();
}

// ---- set up the shared claims contract (once per network; Carl does it on mainnet) ----

const setup = { accounts: [], bytecode: null, busy: false };
const setupSay = (text, kind = '') => { $('setup-status').className = `result ${kind}`.trim(); $('setup-status').textContent = text; };
const SETUP_STEPS = {
  check: 'Checking the network, the code and the NEW account…',
  estimate: 'Kondor opens for a free test run: the node tries a signed test copy and does not put it in a block. Accept it to measure the Mana…',
  sign: 'Kondor opens again: approve the upload from the NEW account…',
  send: 'Sending…',
  wait: 'Sent. Waiting for a block…',
  confirm: 'Checking the contract on chain…',
};
// Errors in plain words; a send the node did not confirm is never shown as "try again" (that would upload twice).
function setupError(e, step) {
  if (isNetworkError(e) && !['wait', 'confirm'].includes(step)) return OFFLINE;
  if (e?.revertedInBlock || e?.unconfirmed) return describeError(e, step); // both already say what to do next
  if (step === 'wait' && !/refused|reverted/i.test(String(e?.message))) {
    return 'It was sent, but the node did not confirm it in time. Wait a minute and look the NEW account up in the wallet scanner: if it shows a contract, it worked. Do not upload again.';
  }
  return describeError(e, step === 'confirm' ? 'done' : step);
}

// The upgrade wallet's box (announce, upload, hand over, seal) for the shared claims contract of the network picked.
function upgradeProvider() {
  const choice = $('network').value;
  const urls = choice === 'custom' ? [parseNodeUrl($('custom-url').value)] : [...(NETWORKS[choice]?.rpc ?? [])];
  return new TimeoutProvider(urls);
}
function upgradeContract() {
  if ($('network').value === 'mainnet') return CLAIMS_CONTRACTS.mainnet;
  const c = $('contract').value.trim();
  return ADDRESS.test(c) ? c : '';
}
const upgrades = mountUpgradePanel($('upgrade-panel'), {
  abi: CLAIMS_ABI, codes: UPGRADE_CODES, codeUrl: '../lib/airdrop-claims/airdrop-claims.wasm', contract: upgradeContract,
  provider: upgradeProvider, network: () => ($('network').value === 'mainnet' ? 'mainnet' : 'test'),
  accounts: () => setup.accounts, signerFor: (a) => kondorSigner(a, upgradeContract()),
});
$('setup-box').addEventListener('toggle', () => { if ($('setup-box').open) upgrades.refresh(); });
for (const id of ['network', 'contract', 'custom-url']) $(id).addEventListener('change', () => upgrades.refresh());

async function setupNode() {
  const choice = $('network').value;
  const urls = choice === 'custom' ? [parseNodeUrl($('custom-url').value)] : [...(NETWORKS[choice]?.rpc ?? [])];
  if (!urls.length) throw new Error('Pick a network.');
  const provider = new TimeoutProvider(urls);
  const chainId = await provider.getChainId();
  const network = isMainnetChainId(chainId) ? 'mainnet' : 'test';
  if (choice === 'mainnet' && network !== 'mainnet') throw new Error('This node is not Koinos mainnet.');
  if (choice === 'local' && network !== 'test') throw new Error('This node is on Koinos mainnet, not a test chain.');
  // AB-016: another node (typed, or named in a link) is for test chains only. One that says it is mainnet could
  // vouch for a harmful token while Kondor signs a real claim: for mainnet the page uses only its own nodes.
  if (choice === 'custom' && network === 'mainnet') throw new Error('"Another node" is for test chains only, and this one says it is Koinos mainnet. To use mainnet, pick Koinos mainnet: the page then uses the official nodes. Nothing was sent.');
  return { provider, url: urls[0], network };
}

async function loadClaimsCode() {
  if (setup.bytecode) return setup.bytecode;
  const res = await fetch('../lib/airdrop-claims/airdrop-claims.wasm');
  if (!res.ok) throw new Error(`The claims contract code could not be loaded (HTTP ${res.status}).`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  if (Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('') !== CLAIMS_SHA256) throw new Error('The claims contract code does not match its published fingerprint. Reload the page.');
  setup.bytecode = bytes;
  return bytes;
}

// The KOIN the upload needs, from the chain's live Mana prices: send the new account this much, no more.
async function showSetupCost() {
  try {
    const [bytes, n] = await Promise.all([loadClaimsCode(), setupNode()]);
    const need = await claimsUploadKoin(n.url, bytes);
    $('setup-cost').textContent = `⚡ Mana: the upload needs about ${formatAmount(need, 8)} KOIN on the NEW account (from ${n.network === 'mainnet' ? 'Koinos mainnet' : 'this test chain'}'s prices right now). `
      + 'Send it exactly that. If Kondor says there is not enough Mana, add 1 KOIN and press again: a refused try costs nothing.';
  } catch (e) {
    $('setup-cost').textContent = `⚡ Mana: could not read the price right now (${e.message}). Close and open this section to try again.`;
  }
}
$('setup-box').addEventListener('toggle', () => { if ($('setup-box').open) showSetupCost(); });
$('network').addEventListener('change', () => { if ($('setup-box').open) showSetupCost(); });

$('setup-connect').addEventListener('click', async () => {
  try {
    if (!walletReady()) throw new Error('Kondor was not found. Install the Kondor extension, reload this page, and try again.');
    const accounts = await kondorAccounts();
    setup.accounts = (Array.isArray(accounts) ? accounts : []).map((x) => x?.address).filter((x) => ADDRESS.test(String(x)));
    $('setup-account').replaceChildren(el('option', { value: '', text: 'Pick the NEW account' }), ...setup.accounts.map((a) => el('option', { value: a, text: a })));
    upgrades.refresh();
    setupSay(setup.accounts.length ? 'Pick the NEW account.' : 'Kondor did not share an account.');
  } catch (e) {
    setupSay(setupError(e, 'connect'), 'bad');
  }
});

$('setup').addEventListener('click', async () => {
  if (setup.busy) return;
  setup.busy = true;
  $('setup').disabled = true;
  let step = 'check';
  try {
    const account = $('setup-account').value;
    if (!account || !setup.accounts.includes(account)) throw new Error('Press Connect Kondor, share the NEW account, and pick it.');
    if (!$('setup-confirm').checked) throw new Error('Tick "I understand this account can never be used for anything else" first.');
    const [bytecode, n] = await Promise.all([loadClaimsCode(), setupNode()]);
    const r = await deployClaims({
      provider: n.provider, nodeUrl: n.url, signer: kondorSigner(account, account), bytecode, network: n.network, upgrader: $('setup-upgrader').value.trim(),
      onStep: (s) => { step = s; setupSay(SETUP_STEPS[s] ?? 'Working…'); },
    });
    if (n.network !== 'mainnet') $('contract').value = r.contract;
    reset();
    upgrades.refresh();
    setupSay(`Done: the claims contract is at ${r.contract} (block ${r.blockNumber}).${n.network === 'mainnet' ? ' Send this address to Koinos Tools so the site can use it.' : ' Its address is filled in above.'}`, 'ok');
  } catch (e) {
    setupSay(setupError(e, step), 'bad');
  } finally {
    setup.busy = false;
    $('setup').disabled = false;
  }
});
