// Shared pieces for pages that show a wallet's data (Carl, 2026-12-06: "bland, confusing, I don't
// understand what I'm doing"). Every result opens with big numbers (stats), one plain "What this
// means" line, and the next things a person can do (buttons). Things A Few Pools does (swaps,
// liquidity, pools, escrow, cross-chain) link there, in a new tab, tagged ref=tools.
// Plain DOM only: every text is set with textContent.

export const AFP = 'https://afewpools.com/';

/**
 * Drop missing pieces before they go on the page. The browser turns a null argument into the
 * visible word "null" (two in a row become "nullnull").
 */
export function keepNodes(...children) {
  return children.filter((child) => child != null);
}

/** A link to A Few Pools, tagged so A Few Pools can see the visit came from here. */
export function afpUrl(path = '', params = {}) {
  const url = new URL(path.replace(/^\//, ''), AFP);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  url.searchParams.set('ref', 'tools');
  return url.href;
}

// The tokens A Few Pools' swap page takes by symbol (read from afewpools.com/embed.html, 2026-12-06).
export const AFP_TOKENS = ['KOIN', 'VHP', 'vETH', 'vUSDT', 'vUSDC', 'UP', 'RLE', 'KOINDX'];
const official = (s) => AFP_TOKENS.find((t) => t.toLowerCase() === String(s ?? '').toLowerCase()) ?? null;

/** A Few Pools swap page, with the pair filled in when both are tokens it lists (else just the page). */
export function afpSwap(from, to, amount) {
  const a = official(from);
  const b = official(to);
  if (!a || !b || a === b) return afpUrl('swap.html');
  return afpUrl('swap.html', { from: a, to: b, amount: /^\d{1,12}(\.\d{1,8})?$/.test(String(amount ?? '')) ? amount : undefined });
}

function make(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'text') node.textContent = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...kids.filter((k) => k !== null && k !== undefined));
  return node;
}

const TONES = ['good', 'warn', 'bad', 'info'];
const tone = (t) => (TONES.includes(t) ? t : 'info');

/** Big numbers: [{ value, label, tone }] -> div.stat-row. */
export function stats(items) {
  return make('div', { class: 'stat-row' }, ...items.map((s) => make('div', { class: `stat stat-${tone(s.tone)}` },
    make('span', { class: 'stat-value', text: String(s.value) }),
    make('span', { class: 'stat-label', text: String(s.label) }))));
}

/** One plain line that says what the numbers mean for this person. */
export function meaning(text, t = 'info') {
  return make('p', { class: `meaning meaning-${tone(t)}` }, make('strong', { text: 'What this means: ' }), String(text));
}

/**
 * The next things to do: [{ label, href, onClick, primary, external }]. A link to another site opens in
 * a new tab with no referrer details beyond the ref tag. A button with onClick runs on this page.
 */
export function actions(list) {
  const row = make('div', { class: 'next-actions' });
  for (const a of list) {
    if (!a) continue;
    const cls = a.primary ? 'button' : 'button secondary';
    if (a.onClick) {
      const b = make('button', { type: 'button', class: a.primary ? '' : 'secondary', text: a.label });
      if (a.id) b.id = a.id;
      b.addEventListener('click', a.onClick);
      row.append(b);
      continue;
    }
    const external = a.external ?? /^https?:/.test(a.href);
    row.append(make('a', { class: cls, href: a.href, text: a.label, target: external ? '_blank' : null, rel: external ? 'noopener' : null }));
  }
  return row;
}

/** Fills `box` with stats, the meaning line and the actions. Returns the box. */
// `says` explains the result in a helpful way; a warning that matters goes in `careful`, a line of its own.
export function report(box, { items = [], says = '', mood = 'info', careful = '', next = [] } = {}) {
  if (!box) return box;
  box.classList.add('report');
  box.replaceChildren(
    says ? meaning(says, mood) : '', // the answer in words first, then the numbers behind it
    careful ? make('p', { class: 'meaning meaning-bad careful' }, make('strong', { text: 'Careful: ' }), String(careful)) : '',
    items.length ? stats(items) : '',
    next.length ? actions(next) : '');
  return box;
}

/** Thousands separators for a plain decimal string (no rounding): "12345.5" -> "12,345.5". */
export function nice(text) {
  const [whole, frac] = String(text).split('.');
  const sign = whole.startsWith('-') ? '-' : '';
  const digits = whole.replace('-', '').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}${digits}${frac ? `.${frac}` : ''}`;
}
