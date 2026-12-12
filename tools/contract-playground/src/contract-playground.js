// Contract playground: call a contract's read functions from a form. Runs in Node.js 22+ and in the browser.
// READ ONLY: every read goes through the starter kit's client (tools/kit/src/chain-read.js), which refuses
// anything that writes, and only methods the ABI marks read_only are ever called.
//
// SECURITY (CLAUDE.md, CVE-2026-41242): arguments are built and answers decoded ONLY with ABIs from this
// site's checked ABI registry (or the standard token ABI for tokens on the checked token list). This file never
// reads an ABI from the chain or takes one from a person: a contract with no checked ABI is refused.

import { addressBytes, base64urlToBytes } from '../../kit/src/chain-read.js';
import { lookup, methodList, normalizeAbi } from '../../abi-registry/src/abi.js';
import { argumentFields, decodeResult, encodeCall } from '../../abi-registry/src/decode.js';

export const MAX_ARGS_TEXT = 4000;

/**
 * Every contract the playground can call: registry contracts first, then tokens on the checked token list
 * (standard token ABI). Returns [{ address, name, abiId, from }] with no address twice.
 */
export function playgroundContracts({ registry, tokens = [] } = {}) {
  const out = [];
  const seen = new Set();
  for (const c of registry?.contracts ?? []) {
    if (seen.has(c.address)) continue;
    seen.add(c.address);
    out.push({ address: c.address, name: c.name, abiId: c.abi, from: 'registry' });
  }
  for (const t of tokens) {
    if (!t?.address || seen.has(t.address)) continue;
    const hit = lookup(t.address, { registry, tokens });
    if (!hit) continue;
    seen.add(t.address);
    out.push({ address: t.address, name: hit.name, abiId: hit.abiId, from: hit.from });
  }
  return out;
}

/**
 * The checked ABI for an address: { name, abiId, from, abi } or null when the site has none.
 * abis: { id: ABI file } from the registry. Never asks the chain.
 */
export function checkedAbiFor(address, { registry, abis = {}, tokens = [] } = {}) {
  const hit = lookup(String(address ?? '').trim(), { registry, tokens });
  if (!hit || !abis[hit.abiId]) return null;
  let abi;
  try {
    abi = normalizeAbi(abis[hit.abiId]);
  } catch {
    return null;
  }
  return { name: hit.name, abiId: hit.abiId, from: hit.from, abi };
}

/** The read functions of a clean ABI, sorted by name: [{ name, entryPoint, entryHex, argument, returns, description }]. */
export function readFunctions(abi) {
  return methodList(abi).filter((m) => m.readOnly).sort((a, b) => a.name.localeCompare(b.name));
}

const SAMPLE = { address: '1...', number: '0', text: '', 'yes/no': false, bytes: '', list: [], group: {} };

/** A method's argument fields and a starting JSON text for the form. */
export function argumentsTemplate(abi, method) {
  const fields = argumentFields(abi, method);
  const sample = {};
  for (const f of fields) sample[f.name] = SAMPLE[f.kind];
  return { fields, text: fields.length ? JSON.stringify(sample, null, 2) : '{}' };
}

/** The person's arguments text -> a plain object. Throws plain words for anything else. */
export function parseArguments(text) {
  const t = String(text ?? '').trim() || '{}';
  if (t.length > MAX_ARGS_TEXT) throw new Error(`The arguments are too long (over ${MAX_ARGS_TEXT} characters).`);
  let value;
  try {
    value = JSON.parse(t);
  } catch {
    throw new Error('The arguments are not valid JSON. Keep the quotes and the { } brackets.');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('The arguments must be one { ... } object.');
  return value;
}

/**
 * Calls one read function. reader: createReader(...) from the kit. Returns { method, args, answer }.
 * Refuses methods that are not read only, or that are not in the checked ABI.
 */
export async function callRead(reader, { address, abi, method, args = {} }) {
  await addressBytes(address);
  const clean = normalizeAbi(abi);
  const m = Object.hasOwn(clean.methods, method) ? clean.methods[method] : null;
  if (!m) throw new Error(`"${String(method).slice(0, 60)}" is not a function of this contract.`);
  if (!m.read_only) throw new Error(`"${method}" changes things on chain, so the playground will not call it. Only read functions run here.`);
  for (const f of argumentFields(clean, method)) {
    const v = args[f.name];
    if (f.kind === 'address' && v !== undefined && v !== '') await addressBytes(v);
  }
  let call;
  try {
    call = await encodeCall(clean, address, method, args);
  } catch (e) {
    throw new Error(`The arguments do not fit this function (${String(e?.message ?? e).slice(0, 120)}).`);
  }
  const bytes = await reader.readContract(String(address).trim(), m.entry_point, base64urlToBytes(call.args));
  const answer = bytes.length ? await decodeResult(clean, method, bytes) : {};
  return { method, args, answer };
}

/** An answer as readable JSON text (big numbers stay text). */
export function answerText(answer) {
  return JSON.stringify(answer ?? {}, (k, v) => (typeof v === 'bigint' ? v.toString() : v), 2);
}

/** A koilib snippet that makes the same call from an app (Node.js 22, ABI file saved next to it). */
export function codeExample({ address, abiId, method, args = {} }) {
  return [
    `// Save https://koinos-tools.pages.dev/abi-registry/abis/${abiId}.json next to this file:`,
    "// a checked ABI from Koinos Tools' ABI registry (never one read from the chain).",
    "import { Contract, Provider } from 'koilib';",
    `import abi from './${abiId}.json' with { type: 'json' };`,
    '',
    `const contract = new Contract({ id: '${address}', abi, provider: new Provider(['https://api.koinos.io']) });`,
    `const { result } = await contract.functions.${method}(${JSON.stringify(args)});`,
    'console.log(result);',
  ].join('\n');
}
