// Which wallet should I use?: the page. No network, nothing saved: fixed facts and a picker.
// Everything is shown as text (textContent), never as HTML. Wallet links open in a new tab.

import { CHECKED, QUESTIONS, RULES, WALLETS, recommend } from '../lib/tools/which-wallet/src/which-wallet.js';

const $ = (id) => document.getElementById(id);
const answers = {};
const params = new URLSearchParams(location.search);
for (const q of QUESTIONS) if (q.answers.some((a) => a.id === params.get(q.id))) answers[q.id] = params.get(q.id);

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};

const WHERE = { computer: '💻 Computer', phone: '📱 Phone' };
const BACKUP = { seed: '📜 Seed phrase or key file', passkey: '👆 Passkey (fingerprint or face)', file: '💾 A backup file you download' };

function card(w) {
  const c = el('article', 'ww-card');
  c.dataset.wallet = w.id;
  const head = el('h3', null, `${w.icon} ${w.name}`);
  const kind = el('p', 'ww-kind', w.kind);
  const tags = el('ul', 'ww-tags');
  for (const d of w.where) tags.append(el('li', null, WHERE[d]));
  tags.append(el('li', null, BACKUP[w.backup]));
  const good = el('p', 'ww-good');
  good.append(el('strong', null, 'Good: '), w.good);
  const how = el('p', 'ww-how');
  how.append(el('strong', null, 'Start: '), w.how);
  const caught = el('p', 'ww-catch');
  caught.append(el('strong', null, 'The catch: '), w.catch);
  const a = el('a', 'button secondary', `Open ${w.open ?? w.name}`);
  a.href = w.site;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  c.append(head, kind, tags, good, how, caught, a);
  return c;
}

function drawQuestions() {
  $('questions').replaceChildren(...QUESTIONS.map((q, i) => {
    const box = el('fieldset', 'ww-question');
    box.append(el('legend', null, `${i + 1}. ${q.ask}`));
    const row = el('div', 'ww-answers');
    for (const a of q.answers) {
      const b = el('button', 'ww-answer', a.label);
      b.type = 'button';
      b.dataset.question = q.id;
      b.dataset.answer = a.id;
      b.setAttribute('aria-pressed', String(answers[q.id] === a.id));
      b.addEventListener('click', () => {
        answers[q.id] = a.id;
        drawQuestions();
        drawPick();
      });
      row.append(b);
    }
    box.append(row);
    return box;
  }));
}

function drawPick() {
  const r = recommend(answers);
  $('pick').hidden = !r;
  $('all-wallets').open = !r; // with a pick on the page, the full list is one tap away
  if (!r) return;
  $('pick-card').replaceChildren(card(r.pick));
  $('pick-why').textContent = r.why;
  $('also-card').replaceChildren(card(r.also));
  const url = new URL(location.href);
  for (const q of QUESTIONS) url.searchParams.set(q.id, answers[q.id]);
  history.replaceState(null, '', url);
}

$('wallets').replaceChildren(...WALLETS.map(card));
$('rules').replaceChildren(...RULES.map((r) => el('li', null, r)));
$('checked').textContent = CHECKED;
drawQuestions();
drawPick();
