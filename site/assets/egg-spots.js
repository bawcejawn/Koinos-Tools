// Refillable easter eggs (item 128): draws a small 🥚 on a page when this site's egg basket has an egg hiding there.
// It reads only egg-hunt/eggs.json from this site (made every 30 minutes by the Pages build, read only), never a
// node, and never the wallet. Text only. Tapping the egg opens the egg hunt page on that egg.
// Loaded by site/assets/wallet.js on every page.

// No imports: every page loads this, so it must not depend on site/lib.

const plain = (s, max) => String(s ?? '').replace(/[^\x20-\x7e]/g, '?').slice(0, max);

/** Checks the site eggs file before using it (it comes from this site, but a page trusts nothing). */
export function checkEggsFile(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.eggs)) return [];
  return data.eggs.slice(0, 200).filter((e) => /^\d{1,10}$/.test(String(e?.id)) && /^\/[A-Za-z0-9\-_./]{0,79}$/.test(String(e?.page)))
    .map((e) => ({ id: String(e.id), page: String(e.page), title: plain(e.title, 40) }));
}

/** Does a site path (like /mana-calculator/ or /mana-calculator/index.html) match a page? */
export function samePage(path, page) {
  const norm = (p) => `/${String(p).replace(/index\.html$/, '').replace(/^\/+|\/+$/g, '')}/`.replace(/\/+/g, '/');
  return norm(path) === norm(page);
}

const ROOT = new URL('../', import.meta.url); // the site's root folder (site/)

/** The site path of this page, relative to the site root, like /mana-calculator/. */
export function sitePath(pathname = location.pathname, root = ROOT.pathname) {
  return pathname.startsWith(root) ? `/${pathname.slice(root.length)}` : pathname;
}

// A stable spot per egg: after one of the page's sections or paragraphs, picked by the egg's number.
function spotFor(main, id) {
  const spots = [...main.querySelectorAll('section, p, details')].filter((n) => !n.closest('.app-card, .about-box, nav, header'));
  if (!spots.length) return null;
  return spots[Number(id) % spots.length];
}

export async function placeEggs() {
  if (document.body.classList.contains('book') || document.body.classList.contains('book-page')) return;
  const csp = document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content ?? '';
  const connect = /connect-src ([^;]*)/.exec(csp);
  if (csp && !(connect ? /'self'/.test(connect[1]) : /default-src [^;]*'self'/.test(csp))) return; // this page may read nothing from its own site
  const main = document.querySelector('body > main');
  if (!main) return;
  let eggs;
  try {
    const res = await fetch(new URL('egg-hunt/eggs.json', ROOT), { cache: 'no-cache' });
    if (!res.ok) return;
    eggs = checkEggsFile(await res.json());
  } catch {
    return; // no eggs today
  }
  const here = sitePath();
  for (const egg of eggs.filter((e) => samePage(here, e.page) && !samePage(here, '/egg-hunt/'))) {
    const link = document.createElement('a');
    link.href = new URL(`egg-hunt/?egg=${egg.id}`, ROOT).href;
    link.textContent = '🥚';
    link.title = 'You found an egg!';
    link.setAttribute('aria-label', `A hidden egg: ${egg.title}`);
    const p = document.createElement('p');
    p.className = 'egg hunt-egg';
    p.dataset.egg = egg.id;
    p.append(link);
    const spot = spotFor(main, egg.id);
    if (spot) spot.after(p);
    else main.append(p);
  }
}

if (typeof document !== 'undefined') placeEggs();
