import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findAttachment } from '../src/find-attachment.js';

const link = (n, name = 'contract-index.json.gz') => `https://github.com/user-attachments/files/${n}/${name}`;
const owner = 'bawcejawn';

test('finds the owner\'s attached scan, newest first', () => {
  const issue = { user: { login: owner }, body: `Here it is [contract-index.json.gz](${link(111)})` };
  assert.equal(findAttachment(issue, [], owner), link(111));
  const comments = [{ user: { login: owner }, body: `again: ${link(222)}` }];
  assert.equal(findAttachment(issue, comments, owner), link(222));
});

test('ignores anyone else\'s links, other files and look-alike links', () => {
  const issue = { user: { login: 'someone' }, body: link(1) };
  const comments = [
    { user: { login: 'someone' }, body: link(2) },
    { user: { login: owner }, body: `${link(3, 'other.zip')} https://evil.example/user-attachments/files/4/contract-index.json.gz ${link(5)}.exe https://github.com/user-attachments/files/6/contract-index.json.gz/../x` },
  ];
  assert.throws(() => findAttachment(issue, comments, owner), /no contract-index/);
  assert.throws(() => findAttachment(null, null, owner), /no contract-index/);
});

test('the import workflow runs only by hand, pushes only a new claude/ branch and never main', async () => {
  const { readFileSync } = await import('node:fs');
  const yml = readFileSync(new URL('../../../.github/workflows/chain-memory-import.yml', import.meta.url), 'utf8');
  assert.match(yml, /^on:\n {2}workflow_dispatch:/m);
  const triggers = yml.slice(yml.indexOf('\non:'), yml.indexOf('\npermissions:'));
  assert.doesNotMatch(triggers, /^\s+(push|pull_request\w*|issues|issue_comment|schedule|workflow_run):/m, 'no automatic triggers');
  assert.match(yml, /branch="claude\/chain-memory-import-\$GITHUB_RUN_ID"/);
  assert.deepEqual([...yml.matchAll(/git push (.+)/g)].map((m) => m[1]), ['origin "$branch"']);
  const code = yml.replace(/#.*$/gm, '');
  assert.doesNotMatch(code, /secrets\.|--force|\bmain\b/);
  // Issue text never reaches the shell directly: only the checked link, through a file.
  assert.doesNotMatch(yml, /github\.event\.issue|inputs\.issue \}\}[^\n]*run:/);
  assert.match(yml, /--proto '=https'/);
});
