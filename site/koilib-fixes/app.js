// koilib fixes: the page. It compares koilib today with the fixes, and puts a pasted error into plain words.
// Nothing leaves the page: no network, no wallet, nothing kept. Everything is shown as text (textContent).

import { explainText } from '../lib/tools/koilib-fixes/src/words.js';

const $ = (id) => document.getElementById(id);

// Each line: [what happens, 'ok' | 'stop' | '']. Measured on the local test chain (tools/koilib-fixes/README.md).
const PROBLEMS = {
  mana: {
    today: [['You send a payment. It holds all 100 of your Mana for about 3 minutes.', ''], ['You send another one.', ''], ['Refused: “insufficient pending account resources”, code 104.', 'stop']],
    todayEnd: 'One send, then a 3 minute wait.',
    fixed: [['You send a payment. It holds 0.0044 Mana, a little over what it needs.', 'ok'], ['You send another one. It goes through.', 'ok'], ['And a third. It goes through too.', 'ok']],
    fixedEnd: 'Three sends in a row, all done.',
  },
  freeze: {
    today: [['Your app asks a node for a balance.', ''], ['The node stops answering.', ''], ['koilib keeps waiting. There is no time limit.', 'stop']],
    todayEnd: 'The spinner never ends.',
    fixed: [['Your app asks a node for a balance.', ''], ['No answer after 10 seconds, so it gives up on that node.', ''], ['It asks your backup node, which answers.', 'ok']],
    fixedEnd: 'A slow moment, not a frozen app.',
  },
  twice: {
    today: [['You send a payment.', ''], ['The node takes it, then the connection drops.', ''], ['koilib can send the same payment to another node.', 'stop']],
    todayEnd: 'You can’t tell what really happened.',
    fixed: [['You send a payment.', ''], ['The node takes it, then the connection drops.', ''], ['Nothing is sent again. You get the transaction id to check first.', 'ok']],
    fixedEnd: 'Never sent again behind your back.',
  },
};

function lines(list, steps) {
  list.replaceChildren(...steps.map(([text, kind]) => {
    const li = document.createElement('li');
    li.textContent = text;
    if (kind) li.className = kind;
    return li;
  }));
}

function pick(name) {
  const p = PROBLEMS[name];
  lines($('today-steps'), p.today);
  lines($('fixed-steps'), p.fixed);
  $('today-end').textContent = p.todayEnd;
  $('fixed-end').textContent = p.fixedEnd;
  for (const b of document.querySelectorAll('[data-problem]')) b.setAttribute('aria-pressed', String(b.dataset.problem === name));
}

function explain() {
  const text = $('error-text').value.trim();
  const found = text ? explainText(text) : null;
  $('meaning').hidden = false;
  $('meaning').className = `dev-answer ${found ? 'good' : 'warn'}`;
  if (found) $('meaning').textContent = found.message;
  else if (text) $('meaning').textContent = 'We don’t know this one yet. It is not one of the usual Mana, nonce or node errors.';
  else $('meaning').textContent = 'Paste an error first, or press one of the examples.';
}

for (const b of document.querySelectorAll('[data-problem]')) b.addEventListener('click', () => pick(b.dataset.problem));
for (const b of document.querySelectorAll('[data-error]')) {
  b.addEventListener('click', () => { $('error-text').value = b.dataset.error; explain(); });
}
$('explain').addEventListener('click', explain);
pick('mana');
