// Is this message a scam? (item 160) on the Official links page: draws the answer for a whole message pasted in the page's one
// box (app.js). It never opens a link from the message, stores nothing and sends nothing. Text only (textContent).
import { checkMessage } from '../lib/tools/official-links/src/message-check.js';

const LEVEL = { danger: ['Scam signs', 'pill-danger', 'bad'], warning: ['Be careful', 'pill-warning', 'warn'], official: ['Real site', 'pill-ok', 'good'], unknown: ['Not on our list', '', 'info'] };

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}
function pill(level) {
  const [label, cls] = LEVEL[level] ?? LEVEL.unknown;
  return el('span', `pill ${cls}`, label);
}

/** Checks the message and shows the answer in `out`. Throws plain words for an empty or too long one. */
export function showMessage(out, text, directory, reports) {
  const r = checkMessage(text, directory, reports);
  const head = el('p');
  if (r.level === 'none') {
    head.append(el('strong', '', 'No common scam signs found.'), ' That does not make it safe: never send a seed phrase, key or payment to someone who messaged you first.');
  } else {
    head.append(pill(r.level), ' ', el('strong', '', r.level === 'danger' ? 'This looks like a scam. Do not reply, click or pay.' : 'This has warning signs. Check it another way before you do anything.'));
  }
  const parts = [head];
  if (r.signs.length) {
    const ul = el('ul', 'findings');
    for (const s of r.signs) {
      const li = el('li', s.level === 'danger' ? 'bad' : 'warn');
      li.append(el('strong', '', s.title), ` ${s.why}`);
      ul.append(li);
    }
    parts.push(ul);
  }
  if (r.links.length) {
    parts.push(el('p', 'hint', `Links in the message (${r.links.length}), checked against our list. None were opened:`));
    const ul = el('ul', 'findings');
    for (const l of r.links) {
      const li = el('li');
      li.append(pill(l.level), ' ', el('code', '', l.link.slice(0, 120)), ` ${l.text}`);
      ul.append(li);
    }
    parts.push(ul);
  }
  out.className = `link-verdict ${r.level === 'danger' ? 'bad' : r.level === 'warning' ? 'warn' : 'info'}`;
  out.replaceChildren(...parts);
  out.hidden = false;
}
