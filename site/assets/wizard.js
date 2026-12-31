// Guided steps for action pages. A page whose tool is an app card with step cards
// (section.steps-app > section.step-card, each opening with its numbered heading) becomes a wizard:
// one step at a time, a progress bar, a row of step buttons to jump anywhere, and Back / Next.
// Nothing is removed: every field stays in the page, so a step can be left half done and come back
// to. ?steps=all shows every step at once (tests and people who prefer it); ?step=3 opens step 3.
// A card with data-wizard-param="a b" opens first when the link has one of those parameters (a shared
// link to a vote opens the votes step). An element with data-wizard-go (a review box, a share link)
// opens its step when the page fills or shows it right after a click, so a result is never hidden.
// Jobs: a page where different people come for different things (vote, ask, set up) opens with
// <nav class="paths jobs"> of <button class="path-tile" data-steps="1 3">: nothing else shows until one is picked, then
// only that job's steps, counted "Step 1 of 2". An element with data-job="vote ask" shows only for those jobs
// (each button's data-name). A link to a step or a vote picks the job that holds it.
// A step that must be filled in first: data-wizard-needs="id id" on its card, with data-wizard-needs-say="Open a wallet
// first." Next stays put and says it while one of those is empty or hidden. The step buttons still go anywhere.
// Text only: headings are read with textContent and written back with textContent.

import { keepInAddress } from './url-state.js';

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
  const jobs = [...app.querySelectorAll(':scope > nav.jobs button[data-steps]')].map((button) => ({
    button, name: button.dataset.name, steps: button.dataset.steps.split(/\s+/).map((n) => Number(n) - 1).filter((n) => cards[n]),
  }));
  let route = cards.map((_, i) => i); // the steps of the picked job, in order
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

  const rows = cards.map((card) => {
    card.querySelector('h2, h3')?.setAttribute('tabindex', '-1');
    const row = make('div', { class: 'wizard-buttons' });
    card.append(row);
    return row;
  });
  // Is what this step asks for there? If not, say so beside the button and go to the first empty box.
  function ready(card, row) {
    const missing = (card.dataset.wizardNeeds ?? '').split(/\s+/).filter(Boolean).map((id) => document.getElementById(id)).find((el) => {
      if (!el || el.closest('[data-job][hidden]')) return false; // a page's typo, or a part for another job, must not trap anyone
      if (el.matches('input, select, textarea')) return !el.value.trim();
      return el.hidden || !el.textContent.trim();
    });
    row.querySelector('.wizard-missing')?.remove();
    if (!missing) return true;
    row.append(make('p', { class: 'wizard-missing', role: 'alert' }, card.dataset.wizardNeedsSay || 'Fill in this step first.'));
    if (missing.matches('input, select, textarea')) missing.focus();
    return false;
  }
  function drawRoute() {
    route.forEach((k, at) => { chipButtons[k].querySelector('.n').textContent = String(at + 1); });
    chipButtons.forEach((b, k) => { b.parentElement.hidden = !route.includes(k); });
    bar.max = route.length;
    count.hidden = bar.hidden = chips.hidden = route.length < 2; // "Step 1 of 1" tells nobody anything
    rows.forEach((row, k) => {
      const at = route.indexOf(k);
      const buttons = [];
      if (at > 0) {
        const back = make('button', { type: 'button', class: 'secondary' }, `← Back: ${titles[route[at - 1]]}`);
        back.addEventListener('click', () => show(route[at - 1], true));
        buttons.push(back);
      }
      if (at >= 0 && at < route.length - 1) {
        const next = make('button', { type: 'button', class: 'next' }, `Next: ${titles[route[at + 1]]} →`);
        next.addEventListener('click', () => { if (ready(cards[k], row)) show(route[at + 1], true); });
        buttons.push(next);
      }
      row.replaceChildren(...buttons);
    });
  }
  function pickJob(job) {
    for (const j of jobs) j.button.setAttribute('aria-pressed', String(j === job));
    route = job ? job.steps : cards.map((_, i) => i);
    for (const part of app.querySelectorAll('[data-job]')) part.hidden = Boolean(job) && !part.dataset.job.split(/\s+/).includes(job.name);
    if (jobs.length) nav.hidden = !job;
    drawRoute();
  }
  for (const job of jobs) job.button.addEventListener('click', () => { pickJob(job); show(job.steps[0], true); keepInAddress({ job: job.name }); });

  let current = 0;
  function show(i, moved) {
    current = Math.max(0, Math.min(cards.length - 1, i));
    if (jobs.length && (nav.hidden || !route.includes(current))) pickJob(jobs.find((j) => j.steps.includes(current)));
    const at = route.indexOf(current);
    cards.forEach((card, k) => { card.hidden = k !== current; });
    chipButtons.forEach((b, k) => {
      if (k === current) b.setAttribute('aria-current', 'step');
      else b.removeAttribute('aria-current');
      b.classList.toggle('done', route.includes(k) && route.indexOf(k) < at);
    });
    count.textContent = `Step ${at + 1} of ${route.length}: ${titles[current]}`;
    bar.value = at + 1;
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
  // two parameters: the later step is the more specific one
  const linked = cards.findLastIndex((c) => (c.dataset.wizardParam ?? '').split(/\s+/).some((name) => name && params.has(name)));
  const first = Number.isInteger(asked) && asked >= 1 ? asked - 1 : linked;
  pickJob(null);
  if (jobs.length && first < 0) cards.forEach((card) => { card.hidden = true; }); // the choices come first
  else show(Math.max(first, 0), false);
  // ?job=vote: the job picked before a refresh, from its first step (what was typed is gone, so not half way).
  const again = first < 0 && jobs.find((j) => j.name === params.get('job'));
  if (again) { pickJob(again); show(again.steps[0], false); }
  openTarget();
  return { show, get current() { return current; }, titles };
}

startWizard();
