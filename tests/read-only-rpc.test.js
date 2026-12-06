// Hard rule 4 (CLAUDE.md): nothing here writes to Koinos mainnet. Every file that talks to a node
// directly (a JSON-RPC request it builds itself) must refuse any method that is not on its own list
// of read methods, unless it is one of the reviewed files below that are made to send transactions
// (to a local test chain, or signed in the person's own wallet).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

// file -> why it may send other methods.
const REVIEWED = {
  'tools/koilib-fixes/src/timeout-provider.js': 'a koilib Provider with a time limit: apps send their own signed transactions through it',
  'tools/rpc-nodes/src/rpc-nodes.js': 'a failover client for apps; it refuses chain.submit_transaction and chain.submit_block (WRITE_METHODS, tested)',
  'tools/kit/testing/pretend-node.js': 'a pretend node for page tests: it answers JSON-RPC calls in the browser, it sends none',
  'tools/kit/scaffold/templates.js': 'the starter kit\'s file templates: the JSON-RPC text is a pretend node answer in a generated unit test',
  'site/local-chain/check.js': 'reads chain.get_head_info and chain.get_chain_id from the local test chain on 127.0.0.1 only',
};

function jsFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (!['node_modules', 'lib', 'test', 'e2e', 'contract'].includes(name)) jsFiles(path, out);
    } else if (name.endsWith('.js')) out.push(path);
  }
  return out;
}

const files = [...jsFiles(join(ROOT, 'tools')), ...jsFiles(join(ROOT, 'site')), ...jsFiles(join(ROOT, 'scripts'))]
  .map((f) => relative(ROOT, f).replaceAll('\\', '/'))
  .filter((f) => /jsonrpc['"]?\s*:\s*['"]2\.0['"]/.test(readFileSync(join(ROOT, f), 'utf8')));

test('the files that talk to nodes were found', () => {
  assert.ok(files.length >= 10, files.join(', '));
});

for (const file of files) {
  test(`${file}: sends read calls only, or is reviewed`, () => {
    if (REVIEWED[file]) return;
    const code = readFileSync(join(ROOT, file), 'utf8');
    const list = code.match(/READ_METHODS\s*=\s*(?:Object\.freeze\(|new Set\()?\[([\s\S]*?)\]/);
    assert.ok(list, `${file} builds JSON-RPC requests but has no READ_METHODS list`);
    assert.match(code, /!READ_METHODS\.(includes|has)\(method\)/, `${file} must refuse methods that are not in READ_METHODS`);
    // Koinos methods look like chain.get_head_info; EVM ones like eth_call.
    const methods = [...list[1].matchAll(/'([a-z_]+\.[a-z_]+|eth_[A-Za-z]+)'/g)].map((m) => m[1]);
    assert.ok(methods.length > 0);
    for (const m of methods) assert.doesNotMatch(m, /submit|upload|set_system|apply_|send|sign/i, `${file}: ${m} is not a read method`);
  });
}

test('every reviewed file still exists and still talks to nodes', () => {
  for (const file of Object.keys(REVIEWED)) assert.ok(files.includes(file), `${file} is listed but no longer builds JSON-RPC requests: remove it`);
});
