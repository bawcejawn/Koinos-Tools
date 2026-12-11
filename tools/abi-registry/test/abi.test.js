import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  MAX_ABI_BYTES, REGISTRY_STANDARD, canonicalJson, compareAbis, entryHex, findMethod, lookup, methodList, normalizeAbi,
  parseEntryPoint, validateRegistry,
} from '../src/abi.js';
import { checkFiles, loadRegistry } from '../src/registry.js';

const tokens = JSON.parse(readFileSync(new URL('../../../site/token-list/mainnet.json', import.meta.url), 'utf8')).tokens;

test('entry points: numbers, hex text and decimal text; anything else is refused', () => {
  assert.equal(parseEntryPoint(670398154), 670398154);
  assert.equal(parseEntryPoint('0x27f576ca'), 670398154);
  assert.equal(parseEntryPoint('0x27F576CA'), 670398154);
  assert.equal(parseEntryPoint('670398154'), 670398154);
  for (const bad of [-1, 2 ** 32, 1.5, '0x', '0x123456789', 'abc', null, undefined, {}, '99999999999']) assert.equal(parseEntryPoint(bad), null, String(bad));
  assert.equal(entryHex(0x859facc5), '0x859facc5');
  assert.equal(entryHex(5), '0x00000005');
});

test('normalizeAbi reads the older hyphen form (entry-point, read-only) the same as the koilib form', () => {
  const older = { methods: { burn: { argument: 'a.b', return: '', 'entry-point': '0x859facc5', 'read-only': false, description: 'Burns' } }, types: 'CgA=' };
  const newer = { methods: { burn: { argument: 'a.b', return: '', entry_point: 0x859facc5, read_only: false, description: 'Burns' } }, types: 'CgA=' };
  assert.deepEqual(normalizeAbi(older), normalizeAbi(newer));
  assert.deepEqual(normalizeAbi(JSON.stringify(older)), normalizeAbi(newer));
  assert.deepEqual(normalizeAbi(older).methods.burn, { argument: 'a.b', return: '', entry_point: 0x859facc5, read_only: false, description: 'Burns' });
});

test('normalizeAbi keeps only what an ABI needs, and refuses broken or hostile ABIs', () => {
  const clean = normalizeAbi({ methods: { f: { entry_point: 1, read_only: true, preformat_argument: 'x', default_output: { a: 1 } } }, extra: 1 });
  assert.deepEqual(clean, { methods: { f: { argument: '', return: '', entry_point: 1, read_only: true } } });
  const bad = [
    ['{', /not valid JSON/],
    ['[]', /JSON object/],
    [{}, /no "methods"/],
    [{ methods: [] }, /no "methods"/],
    [{ methods: { f: { read_only: true } } }, /entry point/],
    [{ methods: { f: { entry_point: 1 }, g: { entry_point: '0x00000001' } } }, /same entry point/],
    [{ methods: { f: { entry_point: 1, read_only: 'yes' } } }, /true or false/],
    [{ methods: { f: { entry_point: 1, argument: '<script>' } } }, /type name/],
    [{ methods: { 'bad name': { entry_point: 1 } } }, /not a valid name/],
    [JSON.parse('{"methods":{"__proto__":{"entry_point":1}}}'), /not a valid name/],
    [{ methods: { constructor: { entry_point: 1 } } }, /not a valid name/],
    [{ methods: { f: { entry_point: 1, description: 5 } } }, /description/],
    [{ methods: {}, types: 'not base64!' }, /base64/],
    [{ methods: {}, koilib_types: 'x' }, /koilib_types/],
    [JSON.parse('{"methods":{},"koilib_types":{"nested":{"a":{"__proto__":{"polluted":1}}}}}'), /forbidden key: __proto__/],
    [{ methods: {}, koilib_types: { nested: { a: { constructor: { prototype: {} } } } } }, /forbidden key/],
    [{ methods: {}, koilib_types: JSON.parse(`${'{"a":'.repeat(50)}1${'}'.repeat(50)}`) }, /too deeply/],
    // AB-043: crafted type names (CVE-2026-41242) are refused anywhere in koilib_types.
    [{ methods: {}, koilib_types: { nested: { 'a(){process.exit()}': { fields: {} } } } }, /not allowed/],
    [{ methods: {}, koilib_types: { nested: { a: { fields: { 'x;alert(1)': { type: 'string', id: 1 } } } } } }, /not allowed/],
    [{ methods: {}, koilib_types: { nested: { a: { fields: { x: { type: 'string){alert(1)}//', id: 1 } } } } } }, /not allowed/],
    [{ methods: {}, koilib_types: { nested: { a: { fields: { x: { keyType: 'a b', type: 'string', id: 1 } } } } } }, /not allowed/],
    [{ methods: {}, koilib_types: { nested: { a: { options: { go_package: 'x"+alert(1)+"' } } } } }, /not allowed/],
    [{ methods: {}, koilib_types: { nested: { a: { options: { go_package: 'line\nbreak' } } } } }, /not allowed/],
    [{ methods: {}, events: { e: {} } }, /no type/],
    [{ methods: {}, events: [] }, /events/],
    ['x'.repeat(MAX_ABI_BYTES + 1), /too big/],
    [{ methods: Object.fromEntries(Array.from({ length: 301 }, (_, i) => [`m${i}`, { entry_point: i }])) }, /more than 300/],
  ];
  for (const [input, message] of bad) assert.throws(() => normalizeAbi(input), message, JSON.stringify(input).slice(0, 80));
});

test('real koilib_types pass the type name guard (AB-043)', () => {
  const abi = normalizeAbi({ methods: {}, koilib_types: { nested: { koinos: { options: { go_package: 'github.com/koinos/koinos-proto-golang/koinos/token' }, nested: { token: { nested: { balance: { fields: { value: { type: 'uint64', id: 1, options: { jstype: 'JS_STRING' } }, owner: { type: '.koinos.Address', id: 2, options: { '(btype)': 'ADDRESS' } } } } } } } } } } });
  assert.ok(abi.koilib_types.nested.koinos);
});

test('long descriptions are cut, not refused', () => {
  const abi = normalizeAbi({ methods: { f: { entry_point: 1, description: 'x'.repeat(2000) } } });
  assert.equal(abi.methods.f.description.length, 500);
});

test('methodList, findMethod and compareAbis', () => {
  const abi = normalizeAbi({ methods: { a: { entry_point: 1, read_only: true, description: 'first' }, b: { entry_point: '0x02', argument: 'x.y' } } });
  assert.deepEqual(methodList(abi)[1], { name: 'b', entryPoint: 2, entryHex: '0x00000002', readOnly: false, argument: 'x.y', returns: '', description: '' });
  assert.equal(findMethod(abi, '0x00000002').name, 'b');
  assert.equal(findMethod(abi, 2).name, 'b');
  assert.equal(findMethod(abi, 3), null);
  assert.equal(findMethod(abi, 'nope'), null);
  const other = normalizeAbi({ methods: { a: { entry_point: 1 }, c: { entry_point: 3 } } });
  assert.deepEqual(compareAbis(abi, other), { same: false, onlyA: ['b@0x00000002'], onlyB: ['c@0x00000003'] });
  assert.equal(compareAbis(abi, abi).same, true);
});

test('canonicalJson: same content in any key order gives the same text', () => {
  assert.equal(canonicalJson({ b: 1, a: [{ d: 2, c: 3 }] }), canonicalJson({ a: [{ c: 3, d: 2 }], b: 1 }));
  assert.equal(canonicalJson({ b: 1, a: 2 }), '{"a":2,"b":1}');
});

test('the shipped registry and every ABI file are valid and in clean form', () => {
  const files = loadRegistry();
  assert.deepEqual(checkFiles(files), []);
  assert.equal(files.registry.standard, REGISTRY_STANDARD);
  // Every contract ABI that the registry ties to an address decodes with types it carries.
  for (const a of files.registry.abis) {
    const abi = files.abiFiles[a.file];
    assert.ok(abi.types || abi.koilib_types, `${a.id} has type descriptions`);
  }
  // The token standard has the functions wallets use.
  const kcs4 = files.abiFiles['abis/kcs4.json'];
  for (const name of ['name', 'symbol', 'decimals', 'balance_of', 'transfer', 'approve', 'allowance']) assert.ok(kcs4.methods[name], name);
  assert.equal(kcs4.methods.transfer.entry_point, 0x27f576ca);
});

test('registry contracts use the same addresses as the upgrade watch list', () => {
  const watch = JSON.parse(readFileSync(new URL('../../../site/upgrade-transparency/watchlist.json', import.meta.url), 'utf8'));
  const { registry } = loadRegistry();
  for (const c of registry.contracts) {
    const w = watch.contracts.find((x) => x.address === c.address);
    assert.ok(w, `${c.name} is on the watch list`);
  }
});

test('validateRegistry finds each kind of mistake', () => {
  const { registry, abiFiles } = loadRegistry();
  const copy = () => JSON.parse(JSON.stringify(registry));
  const cases = [
    [(r) => { r.standard = 'x'; }, /standard/],
    [(r) => { r.chainId = 'x'; }, /chainId/],
    [(r) => { r.abis[0].source.url = 'https://github.com/a/b/blob/main/x.abi'; }, /fixed commit/],
    [(r) => { r.abis[0].source.url = 'http://evil.example/x'; }, /fixed commit/],
    [(r) => { delete r.abis[0].source.license; }, /license/],
    [(r) => { r.abis[1].id = r.abis[0].id; }, /twice/],
    [(r) => { r.abis[0].file = '../../etc/passwd'; }, /file must be/],
    [(r) => { r.abis[0].kind = 'other'; }, /kind/],
    [(r) => { r.contracts[0].address = '0xabc'; }, /Koinos address/],
    [(r) => { r.contracts[1].address = r.contracts[0].address; }, /twice/],
    [(r) => { r.contracts[0].abi = 'nope'; }, /not in the abis list/],
    [(r) => { r.contracts[0].probe = ['transfer']; }, /not read-only/],
    [(r) => { r.contracts[0].probe = ['nothing']; }, /not in abis/],
    [(r) => { r.contracts[0].probe = []; }, /probe/],
    [(r) => { r.contracts[0].checked = 'yesterday'; }, /checked/],
    [(r) => { onChain(r).source.onChain = 'not-an-address'; }, /source\.onChain/],
    [(r) => { onChain(r).source.codeSha256 = 'abc'; }, /codeSha256/],
    [(r) => { delete onChain(r).source.copied; }, /source\.copied/],
    [(r) => { onChain(r).source.url = 'https://github.com/a/b/blob/0000000000000000000000000000000000000000/x.abi'; }, /both url and onChain/],
  ];
  const onChain = (r) => r.abis.find((a) => a.source.onChain);
  for (const [change, message] of cases) {
    const r = copy();
    change(r);
    const problems = validateRegistry(r, { abiFiles });
    assert.ok(problems.some((p) => message.test(p)), `${message}: ${problems.join(' | ')}`);
  }
  // An ABI file that is not in clean form, or broken, is reported.
  const messy = { ...abiFiles, 'abis/koin.json': { methods: { f: { 'entry-point': '0x01' } } } };
  assert.match(validateRegistry(registry, { abiFiles: messy }).join('\n'), /not in clean form/);
  const broken = { ...abiFiles, 'abis/koin.json': { nope: 1 } };
  assert.match(validateRegistry(registry, { abiFiles: broken }).join('\n'), /no "methods"/);
  const missing = { ...abiFiles };
  delete missing['abis/koin.json'];
  assert.match(validateRegistry(registry, { abiFiles: missing }).join('\n'), /missing/);
  assert.match(checkFiles({ registry, abiFiles: { ...abiFiles, 'abis/stray.json': { methods: {} } } }).join('\n'), /not listed/);
});

test('lookup: registry first, then tokens on the token list get the KCS-4 ABI, else nothing', () => {
  const { registry } = loadRegistry();
  const koin = lookup('19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK', { registry, tokens });
  assert.deepEqual(koin, { from: 'registry', abiId: 'koin', name: 'KOIN token', checked: koin.checked });
  const koindx = lookup('1DdERbxQte8XCwLQT8KVDyq1NJo5EGhpdg', { registry, tokens });
  assert.equal(koindx.from, 'token-list');
  assert.equal(koindx.abiId, 'kcs4');
  assert.match(koindx.name, /KOINDX/);
  assert.equal(lookup('1BTQCpospHJRA7VAtZ4wvitdcqYCvkwBCD', { registry, tokens: [] }), null);
  assert.equal(lookup('1BTQCpospHJRA7VAtZ4wvitdcqYCvkwBCD', {}), null);
});

test('Carl\'s own contracts (A Few Pools, Knode Games) are in the registry, copied from the chain and pinned to the watched code', () => {
  const watch = JSON.parse(readFileSync(new URL('../../../site/upgrade-transparency/watchlist.json', import.meta.url), 'utf8'));
  const { registry } = loadRegistry();
  const apps = watch.contracts.filter((c) => c.group === 'app');
  assert.ok(apps.length >= 8);
  for (const app of apps) {
    const c = registry.contracts.find((x) => x.address === app.address);
    assert.ok(c, `${app.name} has a registry entry`);
    const abi = registry.abis.find((a) => a.id === c.abi);
    assert.equal(abi.source.onChain, app.address, `${app.name}: ABI read from its own address`);
    assert.equal(abi.source.codeSha256, app.known.codeSha256, `${app.name}: pinned to the code the watch list knows`);
  }
});

test('AB-043: a base64 "types" descriptor with code characters in a name is refused; real descriptors pass', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const str = (t) => [...new TextEncoder().encode(t)];
  const lenField = (n, bytes) => [(n << 3) | 2, bytes.length, ...bytes];
  const descriptor = (name) => Buffer.from(lenField(1, [...lenField(1, str('evil.proto')), ...lenField(4, lenField(1, str(name)))])).toString('base64');
  const base = { methods: { f: { entry_point: 1, read_only: true } } };
  for (const evil of ['X");process.exit(1);//', 'X\'', 'X`y`', 'X\\u0041', 'X{}']) {
    assert.throws(() => normalizeAbi({ ...base, types: descriptor(evil) }), /not allowed/, evil);
  }
  assert.equal(normalizeAbi({ ...base, types: descriptor('my.pkg.MyMessage') }).types, descriptor('my.pkg.MyMessage'));
  assert.throws(() => normalizeAbi({ ...base, types: 'CgQ=' }), /not a readable protobuf descriptor/);
  // every ABI file this site ships (KOIN, VHP, PoB and the rest, read from the chain) still passes
  const dir = new URL('../../../site/abi-registry/abis/', import.meta.url);
  let checked = 0;
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    const file = JSON.parse(readFileSync(new URL(f, dir), 'utf8'));
    const abi = file.abi ?? file;
    if (!abi.types) continue;
    normalizeAbi(abi);
    checked += 1;
  }
  assert.ok(checked >= 3, `${checked} shipped ABIs with a descriptor checked`);
});
