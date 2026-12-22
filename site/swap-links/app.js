// Swap links and swap box page. LINKS ONLY: reads no chain, signs and sends nothing. Every value shown is
// set with textContent or as a link href built by links.js (always on https://afewpools.com).

import { SITE, TOKENS, embedSnippet, embedUrl, linkSnippet, swapLink } from '../lib/tools/swap-links/src/links.js';
import { qrcode } from '../lib/qrcode-generator/qrcode.mjs';
import { utf8Binary } from '../lib/tools/pay-links/src/qr-text.js';

const $ = (id) => document.getElementById(id);
const ui = {
  from: $('from'), to: $('to'), amount: $('amount'), theme: $('theme'), status: $('status'),
  link: $('link'), open: $('open'), qr: $('swap-qr'), qrDownload: $('swap-qr-download'), embed: $('embed'), linkHtml: $('link-html'), preview: $('preview'), previewBox: $('preview-box'),
};

for (const select of [ui.from, ui.to]) {
  for (const t of TOKENS) {
    const option = document.createElement('option');
    option.value = t.address;
    option.textContent = t.symbol;
    select.append(option);
  }
}

// A link to this page can pre-fill it: ?from=KOIN&to=UP&amount=10 (symbols or addresses of the listed tokens).
const params = new URLSearchParams(location.search);
const pick = (x, fallback) => TOKENS.find((t) => [t.symbol.toLowerCase(), t.address.toLowerCase()].includes(String(x ?? '').toLowerCase()))?.address ?? fallback;
ui.from.value = pick(params.get('from'), TOKENS[0].address);
ui.to.value = pick(params.get('to'), TOKENS[1].address);
if (/^\d{1,15}(\.\d{1,8})?$/.test(params.get('amount') ?? '')) ui.amount.value = params.get('amount');
if (params.get('theme') === 'light') ui.theme.value = 'light';

// The link as a QR code, drawn on the canvas from the library's module grid (no HTML from the library).
function drawQr(canvas, text) {
  const qr = qrcode(0, 'M');
  qr.addData(utf8Binary(text), 'Byte');
  qr.make();
  const n = qr.getModuleCount();
  const cell = Math.max(1, Math.floor(canvas.width / (n + 8)));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000000';
  const offset = Math.floor((canvas.width - cell * n) / 2);
  for (let r = 0; r < n; r += 1) for (let c = 0; c < n; c += 1) if (qr.isDark(r, c)) ctx.fillRect(offset + c * cell, offset + r * cell, cell, cell);
  return canvas.toDataURL('image/png');
}

function update() {
  ui.previewBox.replaceChildren();
  const options = { from: ui.from.value, to: ui.to.value, amount: ui.amount.value, theme: ui.theme.value };
  try {
    const href = swapLink(options);
    const symbol = (address) => TOKENS.find((t) => t.address === address)?.symbol ?? '?';
    $('link-says').textContent = `Opens a swap of ${ui.amount.value.trim() ? `${ui.amount.value.trim()} ` : ''}${symbol(ui.from.value)} for ${symbol(ui.to.value)}`;
    ui.link.textContent = href;
    ui.open.href = href;
    ui.qrDownload.href = drawQr(ui.qr, href);
    ui.qr.hidden = false;
    ui.qrDownload.hidden = false;
    ui.embed.textContent = embedSnippet(options);
    ui.linkHtml.textContent = linkSnippet(options);
    ui.status.replaceChildren();
    ui.preview.disabled = false;
  } catch (error) {
    ui.link.textContent = $('link-says').textContent = '';
    ui.embed.textContent = '';
    ui.linkHtml.textContent = '';
    ui.qr.hidden = true;
    ui.qrDownload.hidden = true;
    ui.open.href = new URL('swap.html', SITE).href;
    ui.preview.disabled = true;
    const span = document.createElement('span');
    span.className = 'bad';
    span.textContent = error.message;
    ui.status.replaceChildren(span);
  }
}

// The box loads from afewpools.com only after this click.
ui.preview.addEventListener('click', () => {
  const frame = document.createElement('iframe');
  frame.src = embedUrl({ from: ui.from.value, to: ui.to.value, amount: ui.amount.value, theme: ui.theme.value });
  frame.title = 'Swap on A Few Pools';
  frame.width = '360';
  frame.height = '420';
  frame.className = 'swap-frame';
  frame.loading = 'lazy';
  frame.referrerPolicy = 'strict-origin-when-cross-origin';
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox');
  ui.previewBox.replaceChildren(frame);
});

for (const input of [ui.from, ui.to, ui.theme]) input.addEventListener('change', update);
ui.amount.addEventListener('input', update);
update();
