// Faster pages, at publish time only (the last step of every publish calls it: tools/search-previews/scripts/build.js
// feeds). The pages in the repo stay as people wrote them. Two changes to each page's <head>, neither changes what runs:
//  - the page's own scripts are named up front (<link rel="modulepreload">). A script that uses another script is only
//    found after it was read, so a page asked for its 20 to 50 files in up to 7 rounds, one after another: a second or
//    more on a phone. Named up front, they all come in one round.
//  - the big wallet library (koilib, 690 KB) no longer holds the page back: "defer" shows the page first. It still runs
//    before the page's own code, in the same order as before.
// No network, no new files, nothing outside this site.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

export const START = '<!-- page-speed -->';
export const END = '<!-- /page-speed -->';
const BLOCK = new RegExp(`\\n? *${START}[\\s\\S]*?${END}`);

const noComments = (code) => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

/** The files a script always loads (import ... from, export ... from, import '...'), never the ones it may load later. */
export function staticImports(code) {
  const out = [];
  for (const m of noComments(code).matchAll(/^\s*(?:import|export)\s*(?:[\w$\s{},*]+?\s*from\s*)?(['"])(\.{1,2}\/[^'"]+)\1/gm)) out.push(m[2]);
  return [...new Set(out)];
}

/** Every script `entries` need, beyond the entries themselves, nearest first. Files outside `site` or missing are left out. */
export function moduleGraph(site, entries) {
  const seen = new Set(entries);
  const queue = [...entries];
  const found = [];
  while (queue.length) {
    const file = queue.shift();
    if (!existsSync(file)) continue;
    for (const spec of staticImports(readFileSync(file, 'utf8'))) {
      const next = resolve(dirname(file), spec);
      if (seen.has(next) || !next.startsWith(resolve(site) + sep) || !existsSync(next)) continue;
      seen.add(next);
      found.push(next);
      queue.push(next);
    }
  }
  return found;
}

const SCRIPT = /<script\b([^>]*)><\/script>/g;
const srcOf = (attrs) => /\bsrc="([^"]+)"/.exec(attrs)?.[1] ?? '';
const isModule = (attrs) => /\btype="module"/.test(attrs);

/** One page, faster. Running it again gives the same page. */
export function speedUp(html, file, site) {
  const page = html.replace(BLOCK, '');
  const scripts = [...page.matchAll(SCRIPT)];
  const entries = scripts.filter((m) => isModule(m[1])).map((m) => srcOf(m[1])).filter((s) => s && !/^[a-z]+:|^\//i.test(s)).map((s) => resolve(dirname(file), s));
  if (!entries.length) return page;
  // Libraries before the page's first own script: defer keeps their order. Any later one is left alone.
  const firstModule = scripts.find((m) => isModule(m[1])).index;
  const deferred = page.replace(SCRIPT, (tag, attrs, at) => (
    at < firstModule && /^(?:\.\.?\/)+lib\/(?:long|koilib|kondor-js)\//.test(srcOf(attrs)) && !/\b(?:defer|async)\b/.test(attrs) ? tag.replace('<script', '<script defer') : tag));
  const links = moduleGraph(site, entries).map((f) => {
    const path = relative(dirname(file), f).split(sep).join('/');
    // The data- word keeps Cloudflare from also copying all of these into a header of every answer.
    return `  <link rel="modulepreload" href="${path.startsWith('.') ? path : `./${path}`}" data-page-speed>`;
  });
  if (!links.length) return deferred;
  // An import map must come before any module or preload: older browsers ignore the map otherwise, and the page's own
  // script never runs. So on a page with one, the names go right after it.
  const map = /<script\b[^>]*\btype="importmap"[^>]*>[\s\S]*?<\/script>/.exec(deferred);
  const at = map ? map.index + map[0].length : deferred.search(/\n[ \t]*<script\b/);
  if (at < 0) return deferred;
  return `${deferred.slice(0, at)}\n  ${START}\n${links.join('\n')}\n  ${END}${deferred.slice(at)}`;
}

/** Every page of the site (site/index.html and site/<page>/index.html). Returns how many changed. */
export function speedUpSite(site) {
  const files = [join(site, 'index.html'), ...readdirSync(site, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !['lib', 'assets', 'book'].includes(d.name)).map((d) => join(site, d.name, 'index.html'))].filter((f) => existsSync(f));
  let changed = 0;
  for (const file of files) {
    const before = readFileSync(file, 'utf8');
    const after = speedUp(before, file, site);
    if (after === before) continue;
    writeFileSync(file, after);
    changed += 1;
  }
  return changed;
}
