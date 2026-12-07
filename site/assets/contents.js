// The table of contents (site/contents/): every page, by group (parts) and section (chapters), numbered
// like a book, with what is coming next folded under each part. Reads site/tools.json. Text only.
import { GROUPS } from './shell.js';
import { sectionsOf } from './topics.js';

const KIND = { standard: 'Standard', research: 'Research', guide: 'Guide' };

function make(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'text') node.textContent = v;
    else node.setAttribute(k, v);
  }
  node.append(...kids);
  return node;
}

/** The whole table as plain data: parts with numbered sections and the planned items of each part. */
export function contentsOf(registry) {
  const live = registry.tools.filter((t) => t.status === 'live' && t.page && t.kind !== 'upgrade');
  const soon = registry.tools.filter((t) => t.status === 'planned' || t.status === 'building');
  return GROUPS.map((g) => ({ ...g, sections: sectionsOf(g.id, live), soon: soon.filter((t) => t.category === g.id) }))
    .filter((p) => p.sections.length || p.soon.length)
    .map((p, i) => ({ ...p, number: i + 1 }));
}

/** Does a tool match every word of the filter (name, tagline, section or part)? */
export function matches(tool, words, extra = '') {
  const text = `${tool.name} ${tool.tagline ?? ''} ${extra}`.toLowerCase();
  return words.every((w) => text.includes(w));
}

function entry(tool, where) {
  const li = make('li', { 'data-id': tool.id });
  const a = make('a', { href: `../${tool.page}/` },
    make('span', { class: 'toc-icon', 'aria-hidden': 'true', text: tool.icon ?? '🧰' }),
    make('strong', { text: tool.name }));
  li.append(a);
  if (KIND[tool.kind]) li.append(' ', make('span', { class: 'tag', text: KIND[tool.kind] }));
  li.append(make('span', { class: 'toc-tagline', text: tool.tagline ?? '' }));
  li.dataset.find = `${tool.name} ${tool.tagline ?? ''} ${where}`.toLowerCase();
  return li;
}

function draw(registry) {
  const parts = contentsOf(registry);
  const box = document.getElementById('contents');
  const nav = document.getElementById('contents-parts');
  nav.replaceChildren(...parts.map((p) => make('a', { class: 'chip', href: `#part-${p.id}` },
    `${p.number}. ${p.icon} ${p.label} `, make('span', { class: 'n', text: String(p.sections.reduce((n, s) => n + s.tools.length, 0)) }))),
  make('a', { class: 'chip', href: '#part-more' }, '📚 Also here'));
  box.replaceChildren(...parts.map((p) => {
    const part = make('section', { class: 'toc-part', id: `part-${p.id}` },
      make('h2', {}, `${p.number}. `, make('span', { 'aria-hidden': 'true', text: `${p.icon} ` }), p.label));
    p.sections.forEach((s, i) => {
      part.append(make('section', { class: 'toc-section' },
        make('h3', { text: `${p.number}.${i + 1} ${s.label}` }),
        make('ol', { class: 'toc-list' }, ...s.tools.map((t) => entry(t, `${p.label} ${s.label}`)))));
    });
    if (p.soon.length) {
      part.append(make('details', { class: 'toc-soon' },
        make('summary', { text: `Coming soon in ${p.label} (${p.soon.length})` }),
        make('ul', {}, ...p.soon.map((t) => {
          const li = make('li', {}, make('span', { 'aria-hidden': 'true', text: `${t.icon ?? '🧰'} ` }), make('strong', { text: t.name }), make('span', { class: 'toc-tagline', text: t.tagline ?? '' }));
          li.dataset.find = `${t.name} ${t.tagline ?? ''} ${p.label}`.toLowerCase();
          return li;
        }))));
    }
    return part;
  }), make('section', { class: 'toc-part', id: 'part-more' },
    make('h2', { text: '📚 Also here' }),
    make('ul', { class: 'toc-list' },
      make('li', {}, make('a', { href: '../' }, make('strong', { text: '🏠 Home' })), make('span', { class: 'toc-tagline', text: '"What do you want to do?" and every tool as cards' })),
      make('li', {}, make('a', { href: '../roadmap/' }, make('strong', { text: '🗺️ Roadmap' })), make('span', { class: 'toc-tagline', text: 'Everything planned, in build order' })),
      make('li', {}, make('a', { href: 'https://sams-koinos-book.github.io/', rel: 'noopener' }, make('strong', { text: "📖 Sam's Big Koinos Day" })), make('span', { class: 'toc-tagline', text: 'The picture book: every tool in pictures and easy words' })),
      make('li', {}, make('a', { href: 'https://github.com/bawcejawn/Koinos-Tools', rel: 'noopener' }, make('strong', { text: '💻 Source code' })), make('span', { class: 'toc-tagline', text: 'Free and open, MIT licensed' })))));
  const total = parts.reduce((n, p) => n + p.sections.reduce((m, s) => m + s.tools.length, 0), 0);
  const count = document.getElementById('contents-count');
  const filter = document.getElementById('contents-filter');
  const apply = () => {
    const words = filter.value.toLowerCase().split(/\s+/).filter(Boolean);
    let shown = 0;
    for (const li of box.querySelectorAll('li[data-find]')) {
      li.hidden = !words.every((w) => li.dataset.find.includes(w));
      if (!li.hidden && li.closest('.toc-section')) shown += 1;
    }
    for (const s of box.querySelectorAll('.toc-section, .toc-soon')) s.hidden = !s.querySelector('li:not([hidden])');
    for (const d of box.querySelectorAll('.toc-soon')) d.open = words.length > 0 && !d.hidden;
    for (const p of box.querySelectorAll('.toc-part[id^="part-"]:not(#part-more)')) p.hidden = !p.querySelector('.toc-section:not([hidden]), .toc-soon:not([hidden])');
    count.textContent = words.length ? `${shown} of ${total} tools match.` : `${total} tools in ${parts.length} parts.`;
  };
  filter.addEventListener('input', apply);
  const q = new URLSearchParams(location.search).get('q');
  if (q) filter.value = q.slice(0, 60);
  apply();
}

if (typeof document !== 'undefined') {
  fetch('../tools.json')
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then(draw)
    .catch(() => { document.getElementById('contents').textContent = 'Could not load the tool list. Reload the page to try again.'; });
}
