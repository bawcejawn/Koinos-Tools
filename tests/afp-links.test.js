// Carl (2026-12-06): escrow and cross-chain swaps are used through A Few Pools, his own site; the pages here are
// the open reference and test-network practice. The main action on both pages is a link to A Few Pools.
// The pages A Few Pools reserved for them (Carl, 2026-12-06).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const AFP_LINKS = { escrow: 'https://afewpools.com/escrow.html?ref=tools', 'cross-chain-swap': 'https://afewpools.com/cross-chain.html?ref=tools' };

for (const [page, href] of Object.entries(AFP_LINKS)) {
  test(`${page}: the main action is "Use it on A Few Pools", before the steps and the tool`, () => {
    const html = readFileSync(new URL(`../site/${page}/index.html`, import.meta.url), 'utf8');
    const link = html.match(/<a class="button" id="afp-link" href="([^"]+)" rel="noopener">Use it on A Few Pools<\/a>/);
    assert.ok(link, 'the A Few Pools button');
    assert.equal(link[1], href);
    assert.ok(html.indexOf('id="afp-link"') < html.indexOf('<h2>How to use it</h2>'));
    assert.ok(html.indexOf('id="afp-link"') < html.indexOf('class="app-card'));
  });
}
