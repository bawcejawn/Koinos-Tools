// Writes a contract template's generated files from its messages.js, so its build needs no protoc and the
// contract, its .proto, its ABI and the page's built-in ABI can never drift apart. Used by the contract
// templates (escrow and later ones); derived from tools/token-launch/contract/generate.js.
//
//   node scripts/contract-codegen.js tools/<id>/contract
//
// messages.js exports: DIR (e.g. 'tools/escrow/contract'), TITLE, PACKAGE, CLASS (the class in assembly/<CLASS>.ts),
// NAME (file stem: <NAME>.proto, <NAME>-abi.json), ABI_EXPORT (name of the ABI constant in ../src/abi.js;
// ABI_FILE moves that file, for test contracts; BUFFER_SIZE raises the SDK's 1 KB read buffer),
// MESSAGES, METHODS, EVENTS. Field types: string, bytes, hex (bytes shown as hex), address, uint32, uint64, bool, msg:<name>,
// list:<name>, list:address. Each tool's test calls filesFor() and compares with the files on disk.

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export function entryPoint(name) {
  return Number.parseInt(createHash('sha256').update(name).digest('hex').slice(0, 8), 16);
}
export const hex = (n) => `0x${n.toString(16).padStart(8, '0')}`;

const kind = (type) => (type.startsWith('list:') ? 'list' : type.startsWith('msg:') ? 'msg' : type);
const inner = (type) => type.split(':')[1];


// ---------- the upgrade rule (UPGRADEABLE = true in messages.js) ----------
// Adds the shared upgrade messages, methods and events, and writes assembly/Upgrade.ts from
// scripts/contract-upgrade/Upgrade.ts.tmpl. The contract class holds `upgrade: Upgrade`, calls upgrade.init() from
// initialize and answers authorize(upload_contract) with upgrade.allowsUpload().
export const UPGRADE_MESSAGES = {
  // upgrader: the upgrade wallet (empty when sealed). pending_hash: sha256 of the announced code. ready_at /
  // expires_at: when it may be uploaded (ms). notice_ms, window_ms, current_hash: filled in by get_upgrade.
  upgrade_info: [
    [1, 'upgrader', 'address'], [2, 'sealed', 'bool'], [3, 'pending_hash', 'hex'], [4, 'announced_at', 'uint64'],
    [5, 'ready_at', 'uint64'], [6, 'expires_at', 'uint64'], [7, 'notice_ms', 'uint64'], [8, 'window_ms', 'uint64'],
    [9, 'current_hash', 'hex'], [10, 'offered_upgrader', 'address'],
  ],
  upgrade_hash_args: [[1, 'hash', 'hex']],
  upgrader_args: [[1, 'upgrader', 'address']],
};
export const UPGRADE_METHODS = [
  ['get_upgrade', 'empty_object', 'upgrade_info', true, 'Who can upgrade the code (or sealed for good), and any upgrade announced: its code fingerprint and when it can land'],
  ['announce_upgrade', 'upgrade_hash_args', 'upgrade_info', false, 'Upgrade wallet: announce the sha256 of new code; it can be uploaded 2 days later, for 7 days'],
  ['cancel_upgrade', 'empty_object', 'upgrade_info', false, 'Upgrade wallet: cancel the announced upgrade'],
  ['set_upgrader', 'upgrader_args', 'upgrade_info', false, 'Upgrade wallet: offer the role to a new wallet (it takes it with accept_upgrader), or no address to seal the code for good'],
  ['accept_upgrader', 'empty_object', 'upgrade_info', false, 'The offered wallet takes the upgrade role'],
];
export const UPGRADE_EVENTS = {
  upgrade_announced: 'upgrade_info', upgrade_cancelled: 'upgrade_info', upgrader_offered: 'upgrade_info', upgrader_changed: 'upgrade_info', upgrade_sealed: 'upgrade_info',
};
const UPGRADE_NAMES = new Set(UPGRADE_METHODS.map(([n]) => n));

export function withUpgrade(m) {
  if (!m.UPGRADEABLE || m.__upgrade) return m;
  for (const k of Object.keys(UPGRADE_MESSAGES)) if (m.MESSAGES[k]) throw new Error(`${m.DIR}: message ${k} is the upgrade rule's`);
  for (const [n] of UPGRADE_METHODS) if (m.METHODS.some(([x]) => x === n)) throw new Error(`${m.DIR}: method ${n} is the upgrade rule's`);
  if (!m.MESSAGES.empty_object) throw new Error(`${m.DIR}: an upgradeable contract needs empty_object`);
  return {
    ...m,
    __upgrade: true,
    MESSAGES: { ...m.MESSAGES, ...UPGRADE_MESSAGES },
    METHODS: [...m.METHODS, ...UPGRADE_METHODS],
    EVENTS: { ...(m.EVENTS ?? {}), ...UPGRADE_EVENTS },
  };
}

export function upgradeFile(m) {
  const tmpl = readFileSync(new URL('./contract-upgrade/Upgrade.ts.tmpl', import.meta.url), 'utf8');
  return tmpl.replaceAll('__PKG__', m.PACKAGE);
}

// ---------- AssemblyScript ----------

function asType(type) {
  switch (kind(type)) {
    case 'string': return ['string', '""'];
    case 'bytes': case 'hex': case 'address': return ['Uint8Array', 'new Uint8Array(0)'];
    case 'uint32': return ['u32', '0'];
    case 'uint64': return ['u64', '0'];
    case 'bool': return ['bool', 'false'];
    case 'msg': return [`${inner(type)} | null`, 'null'];
    case 'list': return inner(type) === 'address' ? ['Array<Uint8Array>', '[]'] : [`Array<${inner(type)}>`, '[]'];
    default: throw new Error(`unknown type ${type}`);
  }
}

function asEncode(num, name, type) {
  const f = `message.${name}`;
  switch (kind(type)) {
    case 'string': return `if (${f}.length != 0) { writer.uint32(${(num << 3) | 2}); writer.string(${f}); }`;
    case 'bytes': case 'hex': case 'address': return `if (${f}.length != 0) { writer.uint32(${(num << 3) | 2}); writer.bytes(${f}); }`;
    case 'uint32': return `if (${f} != 0) { writer.uint32(${num << 3}); writer.uint32(${f}); }`;
    case 'uint64': return `if (${f} != 0) { writer.uint32(${num << 3}); writer.uint64(${f}); }`;
    case 'bool': return `if (${f}) { writer.uint32(${num << 3}); writer.bool(${f}); }`;
    case 'msg': return `if (${f} != null) { writer.uint32(${(num << 3) | 2}); writer.fork(); ${inner(type)}.encode(${f}!, writer); writer.ldelim(); }`;
    case 'list':
      if (inner(type) === 'address') return `for (let i = 0; i < ${f}.length; i++) { writer.uint32(${(num << 3) | 2}); writer.bytes(${f}[i]); }`;
      return `for (let i = 0; i < ${f}.length; i++) { writer.uint32(${(num << 3) | 2}); writer.fork(); ${inner(type)}.encode(${f}[i], writer); writer.ldelim(); }`;
    default: throw new Error(`unknown type ${type}`);
  }
}

function asDecode(num, name, type) {
  const f = `message.${name}`;
  switch (kind(type)) {
    case 'string': return `case ${num}: ${f} = reader.string(); break;`;
    case 'bytes': case 'hex': case 'address': return `case ${num}: ${f} = reader.bytes(); break;`;
    case 'uint32': return `case ${num}: ${f} = reader.uint32(); break;`;
    case 'uint64': return `case ${num}: ${f} = reader.uint64(); break;`;
    case 'bool': return `case ${num}: ${f} = reader.bool(); break;`;
    case 'msg': return `case ${num}: ${f} = ${inner(type)}.decode(reader, reader.uint32()); break;`;
    case 'list':
      if (inner(type) === 'address') return `case ${num}: ${f}.push(reader.bytes()); break;`;
      return `case ${num}: ${f}.push(${inner(type)}.decode(reader, reader.uint32())); break;`;
    default: throw new Error(`unknown type ${type}`);
  }
}

export function assemblyScript(m) {
  m = withUpgrade(m);
  const { PACKAGE, MESSAGES } = m;
  const out = [
    `// GENERATED by scripts/contract-codegen.js from ${m.DIR}/messages.js. Do not edit by hand.`,
    `// The protobuf messages of ${m.TITLE}, written out so the build needs no protoc download.`,
    'import { Reader, Writer } from "as-proto";',
    '',
    `export namespace ${PACKAGE} {`,
  ];
  for (const [msg, fields] of Object.entries(MESSAGES)) {
    out.push(`  export class ${msg} {`);
    out.push(`    static encode(message: ${msg}, writer: Writer): void {`);
    for (const [num, name, type] of fields) out.push(`      ${asEncode(num, name, type)}`);
    out.push('    }', '');
    out.push(`    static decode(reader: Reader, length: i32): ${msg} {`);
    out.push('      const end: usize = length < 0 ? reader.end : reader.ptr + length;');
    out.push(`      const message = new ${msg}();`);
    out.push('      while (reader.ptr < end) {');
    out.push('        const tag = reader.uint32();');
    out.push('        switch (tag >>> 3) {');
    for (const [num, name, type] of fields) out.push(`          ${asDecode(num, name, type)}`);
    out.push('          default: reader.skipType(tag & 7); break;');
    out.push('        }', '      }', '      return message;', '    }');
    if (fields.length) out.push('');
    for (const [, name, type] of fields) {
      const [t, d] = asType(type);
      out.push(`    ${name}: ${t} = ${d};`);
    }
    out.push('  }', '');
  }
  out.push('}', '');
  return out.join('\n');
}

// ---------- .proto (for people) ----------

function protoType(type) {
  switch (kind(type)) {
    case 'address': return ['bytes', ' [(koinos.btype) = ADDRESS]'];
    case 'hex': return ['bytes', ' [(koinos.btype) = HEX]'];
    case 'uint64': return ['uint64', ' [jstype = JS_STRING]'];
    case 'msg': return [inner(type), ''];
    case 'list': return inner(type) === 'address' ? ['repeated bytes', ' [(koinos.btype) = ADDRESS]'] : [`repeated ${inner(type)}`, ''];
    default: return [type, ''];
  }
}

export function protoFile(m) {
  m = withUpgrade(m);
  const { PACKAGE, MESSAGES } = m;
  const out = [
    `// GENERATED by scripts/contract-codegen.js from ${m.DIR}/messages.js. Do not edit by hand.`,
    `// ${m.TITLE}.`,
    'syntax = "proto3";',
    '',
    `package ${PACKAGE};`,
    '',
    'import "koinos/options.proto";',
    '',
  ];
  for (const [msg, fields] of Object.entries(MESSAGES)) {
    out.push(`message ${msg} {`);
    for (const [num, name, type] of fields) {
      const [t, opt] = protoType(type);
      out.push(`  ${t} ${name} = ${num}${opt};`);
    }
    out.push('}', '');
  }
  return out.join('\n');
}

// ---------- ABI (koilib / Kondor) ----------

function koilibField(num, type) {
  const f = { type: '', id: num };
  switch (kind(type)) {
    case 'address': f.type = 'bytes'; f.options = { '(btype)': 'ADDRESS' }; break;
    case 'hex': f.type = 'bytes'; f.options = { '(btype)': 'HEX' }; break;
    case 'uint64': f.type = 'uint64'; f.options = { jstype: 'JS_STRING' }; break;
    case 'msg': f.type = inner(type); break;
    case 'list':
      f.rule = 'repeated';
      if (inner(type) === 'address') { f.type = 'bytes'; f.options = { '(btype)': 'ADDRESS' }; } else f.type = inner(type);
      break;
    default: f.type = type;
  }
  return f;
}

export function abi(m) {
  m = withUpgrade(m);
  const { PACKAGE, MESSAGES, METHODS, EVENTS } = m;
  const nested = {};
  for (const [msg, fields] of Object.entries(MESSAGES)) {
    nested[msg] = { fields: Object.fromEntries(fields.map(([num, name, type]) => [name, koilibField(num, type)])) };
  }
  const methods = {};
  for (const [name, arg, ret, readOnly, description] of METHODS) {
    const ep = entryPoint(name);
    methods[name] = {
      argument: `${PACKAGE}.${arg}`,
      return: `${PACKAGE}.${ret}`,
      description,
      entry_point: ep,
      read_only: readOnly,
      'entry-point': hex(ep),
      'read-only': readOnly,
    };
  }
  const events = Object.fromEntries(Object.entries(EVENTS).map(([name, msg]) => [name, { type: `${PACKAGE}.${msg}`, argument: `${PACKAGE}.${msg}` }]));
  return { methods, events, koilib_types: { nested: { [PACKAGE]: { nested } } } };
}

// The contract's entry point: one case per method, plus authorize (called by the chain itself).
export function indexFile(m) {
  m = withUpgrade(m);
  const { PACKAGE, METHODS } = m;
  const out = [
    `// GENERATED by scripts/contract-codegen.js from ${m.DIR}/messages.js. Do not edit by hand.`,
    '// Each case is a method; its number is the first 4 bytes of sha256(method name).',
    'import { System, Protobuf, authority } from "@koinos/sdk-as";',
    `import { ${m.CLASS} } from "./${m.CLASS}";`,
    `import { ${PACKAGE} } from "./proto";`,
    '',
    ...(m.BUFFER_SIZE ? [`// Room for larger arguments and stored records (the SDK's default is 1 KB).`, `System.setSystemBufferSize(${Number(m.BUFFER_SIZE)});`] : []),
    `const contract = new ${m.CLASS}();`,
    'const call = System.getArguments();',
    'let out = new Uint8Array(0);',
    '',
    'switch (call.entry_point) {',
  ];
  for (const [name, arg, ret] of METHODS) {
    const target = UPGRADE_NAMES.has(name) && m.UPGRADEABLE ? 'contract.upgrade' : 'contract';
    const call = arg === 'empty_object' ? `${target}.${name}()` : `${target}.${name}(Protobuf.decode<${PACKAGE}.${arg}>(call.args, ${PACKAGE}.${arg}.decode))`;
    out.push(`  case ${hex(entryPoint(name))}: { // ${name}`);
    out.push(`    out = Protobuf.encode(${call}, ${PACKAGE}.${ret}.encode);`);
    out.push('    break;', '  }');
  }
  out.push(`  case ${hex(entryPoint('authorize'))}: { // authorize (the chain asks before new code is uploaded)`);
  out.push('    const r = contract.authorize(Protobuf.decode<authority.authorize_arguments>(call.args, authority.authorize_arguments.decode));');
  out.push('    out = Protobuf.encode(r, authority.authorize_result.encode);');
  out.push('    break;', '  }');
  out.push('  default: {', '    System.exit(1);', '    break;', '  }', '}', '', 'System.exit(0, out);', '');
  return out.join('\n');
}

export function filesFor(m) {
  m = withUpgrade(m);
  return {
    ...(m.UPGRADEABLE ? { 'assembly/Upgrade.ts': upgradeFile(m) } : {}),
    'assembly/index.ts': indexFile(m),
    'assembly/proto.ts': assemblyScript(m),
    [`${m.NAME}.proto`]: protoFile(m),
    [`${m.NAME}-abi.json`]: `${JSON.stringify(abi(m), null, 2)}\n`,
    [m.ABI_FILE ?? '../src/abi.js']: [
      `// GENERATED by scripts/contract-codegen.js from ${m.DIR}/messages.js. Do not edit by hand.`,
      `// The ${m.TITLE} ABI, built into this repo: pages hand only this ABI to koilib, never one read from`,
      '// the chain (CLAUDE.md, CVE-2026-41242).',
      `export const ENTRY = Object.freeze(${JSON.stringify(Object.fromEntries(m.METHODS.map(([n]) => [n, entryPoint(n)])))});`,
      `export const ${m.ABI_EXPORT} = ${JSON.stringify(abi(m))};`,
      '',
    ].join('\n'),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dir = resolve(process.argv[2] ?? '');
  const m = await import(pathToFileURL(`${dir}/messages.js`).href);
  for (const [file, text] of Object.entries(filesFor(m))) {
    mkdirSync(dirname(resolve(dir, file)), { recursive: true });
    writeFileSync(resolve(dir, file), text);
    console.log(`wrote ${file}`);
  }
}
