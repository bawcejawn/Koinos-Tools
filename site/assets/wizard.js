// Guided steps for action pages. A page whose tool is an app card with step cards
// (section.steps-app > section.step-card, each opening with its numbered heading) becomes a wizard:
// one step at a time, a progress bar, a row of step buttons to jump anywhere, and Back / Next.
// Nothing is removed: every field stays in the page, so a step can be left half done and come back
// to. ?steps=all shows every step at once (tests and people who prefer it); ?step=3 opens step 3.
// A card with data-wizard-param="a b" opens first when the link has one of those parameters (a shared
// link to a vote opens the votes step). An element with data-wizard-go (a review box, a share link)
// opens its step when the page fills or shows it right after a click, so a result is never hidden.
// Text only: headings are read with textContent and written back with textContent.

const app = document.querySelector('section.steps-app');
const cards = app ? [...app.querySelectorAll(':scope > section.step-card')] : [];
const params = new URLSearchParams(location.search);

const titleOf = (card) => (card.querySelector('h2, h3')?.textContent ?? '').trim().replace(/^\d+\.\s*/, '');

function make(tag, props = {}, text = '') {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) node.setAttribute(k, v);
  if (text) node.textContent = text;
  return node;
}

export function startWizard() {
  if (cards.length < 2 || params.get('steps') === 'all') return null;
  app.classList.add('wizard');
  const titles = cards.map(titleOf);
  const nav = make('nav', { class: 'wizard-nav', 'aria-label': 'Steps' });
  const count = make('p', { class: 'wizard-count', 'aria-live': 'polite' });
  const bar = make('progress', { max: String(cards.length), value: '1' });
  const chips = make('ol', { class: 'wizard-chips' });
  const chipButtons = titles.map((title, i) => {
    const li = make('li');
    const b = make('button', { type: 'button', class: 'chip' });
    b.append(make('span', { class: 'n', 'aria-hidden': 'true' }, String(i + 1)), ` ${title}`);
    b.addEventListener('click', () => show(i, true));
    li.append(b);
    chips.append(li);
    return b;
  });
  nav.append(count, bar, chips);
  cards[0].before(nav);

  cards.forEach((card, i) => {
    const heading = card.querySelector('h2, h3');
    heading?.setAttribute('tabindex', '-1');
    const row = make('div', { class: 'wizard-buttons' });
    if (i > 0) {
      const back = make('button', { type: 'button', class: 'secondary' }, `← Back: ${titles[i - 1]}`);
      back.addEventListener('click', () => show(i - 1, true));
      row.append(back);
    }
    if (i < cards.length - 1) {
      const next = make('button', { type: 'button', class: 'next' }, `Next: ${titles[i + 1]} →`);
      next.addEventListener('click', () => show(i + 1, true));
      row.append(next);
    }
    card.append(row);
  });

  let current = 0;
  function show(i, moved) {
    current = Math.max(0, Math.min(cards.length - 1, i));
    cards.forEach((card, k) => { card.hidden = k !== current; });
    chipButtons.forEach((b, k) => {
      if (k === current) b.setAttribute('aria-current', 'step');
      else b.removeAttribute('aria-current');
      b.classList.toggle('done', k < current);
    });
    count.textContent = `Step ${current + 1} of ${cards.length}: ${titles[current]}`;
    bar.value = current + 1;
    if (moved) {
      nav.scrollIntoView({ block: 'start', behavior: 'smooth' });
      cards[current].querySelector('h2, h3')?.focus({ preventScroll: true });
    }
  }

  // A link to something inside a step (#id) opens that step.
  const openTarget = () => {
    const id = location.hash.slice(1);
    const el = id ? document.getElementById(id) : null;
    const k = el ? cards.findIndex((c) => c.contains(el)) : -1;
    if (k >= 0) show(k, false);
  };
  window.addEventListener('hashchange', openTarget);

  // A result shown after a click opens its step.
  let clickedAt = -Infinity;
  // A remembered wallet reconnecting the page on load (wallet.js) is not the person's click.
  app.addEventListener('click', (e) => { if (!e.walletRestore) clickedAt = performance.now(); }, true);
  const visible = (el) => !el.closest('[hidden]:not(section.step-card)') && el.childNodes.length > 0;
  const watch = new MutationObserver((records) => {
    if (performance.now() - clickedAt > 120_000) return;
    for (const r of records) {
      const go = r.target.closest?.('[data-wizard-go]') ?? r.target.parentElement?.closest('[data-wizard-go]');
      if (!go || !visible(go)) continue;
      const k = cards.findIndex((c) => c.contains(go));
      if (k >= 0 && k !== current) { show(k, true); return; }
    }
  });
  for (const go of app.querySelectorAll('[data-wizard-go]')) {
    watch.observe(go, { attributes: true, attributeFilter: ['hidden'], childList: true, subtree: true, characterData: true });
  }

  const asked = Number.parseInt(params.get('step') ?? '', 10);
  const linked = cards.findIndex((c) => (c.dataset.wizardParam ?? '').split(/\s+/).some((name) => name && params.has(name)));
  show(Number.isInteger(asked) && asked >= 1 ? asked - 1 : Math.max(linked, 0), false);
  openTarget();
  return { show, get current() { return current; }, titles };
}

startWizard();
