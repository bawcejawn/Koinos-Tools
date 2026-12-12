// Every A Few Pools link on Koinos Tools carries ref=tools (roadmap item 153, Carl 2026-12-09: "AFP ref" money idea).
// A Few Pools is Carl's own site: the tag lets it count the visitors Koinos Tools sends, month by month, on its side.
// Nothing is counted or stored here. Links that already name a ref (the picture book's ref=book, a swap link a
// person made for their own site) keep it. shell.js starts this on every page.

export const AFP_HOSTS = Object.freeze(['afewpools.com', 'www.afewpools.com']);
export const REF = 'tools';

/** The same link with ref=tools added when it goes to A Few Pools and names no ref yet; anything else unchanged. */
export function tagAfp(href, base = 'https://koinos-tools.pages.dev/') {
  let url;
  try { url = new URL(String(href ?? ''), base); } catch { return href; }
  if (url.protocol !== 'https:' || !AFP_HOSTS.includes(url.hostname) || url.username || url.password || url.port) return href;
  if (url.searchParams.has('ref')) return href;
  url.searchParams.set('ref', REF);
  return url.href;
}

function tagAnchor(a) {
  const href = a?.getAttribute?.('href');
  if (!href) return;
  const tagged = tagAfp(href, document.baseURI);
  if (tagged !== href) a.setAttribute('href', tagged);
}

/** Tag every link now, and any link a page makes later just before it is followed. */
export function startRefLinks(doc = document) {
  doc.querySelectorAll('a[href]').forEach(tagAnchor);
  const onPress = (e) => tagAnchor(e.target?.closest?.('a[href]'));
  // Capture, so the link is tagged before the browser follows it (click, middle click, keyboard Enter).
  for (const type of ['click', 'auxclick', 'pointerdown', 'keydown']) doc.addEventListener(type, onPress, true);
}
