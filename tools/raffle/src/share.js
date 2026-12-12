// Giveaway picker, no wallet needed (roadmap item 157, an upgrade of the raffle): the entry list packed into the
// check link, so anyone who opens the link gets the same winners with one press, no list file to load.
// The list goes after "#" in the link: browsers never send that part to any server.
// Runs in Node.js 22+ and the browser (CompressionStream).

export const MAX_LINK = 7000; // characters; longer links get cut by some chat apps, so post the list file instead
export const MAX_LIST_BYTES = 5 * 1024 * 1024; // what an opened link may unpack to

const b64url = (bytes) => {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64url = (text) => {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) throw new Error('The list in this link is damaged. Ask the host for the list file.');
  const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};

async function through(stream, bytes, limit = Infinity) {
  const out = [];
  let size = 0;
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw new Error('The list in this link is too big. Ask the host for the list file.');
    }
    out.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const part of out) { all.set(part, at); at += part.length; }
  return all;
}

/** The canonical list (sorted, a newline after each entry) packed for a link: deflate, then base64url. */
export async function packList(canonical) {
  return b64url(await through(new CompressionStream('deflate-raw'), new TextEncoder().encode(String(canonical))));
}

/** The list text from a packed link part. Throws plain words for a damaged or oversized list. */
export async function unpackList(packed) {
  try {
    const bytes = await through(new DecompressionStream('deflate-raw'), fromB64url(String(packed ?? '')), MAX_LIST_BYTES);
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (e) {
    if (/too big|damaged/.test(e.message)) throw e;
    throw new Error('The list in this link is damaged. Ask the host for the list file.');
  }
}

/** The check link with the list inside, or null when it would be too long for chats (then post the list file). */
export async function linkWithList(link, canonical) {
  const u = new URL(link);
  u.hash = `list=${await packList(canonical)}`;
  return u.href.length <= MAX_LINK ? u.href : null;
}

/** The packed list from a page address's "#list=..." part, or null. */
export function listFromHash(hash) {
  const m = /^#list=([A-Za-z0-9_-]{1,20000})$/.exec(String(hash ?? ''));
  return m ? m[1] : null;
}
