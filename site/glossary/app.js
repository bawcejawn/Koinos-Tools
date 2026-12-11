// Plain-word glossary: the page. No network: the words come with the page's own code.
// Everything is shown with textContent, never as HTML.

import { TOPICS, findWords, linkWords, wordById } from '../lib/tools/glossary/src/glossary.js';

const $ = (id) => document.getElementById(id);
const ui = { q: $('q'), topics: $('topics'), status: $('status'), words: $('words') };
let topic = null;

function el(tag, { text, cls, ...attrs } = {}, ...children) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
}

function card(w) {
  const body = [
    el('div', { cls: 'glossary-pic', text: w.pic, 'aria-hidden': 'true' }),
    el('h3', { text: w.word }),
  ];
  if (w.also?.length) body.push(el('p', { cls: 'hint', text: `Also: ${w.also.join(', ')}` }));
  // Upgrade pass: other words in the sentence link to their own card.
  body.push(el('p', {}, ...linkWords(w.says, w.id).map((part) => (typeof part === 'string' ? part : el('a', { href: `#${part.id}`, text: part.text })))));
  if (w.tool) body.push(el('a', { cls: 'glossary-see', href: `../${w.tool}/`, text: 'See it →' }));
  return el('article', { cls: 'glossary-card', id: w.id }, ...body);
}

function show() {
  const found = findWords(ui.q.value, { topic });
  ui.words.replaceChildren(...found.map(card));
  for (const b of ui.topics.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.topic === (topic ?? '')));
  if (found.length) ui.status.textContent = `${found.length} word${found.length === 1 ? '' : 's'}${topic ? ` in ${TOPICS[topic]}` : ''}.`;
  else ui.status.textContent = 'No word like that yet. Try another spelling, or pick "All".';
}

function pickTopic(id) {
  topic = id || null;
  show();
}

ui.topics.append(el('button', { type: 'button', cls: 'secondary', text: 'All', 'data-topic': '' }));
for (const [id, label] of Object.entries(TOPICS)) ui.topics.append(el('button', { type: 'button', cls: 'secondary', text: label, 'data-topic': id }));
ui.topics.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-topic]');
  if (b) pickTopic(b.dataset.topic);
});
ui.q.addEventListener('input', show);

const params = new URLSearchParams(location.search);
if (params.get('q')) ui.q.value = params.get('q').slice(0, 40);
show();

// glossary/#mana: open on that word, and light it up.
function jump() {
  const w = wordById(decodeURIComponent(location.hash.slice(1)));
  if (!w) return;
  if (ui.q.value || topic) { ui.q.value = ''; topic = null; show(); }
  for (const old of document.querySelectorAll('.glossary-here')) old.classList.remove('glossary-here');
  const box = document.getElementById(w.id);
  box?.classList.add('glossary-here');
  box?.scrollIntoView({ block: 'center' });
}
window.addEventListener('hashchange', jump);
jump();
