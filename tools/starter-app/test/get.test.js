// get.mjs: copies the starter template from the pinned commit only if every file matches the fingerprint.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { download, main, write, TEMPLATE } from '../get.mjs';
import { ROOT, readTree, treeSha256 } from '../../../scripts/installer-pin.js';

const C = 'a'.repeat(40);
const local = readTree(join(ROOT, TEMPLATE));
const FP = treeSha256(local);

function fakeGitLab({ change } = {}) {
  const calls = [];
  const fetchFn = async (url) => {
    calls.push(url);
    if (url.startsWith('https://gitlab.com/api/v4/projects/90164035/repository/tree?')) {
      assert.match(url, new RegExp(`ref=${C}&`));
      return { ok: true, json: async () => local.map((e) => ({ type: 'blob', path: `${TEMPLATE}/${e.path}` })).concat([{ type: 'tree', path: `${TEMPLATE}/test` }]) };
    }
    const m = /^https:\/\/gitlab\.com\/api\/v4\/projects\/90164035\/repository\/files\/([^/]+)\/raw\?ref=([0-9a-f]{40})$/.exec(url);
    assert.ok(m && m[2] === C, url);
    const path = decodeURIComponent(m[1]).slice(TEMPLATE.length + 1);
    const e = local.find((x) => x.path === path);
    const bytes = change === path ? Buffer.concat([e.bytes, Buffer.from(' ')]) : e.bytes;
    return { ok: true, arrayBuffer: async () => bytes };
  };
  return { fetchFn, calls };
}

const inTemp = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'kt-get-'));
  const was = process.cwd();
  process.chdir(dir);
  t.after(() => { process.chdir(was); rmSync(dir, { recursive: true, force: true }); });
  return dir;
};

test('a matching download is written, then npm install and npm start run in the new folder', async (t) => {
  const dir = inTemp(t);
  const { fetchFn, calls } = fakeGitLab();
  const runs = [];
  const log = t.mock.method(console, 'log', () => {});
  await main([C, FP, 'shop'], { fetchFn, run: (cmd, args, opts) => { runs.push([cmd, args[0], opts.cwd]); return { status: 0 }; } });
  log.mock.restore();
  for (const e of local) assert.deepEqual(readFileSync(join(dir, 'shop', ...e.path.split('/'))), e.bytes, e.path);
  assert.deepEqual(runs.map((r) => r[1]), ['install', 'start']);
  assert.ok(runs.every((r) => r[2] === join(dir, 'shop')));
  assert.ok(calls.every((u) => u.includes(C)), 'only the pinned commit is fetched');
});

test('one changed byte: refused, nothing written, nothing run', async (t) => {
  const dir = inTemp(t);
  const { fetchFn } = fakeGitLab({ change: 'app.js' });
  let ran = false;
  await assert.rejects(main([C, FP, 'shop'], { fetchFn, run: () => { ran = true; return { status: 0 }; } }), /does not match the pinned fingerprint/);
  assert.equal(existsSync(join(dir, 'shop')), false);
  assert.equal(ran, false);
});

test('bad commit, fingerprint, folder or file names are refused', async (t) => {
  inTemp(t);
  const { fetchFn } = fakeGitLab();
  await assert.rejects(download('main', FP, { fetchFn }), /whole command/);
  await assert.rejects(download(C, 'abc', { fetchFn }), /whole command/);
  await assert.rejects(download(C.slice(1), FP, { fetchFn }), /whole command/);
  assert.throws(() => write('../x', []), /folder name/);
  write('taken', [{ path: 'a', bytes: Buffer.from('') }]);
  assert.throws(() => write('taken', [{ path: 'a', bytes: Buffer.from('') }]), /already exists/);
  const evil = async (url) => (url.includes('/repository/tree?')
    ? { ok: true, json: async () => [{ type: 'blob', path: `${TEMPLATE}/../../x.js` }] } : fetchFn(url));
  await assert.rejects(download(C, FP, { fetchFn: evil }), /Unexpected file name/);
  await assert.rejects(download(C, FP, { fetchFn: async () => ({ ok: false, status: 404 }) }), /HTTP 404/);
});
