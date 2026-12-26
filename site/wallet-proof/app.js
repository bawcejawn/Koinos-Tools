// Prove I own this wallet. The only thing this page asks a wallet for is a signature of a proof message
// (it starts with "Koinos wallet proof"): never a transaction. Checking a proof is done here, from the
// link alone: nothing is read from or sent to the chain. This file never sees a private key.
// Everything from a link, the address book or the person is shown with textContent only.
// The address book (koinos-tools.address-book.v1) is only read, in ONE place: bookStorage().

import {
  LIMITS, challengeLink, cleanText, newChallenge, proofLink, proofMessage, readChallengeLink, readProofLink, signProof,
  verifyProof,
} from '../lib/tools/wallet-proof/src/proof.js';
import { loadBook } from '../lib/tools/address-book/src/address-book.js';
import { kondorAccounts, usingPocket } from '../assets/wallet.js';
import { keepInAddress } from '../assets/url-state.js';

const $ = (id) => document.getElementById(id);
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const params = new URLSearchParams(location.search);
const state = { connected: null, busy: false, proof: null, asked: null };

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

const base = () => new URL('./', location.href).href;

function bookStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

// ---- tabs ----

function show(view) {
  for (const id of ['prove', 'ask', 'check']) $(id).hidden = id !== view;
  $('tabs').hidden = view === 'check';
  $('tab-prove').setAttribute('aria-selected', String(view === 'prove'));
  $('tab-ask').setAttribute('aria-selected', String(view === 'ask'));
}
for (const view of ['prove', 'ask']) $(`tab-${view}`).addEventListener('click', () => { show(view); keepInAddress({ tab: view === 'ask' ? 'ask' : '' }); });

// ---- prove ----

function draft() {
  if (!state.connected) return null;
  return proofMessage({ address: state.connected, asker: $('for').value, note: $('note').value, challenge: $('challenge').value.trim(), date: new Date() });
}

function preview() {
  $('proved').hidden = true;
  try {
    const m = draft();
    $('message-box').hidden = !m;
    if (m) $('message').textContent = m;
    $('sign').disabled = !m || state.busy;
    if (m && state.asked?.wallet && state.asked.wallet !== state.connected) say('prove-status', `The person asked about ${state.asked.wallet}, but Kondor connected ${state.connected}. Pick that account in Kondor if it is yours.`, 'warn');
  } catch (e) {
    $('sign').disabled = true;
    say('prove-status', e.message, 'bad');
  }
}
$('note').addEventListener('input', preview);
$('for').addEventListener('input', preview);
$('challenge').addEventListener('input', preview);

function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); })]).finally(() => clearTimeout(timer));
}

// The header's Connect wallet presses this button too (site/assets/wallet.js).
$('connect').addEventListener('click', async () => {
  show('prove');
  if (usingPocket()) {
    say('connect-status', 'You connected Pocket Signer: make the proof there, under "Prove this wallet is yours". Anyone can check its link on this page.');
    return;
  }
  if (!window.kondor) {
    say('connect-status', 'Kondor was not found. Install the Kondor extension (link below), reload this page, and try again.', 'bad');
    return;
  }
  say('connect-status', 'Waiting for Kondor… pick the account you want to prove.');
  try {
    const accounts = await withTimeout(kondorAccounts(), 120_000, 'Kondor did not answer. Install or unlock Kondor, reload this page and try again.');
    const address = Array.isArray(accounts) ? accounts.map((a) => a?.address).find((a) => ADDRESS.test(String(a))) : undefined;
    if (!address) throw new Error('Kondor did not share an account.');
    state.connected = address;
    $('connect').textContent = `Connected: ${address.slice(0, 6)}…${address.slice(-4)}`;
    say('connect-status', 'Connected. Check the message, then press Sign.', 'ok');
    preview();
  } catch (e) {
    say('connect-status', String(e?.message ?? e).slice(0, 200), 'bad');
  }
});

$('sign').addEventListener('click', async () => {
  if (state.busy || !state.connected) return;
  state.busy = true;
  $('sign').disabled = true;
  let signed = false;
  try {
    const message = draft();
    $('message').textContent = message;
    say('prove-status', 'Kondor opens: check it shows the same message, then accept. Nothing is sent.');
    const signer = window.kondor.getSigner(state.connected);
    const signature = await withTimeout(signProof(signer, message), 180_000, 'Kondor did not answer. Try again.');
    const r = await verifyProof({ message, signature }); // never hand out a proof that would not check out
    if (!r.ok) throw new Error('Kondor signed with another account than the one connected. Connect the right account and try again.');
    const link = proofLink({ message, signature }, base());
    $('proof-link').textContent = link;
    $('proof-open').href = link;
    $('proved').hidden = false;
    say('prove-status', 'Signed. Nothing was sent and no Mana was spent.', 'ok');
    signed = true;
  } catch (e) {
    say('prove-status', /reject|denied|cancel/i.test(String(e?.message ?? e)) ? 'You said no in Kondor. Nothing was signed.' : String(e?.message ?? e).slice(0, 200), 'bad');
  } finally {
    state.busy = false;
    if (signed) {
      $('sign').disabled = false; // keep showing the exact message Kondor signed (a new preview would put a newer time in it)
    } else {
      preview();
      $('proved').hidden = !$('proof-link').textContent;
    }
  }
});

// ---- ask ----

$('make-challenge').addEventListener('click', () => {
  try {
    const wallet = $('ask-wallet').value.trim();
    const code = newChallenge();
    const link = challengeLink({ challenge: code, wallet, asker: $('ask-name').value }, base());
    $('challenge-code').textContent = code;
    $('challenge-link').textContent = link;
    $('challenge-made').hidden = false;
    say('ask-status', '');
  } catch (e) {
    say('ask-status', e.message, 'bad');
  }
});

// ---- check ----

let round = 0; // a check only speaks for the name and code it started with
async function check() {
  if (!state.proof) return; // a damaged link: the red line above says so
  const mine = ++round;
  const expect = $('expect').value.trim();
  const name = cleanText($('expect-name').value, LIMITS.asker); // the same cleaning the check uses: blanks are no name
  const r = await verifyProof(state.proof, { expectChallenge: expect, expectAsker: name });
  if (mine !== round) return; // the name or code changed meanwhile
  const missing = [name ? '' : 'your name', expect ? '' : 'the code you gave'].filter(Boolean).join(' and ');
  const todo = r.proof?.asker && r.proof?.challenge ? `Type ${missing} below.` : 'It names nobody or has no code: ask for a new one with a challenge link.';
  // Green only with your own challenge code AND your own name in it: without the code a proof could be an old one
  // someone copied; without the name, someone could have passed your code on to the real owner (AB-140).
  const [kind, words] = !r.ok ? ['danger', '❌ Do not trust this proof']
    : r.fresh && name ? ['good', `✅ Proven: this wallet signed this for "${r.proof.asker}", with your code`]
      : ['unsure', `⚠️ Signed by this wallet, but not yet proof it was made for you. ${todo}`];
  $('verdict').className = `answer ${kind}`;
  $('verdict').replaceChildren(el('p', { class: 'big' }, el('strong', { text: words })));
  const p = r.proof;
  // Which wallet, for whom, when and the note stay in sight, under the line that says if it is proven.
  if (p) {
    $('verdict').append(
      el('p', {}, r.ok ? 'Wallet: ' : 'The wallet it names: ', el('span', { class: 'addr', text: p.address })),
      el('p', { text: `Made for ${p.asker ? `"${p.asker}"` : 'nobody named'}, ${p.signed.toLocaleString()}${p.note ? `. Their note: “${p.note}”` : ''}` }));
  }
  // Anything to watch out for stays in sight; the checks that passed say the same as the line above, so they fold.
  $('findings').replaceChildren(...r.findings.filter((f) => f.level !== 'good').map((f) => el('li', { class: `finding level-${f.level}`, text: f.text })));
  $('checked').replaceChildren(...r.findings.filter((f) => f.level === 'good').map((f) => el('li', { text: `✓ ${f.text}` })));
  $('proof-more').hidden = !p;
  const rows = [];
  if (p) {
    rows.push(['Challenge code', p.challenge || 'none']);
    const storage = bookStorage();
    const book = storage ? (await loadBook(storage)).book : { entries: [] };
    const known = book.entries.find((e) => e.address === p.address);
    if (known) rows.push(['Saved in your address book on this browser as (a note, not proof)', known.label]);
  }
  $('details').replaceChildren(...rows.map(([k, v]) => el('li', {}, el('strong', { text: `${k}: ` }), v)));
}
$('recheck').addEventListener('click', () => check());
// A verdict is about the name and code it was checked with: other words need a new check.
for (const id of ['expect-name', 'expect']) {
  $(id).addEventListener('input', () => {
    round += 1;
    if (!state.proof) return;
    for (const old of ['findings', 'checked']) $(old).replaceChildren();
    $('verdict').className = 'answer unsure';
    $('verdict').replaceChildren(el('p', {}, el('strong', { text: 'You changed the name or code. Press Check again.' })));
  });
}

// ---- start ----

try {
  const proof = readProofLink(params);
  const asked = proof ? null : readChallengeLink(params);
  if (proof) {
    state.proof = proof;
    show('check');
    check();
  } else if (asked) {
    state.asked = asked;
    $('challenge').value = asked.challenge;
    $('for').value = asked.asker;
    $('asked').hidden = false;
    $('more-box').open = true; // the code they gave is in there
    // AB-140: say who asked, so a request someone passed on to you is easy to spot.
    $('asked').replaceChildren(el('p', { text: `${asked.asker ? `"${asked.asker}"` : 'Someone'} asked you to prove ${asked.wallet ? `that ${asked.wallet} is yours` : 'a wallet is yours'}. Their name and code are filled in below, and go in the proof. Only sign if ${asked.asker ? 'they' : 'the person'} asked you directly.` }));
    show('prove');
  } else {
    show(params.get('tab') === 'ask' ? 'ask' : 'prove');
  }
} catch (e) {
  show('check');
  $('verdict').className = 'answer danger';
  $('verdict').replaceChildren(el('p', { text: `${e.message} Ask for the link again.` }));
}
