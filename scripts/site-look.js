// Puts the look on every page (site/assets/look.css), so no page is written by hand and a page has its colour before any
// script runs: the stylesheet and its font in <head>, the page's category on <body data-cat="...">, and on Home the
// twelve category tiles with their number of tools. `node scripts/site-map.js` runs it too, so a new tool is counted.
//   node scripts/site-look.js          write
//   node scripts/site-look.js --check  say what is out of step (tests/site-look.test.js)
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GROUPS, categoryOf } from '../site/assets/topics.js';
import { SIGNS } from '../site/assets/signs.js';

const site = new URL('../site/', import.meta.url);
// Pages with a look of their own.
const OWN_LOOK = new Set(['assets', 'book', 'lib', 'sign-preview']);

/** One page with the look put on: `cat` is a category id, or null for a page that is no tool (it wears the first colour). */
export function withLook(html, cat) {
  if (!/href="([^"]*)assets\/style\.css"/.test(html)) return html;
  let out = html.replace(/\n *<link rel="stylesheet" href="[^"]*assets\/look\.css">/g, '')
    .replace(/( *)<link rel="stylesheet" href="([^"]*)assets\/style\.css">/, '$&\n$1<link rel="stylesheet" href="$2assets/look.css">');
  if (!/font-src/.test(out)) out = out.replace(/(http-equiv="Content-Security-Policy" content="[^"]*?style-src [^;]*;)/, "$1 font-src 'self';");
  return out.replace(/<body([^>]*)>/, (_, attrs) => `<body${attrs.replace(/ data-cat="[^"]*"/, '')}${cat ? ` data-cat="${cat}"` : ''}>`);
}

const text = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
export function categoryTiles(tools) {
  return GROUPS.map((g) => {
    const n = tools.filter((t) => categoryOf(t) === g.id).length;
    const [lines, fill] = SIGNS[g.id];
    return `          <li><a href="contents/?group=${g.id}" data-cat="${g.id}"><strong>${text(g.label)}</strong><span class="sub">${text(g.blurb)}</span><span class="n">${n} ${n === 1 ? 'tool' : 'tools'}</span><svg class="sign" viewBox="0 0 24 24" aria-hidden="true"><path class="sign-fill" d="${fill}"/><path class="sign-line" d="${lines}"/></svg></a></li>`;
  }).join('\n');
}
const TILES = /(<ul class="cats">)[\s\S]*?( *<\/ul>)/;

/** Every page that wears the look: [{ file, html, want }]. */
export function pages(tools) {
  const names = ['index.html', '404.html', ...readdirSync(site, { withFileTypes: true }).filter((d) => d.isDirectory() && !OWN_LOOK.has(d.name)).map((d) => `${d.name}/index.html`)];
  return names.flatMap((file) => {
    let html;
    try { html = readFileSync(new URL(file, site), 'utf8').replace(/\r\n/g, '\n'); } catch { return []; }
    const tool = tools.find((t) => `${t.page}/index.html` === file);
    let want = withLook(html, tool ? categoryOf(tool) : null);
    if (file === 'index.html') want = want.replace(TILES, (_, a, b) => `${a}\n${categoryTiles(tools)}\n${b}`);
    return [{ file, html, want }];
  });
}

export function writeLook(tools, { check = false } = {}) {
  const off = pages(tools).filter((p) => p.html !== p.want);
  if (!check) for (const p of off) writeFileSync(new URL(p.file, site), p.want);
  return off.map((p) => p.file);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { TOOLS } = await import('../site/assets/site-map.js');
  const check = process.argv.includes('--check');
  const off = writeLook(TOOLS, { check });
  console.log(off.length ? `${check ? 'Out of step' : 'Wrote'}: ${off.join(', ')}` : 'Every page wears the look.');
  if (check && off.length) process.exitCode = 1;
}
