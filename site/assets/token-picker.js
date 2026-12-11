// "Pick from the token list" for any token box (upgrade pass, 2026-12-11): typing a name or symbol suggests the
// verified tokens; picking one puts its address in the box. Reads only this site's own token list. Every value is
// checked and set as text (option value and label), never as HTML.
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;

/** Suggestions for an input: [{ value: address, label: 'SYMBOL · Name' }] from a token list (pure). */
export function tokenSuggestions(list, max = 200) {
  const tokens = Array.isArray(list?.tokens) ? list.tokens : [];
  return tokens
    .filter((t) => ADDRESS.test(String(t?.address ?? '')))
    .slice(0, max)
    .map((t) => ({ value: t.address, label: `${String(t.symbol ?? '?').slice(0, 16)} · ${String(t.name ?? '').slice(0, 40)}` }));
}

/** Gives `input` a list of the verified tokens. Quietly does nothing if the list can't be read. */
export async function addTokenPicker(input, { url = new URL('../token-list/mainnet.json', location.href).href } = {}) {
  if (!input) return;
  try {
    const res = await fetch(url, { cache: 'no-cache' });
    const list = await res.json();
    const box = document.createElement('datalist');
    box.id = `${input.id}-tokens`;
    box.append(...tokenSuggestions(list).map((s) => Object.assign(document.createElement('option'), s)));
    input.after(box);
    input.setAttribute('list', box.id);
    if (input.placeholder === '1...') input.placeholder = '1... or type a name like UP';
  } catch { /* the box still takes an address */ }
}
