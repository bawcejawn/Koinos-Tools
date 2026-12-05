import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSiteServer, resolveRequestPath } from '../scripts/serve.js';

const siteRoot = fileURLToPath(new URL('../site/', import.meta.url));

test('the preview server never serves files outside site/', () => {
  const tries = ['/../package.json', '/%2e%2e/package.json', '/..%2fpackage.json', '/a/../../x', '/..\\x', '/%E0%A4%A'];
  for (const path of tries) {
    const resolved = resolveRequestPath(siteRoot, path);
    assert.ok(resolved === null || resolved.startsWith(siteRoot), `${path} escaped to ${resolved}`);
  }
  assert.equal(resolveRequestPath(siteRoot, '/'), join(siteRoot, 'index.html'));
});

test('preview server serves the hub page and tool list', async (t) => {
  const server = createSiteServer(siteRoot);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;

  const home = await fetch(`${base}/`);
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-type'), /text\/html/);
  assert.match(await home.text(), /Koinos Tools/);

  const list = await fetch(`${base}/tools.json`);
  assert.equal(list.status, 200);
  assert.ok(Array.isArray((await list.json()).tools));

  assert.equal((await fetch(`${base}/nope.html`)).status, 404);
  assert.equal((await fetch(`${base}/%2e%2e/package.json`)).status, 404);
});
