// One page, three draws: raffle, Secret Santa, bracket. Shows one at a time, picked with the buttons at the top, with
// ?mode=santa, or by a shared link (a Secret Santa or bracket link opens its own part). Runs before the other scripts,
// so a link that scrolls to its part finds it open. Without this file, all three simply show under each other.

const MODES = Object.freeze({ raffle: 'section.app-card', santa: '#santa', bracket: '#bracket' });

/** The part a link opens: ?mode= first, then what kind of shared link it is, else the raffle. */
export function modeOf(search = '', hash = '') {
  const params = new URLSearchParams(search);
  const asked = params.get('mode');
  if (Object.hasOwn(MODES, asked ?? '')) return asked;
  return ['santa', 'bracket'].find((m) => params.has(m) || hash.startsWith(`#${m}`)) ?? 'raffle';
}

function show(mode) {
  for (const [m, part] of Object.entries(MODES)) document.querySelector(part).hidden = m !== mode;
  for (const b of document.querySelectorAll('#modes [data-mode]')) b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
}

if (typeof document !== 'undefined') {
  document.getElementById('modes').hidden = false;
  show(modeOf(location.search, location.hash));
  document.getElementById('modes').addEventListener('click', (e) => {
    const mode = e.target.closest?.('[data-mode]')?.dataset.mode;
    if (!mode) return;
    show(mode);
    // Remembered in the address, so a reload stays here. A shared link keeps its own address.
    const url = new URL(location.href);
    if (['hash', 'santa', 'bracket'].some((p) => url.searchParams.has(p))) return;
    url.searchParams.set('mode', mode);
    history.replaceState(null, '', url);
  });
}
