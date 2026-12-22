// The finished thing beside the form: a <figure class="sample live"> that starts as an example and fills in with the
// person's own words as they type (My Koinos card, invoice, gift, tip button, Pay me link, split bill). It is a picture:
// nothing in it can be pressed, it reads no node and signs nothing. Text only (textContent).

/**
 * Calls draw() now and after every change in `form`. draw() returns true once the person typed something of their own:
 * the tag then changes from "Example" to the words in the figure's data-typed.
 */
export function live(form, figure, draw) {
  const tag = figure.querySelector('.sample-tag');
  const example = tag.textContent;
  const update = () => {
    const typed = draw() === true;
    figure.classList.toggle('typed', typed);
    tag.textContent = typed ? figure.dataset.typed ?? 'Yours so far' : example;
  };
  form.addEventListener('input', update);
  form.addEventListener('change', update);
  update();
  return update;
}

/** What was typed in a box, or the example when it is empty. */
export const typedOr = (id, example) => document.getElementById(id).value.trim() || example;

/** Was anything typed in one of these boxes? */
export const anyTyped = (...ids) => ids.some((id) => document.getElementById(id).value.trim() !== '');

/** A long address, short enough for a picture. */
export const shortAddress = (text) => (/^1\w{20,}$/.test(text) ? `${text.slice(0, 6)}…${text.slice(-4)}` : text);

/** An amount the way people type it: a plain number, or null when it is not one (yet). */
export function plainAmount(text) {
  const t = String(text).trim();
  return /^\d{1,20}(\.\d{1,18})?$/.test(t) && /[1-9]/.test(t) ? t : null;
}

/**
 * Two or more jobs on one page: <nav class="paths jobs"> tiles (data-name, aria-pressed) and parts with data-job="name".
 * One job shows at a time. Returns pick(name), for a link or a button that leads to another job.
 * (Pages with numbered steps use site/assets/wizard.js for this.)
 */
export function jobs(nav) {
  const tiles = [...nav.querySelectorAll('button[data-name]')];
  const parts = [...document.querySelectorAll('[data-job]')];
  const pick = (name) => {
    for (const t of tiles) t.setAttribute('aria-pressed', String(t.dataset.name === name));
    for (const p of parts) p.hidden = p.dataset.job !== name;
  };
  for (const t of tiles) t.addEventListener('click', () => pick(t.dataset.name));
  pick(tiles.find((t) => t.getAttribute('aria-pressed') === 'true')?.dataset.name ?? tiles[0].dataset.name);
  return pick;
}
