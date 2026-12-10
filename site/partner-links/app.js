// Partner links: the page. It shows the list built into the site, each service with its plain label (made by us,
// partner link, or recommended and paying nothing). No network, no wallet; every text is set with textContent.

import { cards } from '../lib/tools/partner-links/src/partner-links.js';

function make(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'text') node.textContent = v;
    else node.setAttribute(k, v);
  }
  node.append(...kids);
  return node;
}

const list = document.getElementById('partners');
list.replaceChildren(...cards().map((c) => make('li', { class: `partner tie-${c.tie}`, id: c.id },
  make('span', { class: 'partner-icon', 'aria-hidden': 'true', text: c.icon }),
  make('div', { class: 'partner-body' },
    make('h3', {}, make('a', { href: c.url, target: '_blank', rel: 'noopener noreferrer', text: c.name })),
    make('p', { class: `tie tone-${c.tone}`, text: c.label }),
    make('p', { text: c.what }),
    make('p', { class: 'hint', text: `Use it when: ${c.when}` })))));
