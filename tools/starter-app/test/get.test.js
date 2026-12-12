// get.mjs: copies the starter template from the pinned commit only if every file matches the fingerprint.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { download, main, write, TEMPLATE } from '../get.mjs';
import { ROOT, readTree, treeSha256 } from '../../../scripts/installer-pin.js';

const C = 'a'.repeat(40);
const local = readTree(join(ROOT, TEMPLATE));
const FP = treeSha256(local);

const TAR = `https://codeload.github.com/bawcejawn/Koinos-Tools/tar.gz/${C}`;

/** A .tar.gz like GitHub's: a pax global header, the "<repo>-<commit>/" folder, folders, then files. */
function tarGz(files) {
  const block = (name, size, type) => {
    const h = Buffer.alloc(512);
    h.write(name, 0, 100);
    h.write('0000644\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116);
    h.write(`${size.toString(8).padStart(11, '0')}\0`, 124);
    h.write('00000000000\0', 136);
    h.write(type, 156);
    h.write('ustar\0', 257); h.write('00', 263);
    h.fill(' ', 148, 156);
    let sum = 0; for (const x of h) sum += x;
    h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
    return h;
  };
  const pad = (b) => Buffer.concat([b, Buffer.alloc((512 - (b.length % 512)) % 512)]);
  const comment = Buffer.from(`52 comment=${C}\n`);
  const parts = [block('pax_global_header', comment.length, 'g'), pad(comment), block(`Koinos-Tools-${C}/`, 0, '5')];
  for (const f of files) {
    if (f.type === 'x') { const b = Buffer.from(f.body); parts.push(block('PaxHeader', b.length, 'x'), pad(b)); continue; }
    if (f.path.length > 99) { // long names go in a pax header, as git archive writes them
      const rec = (n) => `${n} path=${f.path}\n`;
      let n = rec(0).length; while (rec(n).length !== n) n = rec(n).length;
      const b = Buffer.from(rec(n));
      parts.push(block('PaxHeader', b.length, 'x'), pad(b));
    }
    parts.push(block(f.path.slice(0, 99), f.bytes?.length ?? 0, f.type ?? '0'));
    if (f.bytes) parts.push(pad(f.bytes));
  }
  parts.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(parts));
}

const repoFiles = ({ change } = {}) => [
  { path: `Koinos-Tools-${C}/README.md`, bytes: Buffer.from('not the template') },
  { path: `Koinos-Tools-${C}/${TEMPLATE}/`, type: '5' },
  ...local.map((e) => ({ path: `Koinos-Tools-${C}/${TEMPLATE}/${e.path}`, bytes: change === e.path ? Buffer.concat([e.bytes, Buffer.from(' ')]) : e.bytes })),
];

function fakeGitHub({ change, files } = {}) {
  const calls = [];
  const fetchFn = async (url) => {
    calls.push(url);
    assert.equal(url, TAR, 'only the pinned commit\'s archive is fetched');
    const body = tarGz(files ?? repoFiles({ change }));
    return { ok: true, arrayBuffer: async () => body };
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
  const { fetchFn, calls } = fakeGitHub();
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
  const { fetchFn } = fakeGitHub({ change: 'app.js' });
  let ran = false;
  await assert.rejects(main([C, FP, 'shop'], { fetchFn, run: () => { ran = true; return { status: 0 }; } }), /does not match the pinned fingerprint/);
  assert.equal(existsSync(join(dir, 'shop')), false);
  assert.equal(ran, false);
});

test('bad commit, fingerprint, folder or file names are refused', async (t) => {
  inTemp(t);
  const { fetchFn } = fakeGitHub();
  await assert.rejects(download('main', FP, { fetchFn }), /whole command/);
  await assert.rejects(download(C, 'abc', { fetchFn }), /whole command/);
  await assert.rejects(download(C.slice(1), FP, { fetchFn }), /whole command/);
  assert.throws(() => write('../x', []), /folder name/);
  write('taken', [{ path: 'a', bytes: Buffer.from('') }]);
  assert.throws(() => write('taken', [{ path: 'a', bytes: Buffer.from('') }]), /already exists/);
  for (const bad of ['../../x.js', 'a//b', './a']) {
    const { fetchFn: evil } = fakeGitHub({ files: [{ path: `Koinos-Tools-${C}/${TEMPLATE}/${bad}`, bytes: Buffer.from('x') }] });
    await assert.rejects(download(C, FP, { fetchFn: evil }), /Unexpected file name/, bad);
  }
  const { fetchFn: link } = fakeGitHub({ files: [{ path: `Koinos-Tools-${C}/${TEMPLATE}/app.js`, type: '2' }] });
  await assert.rejects(download(C, FP, { fetchFn: link }), /Unexpected file name/, 'a link is refused');
  const { fetchFn: none } = fakeGitHub({ files: [{ path: `Koinos-Tools-${C}/README.md`, bytes: Buffer.from('x') }] });
  await assert.rejects(download(C, FP, { fetchFn: none }), /no starter app/);
  const { fetchFn: extra } = fakeGitHub({ files: [...repoFiles(), { path: `Koinos-Tools-${C}/${TEMPLATE}/${'d'.repeat(120)}/x.js`, bytes: Buffer.from('x') }] });
  await assert.rejects(download(C, FP, { fetchFn: extra }), /does not match the pinned fingerprint/, 'a long (pax) name is read, so the extra file is caught');
  await assert.rejects(download(C, FP, { fetchFn: async () => ({ ok: false, status: 404 }) }), /HTTP 404/);
});
