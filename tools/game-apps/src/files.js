// The list of files a game needs, with a fingerprint of each. The build writes one list per game to site/lib/game-apps/<id>.json, so
// an installed game can see that a new version was published, fetch the whole of it, check it, and use it.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { posix } from 'node:path';
import { GAMES } from './games.js';

const FOUND = {
  '.html': [/<(?:link|script|img)\b[^>]*?\b(?:href|src)="([^"]+)"/g],
  '.js': [/\bfrom\s*['"]([^'"]+)['"]/g, /\bimport\s*\(?\s*['"]([^'"]+)['"]/g],
  '.css': [/url\(\s*["']?([^"')]+)["']?\s*\)/g],
};
export const KINDS = /\.(html|js|css|svg|png|webp|woff2|webmanifest)$/;

// The build may put lib/ somewhere else than in the site folder.
const placed = (site, lib) => (file) => (file.startsWith('lib/') ? new URL(file.slice(4), lib) : new URL(file, site));

/** Every file the game's play page loads from this site, found by following its links: ['assets/dare.css', ...]. */
export function filesOf(site, id, lib = new URL('lib/', site)) {
  const seen = new Set();
  const where = placed(site, lib);
  const visit = (file) => {
    if (seen.has(file)) return;
    if (!KINDS.test(file)) throw new Error(`${id}: ${file} is not a kind of file an app can hold`);
    if (!existsSync(where(file))) throw new Error(`${id}: ${file} is missing (run "npm run build:site" first)`);
    seen.add(file);
    const text = (FOUND[posix.extname(file)] ?? []).length ? readFileSync(where(file), 'utf8') : '';
    for (const rule of FOUND[posix.extname(file)] ?? []) {
      for (const [, to] of text.matchAll(rule)) {
        if (/^data:/.test(to)) continue;
        if (/^[a-z]+:|^\/|[?#]/i.test(to)) throw new Error(`${id}: ${file} loads ${to}, which an app without internet can't`);
        const next = posix.join(posix.dirname(file), to);
        if (next.startsWith('..')) throw new Error(`${id}: ${file} loads ${to}, outside the site`);
        visit(next);
      }
    }
  };
  visit(`${id}/play/index.html`);
  return [...seen].sort();
}

/** { game, version, files: { path: sha256 } }. The version changes when any file does. */
export function listOf(site, id, lib = new URL('lib/', site)) {
  const files = {};
  for (const f of filesOf(site, id, lib)) files[f] = createHash('sha256').update(readFileSync(placed(site, lib)(f))).digest('hex');
  const version = createHash('sha256').update(JSON.stringify(files)).digest('hex').slice(0, 16);
  return { game: id, version, files };
}

/**
 * Writes every game's list to lib/game-apps/. Run by the build, and again as the very last thing of a publish, because publishing
 * still changes the pages (scripts/page-speed.js) and a list that doesn't match the published files would stop every update.
 */
export function writeLists(site, lib = new URL('lib/', site)) {
  const wrote = [];
  for (const { id } of GAMES.filter((g) => existsSync(new URL(`${g.id}/play/index.html`, site)))) {
    mkdirSync(new URL('game-apps/', lib), { recursive: true });
    writeFileSync(new URL(`game-apps/${id}.json`, lib), JSON.stringify(listOf(site, id, lib)));
    wrote.push(`game-apps/${id}.json`);
  }
  return wrote;
}
