// The starter kit's generator, on a copy of the repo files it changes (fast; the full proof that a new
// tool passes every guard test and its own browser test is `npm run test:kit`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { validateRegistry } from '../../../site/assets/registry.js';
import { BOOK_CHAPTER, buildTool, main, parseArgs, planTool } from '../scaffold/new-tool.js';
import { TODO_MARK } from '../scaffold/templates.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const CHANGED = ['site/tools.json', 'README.md', 'package.json', 'CLAUDE.md', 'scripts/build-site.js',
  'docs/README.md', 'tests/tool-pages.test.js', 'site/book/chapters.js', 'site/book/art.js', 'site/assets/topics.js'];

function copy(t) {
  const dir = mkdtempSync(join(tmpdir(), 'kit-'));
  for (const f of CHANGED) cpSync(join(ROOT, f), join(dir, f), { recursive: true });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const read = (p) => readFileSync(join(dir, p), 'utf8');
  return { dir, read, run: (...argv) => main([...argv, '--root', dir], { log: () => {} }) };
}

const PLAN = ['--name', 'Kit check', '--icon', '🧪', '--tagline', 'A tool made by the kit test', '--category', 'wallet',
  '--summary', "Shows a wallet's Mana and the latest block, read only, to prove the starter kit works"];

test('plan adds a planned item at the end, numbered after the last, in tools.json and the README', (t) => {
  const r = copy(t);
  const before = JSON.parse(r.read('site/tools.json')).tools;
  r.run('plan', 'kit-check', ...PLAN);
  const tools = JSON.parse(r.read('site/tools.json')).tools;
  const item = tools.at(-1);
  assert.equal(tools.length, before.length + 1);
  assert.deepEqual(item, {
    id: 'kit-check', number: Math.max(...before.map((x) => x.number)) + 1, name: 'Kit check', icon: '🧪',
    tagline: 'A tool made by the kit test', kind: 'tool', category: 'wallet', status: 'planned',
    summary: "Shows a wallet's Mana and the latest block, read only, to prove the starter kit works.", page: null,
  });
  assert.deepEqual(validateRegistry({ tools }), []);
  const rows = r.read('README.md').split('\n').filter((l) => /^\| \d+ \| \d+ \|/.test(l));
  assert.equal(rows.at(-1), `| ${tools.length} | ${item.number} | Kit check: shows a wallet's Mana and the latest block, read only, to prove the starter kit works. | Wallet | tool | planned |`);
});

test('plan puts the item in the build order before the parked ones; build takes it out again, README list too', (t) => {
  const r = copy(t);
  const orderOf = () => JSON.parse(r.read('site/tools.json')).buildOrder;
  const listed = () => [...(r.read('README.md').split('### Build order')[1].split('\n## ')[0]).matchAll(/^\d+\. .*?#(\d+)\b/gm)].map((m) => Number(m[1]));
  const numberOf = (id) => JSON.parse(r.read('site/tools.json')).tools.find((x) => x.id === id).number;
  const before = orderOf();
  r.run('plan', 'kit-check', ...PLAN);
  const planned = orderOf();
  const parked = JSON.parse(r.read('site/tools.json')).tools.filter((x) => x.parked).map((x) => x.id);
  assert.deepEqual(planned.filter((id) => id !== 'kit-check'), before);
  assert.equal(planned.indexOf('kit-check'), planned.length - 1 - parked.length, 'last, but before the parked ones');
  assert.deepEqual(listed(), planned.map(numberOf), 'the README list follows');
  assert.match(r.read('README.md'), new RegExp(`^${planned.length - parked.length}\\. 🧪 Kit check \\(#${numberOf('kit-check')}\\)$`, 'm'));
  r.run('kit-check');
  assert.deepEqual(orderOf(), before, 'a live item leaves the build order');
  assert.deepEqual(listed(), before.map(numberOf));
  assert.deepEqual(validateRegistry(JSON.parse(r.read('site/tools.json'))), []);
});

test('plan refuses a duplicate, a bad id, a missing field and invalid values', (t) => {
  const r = copy(t);
  assert.throws(() => r.run('plan', 'wallet-proof', ...PLAN), /already on the roadmap/);
  assert.throws(() => r.run('plan', 'Bad_Id', ...PLAN), /lowercase words/);
  assert.throws(() => r.run('plan', 'kit-x', '--name', 'X'), /needs --icon/);
  assert.throws(() => r.run('plan', 'kit-x', ...PLAN.slice(0, 6), '--category', 'nope', ...PLAN.slice(8)), /category must be one of/);
  assert.throws(() => r.run('plan', 'kit-x', ...PLAN, '--tagline', 'x'.repeat(80)), /tagline must be at most 70/);
  assert.throws(() => r.run('plan', 'kit-x', ...PLAN, '--kind', 'nope'), /kind must be one of/);
  for (const bad of ['A | B', 'x <script>', 'a `b`', 'a ${b}', 'end */', 'two\nlines', 'back\\slash']) {
    assert.throws(() => r.run('plan', 'kit-x', ...PLAN, '--name', bad), /one plain line/, bad);
  }
  assert.throws(() => parseArgs(['--rm', 'x']), /Unknown option/);
  assert.throws(() => parseArgs(['--name']), /needs a value/);
});

test('build a viewer: every file, the roadmap switched to live, script, docs and book page', (t) => {
  const r = copy(t);
  r.run('plan', 'kit-check', ...PLAN);
  r.run('kit-check');
  for (const f of ['site/kit-check/index.html', 'site/kit-check/app.js', 'tools/kit-check/README.md', 'tools/kit-check/src/kit-check.js',
    'tools/kit-check/test/kit-check.test.js', 'tools/kit-check/test/site.test.js', 'tools/kit-check/e2e/kit-check.e2e.js', 'docs/research/kit-check.md']) {
    assert.ok(existsSync(join(r.dir, f)), f);
  }
  const item = JSON.parse(r.read('site/tools.json')).tools.at(-1);
  assert.equal(item.status, 'live');
  assert.equal(item.page, 'kit-check');
  assert.match(r.read('README.md'), /\[Page\]\(https:\/\/koinos-tools\.pages\.dev\/kit-check\/\), \[code\]\(tools\/kit-check\/\) \| Wallet \| tool \| live \|\n/);
  assert.equal(JSON.parse(r.read('package.json')).scripts['test:kit-check'], 'node --test tools/kit-check/e2e/kit-check.e2e.js');
  assert.match(r.read('CLAUDE.md'), /npm run test:kit-check # Kit check: the page in a browser, with a pretend node \(needs Playwright's Chromium\)\n```/);
  // No CI file: npm run full-check runs every test:* script (scripts/test-plan.js).
  assert.equal(existsSync(join(r.dir, '.github/workflows')), false, 'the kit never makes a workflow');
  assert.match(r.read('scripts/build-site.js'), /'tools\/kit-check\/src',\n\];/);
  assert.match(r.read('docs/README.md'), /- \[Kit check\]\(research\/kit-check\.md\)/);
  assert.match(r.read('docs/research/kit-check.md'), new RegExp(`^## Item ${item.number}: Kit check$`, 'm'));
  assert.doesNotMatch(r.read('tests/tool-pages.test.js'), /kit-check/, 'a viewer is not an app page');
  const page = r.read('site/kit-check/index.html');
  assert.ok(page.includes('<span class="tool-icon" aria-hidden="true">🧪</span><h1>Kit check</h1>'));
  assert.ok(page.includes('<p class="tagline">A tool made by the kit test.</p>'));
  assert.ok(page.includes(TODO_MARK), 'the parts only a person can write are marked');
  assert.match(r.read('site/book/chapters.js'), new RegExp(`id: '${BOOK_CHAPTER.wallet}',[\\s\\S]*?tools: \\['kit-check'\\],\\n      \\},\\n    \\],`));
});

test('the book page lands in a valid chapter and keeps the book valid', async (t) => {
  const r = copy(t);
  r.run('plan', 'kit-check', ...PLAN);
  r.run('kit-check', '--chapter', 'builder');
  const { CHAPTERS } = await import(pathToFileURL(join(r.dir, 'site/book/chapters.js')).href);
  const { sceneProblems } = await import(pathToFileURL(join(r.dir, 'site/book/art.js')).href);
  const builder = CHAPTERS.find((c) => c.id === 'builder');
  const p = builder.pages.at(-1);
  assert.equal(p.id, 'kit-check');
  assert.deepEqual(p.tools, ['kit-check']);
  assert.deepEqual(sceneProblems(p.scene), []);
  assert.ok(p.text.split(/\s+/).length <= 32);
});

test('the new tool goes in a menu section of its group: the first by default, or --topic', async (t) => {
  const r = copy(t);
  r.run('plan', 'kit-check', ...PLAN);
  r.run('plan', 'kit-two', ...PLAN, '--name', 'Kit two');
  r.run('kit-check');
  r.run('kit-two', '--topic', 'pay');
  const { TOPICS } = await import(`${pathToFileURL(join(r.dir, 'site/assets/topics.js')).href}?v=1`);
  assert.equal(TOPICS.wallet[0].ids.at(-1), 'kit-check');
  assert.equal(TOPICS.wallet.find((s) => s.id === 'pay').ids.at(-1), 'kit-two');
  assert.equal(TOPICS.wallet.flatMap((s) => s.ids).filter((id) => id.startsWith('kit-')).length, 2, 'each once');
  r.run('plan', 'kit-three', ...PLAN, '--name', 'Kit three');
  assert.throws(() => r.run('kit-three', '--topic', 'prices'), /--topic must be one of the "wallet" sections: see, mana, safe, pay/);
  // A section whose label has an apostrophe (double quotes) can be picked too.
  r.run('plan', 'kit-four', ...PLAN.slice(0, 6), '--category', 'network', ...PLAN.slice(8), '--name', 'Kit four');
  r.run('kit-four', '--topic', 'health');
  const again = await import(`${pathToFileURL(join(r.dir, 'site/assets/topics.js')).href}?v=2`);
  assert.equal(again.TOPICS.network.find((s) => s.id === 'health').ids.at(-1), 'kit-four');
});

test('build an app: app card page, on the app-page guard list', (t) => {
  const r = copy(t);
  r.run('plan', 'kit-app', ...PLAN.slice(0, 6), '--category', 'create', ...PLAN.slice(8));
  r.run('kit-app', '--type', 'app');
  const page = r.read('site/kit-app/index.html');
  assert.match(page, /<section class="app-card steps-app"/);
  assert.equal((page.match(/<section class="step-card">/g) ?? []).length, 3);
  assert.ok(page.includes('<script type="module" src="../assets/wizard.js"></script>'));
  assert.match(page, /id="where"/);
  assert.match(r.read('tests/tool-pages.test.js'), /const ACTION_PAGES = \[[^\]]*, 'kit-app'\];/);
  assert.match(r.read('CLAUDE.md'), /npm run test:kit-app # Kit check: the page in a browser with a stand-in Kondor/);
  assert.match(r.read('site/book/chapters.js'), /tools: \['kit-app'\]/);
});

test('build refuses what it should not touch, and a dry run changes nothing', (t) => {
  const r = copy(t);
  assert.throws(() => r.run('not-on-roadmap'), /not on the roadmap/);
  assert.throws(() => r.run('wallet-proof'), /is live, not planned/);
  assert.throws(() => r.run('../etc'), /Give the id/);
  r.run('plan', 'kit-check', ...PLAN);
  assert.throws(() => r.run('kit-check', '--type', 'game'), /--type must be one of viewer, app/);
  assert.throws(() => r.run('kit-check', '--chapter', 'nope'), /no chapter "nope"/);
  assert.throws(() => r.run('kit-check', '--chapter', "x'),(."), /must be a book chapter id/);
  const before = CHANGED.map((f) => r.read(f));
  const out = r.run('kit-check', '--dry-run');
  assert.ok(out.files.includes('site/kit-check/index.html'));
  assert.deepEqual(CHANGED.map((f) => r.read(f)), before);
  assert.ok(!existsSync(join(r.dir, 'site/kit-check')));
  r.run('kit-check');
  assert.throws(() => r.run('kit-check'), /is live, not planned/);
});

test('build refuses roadmap words that could break out of the files it writes', (t) => {
  const r = copy(t);
  r.run('plan', 'kit-check', ...PLAN);
  const reg = JSON.parse(r.read('site/tools.json'));
  reg.tools.at(-1).name = 'Kit */ check';
  const files = { exists: () => false, read: (p) => (p === 'site/tools.json' ? JSON.stringify(reg) : r.read(p)), write: () => {}, pending: new Map() };
  assert.throws(() => buildTool(files, { _: ['kit-check'] }), /fix site\/tools\.json first/);
});

test("names with quotes and colons stay valid in the command list", (t) => {
  const r = copy(t);
  r.run('plan', 'kit-check', ...PLAN, '--name', "Sam's tool: #1 & more");
  r.run('kit-check');
  assert.match(r.read('CLAUDE.md'), /\nnpm run test:kit-check # Sam's tool: #1 & more: the page in a browser, with a pretend node/);
});

test('an upgrade item is built inside the tool it upgrades, not as a new page', (t) => {
  const r = copy(t);
  r.run('plan', 'kit-up', ...PLAN, '--kind', 'tool');
  const reg = JSON.parse(r.read('site/tools.json'));
  reg.tools.at(-1).kind = 'upgrade';
  reg.tools.at(-1).upgrades = 'wallet-proof';
  const files = { exists: () => false, read: (p) => (p === 'site/tools.json' ? JSON.stringify(reg) : r.read(p)), write: () => {}, pending: new Map() };
  assert.throws(() => buildTool(files, { _: ['kit-up'] }), /upgrades wallet-proof: build it inside that tool's folder/);
  assert.throws(() => planTool(files, { _: ['kit-up'], ...Object.fromEntries([['name', 'x']]) }), /already on the roadmap/);
});
