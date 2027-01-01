// Official links (item 70): the list is built from the repo's checked files, and "is this link real?" is right.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildDirectory, checkLink, distance, mainLabel, owns, parseSite, projectOfContract, sharedName, skeleton, validateDirectory } from '../src/official-links.js';
import { checkMessage } from '../src/message-check.js';
import { buildFromRepo, fileText, OUT } from '../src/cli.js';

const dir = JSON.parse(readFileSync(OUT, 'utf8'));
const level = (url) => checkLink(url, dir).level;

test('the committed links.json is exactly what npm run official-links makes, and it is valid', () => {
  assert.equal(readFileSync(OUT, 'utf8'), fileText(buildFromRepo()), 'run npm run official-links');
  assert.deepEqual(validateDirectory(dir), []);
  assert.deepEqual(dir.projects.slice(0, 3).map((p) => p.id), ['koinos', 'kondor', 'a-few-pools'], 'Koinos, then Kondor, then A Few Pools first among apps');
  const koinos = dir.projects.find((p) => p.id === 'koinos');
  assert.ok(koinos.contracts.some((c) => c.address === '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK'));
  assert.ok(dir.projects.find((p) => p.id === 'a-few-pools').contracts.some((c) => c.address === '17JXKTCKbhAemkUnU7414frEXBj2X6DebR'));
  assert.ok(!dir.projects.some((p) => /koincity/i.test(p.name)), 'KoinCity no longer exists: never sent there');
  for (const p of dir.projects) for (const s of p.sites) assert.match(s, /^https:\/\//);
});

test('every verified token with a website is on the list, under its own project or a token entry', () => {
  const tokens = JSON.parse(readFileSync(new URL('../../../site/token-list/mainnet.json', import.meta.url), 'utf8')).tokens;
  for (const t of tokens.filter((x) => x.website)) {
    assert.ok(dir.projects.some((p) => p.contracts.some((c) => c.address === t.address)), t.symbol);
  }
});

test('real sites, with paths, www and subdomains', () => {
  for (const u of ['https://afewpools.com', 'afewpools.com/pools.html', 'https://www.koindx.com', 'https://docs.koinos.io/x', 'https://github.com/koinos/koinos-sdk',
    'https://chromewebstore.google.com/detail/kondor/ghipkefkpgkladckmlmdnadmcchefhjl', 'https://koinos-tools.pages.dev/escrow/', 'https://x.com/KoinOgas']) {
    assert.equal(level(u), 'official', u);
  }
  assert.match(checkLink('https://afewpools.com', dir).text, /A Few Pools' real site/);
});

test('fakes: other domain, swapped letters, one letter off, other alphabets, a real start, a hidden address', () => {
  for (const u of ['koindx.net', 'https://k0indx.com', 'https://afewpool.com', 'https://afevvpools.com', 'https://kolnos.io', 'https://kоindx.com',
    'https://koinos.io.claim-now.xyz', 'https://afewpools.com@evil.com', 'https://user@afewpools.com@evil.com', 'javascript:alert(1)', 'data:text/html,hi',
    'https://github.com/k0inos', 'https://chromewebstore.google.com/detail/kondor/abcdef', 'https://chromewebstore.google.com/detail/kondor-wallet/abc',
    'https://koinos-tooIs.pages.dev', 'https://koinos-tools1.pages.dev', 'https://pocket-signer.github.io', 'https://bawcejawn.github.io/Koinos-Tools/', 'https://sams-koinos-book.github.io/', 'https://p0cket-signer.github.io', 'https://twitter.com/K0inOgas']) {
    assert.equal(level(u), 'danger', u);
  }
  assert.match(checkLink('https://k0indx.com', dir).text, /NOT KoinDX/);
  assert.match(checkLink('https://afewpools.com@evil.com', dir).text, /goes to evil\.com/);
});

test('careful: a project name with extra words, http, the same account on another page', () => {
  for (const u of ['https://koindx-airdrop.com', 'http://afewpools.com', 'https://github.com/koinos-airdrop', 'https://gitlab.com/bawcejawn-group/other']) assert.equal(level(u), 'warning', u);
  assert.match(checkLink('http://afewpools.com', dir).text, /not secure/);
});

test('unknown is not called fake, and junk is handled', () => {
  for (const u of ['https://example.com', 'https://github.com/someone/else', 'https://evil.github.io/x', 'not a url at all', '', null]) assert.equal(level(u), 'unknown', String(u));
  assert.match(checkLink('https://example.com', dir).text, /does not make it fake/);
});

test('contracts: which project an address belongs to', () => {
  assert.equal(projectOfContract('17JXKTCKbhAemkUnU7414frEXBj2X6DebR', dir).project.id, 'a-few-pools');
  assert.equal(projectOfContract(' 1Tf1QKv3gVYLjq34yURSHw5ErTYbFjqTG ', dir).project.id, 'vortex');
  assert.equal(projectOfContract('1NotOnTheList', dir), null);
});

test('helpers', () => {
  assert.equal(mainLabel('docs.koinos.io'), 'koinos');
  assert.equal(mainLabel('shop.example.co.uk'), 'example');
  assert.equal(skeleton('K0in-dx'), skeleton('koindx'));
  assert.equal(skeleton('afevvpoo1s'), skeleton('afewpools'));
  assert.equal(distance('koindx', 'koinos'), 2);
  assert.equal(distance('abc', 'abcdefgh', 2), 3);
  assert.equal(sharedName('chromewebstore.google.com', '/detail/kondor/x'), 'kondor');
  assert.equal(sharedName('bawcejawn.github.io', '/x'), 'bawcejawn');
  assert.equal(owns('KoinDX'), "KoinDX's");
  assert.equal(owns('A Few Pools'), "A Few Pools'");
  assert.throws(() => parseSite('http://x.com'), /plain https/);
  assert.throws(() => parseSite('https://x.com/?q=1'), /plain https/);
});

test('the build refuses bad input', () => {
  const base = { projects: [{ id: 'aa', name: 'A', kind: 'tools', sites: ['https://a.example'] }] };
  assert.throws(() => buildDirectory({ projects: { projects: [{ ...base.projects[0], kind: 'casino' }] } }), /bad project/);
  assert.throws(() => buildDirectory({ projects: { projects: [base.projects[0], { ...base.projects[0], id: 'bb' }] } }), /two projects/);
  assert.throws(() => buildDirectory({ projects: { projects: [{ ...base.projects[0], sites: ['http://a.example'] }] } }), /plain https/);
  assert.throws(() => buildDirectory({ projects: { projects: [{ ...base.projects[0], tokens: ['NOPE'] }] }, tokenList: { tokens: [] } }), /not on the verified token list/);
  const built = buildDirectory({ projects: base, tokenList: { tokens: [{ address: '1Tf1QKv3gVYLjq34yURSHw5ErTYbFjqTG', symbol: 'X<b>', name: 'Ex', decimals: 8, website: 'https://x.example' }] } });
  assert.equal(built.projects[1].name, 'Ex (Xb)');
  assert.deepEqual(validateDirectory({ standard: 'nope' }), ['wrong standard', 'no projects']);
  assert.ok(validateDirectory({ standard: built.standard, projects: [{ id: 'aa', kind: 'tools', sites: ['javascript:x'], contracts: [] }] }).some((p) => /bad site/.test(p)));
});

test('the old github.io addresses are retired: danger, with the new address', () => {
  const r = checkLink('https://pocket-signer.github.io/', dir);
  assert.equal(r.level, 'danger');
  assert.match(r.text, /moved to https:\/\/pocket-signer\.pages\.dev/);
  assert.equal(level('https://pocket-signer.pages.dev/'), 'official');
  assert.equal(level('https://koinos-tools.pages.dev/escrow/'), 'official');
  assert.equal(level('https://sams-koinos-book.pages.dev/'), 'official');
  for (const u of ['https://www.pocket-signer.pages.dev', 'https://abc123.pocket-signer.pages.dev']) assert.equal(level(u), 'warning', u + ': a Cloudflare preview copy, not the site');
});

test('AB-129: the old github.io sites are never official; the GitHub repo and its GitLab backup are', () => {
  for (const u of ['https://bawcejawn.github.io/Koinos-Tools/', 'https://sams-koinos-book.github.io/', 'https://pocket-signer.github.io/']) {
    assert.equal(level(u), 'danger', u);
    assert.match(checkLink(u, dir).text, /no longer ours/);
  }
  assert.equal(level('https://github.com/bawcejawn/Koinos-Tools'), 'official');
  assert.equal(level('https://github.com/bawcejawn/Koinos-Tools/tree/main/tools'), 'official');
  assert.equal(level('https://gitlab.com/bawcejawn-group/koinos-tools'), 'official');
  // no site in the list is on a retired host or account
  for (const p of dir.projects) for (const site of p.sites) assert.notEqual(level(site), 'danger', site);
});

test('a reported scam site is a danger, also under its own name parts; a project\'s real site never is', () => {
  const reports = new Map([['fake-koin.com', { kind: 'site', target: 'fake-koin.com', reason: 'fake-site', issue: 6 }], ['afewpools.com', { kind: 'site', target: 'afewpools.com', reason: 'other', issue: 7 }]]);
  assert.equal(checkLink('https://app.fake-koin.com', dir).level, 'unknown');
  for (const u of ['https://app.fake-koin.com/x', 'fake-koin.com']) {
    const r = checkLink(u, dir, reports);
    assert.equal(r.level, 'danger');
    assert.match(r.text, /Reported as a scam/);
  }
  assert.equal(checkLink('https://afewpools.com', dir, reports).level, 'official');
  const taken = new Map([['old.koindx.com', { kind: 'site', target: 'old.koindx.com', reason: 'fake-site', issue: 9 }]]);
  assert.equal(checkLink('https://old.koindx.com', dir, taken).level, 'danger', 'a taken-over part of a real site');
  assert.equal(checkLink('https://koindx.com', dir, taken).level, 'official');
  assert.equal(checkMessage('See app.fake-koin.com for more', dir, reports).level, 'danger');
});

test('the real site of a hacked, paused project is a warning with the reason, never a plain "real site"', () => {
  const vortex = dir.projects.find((p) => p.id === 'vortex');
  assert.match(vortex.warning, /do not use it for now.*hacked on December 10, 2026/);
  for (const link of ['https://vortexbridge.io', 'vortexbridge.io/bridge']) {
    const r = checkLink(link, dir);
    assert.equal(r.level, 'warning', link);
    assert.match(r.text, /real site, but do not use it for now/);
  }
  assert.equal(checkLink('https://afewpools.com', dir).level, 'official');
  for (const warning of ['', 5, 'x'.repeat(301)]) assert.match(validateDirectory({ ...dir, projects: [{ ...vortex, warning }] }).join(), /bad warning/);
});

test('no token on the list sends people to the hacked bridge', () => {
  const list = JSON.parse(readFileSync(new URL('../../../site/token-list/mainnet.json', import.meta.url), 'utf8'));
  for (const t of list.tokens) assert.ok(![t.website, ...(t.apps ?? []).map((a) => a.url)].some((u) => /vortexbridge/.test(u ?? '')), t.symbol);
  for (const symbol of ['vETH', 'vUSDT', 'vUSDC']) assert.match(list.tokens.find((t) => t.symbol === symbol).note, /hacked on December 10, 2026 and is paused/);
});
