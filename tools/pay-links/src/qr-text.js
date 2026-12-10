// QR codes for anything (roadmap item 159, an upgrade of Pay me links): what a plain QR code may hold, and what to
// tell the person about it. No network; runs in Node.js 22+ and the browser.

export const MAX_QR_TEXT = 1000; // characters; a QR code this full is still easy to scan from a screen or paper

/**
 * Checks text for a QR code. Returns { text, kind: 'link' | 'text', host? } or throws with plain words.
 * Links must be https (or http, flagged), and never carry a user name or password before the host.
 */
export function qrText(input) {
  const text = String(input ?? '').replace(/\r\n?/g, '\n').trim();
  if (!text) throw new Error('Type a link or some text first.');
  if ([...text].length > MAX_QR_TEXT) throw new Error(`That is too long for one QR code: keep it under ${MAX_QR_TEXT} characters.`);
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0008\u000b-\u001f\u007f‪-‮⁦-⁩]/.test(text)) throw new Error('That has hidden characters in it. Type it again by hand.');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text) || /\s/.test(text)) return { text, kind: 'text' };
  let url;
  try { url = new URL(text); } catch { throw new Error('That looks like a link but is not a whole one. Copy it again from the address bar.'); }
  if (url.username || url.password) throw new Error('That link hides a name before the site address, a common trick. Use the plain address.');
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Only web links (https://) can go in a QR code here.');
  return { text, kind: 'link', host: url.hostname, secure: url.protocol === 'https:' };
}

/**
 * The QR library puts one byte per character (char & 0xff), so text with é, emoji or other letters must go in as its
 * UTF-8 bytes, one character per byte. Phone cameras read QR bytes as UTF-8.
 */
export function utf8Binary(text) {
  let out = '';
  for (const b of new TextEncoder().encode(String(text))) out += String.fromCharCode(b);
  return out;
}
