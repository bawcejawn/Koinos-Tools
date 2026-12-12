// Security rules for every page the website ships (CLAUDE.md, "Audit before every merge"):
// a strict Content-Security-Policy on every page, scripts only from this site, no inline code or
// styles except hashed import maps, and no key or seed input fields.
//
// Each tool also tests its own page; this test makes sure no page (the hub, the roadmap, research
// pages, pages added later) is missed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const SITE = join(ROOT, 'site');

// Every .html file under site/, except site/lib/ (built, git-ignored copies of pinned bundles).
function htmlFiles(dir = SITE, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (path !== join(SITE, 'lib')) htmlFiles(path, out);
    } else if (name.endsWith('.html')) out.push(path);
  }
  return out;
}

export function parseCsp(text) {
  const policy = new Map();
  for (const part of text.split(';')) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (name) policy.set(name, values);
  }
  return policy;
}

const pages = htmlFiles();

test('there are pages to check, the hub included', () => {
  assert.ok(pages.length >= 20);
  assert.ok(pages.includes(join(SITE, 'index.html')));
});

for (const file of pages) {
  const name = relative(ROOT, file).replaceAll('\\', '/');
  const html = readFileSync(file, 'utf8');

  test(`${name}: has a strict Content-Security-Policy before any script or style`, () => {
    const m = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/);
    assert.ok(m, 'no Content-Security-Policy meta tag');
    const head = html.slice(0, html.indexOf('</head>'));
    const firstLoad = head.search(/<script|<link|<style/);
    assert.ok(firstLoad === -1 || m.index < firstLoad, 'the policy must come before the first script or stylesheet');

    const csp = parseCsp(m[1]);
    assert.deepEqual(csp.get('default-src'), ["'none'"]);
    assert.deepEqual(csp.get('base-uri'), ["'none'"]);
    assert.deepEqual(csp.get('form-action'), ["'none'"]);
    assert.deepEqual(csp.get('style-src'), ["'self'"]);
    assert.doesNotMatch(m[1], /unsafe-inline|unsafe-hashes|data:|blob:|wasm-unsafe/, 'nothing loose');
    for (const values of csp.values()) for (const v of values) assert.doesNotMatch(v, /^(\*|https?:\/\/\*|http:)$/, `wildcard source: ${v}`);

    const scriptSrc = csp.get('script-src') ?? [];
    for (const source of scriptSrc) assert.match(source, /^('self'|'unsafe-eval'|'sha256-[A-Za-z0-9+/]+=*')$/, `script-src may only allow this site: ${source}`);
    // 'unsafe-eval' only where koilib's browser bundle runs (its protobuf code needs it).
    if (scriptSrc.includes("'unsafe-eval'")) assert.match(html, /src="[./]*lib\/koilib\/koinos\.min\.js"/, "'unsafe-eval' without koilib");

    // Nodes may only be reached over https, or on this computer.
    for (const source of csp.get('connect-src') ?? []) {
      assert.match(source, /^('self'|'none'|https:|https:\/\/[a-z0-9.-]+|http:\/\/(127\.0\.0\.1|localhost)(:\d+|:\*)?)$/, `connect-src: ${source}`);
    }

    // Every inline script is an import map, and its exact hash is in the policy.
    for (const s of html.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/g)) {
      assert.match(s[1], /type="importmap"/, 'inline scripts other than import maps are not allowed');
      const hash = createHash('sha256').update(s[2]).digest('base64');
      assert.ok(scriptSrc.includes(`'sha256-${hash}'`), 'the import map hash is not in script-src');
    }
  });

  test(`${name}: scripts and styles come from this site only`, () => {
    for (const s of html.matchAll(/<script[^>]*\bsrc="([^"]+)"/g)) assert.doesNotMatch(s[1], /^([a-z]+:|\/\/)/i, `script from another site: ${s[1]}`);
    for (const l of html.matchAll(/<link[^>]*\bhref="([^"]+)"/g)) assert.doesNotMatch(l[1], /^([a-z]+:|\/\/)/i, `link to load from another site: ${l[1]}`);
    assert.doesNotMatch(html, /<style|\sstyle="/, 'inline styles are blocked by the policy');
    assert.doesNotMatch(html, /\son[a-z]+="/, 'inline event handlers are blocked by the policy');
    assert.doesNotMatch(html, /<iframe|<object|<embed/);
  });

  test(`${name}: never asks for a private key, seed phrase or password`, () => {
    for (const input of html.matchAll(/<(input|textarea)\b[^>]*>/g)) {
      assert.doesNotMatch(input[0], /type="password"|private.?key|seed|mnemonic|wif/i, input[0]);
    }
  });
}

// Audit AB-042: pages that sign (they allow 'unsafe-eval' for koilib) may connect only to this site, the known
// public Koinos nodes, a node on this computer and (cross-chain swap only) its listed EVM nodes, never to every
// https host: a script bug could otherwise send an in-memory key anywhere.
test('signing pages never allow connect-src to every https host', () => {
  const KOINOS = ['https://api.koinos.io', 'https://api.koinosblocks.com'];
  const LOCAL = ['http://127.0.0.1:*', 'http://localhost:*'];
  const files = readdirSync(new URL('../site/', import.meta.url), { recursive: true }).map(String)
    .filter((f) => f.endsWith('.html') && !f.replaceAll('\\', '/').startsWith('lib/'));
  let signing = 0;
  for (const f of files) {
    const html = readFileSync(new URL(`../site/${f}`, import.meta.url), 'utf8');
    const csp = /http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(html)?.[1] ?? '';
    if (!/unsafe-eval/.test(csp)) continue;
    signing += 1;
    const sources = (/connect-src([^;]*)/.exec(csp)?.[1] ?? '').trim().split(/\s+/);
    assert.ok(!sources.includes('https:') && !sources.includes('*') && !sources.includes('http:'), `${f}: connect-src allows every host`);
    for (const s of sources) {
      const ok = ["'self'", ...KOINOS, ...LOCAL].includes(s) || (f.replaceAll('\\', '/').startsWith('cross-chain-swap/') && /^https:\/\/[a-z0-9.-]+$/.test(s));
      assert.ok(ok, `${f}: connect-src ${s} is not a known node`);
    }
  }
  assert.ok(signing >= 20, `found ${signing} signing pages`);
});

test('AB-128: Cloudflare Pages headers keep every Koinos Tools page out of other sites\' frames, except the sign-preview box', () => {
  const h = readFileSync(new URL('../site/_headers', import.meta.url), 'utf8');
  const rules = new Map();
  let path = null;
  for (const line of h.split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue;
    if (!line.startsWith(' ')) { path = line.trim(); rules.set(path, []); continue; }
    rules.get(path).push(line.trim());
  }
  assert.deepEqual(rules.get('/*').slice(0, 2), ["Content-Security-Policy: frame-ancestors 'self'", 'X-Frame-Options: SAMEORIGIN']);
  // the box apps put in a frame (site/sign-preview/v1/frame.html), by both of the addresses Cloudflare serves it at
  // (v2 since AB-141: its frame has no buttons at all; Continue is drawn by the app's pinned preview.js)
  for (const p of ['/sign-preview/v1/frame', '/sign-preview/v1/frame.html', '/sign-preview/v2/frame', '/sign-preview/v2/frame.html']) {
    assert.deepEqual(rules.get(p), ['! Content-Security-Policy', '! X-Frame-Options'], p);
  }
  assert.equal(rules.size, 5, 'no other page is left frameable');
});
