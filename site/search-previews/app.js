// Found in search, nice when shared: the page. It reads only this site's own files (tools.json and the picked page)
// and shows the title, line and picture that page's link shows when shared, read from the page's own tags, as text.

import { pagesOf, urlOf } from '../lib/tools/search-previews/src/search-previews.js';

const $ = (id) => document.getElementById(id);
const ui = {
  page: $('page'), status: $('status'), preview: $('preview'), image: $('preview-image'),
  site: $('preview-site'), title: $('preview-title'), description: $('preview-description'), url: $('preview-url'),
};
const say = (text, kind = '') => { ui.status.textContent = text; ui.status.className = `result ${kind}`.trim(); };
const tag = (doc, property) => doc.querySelector(`meta[property="${property}"]`)?.getAttribute('content') ?? '';

// The picture is this site's own file: show it from here (the page's tag names the published address).
const ownImage = (src) => {
  try {
    const u = new URL(src);
    return u.pathname.endsWith('/assets/share-card.png') ? '../assets/share-card.png' : '';
  } catch { return ''; }
};

let pages = [];
let shown = 0;

async function show(path) {
  const ticket = ++shown;
  const page = pages.find((p) => p.path === path);
  if (!page) return;
  say('Reading the page…');
  try {
    const res = await fetch(`../${page.path ? `${page.path}/` : ''}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`the page answered ${res.status}`);
    const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
    if (ticket !== shown) return;
    const title = tag(doc, 'og:title');
    if (!title) throw new Error('this page has no preview tags yet');
    ui.site.textContent = tag(doc, 'og:site_name');
    ui.title.textContent = title;
    ui.description.textContent = tag(doc, 'og:description');
    ui.image.src = ownImage(tag(doc, 'og:image'));
    ui.image.alt = tag(doc, 'og:image:alt');
    ui.url.textContent = tag(doc, 'og:url') || urlOf(page.path);
    $('bare-url').textContent = ui.url.textContent;
    ui.preview.hidden = false;
    say('This is what the link shows in chats and on social sites.', 'good');
    history.replaceState(null, '', `?page=${encodeURIComponent(page.path || 'home')}`);
  } catch (err) {
    if (ticket !== shown) return;
    ui.preview.hidden = true;
    say(`Could not read that page: ${err.message}. Try again.`, 'bad');
  }
}

async function start() {
  try {
    const res = await fetch('../tools.json', { cache: 'no-store' });
    if (!res.ok) throw new Error(`the list answered ${res.status}`);
    pages = pagesOf(await res.json());
  } catch (err) {
    say(`The list of pages did not load: ${err.message}. Reload to try again.`, 'bad');
    return;
  }
  ui.page.replaceChildren(...pages.map((p) => {
    const option = document.createElement('option');
    option.value = p.path;
    option.textContent = p.path ? p.title.replace(/ · Koinos Tools$/, '') : 'Home';
    return option;
  }));
  const asked = new URLSearchParams(location.search).get('page');
  const pick = asked === 'home' ? '' : pages.some((p) => p.path === asked) ? asked : '';
  ui.page.value = pick;
  ui.page.addEventListener('change', () => show(ui.page.value));
  show(pick);
}

start();
