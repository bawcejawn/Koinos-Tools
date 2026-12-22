// Is this message a scam? (item 160) on the Official links page. It reads only this site's lists (links.json and the scam reports), never
// opens a link from the message, stores nothing and sends nothing. Everything is shown as text (textContent).
import { checkMessage } from '../lib/tools/official-links/src/message-check.js';
import { validateDirectory } from '../lib/tools/official-links/src/official-links.js';
import { REPORTS_MISSING, reports } from './reports.js';

const $ = (id) => document.getElementById(id);
const LEVEL = { danger: ['Scam signs', 'pill-danger', 'bad'], warning: ['Be careful', 'pill-warning', 'warn'], official: ['Real site', 'pill-ok', 'good'], unknown: ['Not on our list', '', 'info'] };
let directory = null;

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

function show(r) {
  const out = $('msg-verdict');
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

$('msg-check').addEventListener('click', () => {
  $('msg-verdict').hidden = true;
  const status = $('msg-status');
  if (!directory) {
    status.textContent = 'The list did not load. Reload the page.';
    status.className = 'result bad';
    return;
  }
  try {
    show(checkMessage($('message').value, directory, reports));
    status.textContent = reports ? '' : REPORTS_MISSING;
    status.className = reports ? 'result' : 'result warn';
  } catch (e) {
    status.textContent = e.message;
    status.className = 'result bad';
  }
});

(async () => {
  try {
    const res = await fetch('links.json', { cache: 'no-cache' });
    const file = res.ok ? await res.json() : null;
    if (!file || validateDirectory(file).length) throw new Error('damaged');
    directory = file;
  } catch {
    $('msg-status').textContent = 'The list of official sites did not load. Reload the page to check messages.';
    $('msg-status').className = 'result bad';
  }
})();
