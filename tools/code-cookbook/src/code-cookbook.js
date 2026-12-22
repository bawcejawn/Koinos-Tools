// Code cookbook (item 102): reads the recipes out of recipes/recipes.js for the page, and searches them.
// No network, no wallet. Runs in Node.js 22+ (the build) and in the browser (search).

export const FORMAT = 'koinos-code-cookbook/1';
export const KOILIB = '10.0.0';

// The groups, in page order.
export const GROUPS = Object.freeze([
  Object.freeze({ id: 'read', label: 'Read the chain' }),
  Object.freeze({ id: 'tokens', label: 'Tokens and amounts' }),
  Object.freeze({ id: 'send', label: 'Send and approve' }),
  Object.freeze({ id: 'events', label: 'Events and receipts' }),
  Object.freeze({ id: 'wallet', label: 'Wallets and signatures' }),
  Object.freeze({ id: 'tools', label: 'Handy helpers' }),
]);

export const SETUP = `// npm install koilib@${KOILIB}   (in a browser page: load koilib's koinos.min.js; it puts these on window)
import { Contract, Provider, Signer, Transaction, utils } from 'koilib';`;

/**
 * Every recipe in the source text: [{ id, group, title, about, name, code, uses }]. code is the function exactly
 * as written; uses lists other recipes it calls (by id). Throws when a recipe block is incomplete or repeated.
 */
export function parseRecipes(source) {
  const text = String(source).replaceAll('\r\n', '\n');
  const blocks = [...text.matchAll(/\/\*\*\n((?: \*.*\n)+?) \*\/\n(export (?:async )?function (\w+)\([\s\S]*?\n\}\n)/g)];
  const out = [];
  for (const [, doc, code, name] of blocks) {
    const lines = doc.split('\n').map((l) => l.replace(/^ \* ?/, '')).filter(Boolean);
    const tag = (t) => lines.find((l) => l.startsWith(`@${t} `))?.slice(t.length + 2).trim();
    const id = tag('recipe');
    if (!id) continue;
    const group = tag('group');
    const title = tag('title');
    const about = lines.filter((l) => !l.startsWith('@')).join(' ').trim();
    if (!/^[a-z0-9-]+$/.test(id) || !GROUPS.some((g) => g.id === group) || !title || !about) throw new Error(`recipe ${id || name}: needs @recipe, @group, @title and a line about it`);
    if (out.some((r) => r.id === id)) throw new Error(`recipe ${id} is there twice`);
    out.push({ id, group, title, about, name, code: code.replace(/^export /, '').trimEnd() });
  }
  for (const r of out) {
    r.uses = out.filter((o) => o !== r && new RegExp(`\\b${o.name}\\(`).test(r.code)).map((o) => o.id);
  }
  return out;
}

/** A recipe with every other recipe it needs (and what those need), once each: ready to paste on its own. */
export function withHelpers(recipes, id) {
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const need = new Set();
  const add = (x) => {
    if (need.has(x) || !byId.has(x)) return;
    need.add(x);
    byId.get(x).uses.forEach(add);
  };
  add(id);
  return [...need].map((x) => byId.get(x).code).join('\n\n');
}

/** The file the page reads. */
export const toFile = (recipes) => ({ format: FORMAT, koilib: KOILIB, setup: SETUP, groups: GROUPS, recipes });

/** Recipes matching a search (any word in the title, the line about it, the id or the code), in their order. */
export function search(recipes, query) {
  const words = String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
  if (!words.length) return recipes;
  return recipes.filter((r) => {
    const hay = `${r.id} ${r.title} ${r.about} ${r.code}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}
