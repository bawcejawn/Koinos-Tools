// Code cookbook: the page. It reads only this site's recipes.json and shows each recipe as text with a Copy button.
// No node, no wallet. Everything shown is text (textContent), never HTML.

import { search, withHelpers } from '../lib/tools/code-cookbook/src/code-cookbook.js';
import { copyButton } from '../assets/copy.js';
import { keepInAddress } from '../assets/url-state.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, text) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) e.setAttribute(k, v);
  if (text !== undefined) e.textContent = text;
  return e;
};

let data = null;
const cards = new Map(); // id -> article

function render() {
  const byId = new Map(data.recipes.map((r) => [r.id, r]));
  for (const g of data.groups) {
    const list = data.recipes.filter((r) => r.group === g.id);
    $('groups').append(' ', el('a', { href: `#group-${g.id}`, class: 'chip' }, `${g.label} (${list.length})`));
    const section = el('section', { id: `group-${g.id}`, 'aria-label': g.label });
    section.append(el('h3', {}, g.label));
    for (const r of list) {
      const card = el('article', { id: `recipe-${r.id}`, class: 'recipe' });
      const pre = el('pre', {}, r.code);
      const box = el('div', { class: 'code' });
      box.append(copyButton(r.code, 'Copy', 'copy'), pre);
      card.append(el('h3', {}, r.title), el('p', {}, r.about));
      if (r.uses.length) {
        const uses = el('p', { class: 'note uses' }, `Uses: ${r.uses.map((u) => byId.get(u)?.title ?? u).join(', ')}. `);
        uses.append(copyButton(withHelpers(data.recipes, r.id), 'Copy with what it uses', 'copy-all'));
        card.append(uses);
      }
      card.append(box);
      section.append(card);
      cards.set(r.id, card);
    }
    $('recipes').append(section);
  }
}

function filter() {
  keepInAddress({ q: $('find').value });
  const shown = new Set(search(data.recipes, $('find').value).map((r) => r.id));
  for (const [id, card] of cards) card.hidden = !shown.has(id);
  for (const s of $('recipes').querySelectorAll('section')) s.hidden = !s.querySelector('article:not([hidden])');
  $('none').hidden = shown.size > 0;
}

async function start() {
  try {
    const res = await fetch('recipes.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(String(res.status));
    data = await res.json();
    if (data.format !== 'koinos-code-cookbook/1') throw new Error('format');
  } catch {
    $('status').textContent = 'The recipes did not load. Reload the page.';
    $('status').className = 'result bad';
    return;
  }
  $('setup').textContent = data.setup;
  render();
  $('find').addEventListener('input', filter);
  $('find').value = (new URLSearchParams(location.search).get('q') ?? '').slice(0, 80);
  if ($('find').value) filter();
  for (const b of document.querySelectorAll('[data-recipe]')) {
    b.addEventListener('click', () => {
      $('find').value = '';
      filter();
      document.getElementById(`recipe-${b.dataset.recipe}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    });
  }
  if (location.hash.startsWith('#recipe-')) document.getElementById(location.hash.slice(1))?.scrollIntoView();
}

start();
