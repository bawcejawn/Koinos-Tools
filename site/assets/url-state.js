// Filters, search words, sorting and tabs live in the address, so a refresh, Back or a shared link shows the same view.
// Give it every value the page keeps; an empty one (or the page's usual choice, passed as '') leaves the address.
// The rest of the address stays as it is, also what is after # (a gift link holds its key there). Only for choices
// about what to show: never an amount, a note or anything typed into a box that signs.

/** The address with these values put in or taken out. Text in, text out (tests/url-state.test.js). */
export function withState(href, values) {
  const url = new URL(href);
  for (const [name, value] of Object.entries(values)) {
    const text = value === true ? '1' : String(value || '').trim().slice(0, 80);
    if (text) url.searchParams.set(name, text);
    else url.searchParams.delete(name);
  }
  return url.href;
}

/** Puts these values in this page's address, without a new step for the Back button. */
export function keepInAddress(values) {
  const next = withState(location.href, values);
  if (next !== location.href) history.replaceState(history.state, '', next);
}
