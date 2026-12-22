// My Koinos card: the page. READ ONLY: it never signs or sends anything and never sees a key.
// A card lives in its link. Everything from the link, the chain or the person is shown as text
// (textContent), never as HTML. The one chain read (which @names belong to the address) goes through
// the starter kit's read-only client (tools/kit/src/chain-read.js).

import { createReader } from '../lib/tools/kit/src/chain-read.js';
import { checkCard, cardLink, cleanLink, readCardLink, namesOnChain, payLink, groupedAddress, SITE_URL } from '../lib/tools/koinos-card/src/koinos-card.js';
import { qrcode } from '../lib/qrcode-generator/qrcode.mjs';
import { plainError } from '../assets/errors.js';
import { anyTyped, live, typedOr } from '../assets/live.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const state = { card: null, nick: '' };

function say(id, text, kind = '') {
  const box = $(id);
  box.textContent = text;
  box.className = kind ? `result ${kind}` : 'result';
}

// A QR code drawn on a canvas from the library's module grid (no HTML from the library).
function drawQr(canvas, text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const cell = Math.floor(canvas.width / (n + 8));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000000';
  const offset = Math.floor((canvas.width - cell * n) / 2);
  for (let r = 0; r < n; r += 1) for (let c = 0; c < n; c += 1) if (qr.isDark(r, c)) ctx.fillRect(offset + c * cell, offset + r * cell, cell, cell);
  return canvas;
}

// This page's own address, so a card made on a test copy links to that copy (local tests), else the live site.
const base = () => (location.origin === new URL(SITE_URL).origin ? SITE_URL : new URL('./', location.href).href);
const networkName = () => (params.get('network') === 'local' || $('network').value === 'local' ? 'local' : 'mainnet');

// ---- view a card ----

async function showCard(card) {
  state.card = card;
  $('view').hidden = false;
  $('make').hidden = true;
  const view = $('card');
  view.className = `kcard kcard-${card.color}`;
  $('card-name').textContent = card.name || 'Koinos card';
  $('card-bio').textContent = card.bio;
  $('card-bio').hidden = !card.bio;
  $('card-address').textContent = groupedAddress(card.address);
  drawQr($('card-qr'), card.address);
  const links = $('card-links');
  links.replaceChildren();
  for (const l of card.links) {
    const a = document.createElement('a');
    a.href = l.href;
    a.textContent = l.label;
    a.target = '_blank';
    a.rel = 'noopener noreferrer nofollow';
    const li = document.createElement('li');
    li.append(a);
    links.append(li);
  }
  links.hidden = card.links.length === 0;
  $('card-nick').textContent = '';
  say('card-check', 'Checking @names on the chain…');
  try {
    const n = await namesOnChain(createReader({ network: networkName() }), card.address);
    state.nick = n.main ?? n.names[0] ?? '';
    $('card-nick').textContent = n.names.length ? n.names.map((x) => `@${x}`).join('  ') : '';
    say('card-check', n.names.length
      ? `✓ ${n.names.length === 1 ? 'This @name belongs' : 'These @names belong'} to this address, checked on the chain just now.`
      : 'This address has no @name yet. Check the address itself before you pay.', n.names.length ? 'ok' : '');
  } catch (e) {
    say('card-check', `The @name check did not load (the address above is still right). ${plainError(e)}`, 'bad');
  }
}

function pay() {
  try {
    const made = payLink(state.card, $('pay-amount').value, { nick: state.nick, base: new URL('../pay-links/', location.href).href });
    // A card opened on the test chain is paid on the test chain.
    const link = networkName() === 'local' ? made.replace('?', '?network=local&') : made;
    window.open(link, '_blank', 'noopener,noreferrer');
    say('pay-status', 'Opened the Pay me page in a new tab. Your own wallet signs there.', 'ok');
  } catch (e) {
    say('pay-status', e.message, 'bad');
  }
}

$('copy-address').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(state.card.address);
    $('copy-address').textContent = 'Copied';
  } catch {
    $('copy-address').textContent = 'Copy did not work: select the address';
  }
  setTimeout(() => { $('copy-address').textContent = 'Copy address'; }, 2000);
});
$('pay').addEventListener('click', pay);
$('pay-amount').addEventListener('keydown', (e) => { if (e.key === 'Enter') pay(); });

// ---- make a card ----

async function make() {
  $('made').hidden = true;
  try {
    const card = await checkCard({
      address: $('address').value,
      name: $('name').value,
      bio: $('bio').value,
      links: [...document.querySelectorAll('.link-input')].map((i) => i.value).filter((v) => v.trim()),
      color: $('color').value,
    });
    const u = new URL(cardLink(card, base()));
    if (networkName() === 'local') u.searchParams.set('network', 'local');
    const link = u.href;
    $('made-link').textContent = link;
    $('made-open').href = link;
    $('made-qr-download').href = drawQr($('made-qr'), link).toDataURL('image/png');
    $('made').hidden = false;
    say('make-status', 'Your card is ready. Nothing was signed or sent.', 'ok');
  } catch (e) {
    say('make-status', e.message, 'bad');
  }
}

$('make-card').addEventListener('click', make);

// The card filling in beside the form. A picture only: the real card is checked when "Make my card" is pressed.
function lookLinks() {
  const out = [];
  for (const box of document.querySelectorAll('.link-input')) {
    try {
      if (box.value.trim()) out.push(cleanLink(box.value).label);
    } catch {
      // half typed: it shows once it is a whole link
    }
  }
  return out;
}

let lookedAt = '';
live($('card-form'), $('look'), () => {
  const mine = anyTyped('address', 'name', 'bio') || lookLinks().length > 0;
  $('look-card').className = `kcard kcard-${$('color').value}`;
  $('look-name').textContent = typedOr('name', mine ? 'Koinos card' : "Sam's Bakery");
  $('look-bio').textContent = typedOr('bio', mine ? '' : 'Fresh bread every Saturday. KOIN welcome!');
  $('look-bio').hidden = !$('look-bio').textContent;
  const address = $('address').value.trim();
  const whole = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(address);
  $('look-address').textContent = address ? groupedAddress(address) : 'Your address and its QR code go here';
  if (address !== lookedAt) {
    lookedAt = address;
    $('look-qr').hidden = true;
    // Only an address that passes the typo check gets a code: anyone could scan it off the screen.
    if (whole) checkCard({ address }).then(() => { if (lookedAt === address) $('look-qr').hidden = !drawQr($('look-qr'), address); }).catch(() => {});
  }
  const links = mine ? lookLinks() : ['sams-bakery.example'];
  $('look-links').hidden = links.length === 0;
  $('look-links').replaceChildren(...links.map((text) => {
    const li = document.createElement('li');
    li.append(Object.assign(document.createElement('span'), { textContent: text }));
    return li;
  }));
  return mine;
});

const network = $('network');
if (params.get('network') === 'local') {
  network.value = 'local';
  network.closest('details')?.setAttribute('open', '');
}

try {
  const card = await readCardLink(params);
  if (card) await showCard(card);
} catch (e) {
  say('make-status', `This card link does not work: ${e.message}`, 'bad');
}
