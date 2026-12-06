// The airdrop claims page: finds every airdrop waiting for an address in the shared claims contract,
// shows when each ends, and claims with the person's own Kondor wallet. This file never sees a private
// key. Everything from the chain or the person is shown with textContent, never as HTML.

import { TimeoutProvider } from '../lib/tools/koilib-fixes/src/index.js';
import { MAINNET_CHAIN_ID, NETWORKS, parseNodeUrl } from '../lib/tools/allowances/src/allowances.js';
import { auditToken, loadSiteFiles } from '../lib/tools/airdrop/src/audit.js';
import { formatAmount } from '../lib/tools/airdrop/src/plan.js';
import { CLAIMS_ABI } from '../lib/tools/airdrop-claims/src/abi.js';
import {
  CLAIMS_CONTRACTS, burnExpiredOperation, cancelOperation, checkClaimsContract, claimOperation, describeClaim, describeExpiry, readCampaign, readClaims,
} from '../lib/tools/airdrop-claims/src/claims.js';
import { RC_PER_CLAIM, claimRcLimit, sendOperations } from '../lib/tools/airdrop-claims/src/setup.js';
import { utils } from 'koilib';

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
  for (const id of ['find', 'connect', 'network', 'claim-all', 'burn', 'cancel', 'more']) $(id).disabled = on;
  for (const b of document.querySelectorAll('button.claim')) b.disabled = on;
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
  const network = chainId === MAINNET_CHAIN_ID ? 'mainnet' : 'test';
  if (choice === 'mainnet' && network !== 'mainnet') throw new Error('This node is not Koinos mainnet.');
  if (choice === 'local' && network !== 'test') throw new Error('This node is on Koinos mainnet, not a test chain.');
  let claimsId;
  if (network === 'mainnet') {
    if (!CLAIMS_CONTRACTS.mainnet) throw new Error('Claim airdrops are not live on Koinos mainnet yet: the shared claims contract has not been uploaded. Nothing is waiting there.');
    claimsId = CLAIMS_CONTRACTS.mainnet;
  } else {
    claimsId = $('contract').value.trim();
    if (!ADDRESS.test(claimsId)) throw new Error('Type the claims contract address for this test chain.');
  }
  await checkClaimsContract(urls[0], claimsId, provider, { network });
  return { provider, url: urls[0], network, chainId, claimsId };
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
  if (!window.kondor) {
    say('Kondor was not found. Install the Kondor extension (link above), reload this page, and try again.', 'bad');
    return;
  }
  setBusy(true);
  say('Waiting for Kondor… pick an account in the Kondor window.');
  try {
    const accounts = await window.kondor.getAccounts();
    const a = (Array.isArray(accounts) ? accounts : []).map((x) => x?.address).find((x) => ADDRESS.test(String(x)));
    if (!a) throw new Error('Kondor did not share an account.');
    $('address').value = a;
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
    const r = await readClaims(n.provider, n.claimsId, address);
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
  const inner = window.kondor.getSigner(address);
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
  if (!window.kondor) throw new Error('Kondor was not found. Install the Kondor extension (link above), reload this page, and try again.');
  const accounts = await window.kondor.getAccounts();
  const a = (Array.isArray(accounts) ? accounts : []).map((x) => x?.address).find((x) => ADDRESS.test(String(x)));
  if (!a) throw new Error('Kondor did not share an account.');
  return a;
}

async function claim(list) {
  if (state.busy || list.length === 0) return;
  setBusy(true);
  try {
    const n = await node();
    const payer = await connectedAddress();
    // Every token is checked again right before: a claim runs the token's code.
    for (const c of list) {
      state.tokens.delete(c.campaign.token);
      if (!(await tokenFacts(c.campaign.token)).pass) throw new Error(`The token of airdrop #${c.campaign.id} no longer passes our checks. Nothing was claimed.`);
    }
    // Read the claims again just before signing: one that someone else already delivered (or that ended)
    // would make the whole transaction fail, and the Mana would be spent for nothing.
    const now = await headTime();
    const current = new Map((await readClaims(n.provider, n.claimsId, state.address, { max: 100000 })).claims.map((x) => [String(x.campaign.id), x]));
    const still = list.filter((c) => { const x = current.get(String(c.campaign.id)); return x && describeClaim(x, now).state === 'ready'; });
    if (still.length === 0) {
      state.claims = state.claims.map((x) => current.get(String(x.campaign.id)) ?? x);
      await render();
      throw new Error('Nothing is left to claim here: it was already claimed, or the airdrop ended. Nothing was sent.');
    }
    list = still;
    const operations = [];
    for (const c of list) operations.push(await claimOperation(n.claimsId, c.campaign.id, state.address));
    say(`Kondor opens: check it says claim${list.length > 1 ? ` (${list.length} claims)` : ''}, then accept.${payer !== state.address ? ' You pay the Mana; the tokens go to the address you looked up.' : ''}`);
    await sendOperations({ provider: n.provider, signer: kondorSigner(payer, n.claimsId), network: n.network, operations, rcLimit: claimRcLimit(list.length) });
    const fresh = (await readClaims(n.provider, n.claimsId, state.address, { max: 100000 })).claims;
    const byId = new Map(fresh.map((x) => [String(x.campaign.id), x]));
    state.claims = state.claims.map((x) => byId.get(String(x.campaign.id)) ?? x);
    await render();
    say(`Claimed ${list.length} airdrop${list.length === 1 ? '' : 's'}. The tokens are in ${state.address}.`, 'ok');
  } catch (error) {
    say(String(error?.message ?? error), 'bad');
  } finally {
    setBusy(false);
  }
}

$('claim-all').addEventListener('click', async () => {
  const now = await headTime().catch(() => Date.now());
  const ready = state.claims.filter((c) => describeClaim(c, now).state === 'ready' && state.tokens.get(c.campaign.token)?.pass);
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
    $('campaign-box').hidden = false;
    $('campaign-title').textContent = `Airdrop #${c.id}${c.title && t.pass ? `: "${c.title}" (name chosen by the sender)` : ''}`;
    const left = c.total - c.claimed - c.burned;
    const facts = [
      `Token: ${t.symbol} (${c.token}) — ${t.pass ? 'passed our checks' : 'did NOT pass our checks'}${t.pass && t.upgrade ? `. ${t.upgrade} So whoever can replace the token's code could still move these tokens.` : ''}`,
      `Status: ${c.status === 'open' ? 'open for claims' : c.status === 'draft' ? 'being set up (not open yet)' : 'cancelled (the tokens went back to the sender)'}`,
      `${c.recipients} addresses, ${c.claims} claimed so far`,
      `Total ${formatAmount(c.total, t.decimals)} ${t.symbol}; claimed ${formatAmount(c.claimed, t.decimals)}; burned ${formatAmount(c.burned, t.decimals)}; waiting ${formatAmount(left, t.decimals)}`,
      e.text,
      `Sender: ${c.creator}`,
    ];
    $('campaign-facts').replaceChildren(...facts.map((f) => el('li', { text: f })));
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
    // Checked again right before: cancel runs the token's code, and the draft may have changed.
    const fresh = await readCampaign(n.provider, n.claimsId, c.id);
    if (fresh.status !== 'draft') throw new Error('This airdrop is no longer being set up, so it can not be cancelled. Nothing was sent.');
    state.tokens.delete(fresh.token);
    if (!(await tokenFacts(fresh.token)).pass) throw new Error('This airdrop\'s token no longer passes our checks, so the page will not run its code. Nothing was sent.');
    say('Kondor opens: check it says cancel, then accept. Every token of this airdrop goes back to your wallet.');
    await sendOperations({ provider: n.provider, signer: kondorSigner(payer, n.claimsId), network: n.network, operations: [await cancelOperation(n.claimsId, c.id)], rcLimit: RC_PER_CLAIM * 2n + 500_000n });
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
    await sendOperations({ provider: n.provider, signer: kondorSigner(payer, n.claimsId), network: n.network, operations: [await burnExpiredOperation(n.claimsId, c.id)], rcLimit: RC_PER_CLAIM * 2n + 500_000n });
    say('Burned: the unclaimed tokens are destroyed for good.', 'ok');
  } catch (error) {
    say(String(error?.message ?? error), 'bad');
  } finally {
    setBusy(false);
    await showCampaign(c.id);
  }
});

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
if ($('network').value !== 'custom') {
  (async () => {
    if (state.linkedId) await showCampaign(state.linkedId);
    if ($('address').value) await find();
  })();
}
