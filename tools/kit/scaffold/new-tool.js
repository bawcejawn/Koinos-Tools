// The starter kit's generator: one command starts a new tool from pieces that already follow every
// rule of this repo, so it works and passes the guard tests from the first run.
//
//   npm run new-tool -- plan <id> --name "..." --icon 🧰 --tagline "..." --category wallet --summary "..."
//       adds a planned item at the end of the roadmap (site/tools.json and the README table).
//   npm run new-tool -- <id> [--type viewer|app] [--chapter <book chapter id>] [--dry-run]
//       builds a planned roadmap item: its page, code, tests, browser test (npm run full-check runs it), research note and
//       book page, and switches it to live (Carl's rule: live in the pull request that builds it).
//
// --topic <section id> picks the menu section in site/assets/topics.js (default: the first one of its group's category).
// --type viewer (default): a read-only page: an address box, a Check button and a report (stats, what
// it means, next steps). --type app: a page where people act: one app card with step cards (the shared
// step guide), a Connect Kondor step and a "Check before you sign" box; signing is left for the tool.
//
// Every spot that needs real words or code holds TODO(new-tool); tests/new-tool-todos.test.js lists
// them and fails until none is left. Nothing here reads keys, talks to a network or runs git.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CATEGORIES, KINDS, validateRegistry } from '../../../site/assets/registry.js';
import { FALLBACK } from '../../../site/assets/topics.js';
import * as T from './templates.js';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const TYPES = ['viewer', 'app'];
// The book chapter a new tool's page goes in, by its group (the tool's author moves it if a better one fits).
export const BOOK_CHAPTER = { wallet: 'market', create: 'your-coin', developer: 'builder', network: 'evening', trading: 'market', play: 'evening' };

export class KitError extends Error {}

// Words that end up in HTML, JS comments, YAML and the README table: one plain line each, no characters
// that could break out of any of them.
const UNSAFE = /[|`<>\\\r\n]|\$\{|\*\//;
export function unsafeFields(tool) {
  return ['name', 'tagline', 'summary', 'icon'].filter((k) => typeof tool[k] !== 'string' || UNSAFE.test(tool[k]));
}

export function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--dry-run') out.dryRun = true;
    else if (a.startsWith('--')) {
      const key = a.slice(2);
      if (!['type', 'chapter', 'topic', 'name', 'icon', 'tagline', 'category', 'summary', 'kind', 'root'].includes(key)) throw new KitError(`Unknown option ${a}`);
      if (i + 1 >= argv.length) throw new KitError(`${a} needs a value`);
      out[key] = argv[++i];
    } else out._.push(a);
  }
  return out;
}

const json = (text) => JSON.parse(text);
const writeJson = (obj) => `${JSON.stringify(obj, null, 2)}\n`;
const group = (category) => CATEGORIES.find((c) => c.id === category)?.short;
const lowerFirst = (s) => s.charAt(0).toLowerCase() + s.slice(1);

// A small file system over one repo folder: reads, and collects writes so a dry run changes nothing.
function repoFiles(root) {
  const pending = new Map();
  return {
    exists: (p) => pending.has(p) || existsSync(join(root, p)),
    read: (p) => pending.get(p) ?? readFileSync(join(root, p), 'utf8'),
    write: (p, text) => pending.set(p, text),
    pending,
    commit() {
      for (const [p, text] of pending) {
        mkdirSync(dirname(join(root, p)), { recursive: true });
        writeFileSync(join(root, p), text);
      }
    },
  };
}

// Inserts text before the first `end` that follows `start` (both must be found). Throws a plain error.
function insertBefore(text, start, end, insert, file) {
  const at = text.indexOf(start);
  if (at < 0) throw new KitError(`${file}: could not find "${start.trim()}"`);
  const stop = text.indexOf(end, at + start.length);
  if (stop < 0) throw new KitError(`${file}: could not find the end after "${start.trim()}"`);
  return text.slice(0, stop) + insert + text.slice(stop);
}

// ---- plan: add an item at the end of the roadmap ----

export function readmeRow(tool, order) {
  return `| ${order} | ${tool.number} | ${tool.name}: ${lowerFirst(tool.summary)} | ${group(tool.category)} | ${tool.kind} | ${tool.status} |`;
}

// The README "### Build order" list, written from buildOrder: "N. <icon> <name> (#<number>)", "(parked)" after a parked one.
export function writeBuildOrderList(readme, registry) {
  const lines = readme.split('\n');
  const heading = lines.indexOf('### Build order');
  if (heading < 0) return readme; // an older README without the list
  const next = lines.findIndex((l, i) => i > heading && /^#{2,3} /.test(l));
  const sectionEnd = next < 0 ? lines.length : next;
  const byId = new Map(registry.tools.map((t) => [t.id, t]));
  const list = (registry.buildOrder ?? []).map((id, i) => {
    const t = byId.get(id);
    return `${i + 1}. ${t.icon} ${t.name} (#${t.number})${t.parked ? ' (parked)' : ''}`;
  });
  const start = lines.findIndex((l, i) => i > heading && i < sectionEnd && /^1\. /.test(l));
  if (start < 0) {
    // An empty build order (Carl scrapped every unbuilt item, 2026-12-12): the list goes before "The same list drives ...".
    if (!list.length) return readme;
    const at = lines.findIndex((l, i) => i > heading && i < sectionEnd && /^The same list drives/.test(l));
    if (at < 0) throw new KitError('README.md: no place for the list under "### Build order"');
    lines.splice(at, 0, ...list, '');
    return lines.join('\n');
  }
  let end = start;
  while (end < lines.length && /^\d+\. /.test(lines[end])) end += 1;
  if (!list.length && lines[end] === '' && lines[start - 1] === '') end += 1; // no double blank line left behind
  lines.splice(start, end - start, ...list);
  return lines.join('\n');
}

// A new planned item goes at the end of buildOrder, before any parked ones (they stay last).
function withPlanned(order, id, tools) {
  if (!Array.isArray(order)) return order;
  const parked = new Set(tools.filter((t) => t.parked).map((t) => t.id));
  const at = order.findIndex((x) => parked.has(x));
  return at < 0 ? [...order, id] : [...order.slice(0, at), id, ...order.slice(at)];
}

export function planTool(files, args) {
  const [id] = args._;
  const registry = json(files.read('site/tools.json'));
  if (!ID.test(id ?? '')) throw new KitError('Give the new item an id: lowercase words joined by dashes, like "token-alerts".');
  if (registry.tools.some((t) => t.id === id)) throw new KitError(`"${id}" is already on the roadmap.`);
  for (const key of ['name', 'icon', 'tagline', 'category', 'summary']) if (!args[key]) throw new KitError(`plan needs --${key}`);
  const kind = args.kind ?? 'tool';
  const tool = {
    id,
    number: Math.max(...registry.tools.map((t) => t.number)) + 1,
    name: args.name.trim(),
    icon: args.icon.trim(),
    tagline: args.tagline.trim().replace(/\.$/, ''),
    kind,
    category: args.category,
    status: 'planned',
    summary: args.summary.trim(),
    page: null,
  };
  if (!tool.summary.endsWith('.')) tool.summary += '.';
  const bad = unsafeFields(tool);
  if (bad.length) throw new KitError(`--${bad.join(', --')}: one plain line, without | \` < > \\ \${ or */`);
  const next = { ...registry, tools: [...registry.tools, tool] };
  if (registry.buildOrder) next.buildOrder = withPlanned(registry.buildOrder, id, registry.tools);
  const problems = validateRegistry(next);
  if (!KINDS.includes(kind)) problems.push(`--kind must be one of ${KINDS.join(', ')}`);
  if (problems.length) throw new KitError(`The new item is not valid:\n- ${problems.join('\n- ')}`);
  files.write('site/tools.json', writeJson(next));
  const readme = files.read('README.md');
  const lines = readme.split('\n');
  const last = lines.map((l, i) => (/^\| \d+ \| \d+ \|/.test(l) ? i : -1)).filter((i) => i >= 0).pop();
  if (last === undefined) throw new KitError('README.md: no roadmap table found');
  lines.splice(last + 1, 0, readmeRow(tool, next.tools.length));
  files.write('README.md', writeBuildOrderList(lines.join('\n'), next));
  return tool;
}

// ---- build: scaffold a planned item and switch it to live ----

export function buildTool(files, args, { today = new Date().toISOString().slice(0, 10) } = {}) {
  const [id] = args._;
  const type = args.type ?? 'viewer';
  if (!TYPES.includes(type)) throw new KitError(`--type must be one of ${TYPES.join(', ')}`);
  if (!ID.test(id ?? '')) throw new KitError('Give the id of a planned roadmap item, like: npm run new-tool -- token-alerts');
  const registry = json(files.read('site/tools.json'));
  const index = registry.tools.findIndex((t) => t.id === id);
  if (index < 0) throw new KitError(`"${id}" is not on the roadmap. Plan it first: npm run new-tool -- plan ${id} --name ... (see tools/kit/README.md)`);
  const tool = registry.tools[index];
  if (tool.kind === 'upgrade') throw new KitError(`"${id}" upgrades ${tool.upgrades ?? 'another tool'}: build it inside that tool's folder, not as a new page.`);
  if (!['planned', 'building'].includes(tool.status)) throw new KitError(`"${id}" is ${tool.status}, not planned: nothing to build.`);
  for (const p of [`site/${id}/index.html`, `tools/${id}/`, `docs/research/${id}.md`]) if (files.exists(p)) throw new KitError(`${p} already exists: the kit never overwrites a file.`);
  const bad = unsafeFields(tool);
  if (bad.length) throw new KitError(`"${id}" has ${bad.join(', ')} with characters the kit will not copy into code (| \` < > \\ \${ */ or a line break): fix site/tools.json first.`);
  const chapter = args.chapter ?? BOOK_CHAPTER[tool.category];
  if (!ID.test(chapter ?? '')) throw new KitError('--chapter must be a book chapter id, like market');

  // New files.
  const src = `tools/${id}/src/${T.fileOf(id)}`;
  files.write(`site/${id}/index.html`, T.pageHtml(tool, type));
  files.write(`site/${id}/app.js`, T.appJs(tool, type));
  files.write(src, T.srcJs(tool, type));
  files.write(`tools/${id}/README.md`, T.readmeMd(tool, type));
  files.write(`tools/${id}/test/${id}.test.js`, T.unitTestJs(tool, type));
  files.write(`tools/${id}/test/site.test.js`, T.siteTestJs(tool, type));
  files.write(`tools/${id}/e2e/${id}.e2e.js`, T.e2eJs(tool, type));
  files.write(`docs/research/${id}.md`, T.researchMd(tool, today));

  // The roadmap: live, with its page (site/tools.json and the README row).
  const live = { ...tool, status: 'live', page: id };
  const tools = registry.tools.map((t, i) => (i === index ? live : t));
  const built = { ...registry, tools };
  if (Array.isArray(registry.buildOrder)) built.buildOrder = registry.buildOrder.filter((x) => x !== id); // live items leave it
  files.write('site/tools.json', writeJson(built));
  const readme = files.read('README.md');
  const rowStart = readme.split('\n').findIndex((l) => new RegExp(`^\\| \\d+ \\| ${tool.number} \\|`).test(l));
  if (rowStart < 0) throw new KitError(`README.md: no roadmap row for item ${tool.number}`);
  const lines = readme.split('\n');
  const cells = lines[rowStart].split(' | ');
  // cells: "| order", number, text, group, kind, "status |"
  cells[2] = `${cells[2].replace(/\s+$/, '')} [Page](https://koinos-tools.pages.dev/${id}/), [code](tools/${id}/)`;
  cells[cells.length - 1] = 'live |';
  lines[rowStart] = cells.join(' | ');
  files.write('README.md', writeBuildOrderList(lines.join('\n'), built));

  // npm script (npm run full-check runs every test:* script; there is no CI), CLAUDE.md command list.
  const pkg = json(files.read('package.json'));
  const script = `test:${id}`;
  if (pkg.scripts[script]) throw new KitError(`package.json already has ${script}`);
  pkg.scripts[script] = `node --test tools/${id}/e2e/${id}.e2e.js`;
  files.write('package.json', writeJson(pkg));
  const claude = files.read('CLAUDE.md');
  const words = type === 'app' ? 'the page in a browser with a stand-in Kondor and a pretend node' : 'the page in a browser, with a pretend node';
  files.write('CLAUDE.md', insertBefore(claude, '## Commands\n\n```sh\n', '```\n', `npm run ${script} # ${tool.name}: ${words} (needs Playwright's Chromium)\n`, 'CLAUDE.md'));

  // The page loads its code from site/lib (scripts/build-site.js copies these folders).
  const build = files.read('scripts/build-site.js');
  files.write('scripts/build-site.js', insertBefore(build, 'export const TOOL_SOURCES = [\n', '];', `  'tools/${id}/src',\n`, 'scripts/build-site.js'));

  // The research note, linked from the docs index.
  const docs = files.read('docs/README.md');
  const research = docs.indexOf('## Research\n');
  if (research < 0) throw new KitError('docs/README.md: no "## Research" section');
  const nextHeading = docs.indexOf('\n## ', research + 1);
  const end = nextHeading < 0 ? docs.replace(/\n*$/, '').length : nextHeading;
  const entry = `\n- [${tool.name}](research/${id}.md): ${T.TODO_MARK} what exists and how it is built (item ${tool.number}).`;
  files.write('docs/README.md', `${docs.slice(0, end).replace(/\n*$/, '')}${entry}\n${docs.slice(end).replace(/^\n*/, '\n')}`.replace(/\n*$/, '\n'));

  // App pages are checked by the app-card rules.
  if (type === 'app') {
    const guard = files.read('tests/tool-pages.test.js');
    files.write('tests/tool-pages.test.js', insertBefore(guard, 'const ACTION_PAGES = [', '];', `, '${id}'`, 'tests/tool-pages.test.js'));
  }

  // The site's search: a first line of plain words, from the name and tagline (add the words people would type).
  if (files.exists('site/assets/search.js')) {
    const search = files.read('site/assets/search.js');
    const at = search.indexOf('\n});', search.indexOf('export const WORDS'));
    if (at < 0) throw new KitError('site/assets/search.js has no WORDS list');
    if (!search.includes(`'${tool.id}': '`)) {
      const words = [...new Set(`${tool.name} ${tool.tagline}`.toLowerCase().replace(/[^a-z0-9@]+/g, ' ').trim().split(' '))].join(' ');
      files.write('site/assets/search.js', `${search.slice(0, at)}\n  '${tool.id}': '${words}',${search.slice(at)}`);
    }
  }
  // Home, the menus and the contents page: the tool goes in a section of one of the twelve categories (site/assets/topics.js),
  // the first of its group's own category unless --topic names another section of any category.
  let topic = null;
  if (files.exists('site/assets/topics.js')) {
    const topics = files.read('site/assets/topics.js');
    const start = topics.indexOf('export const TOPICS = {');
    const end = start < 0 ? -1 : topics.indexOf('\n};', start);
    if (end < 0) throw new KitError('site/assets/topics.js has no TOPICS list');
    const block = topics.slice(start, end);
    // A label is in single quotes, or double quotes when it has an apostrophe.
    const sections = [...block.matchAll(/\{ id: '([a-z-]+)', label: (?:'[^']*'|"[^"]*"), ids: \[[^\]]*\] \}/g)];
    const home = block.indexOf(`\n  ${FALLBACK[tool.category]}: [\n`);
    const hit = args.topic ? sections.find((m) => m[1] === args.topic) : sections.find((m) => home >= 0 && m.index > home);
    if (!hit) throw new KitError(`--topic must be a section of site/assets/topics.js: ${sections.map((m) => m[1]).join(', ')}`);
    topic = hit[1];
    const added = hit[0].replace(/\[([^\]]*)\]/, (_, ids) => `[${ids.trim() ? `${ids}, ` : ''}'${id}']`);
    files.write('site/assets/topics.js', topics.slice(0, start) + block.slice(0, hit.index) + added + block.slice(hit.index + hit[0].length) + topics.slice(end));
  }

  // The picture book: a page in the chapter for its group.
  const book = files.read('site/book/chapters.js');
  if (!new RegExp(`\\n    id: '${chapter}',\\n`).test(book)) throw new KitError(`The book has no chapter "${chapter}" (see site/book/chapters.js)`);
  files.write('site/book/chapters.js', insertBefore(book, `\n    id: '${chapter}',\n`, '\n    ],\n  },', `\n${T.bookPage(tool).replace(/\n$/, '')}`, 'site/book/chapters.js'));

  return { tool: live, type, chapter, topic, files: [...files.pending.keys()].sort() };
}

// The website's menus list live tools from a generated file (when the repo has it).
function refreshSiteMap(root) {
  const script = join(root, 'scripts/site-map.js');
  if (existsSync(script)) execFileSync(process.execPath, [script], { cwd: root, stdio: 'inherit' });
  // Link previews and the sitemap list every live page (search-previews, item 156).
  const previews = join(root, 'tools/search-previews/scripts/build.js');
  if (existsSync(previews)) execFileSync(process.execPath, [previews], { cwd: root, stdio: 'inherit' });
}

export function main(argv, { log = console.log } = {}) {
  const args = parseArgs(argv);
  const root = resolve(args.root ?? REPO);
  const files = repoFiles(root);
  if (args._[0] === 'plan') {
    args._.shift();
    const tool = planTool(files, args);
    if (!args.dryRun) files.commit();
    log(`${args.dryRun ? 'Would plan' : 'Planned'} item ${tool.number}: ${tool.name} (${tool.id}). Build it with: npm run new-tool -- ${tool.id}`);
    return tool;
  }
  const out = buildTool(files, args);
  if (args.dryRun) {
    log(`Would write:\n  ${out.files.join('\n  ')}`);
    return out;
  }
  files.commit();
  refreshSiteMap(root);
  log(`Started item ${out.tool.number}: ${out.tool.name} (${out.type} page, book chapter "${out.chapter}"${out.topic ? `, menu section "${out.topic}"` : ''}).
Changed or made:
  ${out.files.join('\n  ')}
Next:
  1. Fill every ${T.TODO_MARK} (npm test lists them), and draw its sign in site/assets/signs.js (until then it wears its category's).
  2. npm test, then npm run test:${out.tool.id}
  3. Check the page: npm run serve, then open http://localhost:8080/${out.tool.id}/`);
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    if (!(e instanceof KitError)) throw e;
    console.error(e.message);
    process.exitCode = 1;
  }
}
