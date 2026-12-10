// QR codes for anything (item 159) on the Pay me links page: any link or text into a QR code, drawn on a canvas from
// the library's module grid (no HTML from the library), saved as a PNG. Nothing is signed, sent or stored.
import { qrcode } from '../lib/qrcode-generator/qrcode.mjs';
import { qrText, utf8Binary } from '../lib/tools/pay-links/src/qr-text.js';

const $ = (id) => document.getElementById(id);

export function drawQr(canvas, text) {
  const qr = qrcode(0, 'M');
  qr.addData(utf8Binary(text), 'Byte');
  qr.make();
  const n = qr.getModuleCount();
  const quiet = 4;
  const cell = Math.max(1, Math.floor(canvas.width / (n + quiet * 2)));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000000';
  const offset = Math.floor((canvas.width - cell * n) / 2);
  for (let r = 0; r < n; r += 1) for (let c = 0; c < n; c += 1) if (qr.isDark(r, c)) ctx.fillRect(offset + c * cell, offset + r * cell, cell, cell);
  return canvas.toDataURL('image/png');
}

function make() {
  const status = $('qr-any-status');
  const out = $('qr-any-made');
  try {
    const got = qrText($('qr-any-text').value);
    $('qr-any-download').href = drawQr($('qr-any'), got.text);
    $('qr-any-what').textContent = got.kind === 'link'
      ? `Scanning it opens ${got.host}.${got.secure ? '' : ' This link is not https: anyone on the same Wi-Fi could change what it shows.'}`
      : 'Scanning it shows your text.';
    out.hidden = false;
    status.textContent = 'Your QR code is ready. Nothing was signed or sent.';
    status.className = 'result ok';
  } catch (err) {
    out.hidden = true;
    status.textContent = err.message;
    status.className = 'result bad';
  }
}

$('qr-any-make').addEventListener('click', make);
