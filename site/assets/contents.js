// The table of contents (site/contents/): every page, by category (parts) and section, with what is coming next folded under each part. Reads site/tools.json. Text only.
import { GROUPS, OWN_SITES, spot, spotlight } from './shell.js';
import { familyOf } from './families.js';
import { OLD_GROUPS, categoryOf, sectionsOf } from './topics.js';
import { sign } from './signs.js';
import { WORDS, fitsText, queryWords } from './search.js';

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
  return GROUPS.map((g) => ({ ...g, sections: sectionsOf(g.id, live), soon: soon.filter((t) => categoryOf(t) === g.id) }))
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
    sign(tool.id, categoryOf(tool)),
    make('strong', { text: tool.name }));
  li.append(a);
  if (KIND[tool.kind]) li.append(' ', make('span', { class: 'tag', text: KIND[tool.kind] }));
  li.append(make('span', { class: 'toc-tagline', text: tool.tagline ?? '' }));
  const family = familyOf(tool.id);
  if (family) li.append(make('span', { class: 'toc-family', text: `Part of ${family.name}` }));
  li.dataset.find = `${tool.name} ${tool.tagline ?? ''} ${where} ${WORDS[tool.id] ?? ''}`.toLowerCase();
  return li;
}

/**
 * What this page shows alone (site/contents/?group=<id>): a category, or for a link made before 2026-12-26 (?group=wallet) the
 * categories that group became. Null for the whole table.
 */
export function pickedGroup(search = '') {
  const id = new URLSearchParams(search).get('group') ?? '';
  const ids = GROUPS.some((g) => g.id === id) ? [id] : Object.hasOwn(OLD_GROUPS, id) ? OLD_GROUPS[id] : [];
  const found = ids.map((x) => GROUPS.find((g) => g.id === x));
  if (!found.length) return null;
  return found.length === 1 ? found[0] : { id, label: found.map((g) => g.label).join(', '), blurb: 'Pick a category, or look through them all.', many: found };
}

// A category's own page: its colour, its name and drawing, one spotlight tool, then the rest, then one project.
function showGroup(group) {
  document.body.classList.add('group-view');
  document.title = `${group.label} · Koinos Tools`;
  const h1 = document.querySelector('header h1');
  if (h1) h1.textContent = group.many ? 'Tools' : group.label;
  const tagline = document.querySelector('header .tagline');
  if (tagline) tagline.textContent = `${group.blurb}.`.replace('..', '.');
  if (group.many) return;
  document.body.dataset.cat = group.id;
  document.querySelector('header .tool-icon')?.replaceChildren(sign(group.id));
}
const alone = typeof document === 'undefined' ? null : pickedGroup(location.search);
if (alone) showGroup(alone); // before tools.json is read, so the page has its colour from the start

function draw(registry) {
  const group = alone;
  const ids = group ? (group.many ?? [group]).map((g) => g.id) : null;
  const parts = contentsOf(registry).filter((p) => !ids || ids.includes(p.id));
  const box = document.getElementById('contents');
  const nav = document.getElementById('contents-parts');
  nav.replaceChildren(...parts.map((p) => make('a', { class: 'chip', href: `#part-${p.id}` },
    `${p.label} `, make('span', { class: 'n', text: String(p.sections.reduce((n, s) => n + s.tools.length, 0)) }))),
  make('a', { class: 'chip', href: '#part-more' }, 'Also here'));
  if (group && !group.many) nav.replaceChildren(...parts.flatMap((p) => p.sections.map((s) => make('a', { class: 'chip', href: `#sec-${p.id}-${s.id}` },
    `${s.label} `, make('span', { class: 'n', text: String(s.tools.length) })))),
  );
  box.replaceChildren(...parts.map((p) => {
    const part = make('section', { class: 'toc-part', id: `part-${p.id}`, 'data-cat': p.id },
      make('h2', { text: p.label }));
    p.sections.forEach((s) => {
      part.append(make('section', { class: 'toc-section', id: `sec-${p.id}-${s.id}` },
        make('h3', { text: s.label }),
        make('ul', { class: 'toc-list' }, ...s.tools.map((t) => entry(t, `${p.label} ${s.label}`)))));
    });
    if (p.soon.length) {
      part.append(make('details', { class: 'toc-soon' },
        make('summary', { text: `Coming soon in ${p.label} (${p.soon.length})` }),
        make('ul', {}, ...p.soon.map((t) => {
          const li = make('li', {}, make('strong', { text: t.name }), make('span', { class: 'toc-tagline', text: t.tagline ?? '' }));
          li.dataset.find = `${t.name} ${t.tagline ?? ''} ${p.label}`.toLowerCase();
          return li;
        }))));
    }
    return part;
  }), make('section', { class: 'toc-part', id: 'part-more' },
    make('h2', { text: 'Also here' }),
    make('ul', { class: 'toc-list' },
      ...OWN_SITES.map((x) => make('li', {}, make('a', { href: x.href, rel: 'noopener', target: '_blank' }, sign(x.sign), make('strong', { text: x.name })), make('span', { class: 'toc-tagline', text: `${x.tagline} (its own site)` }))),
      make('li', {}, make('a', { href: '../' }, sign('see'), make('strong', { text: 'Home' })), make('span', { class: 'toc-tagline', text: 'Every category, and what is new' })),
      make('li', {}, make('a', { href: 'https://github.com/bawcejawn/Koinos-Tools', rel: 'noopener', target: '_blank' }, sign('build'), make('strong', { text: 'Source code' })), make('span', { class: 'toc-tagline', text: 'Free and open, MIT licensed' })))));
  if (group) {
    document.getElementById('part-more').remove();
    if (!group.many) {
      box.prepend(make('section', { class: 'toc-spot' }, make('h2', { text: 'Spotlight' }), spotlight(group.spotlight)));
      if (group.project !== group.spotlight) box.append(spot(group.project));
    }
  }
  const total = parts.reduce((n, p) => n + p.sections.reduce((m, s) => m + s.tools.length, 0), 0);
  const count = document.getElementById('contents-count');
  const filter = document.getElementById('contents-filter');
  const apply = () => {
    const words = queryWords(filter.value);
    let shown = 0;
    for (const li of box.querySelectorAll('li[data-find]')) {
      li.hidden = !fitsText(filter.value, li.dataset.find);
      if (!li.hidden && li.closest('.toc-section')) shown += 1;
    }
    for (const s of box.querySelectorAll('.toc-section, .toc-soon')) s.hidden = !s.querySelector('li:not([hidden])');
    for (const d of box.querySelectorAll('.toc-soon')) d.open = words.length > 0 && !d.hidden;
    for (const p of box.querySelectorAll('.toc-part[id^="part-"]:not(#part-more)')) p.hidden = !p.querySelector('.toc-section:not([hidden]), .toc-soon:not([hidden])');
    count.textContent = words.length ? `${shown} of ${total} tools match.` : group ? `${total} tools.` : `${total} tools in ${parts.length} parts.`;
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
