// Pocket Signer's page. The key is held only by the KeySession (tools/pocket-signer/src/pocket.js), in this
// tab's memory. This file never stores, logs or sends it. Every text that comes from the chain or the person
// is set with textContent, never as HTML.

import { KOIN_MAINNET, isMainnetChainId, IDLE_MS, ADDRESS, SaidHere, UNCONFIRMED, idleTimer, newKey, openKey, prepareSend, toRaw } from './lib/tools/pocket-signer/src/pocket.js';
import { TimeoutProvider, explainError } from './lib/tools/koilib-fixes/src/index.js';
import { checkIntegrity, checkTransaction, explainTransaction, loadAbiRegistry, makeContext, verdictOf } from './lib/tools/tx-explainer/src/explain.js';
import { checkFiles, formatAmount, loadSiteFiles, readBalance, readChainId, readTokenInfo } from './lib/tools/wallet-scanner/src/scanner.js';
import { readSystemAddress } from './lib/tools/upgrade-transparency/src/upgrades.js';
import { proofLink } from './lib/tools/wallet-proof/src/proof.js';
import { fingerprintPossible, forgetSavedKey, lockedBackupText, openLockedBackup, openWithFingerprint, passwordProblem, readLockedBackup, saveWithFingerprint, savedKey } from './lib/tools/pocket-signer/src/lock.js';
import { checkedTokens, plainActions } from './lib/tools/pocket-signer/src/plain-action.js';
import { BUILT_IN_LIST, MENU_TOKENS, VHP_MAINNET, readTokenTwice, receiverWarnings, recentOwnHistory, sendProblem, tokenWarnings } from './lib/tools/pocket-signer/src/send-check.js';
import { decodeTokenEvent, readHistoryPage } from './lib/tools/wallet-history/src/history.js';
import { APP_ORIGINS, POCKET_ORIGIN, PROTOCOL, appAllowed, checkRequestedTransaction, isLocalOrigin, readMessage, siteName } from './lib/tools/pocket-signer/src/link.js';
import { forgetShare, rememberShare, sharedBefore } from './lib/tools/pocket-signer/src/share-memory.js';

export const NODES = ['https://api.koinos.io', 'https://api.koinosblocks.com'];
const ENABLE_MS = 800; // Sign waits a moment after the box fills: no accidental double tap
const HIDDEN_MS = 60_000; // a tab left in the background this long disconnects when it comes back
const LEVEL_WORDS = { danger: 'Do not sign', warning: 'Check this', info: 'Good to know', ok: 'Fine' };

const $ = (id) => document.getElementById(id);

// The page starts hidden (index.html) and shows only once these pass, so it fails closed.
// Never inside another site's frame: a frame could cover the page and trick taps.
if (window.top !== window.self) {
  $('framed').hidden = false;
  throw new Error('Pocket Signer refuses to run in a frame.');
}
// Only at its one real address (or on this computer, for the tests). Cloudflare keeps every upload live at its own
// <hash>.pocket-signer.pages.dev address too: an old copy there must never take a key.
if (location.origin !== POCKET_ORIGIN && !['127.0.0.1', 'localhost'].includes(location.hostname)) {
  $('framed').textContent = `This is not Pocket Signer's real address. Close this tab and open ${POCKET_ORIGIN}/ instead.`;
  $('framed').hidden = false;
  throw new Error('Pocket Signer runs only at its own address.');
}
// Opened by another page's window.open: only the sites in APP_ORIGINS (src/link.js) may do that. The page stays
// hidden until that page answers from a Koinos Tools address (see "Link" at the end); any other opener could
// later swap this tab for a look-alike key box, so it gets only the refusal.
const opener = window.opener;
const LINKED = Boolean(opener);
if (!LINKED) $('page').hidden = false;

let session = null;
let idle = null;
let pending = null; // the prepared send, or a page's request, shown in the check box
let inFlight = false; // a signature (and send) is under way: no page request is taken meanwhile
// Sends that went out from here and were not confirmed (yet): sender's address -> { id, mainnet }, the newest one each.
// Only in this tab's memory, and never the key. Disconnecting, or a send from another key, must not hide one, or the
// person comes back, sees nothing, and pays twice.
const unsettled = new Map();
let building = false; // a send is being built here (Review): no page request is taken meanwhile
let lastActivity = Date.now();
let hiddenAt = null;

// One node answers everything for one action: chain id, reads, the transaction and its sending.
const providerFor = (url) => new TimeoutProvider([url]);

function say(id, text, kind = '') {
  const el = $(id);
  el.className = `status ${kind}`;
  el.textContent = text;
}

// Words for an error. Only our own words are shown as they are; a node's text is never shown on its own on
// this page (a hostile node could write "re-enter your key at ..."): it is labelled and cut short.
function plain(error) {
  const m = String(error?.message ?? error ?? '');
  if (/Failed to fetch|NetworkError|timed out|ECONN/i.test(m)) return 'Could not reach a Koinos node. Check your internet, then try again in a minute.';
  if (error instanceof SaidHere) return m.slice(0, 300);
  const known = explainError(error);
  if (known && known.kind !== 'reverted') return known.message.slice(0, 300);
  const nodeSaid = m.replace(/[^\x20-\x7e]/g, ' ').slice(0, 80);
  return `Something went wrong. Check your balance before you try again. (The node said: ${nodeSaid})`;
}

// A test chain is only accepted when the page itself runs on this computer (the tests). On the real site,
// a node that claims another network is refused: it could fake a "sent" there.
const TEST_ALLOWED = ['127.0.0.1', 'localhost'].includes(location.hostname);
const TEST_KOIN = TEST_ALLOWED ? new URLSearchParams(location.search).get('koin') : null;
const TEST_VHP = TEST_ALLOWED ? new URLSearchParams(location.search).get('vhp') : null;
const EXPLORER_TX = (id) => `https://koinosscan.com/tx/${encodeURIComponent(id)}`;

// The first node that answers, read afresh for every action (never cached). On mainnet KOIN is always the
// fixed mainnet address; only a test chain is asked where its KOIN is.
// The first node that answers, and its network: mainnet only on the real site.
async function readNetwork() {
  let lastError;
  for (const url of NODES) {
    try {
      const chainId = await readChainId(url);
      if (!chainId) throw new SaidHere('The node did not say which network it is on.');
      if (!isMainnetChainId(chainId) && !TEST_ALLOWED) throw new SaidHere('This node is not on Koinos mainnet. Try again in a minute.');
      return { url, chainId };
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError;
}

async function readChain() {
  let lastError;
  for (const url of NODES) {
    try {
      const chainId = await readChainId(url);
      if (!chainId) throw new SaidHere('The node did not say which network it is on.');
      if (!isMainnetChainId(chainId) && !TEST_ALLOWED) throw new SaidHere('This node is not on Koinos mainnet. Try again in a minute.');
      // A local test chain may have no name service: the tests say where its KOIN is in the link (?koin=).
      const koin = isMainnetChainId(chainId) ? KOIN_MAINNET : (TEST_KOIN || await readSystemAddress(url, 'koin'));
      if (!ADDRESS.test(koin ?? '')) throw new SaidHere('This test chain cannot say where its KOIN is.');
      return { url, chainId, koin };
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError;
}

// The verified token list: this site's own copy, checked the same way the wallet scanner checks it. A list that
// did not load is asked for again next time, never remembered as empty.
let tokenList = null;
async function loadTokenList() {
  if (!tokenList) {
    const list = await fetch(new URL('./data/token-list/mainnet.json', location.href)).then((r) => r.json()).catch(() => null);
    tokenList = checkFiles({ tokenList: list }).files.tokenList ?? null;
  }
  return tokenList;
}

// Which token the form names: KOIN or VHP from the menu (their real addresses on this network), or a pasted one.
async function pickedToken(c) {
  const choice = $('token').value;
  // On mainnet KOIN and VHP must say their own symbol; a test chain's own ones may be called tKOIN and so on.
  const sure = (t) => (isMainnetChainId(c.chainId) ? t : { decimals: t.decimals });
  if (choice === 'koin') return { address: c.koin, expect: sure(MENU_TOKENS.koin), menu: true };
  if (choice === 'vhp') {
    const vhp = isMainnetChainId(c.chainId) ? VHP_MAINNET : (TEST_VHP || await readSystemAddress(c.url, 'vhp'));
    if (!ADDRESS.test(vhp ?? '')) throw new SaidHere('This test chain cannot say where its VHP is.');
    return { address: vhp, expect: sure(MENU_TOKENS.vhp), menu: true };
  }
  const address = $('token-address').value.trim();
  if (!ADDRESS.test(address)) throw new SaidHere('Paste the token\'s address (starts with 1).');
  return { address, expect: {}, menu: false };
}

// The token's symbol, decimals and this wallet's balance, read from BOTH public nodes (src/send-check.js): they
// must both answer, be on this network and agree, or nothing goes on. On mainnet, a verified token's decimals
// must also match the token list. Read afresh for every Review, never cached.
async function readToken(c, picked, owner) {
  const list = isMainnetChainId(c.chainId) ? await loadTokenList() : null;
  const listed = list?.tokens?.find((t) => t.address === picked.address && (t.tier ?? 'verified') === 'verified');
  const expect = { ...picked.expect };
  if (listed && Number.isInteger(listed.decimals)) expect.decimals ??= listed.decimals;
  const info = await readTokenTwice({
    nodes: NODES,
    chainId: c.chainId,
    token: picked.address,
    owner,
    readChainId,
    readInfo: readTokenInfo,
    readBalance,
    expect,
  });
  // On a test chain the mainnet list does not apply: KOIN and VHP look-alikes and hidden letters are still checked.
  const warnings = tokenWarnings(isMainnetChainId(c.chainId) ? list : BUILT_IN_LIST, { address: picked.address, symbol: info.symbol, menu: picked.menu });
  // Coins sent to the KOIN or VHP contract are stuck forever: both are refused as a destination.
  const vhp = isMainnetChainId(c.chainId) ? VHP_MAINNET : (TEST_VHP || await readSystemAddress(c.url, 'vhp').catch(() => null));
  return { ...info, address: picked.address, warnings, stuck: [c.koin, vhp].filter((a) => ADDRESS.test(a ?? '')) };
}

// The token box under the menu: symbol, decimals and balance, checked on both nodes, plus any look-alike warning.
let infoTurn = 0;
let buildTurn = 0; // each Review's number: only the newest one unlocks the form
async function showTokenInfo() {
  const s = session;
  const turn = ++infoTurn;
  $('token-warnings').replaceChildren();
  if (!s) {
    $('token-facts').textContent = '';
    return;
  }
  if ($('token').value === 'other' && !ADDRESS.test($('token-address').value.trim())) {
    $('token-facts').textContent = 'Paste the token\'s address to see its name and your balance.';
    return;
  }
  $('token-facts').textContent = 'Checking the token on two Koinos nodes…';
  try {
    const c = await readChain();
    const t = await readToken(c, await pickedToken(c), s.address);
    if (session !== s || turn !== infoTurn) return;
    $('token-facts').textContent = `${t.symbol} · ${t.decimals} decimals · Your balance: ${formatAmount(t.balance, t.decimals)} ${t.symbol} (two nodes agree)`;
    $('token-warnings').replaceChildren(...t.warnings.map((w) => li(w.text, w.level)));
  } catch (e) {
    if (session === s && turn === infoTurn) $('token-facts').textContent = plain(e);
  }
}

function show(connected) {
  $('open-card').hidden = connected;
  showSaved();
  for (const id of ['wallet-card', 'send-card', 'proof-card']) $(id).hidden = !connected;
  document.body.classList.toggle('key-open', connected); // a key is open: no first-screen pills
  if (!connected) $('check-card').hidden = true;
}

// Everything the send form and the check box held: cleared on Disconnect (and by the quiet-time disconnect).
function clearSendForm() {
  infoTurn += 1; // a token check still on its way is dropped
  buildTurn += 1; // and a Review still being built
  building = false; // which no longer holds a linked page's request back (review 2026-12-22)
  $('token').value = 'koin';
  $('token-address').value = '';
  $('token-address').hidden = true;
  for (const id of ['to', 'amount', 'memo']) $(id).value = '';
  $('token-facts').textContent = '';
  $('token-warnings').replaceChildren();
  say('send-status', '');
  say('check-status', '');
  $('send-done').hidden = true;
  $('explorer-link').href = '#';
  for (const id of ['check-summary', 'check-ops', 'check-warnings', 'check-headline']) $(id).replaceChildren();
  for (const id of ['check-who', 'check-note']) $(id).hidden = true;
  $('verdict').textContent = '';
  $('check-mana').textContent = '';
  $('risk-ok').checked = false;
}

function setBusy(busy) {
  for (const id of ['review', 'token', 'token-address', 'to', 'amount', 'memo', 'prove']) $(id).disabled = busy;
}

// `forget`: the person pressed Disconnect, so the linked site must ask for the address again next time. The
// quiet-time disconnect keeps the tab's "address shared" note (src/share-memory.js): the same key, opened again
// in this tab, is shared again without the Share step.
let needsBackup = false;
const BACKUP_FIRST = '⚠️ New key made. Save its backup file now (below): until then its address is not shared or copied, because coins sent to it would be lost if this tab closes. Then you can save it with your fingerprint.';
let disconnectArmed = 0;
function disconnect(why = '', { forget = false } = {}) {
  generation += 1;
  if (forget) forgetShare();
  hideBack();
  session?.disconnect();
  session = null;
  needsBackup = false;
  disconnectArmed = 0;
  $('backup-first').hidden = true;
  $('backup-first').textContent = BACKUP_FIRST;
  document.body.classList.remove('needs-backup');
  $('copy-address').disabled = false;
  if (pending?.kind === 'app') reply(pending.id, 'refused', { message: 'Pocket Signer was disconnected. Nothing was signed.' });
  pending = null;
  idle?.stop();
  idle = null;
  setBusy(false);
  $('check-card').hidden = true;
  $('key-input').value = '';
  $('key-file').value = '';
  $('address').textContent = '';
  $('balance').textContent = '';
  $('proof-link').textContent = '';
  $('copy-proof').hidden = true;
  clearSendForm();
  $('backup-ok').checked = false;
  $('save-backup').disabled = true;
  $('backup-password').value = '';
  $('backup-password2').value = '';
  delete $('save-fingerprint').dataset.replace;
  say('backup-status', '');
  say('fingerprint-status', '');
  closeUnlock();
  showSaved();
  show(false);
  say('open-status', unsettled.size ? `${why} ${inFlight ? 'A send was on its way' : 'A send from this tab was not confirmed'}: look at your wallet history before you send again.`.trim() : why);
  const wasShared = LINK.shared;
  if (LINK.shared) {
    LINK.shared = false;
    post({ type: 'disconnected' });
  }
  const siteOpen = Boolean(opener && !opener.closed);
  if (LINK.origin) $('link-state').textContent = !siteOpen ? 'tab was closed' : LINK.asks.length ? 'wants to connect' : 'is not connected';
  if (LINK.asks.length && siteOpen) say('link-status', 'Step 1 of 2: open your key below.');
  else if (LINK.origin && wasShared) say('link-status', siteOpen ? `Disconnected. ${LINK.name} was told; it no longer has your address from this tab.` : 'Disconnected.');
  showShare();
}

async function showBalance() {
  const s = session;
  try {
    const c = await readChain();
    const [bal, mana] = await Promise.all([readBalance(c.url, c.koin, s.address), providerFor(c.url).getAccountRc(s.address)]);
    if (session !== s) return;
    const net = isMainnetChainId(c.chainId) ? '' : ' (test chain)';
    $('balance').textContent = `${formatAmount(BigInt(bal ?? 0), 8)} KOIN · ${formatAmount(BigInt(mana ?? 0), 8)} Mana${net}`;
  } catch (e) {
    if (session === s) $('balance').textContent = `Balance did not load: ${plain(e)} It will try again when you send.`;
  }
}

// A key made here has no copy anywhere until its backup file is saved (security review 2026-12-22): until then its
// address is not shared or copied (coins sent to it would be lost with the tab), and Disconnect asks twice.
function showBackupNeed() {
  $('backup-first').hidden = !(session && needsBackup);
  // Until the backup is saved, only the backup is shown: no fingerprint save, Send or proof to get lost in.
  document.body.classList.toggle('needs-backup', Boolean(session && needsBackup));
  $('copy-address').disabled = Boolean(session && needsBackup);
  $('idle-note').textContent = session && needsBackup
    ? 'This new key has no backup yet. If this tab closes, stays quiet for 5 minutes, or is left in the background for more than a minute, the key is gone for good.'
    : 'Disconnect, closing this tab or 5 minutes with no taps wipe the key from this tab.';
  showShare();
}
function backedUp() {
  needsBackup = false;
  showBackupNeed();
  say('fingerprint-status', 'Backup saved. Now you can save this key with your fingerprint for one-touch opening.', 'good');
}

function connect(newSession, note = '', { fresh = false } = {}) {
  disconnect();
  session = newSession;
  needsBackup = fresh;
  lastActivity = Date.now();
  hiddenAt = null;
  $('address').textContent = session.address;
  $('balance').textContent = 'Reading your balance…';
  show(true);
  idle = idleTimer({ ms: IDLE_MS, onIdle: () => disconnect('Disconnected after 5 quiet minutes. Your key is no longer in this tab.') });
  if (note) say('send-status', note);
  if (unsettled.has(session.address)) showUnsettled();
  showBalance();
  showTokenInfo();
  // The same key, shared with this same site earlier in this tab: no Share step again.
  if (LINK.origin && sharedBefore(LINK.origin, session.address)) shareNow({ again: true });
  else if (LINK.asks.length) say('link-status', 'Step 2 of 2: share your address below.');
  showBackupNeed();
}

// Each Disconnect starts a new "generation": a key still being opened when the page was left is dropped.
let generation = 0;
async function tryOpen(text) {
  // A password-locked backup file: ask for its password first.
  if (readLockedBackup(text)) {
    lockedText = text;
    $('unlock-box').hidden = false;
    $('unlock-password').focus();
    say('open-status', '');
    $('key-input').value = '';
    $('key-file').value = '';
    return;
  }
  await opening(() => openKey(text));
}

async function opening(open) {
  const mine = generation;
  try {
    const opened = await open();
    if (generation !== mine) {
      opened.disconnect();
      return;
    }
    connect(opened);
  } catch (e) {
    say('open-status', plain(e), 'bad');
  } finally {
    $('key-input').value = '';
    $('key-file').value = '';
  }
}

// ---- Password-locked backup files (src/lock.js) ----
let lockedText = '';
function closeUnlock() {
  lockedText = '';
  $('unlock-password').value = '';
  $('unlock-box').hidden = true;
}
$('unlock-open').addEventListener('click', async () => {
  const text = lockedText;
  const password = $('unlock-password').value;
  $('unlock-password').value = '';
  if (!text) return;
  say('open-status', 'Opening…');
  $('unlock-open').disabled = true;
  try {
    await opening(async () => {
      const s = await openLockedBackup(text, password);
      closeUnlock();
      return s;
    });
  } finally {
    $('unlock-open').disabled = false;
  }
});
$('unlock-password').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('unlock-open').click();
});
$('unlock-cancel').addEventListener('click', () => {
  generation += 1; // an unlock still working is dropped when it finishes
  closeUnlock();
  say('open-status', '');
});

// ---- Fingerprint: the key saved on this phone, locked by a passkey (src/lock.js) ----
function showSaved() {
  const saved = savedKey();
  const possible = fingerprintPossible();
  $('saved-box').hidden = !saved;
  $('saved-address').textContent = saved?.address ?? '';
  $('save-fingerprint').disabled = !possible;
  $('fingerprint-box').hidden = !possible || !session; // no passkey support here: no offer that cannot work
  // Plain to find (Carl, 2026-12-09): a tip before the key is open, the offer in plain view after.
  $('fingerprint-tip').hidden = Boolean(saved) || !possible;
  const thisOne = Boolean(saved && session && saved.address === session.address);
  $('fingerprint-saved').hidden = !thisOne;
  $('save-fingerprint').hidden = thisOne;
}
showSaved();
$('open-fingerprint').addEventListener('click', async () => {
  say('open-status', 'Touch the fingerprint reader…');
  $('open-fingerprint').disabled = true;
  try {
    await opening(() => openWithFingerprint());
  } finally {
    $('open-fingerprint').disabled = false;
  }
});
$('forget-saved').addEventListener('click', () => {
  forgetSavedKey();
  showSaved();
  say('open-status', 'The saved key is forgotten on this phone. Open your key from its backup next time.');
});
$('save-fingerprint').addEventListener('click', async () => {
  const s = session;
  if (!s) return;
  const before = savedKey();
  // Replacing another wallet's saved key takes a second press, for this exact pair of wallets.
  const pair = before && before.address !== s.address ? `${before.address}>${s.address}` : '';
  if (pair && $('save-fingerprint').dataset.replace !== pair) {
    $('save-fingerprint').dataset.replace = pair;
    say('fingerprint-status', `This replaces the key saved before (${before.address}). Make sure you have its backup, then press again to replace it.`, 'bad');
    return;
  }
  delete $('save-fingerprint').dataset.replace;
  $('save-fingerprint').disabled = true;
  say('fingerprint-status', 'Follow your phone: it asks twice, once to make the passkey and once to check it opens your key…');
  try {
    await saveWithFingerprint(s);
    if (session === s) say('fingerprint-status', ''); // the "saved" note says it
  } catch (e) {
    if (session === s) say('fingerprint-status', plain(e), 'bad');
  } finally {
    showSaved(); // also when Disconnect came while the phone was asking
  }
});

// ---- Password-locked backup file ----
$('save-locked-backup').addEventListener('click', async () => {
  const s = session;
  if (!s) return;
  const p1 = $('backup-password').value;
  const p2 = $('backup-password2').value;
  const problem = passwordProblem(p1) || (p1 !== p2 ? 'The two passwords are not the same.' : '');
  if (problem) {
    say('backup-status', problem, 'bad');
    return;
  }
  $('save-locked-backup').disabled = true;
  say('backup-status', 'Locking…');
  try {
    const text = await lockedBackupText(s, p1);
    if (session !== s) return;
    download(text, `koinos-key-${s.address.slice(0, 8)}-locked.txt`);
    $('backup-password').value = '';
    $('backup-password2').value = '';
    say('backup-status', 'Saved. Check the file is in your Downloads, and keep the password somewhere safe: without it the file cannot be opened.', 'ok');
    backedUp();
  } catch (e) {
    if (session === s) say('backup-status', plain(e), 'bad');
  } finally {
    $('save-locked-backup').disabled = false;
  }
});

function download(text, name) {
  const blob = new Blob([text], { type: 'text/plain' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

$('open-key').addEventListener('click', () => tryOpen($('key-input').value));
$('key-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') tryOpen($('key-input').value);
});
$('key-file').addEventListener('change', async () => {
  const file = $('key-file').files?.[0];
  if (!file) return;
  if (file.size > 20_000) {
    say('open-status', 'That file is too big to be a key backup.', 'bad');
    $('key-file').value = '';
    return;
  }
  tryOpen(await file.text());
});
$('new-key').addEventListener('click', () => {
  connect(newKey(), '', { fresh: true });
  $('backup-box').open = true;
});
$('disconnect').addEventListener('click', () => {
  if (session && needsBackup && Date.now() - disconnectArmed > 10_000) {
    disconnectArmed = Date.now();
    $('backup-first').textContent = '⚠️ This new key has no backup. Disconnect wipes it for good. Save a backup first (below), or press Disconnect again within 10 seconds to wipe it.';
    const armed = disconnectArmed;
    setTimeout(() => {
      if (disconnectArmed === armed && session && needsBackup) $('backup-first').textContent = BACKUP_FIRST;
    }, 10_000);
    $('backup-box').open = true;
    return;
  }
  disconnectArmed = 0;
  disconnect('Disconnected. Your key is no longer in this tab.', { forget: true });
});
$('copy-address').addEventListener('click', () => navigator.clipboard?.writeText(session?.address ?? ''));
$('backup-ok').addEventListener('change', () => {
  $('save-backup').disabled = !$('backup-ok').checked;
});
$('save-backup').addEventListener('click', () => {
  if (!session || !$('backup-ok').checked) return;
  download(session.backupText(), `koinos-key-${session.address.slice(0, 8)}.txt`);
  $('backup-ok').checked = false;
  $('save-backup').disabled = true;
  say('backup-status', 'Saved. Check the file is in your Downloads, then move it somewhere private.', 'ok');
  backedUp();
});
// Leaving the page wipes the key too. Phones pause timers in background tabs, so the quiet time is also
// checked by the clock whenever the tab comes back, and before every signature.
window.addEventListener('pagehide', () => disconnect());
// A new key with no backup: the browser asks before the tab is closed or reloaded.
window.addEventListener('beforeunload', (e) => {
  if (session && needsBackup) {
    e.preventDefault();
    e.returnValue = ''; // older browsers ask only when this is set
  }
});
// Linked to Koinos Tools, the person goes back to its tab after each signature: the 5 quiet minutes still count.
const hiddenLimit = () => (LINK.origin ? IDLE_MS : HIDDEN_MS);
function tooQuiet() {
  const now = Date.now();
  if (!session) {
    // A key typed in but never opened is cleared after the quiet time too.
    if (now - lastActivity > IDLE_MS || (hiddenAt !== null && now - hiddenAt > hiddenLimit())) {
      $('key-input').value = '';
      closeUnlock(); // a locked backup and its password, typed but never opened
    }
    return false;
  }
  if (now - lastActivity > IDLE_MS || (hiddenAt !== null && now - hiddenAt > hiddenLimit())) {
    disconnect('Disconnected after a quiet while. Your key is no longer in this tab.');
    return true;
  }
  return false;
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') hiddenAt ??= Date.now();
  else {
    tooQuiet();
    hiddenAt = null;
    bringForward();
  }
});
window.addEventListener('pageshow', () => tooQuiet());
for (const ev of ['pointerdown', 'keydown']) {
  document.addEventListener(ev, () => {
    if (tooQuiet()) return;
    lastActivity = Date.now();
    idle?.poke();
  }, { capture: true, passive: true });
}

$('token').addEventListener('change', () => {
  $('token-address').hidden = $('token').value !== 'other';
  showTokenInfo();
});
let infoTimer = null;
$('token-address').addEventListener('input', () => {
  clearTimeout(infoTimer);
  infoTimer = setTimeout(showTokenInfo, 600);
});

// ---- Send: build, show the check box, sign only after Sign ----

let lists = null;
async function explainForBox(tx, url) {
  const data = new URL('./data/', location.href).href;
  lists ??= Promise.all([loadSiteFiles(data), loadAbiRegistry(data)]);
  const [site, abi] = await lists;
  const ctx = makeContext({ chainId: tx.header.chain_id, files: site.files, notes: [...site.notes, ...abi.notes], registry: abi.registry, abis: abi.abis, chain: { url } });
  return explainTransaction({ transaction: tx }, ctx);
}

// One action in the check box: its sentence, then every detail it carries (names and values, as plain text).
// For a send built here the summary above already says it in plain words, so only a site's request lists details.
function opItem(op, details) {
  const item = li(op.text);
  if (details && Array.isArray(op.args) && op.args.length) {
    const list = document.createElement('ul');
    list.className = 'op-args';
    for (const a of op.args.slice(0, 40)) list.append(li(`${String(a.name).slice(0, 60)}: ${String(a.value).slice(0, 400)}`));
    const units = document.createElement('li');
    units.className = 'hint';
    units.textContent = 'Amounts here are in the token\'s smallest units (for KOIN, 100000000 = 1 KOIN).';
    list.append(units);
    item.append(list);
  }
  return item;
}

function li(text, level) {
  const item = document.createElement('li');
  if (level) {
    const pill = document.createElement('span');
    pill.className = `pill pill-${level}`;
    pill.textContent = LEVEL_WORDS[level];
    item.append(pill, ' ');
  }
  const words = document.createElement('span');
  words.textContent = text;
  item.append(words);
  return item;
}

// The open key's last send went out, but nobody can say yet whether it landed.
function showUnsettled() {
  const last = unsettled.get(session.address);
  say('send-status', `${inFlight ? 'Your last send is still on its way. Look at your wallet history before you send again, or you could pay twice.' : UNCONFIRMED} Transaction ${last.id}`, 'bad');
  $('explorer-link').href = EXPLORER_TX(last.id);
  $('send-done').hidden = !last.mainnet;
}

const STILL_OUT = 'Your last send is still on its way. Wait a minute or two, then look at your wallet history before you send again.';
$('review').addEventListener('click', async () => {
  const s = session;
  if (!s) return;
  // Disconnected and opened again while a send was still waiting for its block: one at a time.
  if (inFlight) return say('send-status', STILL_OUT, 'bad');
  $('review').disabled = true;
  $('check-card').hidden = true;
  if (pending?.kind === 'app') reply(pending.id, 'refused', { message: 'You started a send in Pocket Signer instead. Nothing was signed.' });
  pending = null;
  building = true;
  const build = ++buildTurn;
  setBusy(true); // the form stays as it was while the box is built from it
  say('send-status', 'Building the transaction… nothing is signed yet.');
  $('send-done').hidden = true;
  try {
    const c = await readChain();
    const picked = await pickedToken(c);
    const to = $('to').value.trim();
    const t = await readToken(c, picked, s.address);
    if (session !== s) return;
    const raw = toRaw($('amount').value, t.decimals);
    sendProblem({ token: t.address, to, raw, balance: t.balance, symbol: t.symbol, decimals: t.decimals, stuck: t.stuck });
    const prepared = await prepareSend({ provider: providerFor(c.url), session: s, token: t.address, to, raw, memo: $('memo').value.trim(), expectChainId: c.chainId });
    // Your recent sends: a receiver that looks like one you sent to before is a "Do not sign". Best effort: up to 5
    // pages, past strangers' dust, within 5 seconds and no retries, since it only adds a warning. Sends you made
    // through another contract (a router) are not counted, which can only mean fewer warnings, never a hidden one.
    const history = await recentOwnHistory(
      (before, left) => readHistoryPage(c.url, s.address, { before, limit: 50, timeoutMs: Math.min(5_000, left), retries: 0 }),
      s.address,
    );
    if (build === buildTurn) building = false;
    if (session !== s) return; // disconnected while it was being built
    pending = prepared;
    prepared.shown = { amount: formatAmount(raw, t.decimals), symbol: t.symbol, token: t.address, decimals: t.decimals, to, balance: formatAmount(t.balance, t.decimals), after: formatAmount(t.balance - raw, t.decimals) };
    let lookalike = [];
    try { lookalike = receiverWarnings(s.address, to, history, decodeTokenEvent); } catch { /* only ever adds a warning */ }
    const again = unsettled.has(s.address) ? [{ level: 'warning', text: `Your last send was not confirmed, so it may still go through. Look at your wallet history first, or you could pay twice. Its transaction: ${unsettled.get(s.address).id}` }] : [];
    prepared.tokenWarnings = [...again, ...t.warnings, ...lookalike];
    await showCheck(prepared, c.url);
    if (session === s) say('send-status', '');
  } catch (e) {
    if (build === buildTurn) building = false;
    if (session === s) say('send-status', plain(e), 'bad');
  } finally {
    // Only the newest Review unlocks: an old one that finishes after Disconnect and a new Review leaves it alone.
    if (build === buildTurn) {
      building = false;
      setBusy(false);
    }
  }
});

async function showCheck(prepared, url) {
  const tx = prepared.transaction;
  $('sign').disabled = true;
  $('risk-box').hidden = true;
  $('risk-ok').checked = false;
  say('check-status', '');
  $('verdict').textContent = 'Reading the transaction…';
  $('check-ops').replaceChildren();
  $('check-warnings').replaceChildren();
  $('check-details').open = false;
  // Said in our own words, big, first (scoreboard 2026-12-22): for a send built here, the amount, where it goes and
  // the public note; for a page's request, one sentence per action once it is read (below), and who asks.
  // Everything else (the token, balances, raw fields, who pays the Mana) goes under "Every detail".
  $('check-who').hidden = !prepared.who;
  $('check-who').textContent = prepared.who ?? '';
  $('check-note').hidden = !prepared.twiceNote;
  $('check-note').textContent = prepared.twiceNote ?? '';
  $('check-headline').replaceChildren(...(prepared.summary
    ? [li('Reading what it does…')]
    : [
      li(`You send ${prepared.shown.amount} ${prepared.shown.symbol} to ${prepared.shown.to}.`),
      ...(prepared.note ? [li(`Note (public forever): ${prepared.note}`)] : []),
    ]));
  $('check-summary').replaceChildren(...(prepared.summary
    ? prepared.summary.map((t) => li(t))
    : [
      li(`Token: ${prepared.shown.symbol} (${prepared.shown.token}), ${prepared.shown.decimals} decimals.`),
      li(`Your balance: ${prepared.shown.balance} ${prepared.shown.symbol} now, ${prepared.shown.after} ${prepared.shown.symbol} after.`),
      ...(prepared.note ? [] : [li('No note.')]),
    ]));
  $('check-mana').textContent = prepared.summary
    ? `Network: ${prepared.network === 'mainnet' ? 'Koinos mainnet' : 'a test chain'}. Mana: at most ${formatAmount(prepared.rcLimit, 8)} (it uses only what it needs).`
    : `Network: ${prepared.network === 'mainnet' ? 'Koinos mainnet' : 'a test chain'}. Fee: no coins, only Mana: at most ${formatAmount(prepared.rcLimit, 8)} Mana (a send uses far less, and Mana refills by itself).`;
  placeCheck(prepared.kind === 'app');
  $('check-card').hidden = false;
  $('check-card').scrollIntoView({ block: 'start' });
  let blocked = false;
  let opDanger = false;
  try {
    checkTransaction(tx);
    blocked = (await checkIntegrity(tx)).some((w) => w.level === 'danger');
    const r = await explainForBox(tx, url);
    if (pending !== prepared) return;
    opDanger = r.operations.some((op) => op.warnings.some((w) => w.level === 'danger'));
    if (prepared.kind === 'app') {
      // A page's action Pocket Signer cannot fully read (no description, an unknown function, details that do not
      // match it, or a description that names the function but whose details were not read) could do anything your
      // key allows: Sign waits for the extra tick (security review 2026-12-22).
      const unread = r.operations.filter((op) => !op.method || !Array.isArray(op.args));
      if (unread.length) {
        opDanger = true;
        r.findings.push({ level: 'danger', text: `Pocket Signer cannot read ${unread.length === 1 ? 'one action' : `${unread.length} actions`} in this request, so it cannot tell you what ${unread.length === 1 ? 'it does' : 'they do'}. Sign only if you fully trust ${LINK.name}.` });
      }
      // A contract on no list and with no checked code is worth a look, however readable the call.
      for (const op of r.operations) {
        if (!op.contractName && !op.warnings.some((w) => w.level === 'danger' || w.level === 'warning')) {
          // Raise the explainer's own "on none of our lists" note (it knows when the code is a copy of known
          // code) instead of adding a second one that says the same thing.
          const trust = ' It runs with your signature: sign only if you trust the site.';
          const note = op.warnings.find((w) => w.level === 'info' && /not on any list|none of our lists/.test(w.text));
          if (note) { note.level = 'warning'; note.text += trust; }
          else op.warnings.push({ level: 'warning', text: `This contract is not on any list here and its code is not checked.${trust}` });
        }
      }
    }
    // The verdict counts everything above, your own send's checks too, so it never reads calmer than the warnings
    // under it.
    // A page's request: one plain sentence per action, from our own checked lists only (src/plain-action.js).
    // Another receiver, coins from another wallet or a token we do not know come back as flags, shown in red.
    let plainAll = prepared.kind !== 'app';
    const flags = [];
    if (prepared.kind === 'app') {
      const tokens = checkedTokens(await loadTokenList() ?? BUILT_IN_LIST);
      if (pending !== prepared) return;
      const p = await plainActions(r.operations, { me: session?.address, tokens, network: prepared.network });
      if (pending !== prepared) return;
      plainAll = p.all;
      const many = r.operations.length > 1;
      $('check-headline').replaceChildren(...p.lines.map((line, i) => {
        const n = many ? `${i + 1}. ` : '';
        // No sentence: a fixed line, never the explainer's text (it can carry a name a token's creator chose).
        const item = li(line ? `${n}${line.text}` : `${many ? `Action ${i + 1}: ` : ''}Pocket Signer cannot put this into plain words. Read Every detail below.`);
        if (!line || line.flags.some((f) => f.level === 'danger') || r.operations[i].warnings.some((w) => w.level === 'danger')) item.classList.add('bad');
        return item;
      }));
      for (const line of p.lines) if (line) flags.push(...line.flags);
      if (flags.some((f) => f.level === 'danger')) opDanger = true;
    }
    const own = [...(prepared.tokenWarnings ?? []), ...flags];
    const verdict = verdictOf([...own, ...r.findings, ...r.operations.flatMap((op) => op.warnings)], r.operations.length, false);
    $('verdict').className = `verdict ${verdict.level}`;
    // In this box the plain sentence (the amounts and addresses) sits above the verdict, not below it.
    // (When an action has no sentence, they are below, under Every detail, which then opens.)
    $('verdict').textContent = plainAll ? verdict.text.replace(/the amounts and addresses below\.$/, 'the amounts and addresses above.') : verdict.text.replace(/the amounts and addresses below\.$/, 'the amounts and addresses under Every detail below.');
    // Every detail the box could read, under each action (security review 2026-12-22): for a pool swap or a game
    // call, who gets the coins and how many is in these details, not in the one-line text.
    $('check-ops').replaceChildren(...r.operations.map((op) => opItem(op, prepared.kind === 'app')));
    opDanger ||= own.some((w) => w.level === 'danger');
    const warnings = [...own, ...r.findings, ...r.operations.flatMap((op) => op.warnings)].filter((w) => w.level === 'danger' || w.level === 'warning');
    $('check-warnings').replaceChildren(...warnings.map((w) => li(w.text, w.level)));
    // The details open by themselves when a warning needs them, or when an action could not be put into words.
    $('check-details').open = !plainAll || warnings.length > 0;
    blocked ||= r.findings.some((f) => f.where === 'header' && f.level === 'danger');
  } catch (e) {
    $('check-details').open = true;
    $('verdict').textContent = `This transaction could not be explained (${plain(e)}). Press Cancel.`;
    blocked = true;
  }
  if (pending !== prepared) return;
  prepared.blocked = blocked;
  prepared.opDanger = opDanger;
  if (blocked) {
    $('check-details').open = true;
    $('sign').textContent = 'Cannot sign';
    say('check-status', 'What would be signed does not match what is shown, or it could not be checked. Nothing was signed.', 'bad');
    return;
  }
  $('sign').textContent = prepared.kind === 'app' ? 'Sign' : 'Sign and send';
  // A "Do not sign" warning on the send itself (a look-alike token, say): Sign waits for an extra tick.
  $('risk-box').hidden = !opDanger;
  setTimeout(() => {
    if (pending !== prepared) return;
    prepared.ready = true;
    $('sign').disabled = !maySign(prepared);
  }, ENABLE_MS);
}

// Sign is allowed only once the check finished, found nothing blocking, waited its moment, and (with a
// "Do not sign" warning) the extra box is ticked.
const maySign = (p) => Boolean(p && p.ready === true && p.blocked === false && (!p.opDanger || $('risk-ok').checked));

$('risk-ok').addEventListener('change', () => {
  $('sign').disabled = !maySign(pending);
});

$('cancel').addEventListener('click', () => {
  const p = pending;
  pending = null;
  $('check-card').hidden = true;
  if (p?.kind === 'app') {
    reply(p.id, 'refused', { message: 'You pressed Cancel in Pocket Signer. Nothing was signed.' });
    say('link-status', 'Cancelled. Nothing was signed.');
    showBack();
    return;
  }
  say('send-status', 'Cancelled. Nothing was signed or sent.');
});

// A send that ended after its key was disconnected (or another key was opened): the result goes where the person is now.
// `words` is empty when nobody knows how it ended.
function settledAway(address, words) {
  if (!session) say('open-status', words || 'Your last send was not confirmed: look at your wallet history before you send again.', words.includes('landed') ? 'good' : 'bad');
  else if (session.address === address) {
    inFlight = false;
    if (words) {
      say('send-status', words, words.includes('landed') ? 'good' : 'bad');
      $('send-done').hidden = true;
    } else showUnsettled();
    showBalance();
  } else if ($('send-status').textContent === STILL_OUT) say('send-status', 'The send from your other key is no longer holding this one back. You can send now.'); // pressed Review meanwhile
}

$('sign').addEventListener('click', async () => {
  const p = pending;
  if (!maySign(p) || !session || tooQuiet()) return;
  pending = null;
  $('sign').disabled = true;
  $('cancel').disabled = true;
  inFlight = true;
  if (p.kind === 'app') {
    try {
      await signForApp(p);
    } finally {
      inFlight = false;
      $('cancel').disabled = false;
    }
    return;
  }
  setBusy(true); // no second send while this one is out (it would reuse the same nonce)
  say('check-status', 'Signing and sending…');
  const s = session;
  const from = s.address; // a disconnected session no longer tells
  const before = unsettled.get(from);
  unsettled.set(from, { id: p.transaction.id, mainnet: p.network === 'mainnet' });
  try {
    const r = await p.send();
    if (r.blockChecked) unsettled.delete(from);
    if (session !== s) return settledAway(from, r.blockChecked ? `Your last send landed in block ${r.blockNumber}.` : '');
    $('check-card').hidden = true;
    if (r.blockChecked) say('send-status', `Sent in block ${r.blockNumber}. Transaction ${r.transactionId}`, 'good');
    else say('send-status', `In block ${r.blockNumber}, but the node could not show the block's result, so it may still have failed. Check your balance or history before sending again. Transaction ${r.transactionId}`, 'bad');
    if (p.network === 'mainnet') {
      $('explorer-link').href = EXPLORER_TX(r.transactionId);
      $('send-done').hidden = false;
    }
    $('amount').value = '';
    showBalance();
    showTokenInfo();
  } catch (e) {
    // Nothing of this one is on its way: the chain refused it, or it never left this page.
    if (!e?.unconfirmed) {
      if (before && !e?.wentOut) unsettled.set(from, before);
      else unsettled.delete(from);
    }
    if (session !== s) return settledAway(from, e?.unconfirmed ? '' : e?.wentOut ? 'Your last send failed: the chain refused it.' : 'Your last send did not go out.');
    // Once a signature may have left this page the box closes, because its Cancel says "nothing was signed or sent".
    if (e?.wentOut) {
      $('check-card').hidden = true;
      $('amount').value = ''; // sending again takes typing it again
      if (e.unconfirmed) {
        inFlight = false;
        showUnsettled();
      } else say('send-status', `${e.message} Transaction ${e.transactionId}`, 'bad');
      showBalance();
    } else if (e?.refused) {
      $('check-card').hidden = true;
      say('send-status', plain(e), 'bad');
    } else say('check-status', plain(e), 'bad');
  } finally {
    inFlight = false;
    $('cancel').disabled = false;
    setBusy(false);
  }
});

// ---- Prove this wallet is yours ----

$('prove').addEventListener('click', async () => {
  if (!session) return;
  try {
    const proof = await session.signWalletProof({ asker: $('proof-for').value, note: $('proof-note').value, challenge: $('proof-challenge').value.trim() });
    $('proof-link').textContent = proofLink(proof);
    $('copy-proof').hidden = false;
    say('proof-status', 'Signed. Share the link: anyone can check it on the Koinos Tools proof page.', 'good');
  } catch (e) {
    say('proof-status', plain(e), 'bad');
  }
});
$('copy-proof').addEventListener('click', () => navigator.clipboard?.writeText($('proof-link').textContent));

// ---- Link: a page of Koinos Tools (or another site in APP_ORIGINS) opened this tab from its Connect wallet menu ----
// Messages go only to the opener, and only to the Koinos Tools address it proved it has (postMessage's target
// origin); messages are taken only from that window at that address. The page gets the address the person chose
// to share, and signed transactions the person checked and signed here. The key never leaves this tab.

const LINK = { origin: null, name: '', shared: false, asks: [], timer: null };

function post(message) {
  if (!LINK.origin || !opener || opener.closed) return;
  try {
    opener.postMessage({ protocol: PROTOCOL, ...message }, LINK.origin);
  } catch { /* the Koinos Tools tab is gone */ }
}

function reply(id, type, more = {}) {
  post({ type, id, ...more });
}

function showShare() {
  const asking = LINK.asks.length > 0;
  $('share-card').hidden = !asking;
  $('share-yes').disabled = !session || needsBackup;
  $('share-needs-key').hidden = Boolean(session) && !needsBackup;
  $('share-needs-key').textContent = session && needsBackup ? 'Save this new key\'s backup first (under "Save a backup of this key"), then share.' : 'Step 1 first: open your key above.';
}

function hello() {
  const targets = LINK.origin ? [LINK.origin] : candidates();
  for (const origin of targets) {
    try {
      opener.postMessage({ protocol: PROTOCOL, type: 'hello', address: LINK.shared && session ? session.address : '' }, origin);
    } catch { /* not that address */ }
  }
}

// Koinos Tools, and in the tests a page on this computer named in the link (?app=), only when Pocket Signer
// itself runs on this computer.
function candidates() {
  const list = [...APP_ORIGINS];
  const app = new URLSearchParams(location.search).get('app');
  if (TEST_ALLOWED && app && isLocalOrigin(app)) list.push(app);
  return list;
}

function linkUp(origin) {
  LINK.origin = origin;
  LINK.name = siteName(origin);
  $('link-name').textContent = LINK.name;
  $('share-site').textContent = LINK.name;
  $('share-site2').textContent = LINK.name;
  $('link-origin').textContent = origin;
  $('link-card').hidden = false;
  $('page').hidden = false;
  say('link-status', session ? '' : 'Open your key below.');
  // A key opened before the site's first message: the same key shared with it earlier in this tab needs no Share.
  if (session && sharedBefore(origin, session.address)) shareNow({ again: true });
}

async function signForApp(p) {
  say('check-status', 'Signing…');
  try {
    if (!session) throw new SaidHere('Disconnected. Nothing was signed.');
    const signed = await session.signRequested(p.transaction, { chainIds: p.chainIds });
    $('check-card').hidden = true;
    reply(p.id, 'signed', { transaction: signed });
    say('check-status', '');
    say('link-status', `Signed. ${LINK.name} sends it from its own tab.`, 'good');
    showBack();
  } catch (e) {
    say('check-status', plain(e), 'bad');
    reply(p.id, 'refused', { message: plain(e) });
  }
}

async function showRequest(m) {
  const s = session;
  const item = { kind: 'app', id: m.id, transaction: null };
  pending = item;
  $('check-card').hidden = true;
  hideBack();
  say('link-status', `${LINK.name} asks you to sign. Checking it…`);
  try {
    const c = await readNetwork(); // a page's request needs only the network, not where KOIN is
    const chainIds = [c.chainId];
    const tx = await checkRequestedTransaction(m.transaction, { address: s.address, chainIds });
    if (pending !== item || session !== s) return;
    Object.assign(item, {
      transaction: tx,
      chainIds,
      network: isMainnetChainId(c.chainId) ? 'mainnet' : 'test',
      rcLimit: BigInt(tx.header.rc_limit),
      who: `${LINK.name} (${LINK.origin}) asks you to sign this.`,
      twiceNote: 'Each signature is a real transaction the site could send. Some pages ask twice (a Mana check, then the send): sign both only if you are happy for it to go through.',
      summary: [
        `Mana paid by: ${tx.header.payer}${tx.header.payer === s.address ? ' (you)' : ''}.`,
      ],
    });
    await showCheck(item, c.url);
    if (pending === item) say('link-status', 'Check the box below, then press Sign or Cancel.');
  } catch (e) {
    if (pending === item) pending = null;
    say('link-status', plain(e), 'bad');
    reply(m.id, 'refused', { message: plain(e) });
  }
}

function onLinkMessage(event) {
  if (event.source !== opener) return;
  if (!appAllowed(event.origin, { testAllowed: TEST_ALLOWED })) return;
  if (LINK.origin && event.origin !== LINK.origin) return;
  const m = readMessage(event.data, ['app-hello', 'accounts', 'sign', 'cancel']);
  if (!m) return;
  if (!LINK.origin) linkUp(event.origin);
  if (m.type === 'app-hello') {
    hello();
    return;
  }
  if (m.type === 'accounts') {
    if (session && LINK.shared) {
      reply(m.id, 'accounts', { accounts: [session.address] });
      return;
    }
    if (LINK.asks.length < 5) LINK.asks.push(m.id);
    $('link-state').textContent = 'wants to connect';
    hideBack();
    showShare();
    // Two steps, said once each: this line is step 1, the Share card is step 2.
    say('link-status', session ? 'Step 2 of 2: share your address below.' : 'Step 1 of 2: open your key below.');
    return;
  }
  if (m.type === 'cancel') {
    if (pending?.kind === 'app' && pending.id === m.id) {
      pending = null;
      $('check-card').hidden = true;
      say('link-status', `${LINK.name} stopped asking. Nothing was signed.`);
    }
    LINK.asks = LINK.asks.filter((id) => id !== m.id);
    showShare();
    return;
  }
  // sign
  if (!session) return reply(m.id, 'refused', { message: 'Pocket Signer has no key open. Open your key in the Pocket Signer tab, then try again. Nothing was signed.' });
  if (!LINK.shared) return reply(m.id, 'refused', { message: 'Share your address in Pocket Signer first. Nothing was signed.' });
  if (pending || inFlight || building) return reply(m.id, 'refused', { message: 'Pocket Signer is busy with another request. Finish or cancel it there first. Nothing was signed.' });
  showRequest(m);
}

// Share the open key's address with the linked site, and remember it for this tab (src/share-memory.js).
// `again`: the same key was shared with this site earlier in this tab, so no Share step this time.
function shareNow({ again = false } = {}) {
  if (!session || !LINK.origin || needsBackup) return;
  LINK.shared = true;
  $('link-state').textContent = 'is connected';
  rememberShare(LINK.origin, session.address);
  for (const id of LINK.asks) reply(id, 'accounts', { accounts: [session.address] });
  LINK.asks = [];
  showShare();
  hello();
  if (!again) {
    say('link-status', `Address shared with ${LINK.name}. Go back to its tab to carry on.`, 'good');
    showBack();
  } else {
    // Said every time, so the person sees where it went; Disconnect forgets it.
    say('link-status', `Your address is shared with ${LINK.name} again, as before in this tab. Press Disconnect to stop.`, 'good');
  }
}
$('share-yes').addEventListener('click', () => shareNow());
$('share-no').addEventListener('click', () => {
  forgetShare();
  for (const id of LINK.asks) reply(id, 'refused', { message: 'You chose not to share your address. Nothing was shared.' });
  LINK.asks = [];
  showShare();
  $('link-state').textContent = 'is not connected';
  say('link-status', `You chose not to share. ${LINK.name} got nothing. You can still use Pocket Signer here.`);
});

// ---- Fewer taps for a linked site: its request first, and a way back ----

// A site's request goes right under the link card, at the top; Pocket Signer's own sends keep the box under the
// send form.
function placeCheck(forPage) {
  const anchor = forPage ? $('link-card') : $('send-card');
  if (anchor.nextElementSibling !== $('check-card')) anchor.after($('check-card'));
}

// When the tab comes back to the front, show what is waiting. scrollIntoView does nothing in a background tab, so
// this runs again on visibilitychange.
function bringForward() {
  if (!LINK.origin) return;
  if (pending?.kind === 'app' && !$('check-card').hidden) {
    rearm(pending); // the box just jumped under the person's finger: Sign waits its moment again
    $('check-card').scrollIntoView({ block: 'start' });
  }
  else if (!$('share-card').hidden) $('share-card').scrollIntoView({ block: 'start' });
  else if (!$('back-box').hidden || !session) $('link-card').scrollIntoView({ block: 'start' });
}

// Sign off again for ENABLE_MS: a request that filled the box while the tab was hidden must not be signed by a tap
// that was meant for something else as the tab comes back.
function rearm(p) {
  if (!p?.ready) return; // still being checked: showCheck's own wait still runs
  p.ready = false;
  $('sign').disabled = true;
  setTimeout(() => {
    if (pending !== p) return;
    p.ready = true;
    $('sign').disabled = !maySign(p);
  }, ENABLE_MS);
}

// "Back to <site>": asks the browser to bring the site's tab forward. Never closes this tab: that would drop the key.
function showBack() {
  if (!LINK.origin || !opener || opener.closed) return;
  $('back-name').textContent = LINK.name;
  $('back-box').hidden = false;
  $('link-card').scrollIntoView({ block: 'start' });
}
function hideBack() {
  $('back-box').hidden = true;
}
$('back-to-site').addEventListener('click', () => {
  try {
    opener?.focus();
  } catch { /* the browser said no: the note under the button says what to do */ }
});

if (LINKED) {
  window.addEventListener('message', onLinkMessage);
  hello();
  // Said again every 2 seconds: when the Koinos Tools tab moves to another of its pages, that page hears it.
  LINK.timer = setInterval(() => {
    if (opener.closed) {
      clearInterval(LINK.timer);
      hideBack();
      if (LINK.origin) {
        $('link-state').textContent = 'tab was closed';
        say('link-status', `The ${LINK.name} tab was closed. You can still use Pocket Signer here.`);
      }
      return;
    }
    hello();
  }, 2000);
  setTimeout(() => {
    if (LINK.origin) return;
    clearInterval(LINK.timer);
    window.removeEventListener('message', onLinkMessage);
    $('framed').textContent = 'For your safety, open Pocket Signer from your bookmark or home screen, or from the Connect wallet menu of Koinos Tools, A Few Pools or Knode Games.';
    $('framed').hidden = false;
  }, 5000);
}
