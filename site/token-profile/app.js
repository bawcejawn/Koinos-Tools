// Token profile page. Shows token profiles signed by the token's own address, and helps a token's owner make one.
// Everything from a profile, a link or the token list is shown as text (textContent); a logo is shown only as a
// checked PNG/JPEG/WebP data: picture whose fingerprint the owner signed. The page never sees a key: Kondor signs.

import {
  FORMAT, LIMITS, linkLabel, makeLogo, profileLink, profileMessage, readListed, readProfileLink, signProfile, verifyProfile,
} from '../lib/tools/token-profile/src/token-profile.js';
import { addTokenPicker } from '../assets/token-picker.js';
import { afpSwap } from '../assets/viewer.js';
import { kondorAccounts, usingPocket, walletSigner } from '../assets/wallet.js';

const $ = (id) => document.getElementById(id);
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const state = { listed: [], tokens: new Map(), logo: null, busy: false };

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else node.setAttribute(key, value);
  }
  for (const child of children) if (child !== null && child !== undefined && child !== false) node.append(child);
  return node;
}
// A checked logo drawn on a canvas from its bytes (createImageBitmap): no data: or blob: address is ever made.
function logoCanvas(logo, size, cls) {
  const canvas = el('canvas', { width: String(size), height: String(size), class: cls, role: 'img', 'aria-label': 'Token logo' });
  createImageBitmap(new Blob([logo.bytes], { type: logo.mime }))
    .then((bitmap) => canvas.getContext('2d').drawImage(bitmap, 0, 0, size, size))
    .catch(() => canvas.setAttribute('aria-label', 'Token logo (could not be drawn)'));
  return canvas;
}
const outLink = (href, text) => el('a', { href, target: '_blank', rel: 'noopener noreferrer', text });
function say(id, text, kind = '') {
  $(id).textContent = text;
  $(id).className = kind ? `result ${kind}` : 'result';
}
const withTimeout = (promise, ms, message) => Promise.race([promise, new Promise((_, no) => setTimeout(() => no(new Error(message)), ms))]);

async function getJson(path) {
  const res = await fetch(path, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// ---- showing a profile -------------------------------------------------------------------------------------

function profileCard(r, { fromLink = false } = {}) {
  const p = r.profile;
  const listedToken = state.tokens.get(p.token);
  const enc = encodeURIComponent(p.token);
  const checks = [
    el('a', { href: `../token-report-card/?token=${enc}`, text: 'Report card' }),
    el('a', { href: `../token-holders/?token=${enc}`, text: 'Holders' }),
    el('a', { href: `../contract-safety/?address=${enc}`, text: 'Contract safety' }),
    listedToken ? el('a', { href: `../top-tokens/?q=${encodeURIComponent(listedToken.symbol)}`, text: 'Price and pools' }) : null,
    listedToken ? outLink(afpSwap('KOIN', listedToken.symbol), 'Swap on A Few Pools') : null,
  ].filter(Boolean);
  return el('div', { class: 'answer good profile-card' },
    el('div', { class: 'profile-head' },
      r.logo ? logoCanvas(r.logo, 64, 'profile-logo') : el('span', { class: 'profile-logo none', 'aria-hidden': 'true', text: '🪙' }),
      el('div', {}, el('h3', { text: p.name }), el('p', { class: 'addr', text: p.token }))),
    el('p', { class: 'ok', text: `Signed by the token's own address on ${p.signed.toLocaleDateString()}.${fromLink ? ' From a shared link: not listed on this site yet.' : ''}` }),
    listedToken ? el('p', { class: 'hint', text: `On this site's token list as ${listedToken.symbol}${listedToken.tier ? ` (${listedToken.tier})` : ''}.` }) : el('p', { class: 'hint', text: 'Not on this site\'s token list.' }),
    p.about ? el('p', { text: p.about }) : null,
    p.links.length ? el('ul', { class: 'profile-links' }, ...p.links.map((href) => el('li', {}, outLink(href, linkLabel(href)), ' ', el('small', { text: href })))) : null,
    el('p', { class: 'hint', text: 'A profile says what the owner says. It is not a grade: check the report card too.' }),
    el('p', { class: 'profile-checks' }, ...checks.flatMap((c, i) => (i ? [' · ', c] : [c]))));
}

function noProfile(token) {
  return el('div', { class: 'answer unsure' },
    el('p', {}, el('strong', { text: 'No profile for this token yet.' })),
    el('p', { text: 'Anyone can say they own a token: only a profile signed by the token\'s own address counts here.' }),
    el('p', {}, el('a', { href: `../token-report-card/?token=${encodeURIComponent(token)}`, text: 'Check its report card' }), ' · ', el('a', { href: '#make', text: 'Is it yours? Make its profile' })));
}

function show(token) {
  $('profile').hidden = false;
  const r = state.listed.find((x) => x.profile.token === token);
  $('profile').replaceChildren(r ? profileCard(r) : noProfile(token));
  say('status', r ? '' : '');
}

function drawDirectory(dropped) {
  $('listed').replaceChildren(...state.listed.map((r) => el('div', { class: 'card' },
    el('h3', {}, r.logo ? logoCanvas(r.logo, 24, 'profile-logo small') : null, ' ', el('a', { href: `?token=${encodeURIComponent(r.profile.token)}`, text: r.profile.name })),
    r.profile.about ? el('p', { class: 'hint', text: r.profile.about }) : null)));
  $('directory-note').textContent = state.listed.length
    ? `${state.listed.length} profile${state.listed.length === 1 ? '' : 's'}, each checked just now in your browser.${dropped ? ` ${dropped} did not check out and are hidden.` : ''}`
    : 'No profiles are listed yet. Be the first: press “Make my token\'s page”.';
}

// Two jobs, one at a time. A link to #make, here or from another page, opens the second.
function pickJob(name) {
  for (const b of $('jobs').querySelectorAll('[data-job-for]')) b.setAttribute('aria-pressed', String(b.dataset.jobFor === name));
  $('check-card').hidden = name !== 'check';
  $('make').hidden = name !== 'make';
}
for (const b of $('jobs').querySelectorAll('[data-job-for]')) b.addEventListener('click', () => pickJob(b.dataset.jobFor));
const followHash = () => { if (location.hash === '#make') pickJob('make'); };
window.addEventListener('hashchange', followHash);
followHash();
addTokenPicker($('token'));

async function start() {
  const params = new URLSearchParams(location.search);
  try {
    const [file, list] = await Promise.all([getJson('profiles.json'), getJson('../token-list/mainnet.json').catch(() => ({ tokens: [] }))]);
    for (const t of list.tokens ?? []) if (ADDRESS.test(String(t?.address))) state.tokens.set(t.address, { symbol: String(t.symbol ?? '').replace(/[^A-Za-z0-9.-]/g, '').slice(0, 12), tier: typeof t.tier === 'string' ? t.tier.slice(0, 20) : '' });
    const { profiles, dropped } = await readListed(file?.format === FORMAT ? file : { format: FORMAT, profiles: [] });
    state.listed = profiles;
    drawDirectory(dropped);
  } catch {
    say('status', 'The list of profiles did not load. Reload the page.', 'bad');
  }
  let fromLink = null;
  try {
    fromLink = readProfileLink(location.hash);
  } catch (e) {
    say('status', e.message, 'bad');
  }
  if (fromLink) {
    const r = await verifyProfile(fromLink);
    $('profile').hidden = false;
    if (r.ok) {
      $('token').value = r.profile.token;
      $('profile').replaceChildren(profileCard(r, { fromLink: true }));
    } else {
      $('profile').replaceChildren(el('div', { class: 'answer danger' }, el('p', {}, el('strong', { text: 'This profile does not check out. Do not trust its links.' })), el('p', { text: r.problem })));
    }
  } else if (ADDRESS.test(params.get('token') ?? '')) {
    $('token').value = params.get('token');
    show(params.get('token'));
  }
}

$('show').addEventListener('click', () => {
  const token = $('token').value.trim();
  if (!ADDRESS.test(token)) return say('status', 'Paste a token\'s contract address. It starts with 1.', 'bad');
  history.replaceState(null, '', `?token=${encodeURIComponent(token)}`);
  show(token);
});
$('token').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('show').click(); });

// ---- making a profile --------------------------------------------------------------------------------------

function draft() {
  return profileMessage({
    token: $('make-token').value.trim(),
    name: $('make-name').value,
    about: $('make-about').value,
    links: $('make-links').value.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, LIMITS.links + 1),
    logoSha: state.logo?.sha ?? '',
  });
}

function preview() {
  try {
    $('make-message').textContent = draft();
    $('make-sign').disabled = state.busy;
    say('make-status', '');
  } catch (e) {
    $('make-message').textContent = 'Fill in the boxes to see the message.';
    $('make-sign').disabled = true;
    // An empty form is not a mistake: say what is wrong only once something is typed.
    const started = state.logo || ['make-token', 'make-name', 'make-about', 'make-links'].some((id) => $(id).value.trim());
    say('make-status', started ? e.message : '', started ? 'bad' : '');
  }
}
for (const id of ['make-token', 'make-name', 'make-about', 'make-links']) $(id).addEventListener('input', preview);
$('make-logo').addEventListener('change', async () => {
  state.logo = null;
  const file = $('make-logo').files?.[0];
  if (file) {
    try {
      if (file.size > LIMITS.logoBytes) throw new Error(`The logo is ${Math.ceil(file.size / 1000)} KB. Make it smaller than ${LIMITS.logoBytes / 1000} KB (256 × 256 pixels is plenty).`);
      state.logo = await makeLogo(new Uint8Array(await file.arrayBuffer()));
    } catch (e) {
      $('make-logo').value = '';
      preview();
      return say('make-status', e.message, 'bad');
    }
  }
  preview();
});

$('make-sign').addEventListener('click', async () => {
  if (state.busy) return;
  let message;
  try {
    message = draft();
  } catch (e) {
    return say('make-status', e.message, 'bad');
  }
  const token = $('make-token').value.trim();
  if (usingPocket()) return say('make-status', 'Pocket Signer can\'t sign token profiles. Open the token\'s account in Kondor.', 'bad');
  if (!window.kondor) return say('make-status', 'Kondor was not found. Install the Kondor extension, open the token\'s account in it, reload this page and try again.', 'bad');
  state.busy = true;
  $('make-sign').disabled = true;
  try {
    say('make-status', 'Waiting for Kondor… pick the token\'s own account.');
    const accounts = await withTimeout(kondorAccounts(), 120_000, 'Kondor did not answer. Unlock Kondor, reload this page and try again.');
    const addresses = Array.isArray(accounts) ? accounts.map((a) => a?.address).filter((a) => ADDRESS.test(String(a))) : [];
    if (!addresses.includes(token)) throw new Error('Kondor did not share the token\'s own address. Only the account that uploaded the token can sign its profile.');
    $('make-message').textContent = message;
    say('make-status', 'Kondor opens: check it shows the same message, then accept. Nothing is sent.');
    const signature = await withTimeout(signProfile(walletSigner(token), message), 180_000, 'Kondor did not answer. Try again.');
    const entry = { message, signature, logo: state.logo ? { type: state.logo.type, data: state.logo.data } : null };
    const r = await verifyProfile(entry); // never hand out a profile that would not check out
    if (!r.ok) throw new Error(r.problem);
    const link = profileLink(entry, new URL('./', location.href).href);
    $('made-link').textContent = link;
    $('made-open').href = link;
    $('made').hidden = false;
    say('make-status', 'Signed. Nothing was sent and no Mana was spent.', 'ok');
  } catch (e) {
    say('make-status', /reject|denied|cancel/i.test(String(e?.message ?? e)) ? 'You said no in Kondor. Nothing was signed.' : String(e?.message ?? e).slice(0, 240), 'bad');
  } finally {
    state.busy = false;
    $('make-sign').disabled = false;
  }
});
window.addEventListener('hashchange', () => location.reload());

preview();
start();
