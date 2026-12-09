// Audit AB-040: the "Explained by Koinos Tools" box never trusts an app's own node for a mainnet transaction.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const frame = readFileSync(new URL('../../../site/sign-preview/v1/frame.js', import.meta.url), 'utf8');
const MAINNET_CHAIN_ID = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';
const start = frame.indexOf('export function pickNode(');
const body = frame.slice(start, frame.indexOf('\n}\n', start) + 2).replace('export function', 'function');
// eslint-disable-next-line no-new-func
const pickNode = new Function('MAINNET_CHAIN_ID', 'MAINNET_NODE', `${body}\nreturn pickNode;`)(MAINNET_CHAIN_ID, 'https://api.koinos.io');

test('a mainnet transaction (or one naming no chain) is always read from the official node', () => {
  const evil = 'https://evil.example/';
  assert.equal(pickNode(evil, { header: { chain_id: MAINNET_CHAIN_ID } }), 'https://api.koinos.io');
  assert.equal(pickNode(evil, { header: {} }), 'https://api.koinos.io');
  assert.equal(pickNode(undefined, {}), 'https://api.koinos.io');
  assert.equal(pickNode(null, { header: { chain_id: MAINNET_CHAIN_ID } }), null, 'the app may still ask for no chain reads');
});

test('a test chain transaction may use the app\'s node, which must be a plain web address', () => {
  const test = { header: { chain_id: 'EiAAKqFi-puoXnuJTdn7qBGGJa8yd-dcS2P0ciODe4wupQ==' } };
  assert.equal(pickNode('http://127.0.0.1:8080', test), 'http://127.0.0.1:8080/');
  assert.equal(pickNode(undefined, test), null);
  assert.throws(() => pickNode('javascript:alert(1)', test), /not https/);
  assert.throws(() => pickNode('not a url', test), /not a web address/);
});

test('an app node that says it is mainnet, but is not the official node, is never read', () => {
  assert.match(frame, /nodeChain === MAINNET_CHAIN_ID\) \{\s*extraNotes\.push\('The node the app named says it is Koinos mainnet, but it is not the official node, so it was not read\.'\);\s*url = null;/);
});
