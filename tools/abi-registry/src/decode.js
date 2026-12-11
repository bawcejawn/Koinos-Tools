// Turns a contract call (or event) into a method name and readable arguments, using an ABI from the
// registry. This is what the transaction explainer builds on. Uses koilib's Serializer (MIT).
// Read only: decoding never signs or sends anything.

import { Serializer, utils } from 'koilib';
import { findMethod, normalizeAbi } from './abi.js';

// Building a Serializer is slow, so keep one per set of types (koilib_types objects by reference,
// base64 descriptors by their text).
const byObject = new WeakMap();
const byText = new Map();

function serializerFor(abi) {
  const types = abi.koilib_types ?? abi.types;
  if (!types) throw new Error('this ABI has no type descriptions, so arguments cannot be read');
  const cache = typeof types === 'string' ? byText : byObject;
  if (!cache.has(types)) {
    if (cache === byText && byText.size > 50) byText.clear();
    cache.set(types, new Serializer(types));
  }
  return cache.get(types);
}

// call = { contract_id, entry_point, args } (args as base64url text, the way transactions carry them).
// Returns { method, readOnly, args } or { method: null } when the ABI has no such entry point.
export async function decodeCall(abiInput, call) {
  const abi = normalizeAbi(abiInput);
  const method = findMethod(abi, call?.entry_point);
  if (!method) return { method: null };
  if (!method.argument) return { method: method.name, readOnly: method.read_only, args: {} };
  const args = await serializerFor(abi).deserialize(call.args ?? '', method.argument);
  return { method: method.name, readOnly: method.read_only, args };
}

// event = { name, data } as found in a transaction receipt. Returns { name, args } or null when the
// ABI does not describe this event.
export async function decodeEvent(abiInput, event) {
  const abi = normalizeAbi(abiInput);
  const type = abi.events?.[event?.name]?.type;
  if (!type) return null;
  return { name: event.name, args: await serializerFor(abi).deserialize(event.data ?? '', type) };
}

// The other way round (used by tests and by apps that build calls): method name + args -> call.
export async function encodeCall(abiInput, contractId, name, args = {}) {
  const abi = normalizeAbi(abiInput);
  const m = abi.methods[name];
  if (!m) throw new Error(`method ${name} is not in the ABI`);
  const bytes = m.argument ? await serializerFor(abi).serialize(args, m.argument) : new Uint8Array(0);
  return { contract_id: contractId, entry_point: m.entry_point, args: utils.encodeBase64url(bytes) };
}

// The fields a method's argument takes, for forms: [{ name, type, repeated, kind }] where kind is
// 'address', 'number', 'text', 'yes/no', 'bytes', 'list' or 'group'. Use only with checked ABIs.
export function argumentFields(abiInput, name) {
  const abi = normalizeAbi(abiInput);
  const m = abi.methods[name];
  if (!m) throw new Error(`method ${name} is not in the ABI`);
  if (!m.argument) return [];
  const type = serializerFor(abi).root.lookupType(m.argument);
  return Object.values(type.fields).map((f) => {
    const btype = f.options?.['(koinos.btype)'] ?? f.options?.['(btype)'] ?? null;
    let kind = 'group';
    if (f.repeated) kind = 'list';
    else if (btype === 'ADDRESS' || btype === 'CONTRACT_ID') kind = 'address';
    else if (/^u?int(32|64)$|^s?fixed(32|64)$|^sint(32|64)$|^double$|^float$/.test(f.type)) kind = 'number';
    else if (f.type === 'string') kind = 'text';
    else if (f.type === 'bool') kind = 'yes/no';
    else if (f.type === 'bytes') kind = 'bytes';
    return { name: f.name, type: f.type, repeated: Boolean(f.repeated), kind };
  });
}

// A read function's answer (bytes or base64url text) -> a plain object, with the method's return type.
export async function decodeResult(abiInput, name, result) {
  const abi = normalizeAbi(abiInput);
  const m = abi.methods[name];
  if (!m) throw new Error(`method ${name} is not in the ABI`);
  if (!m.return) return {};
  const bytes = typeof result === 'string' ? utils.decodeBase64url(result) : (result ?? new Uint8Array(0));
  return serializerFor(abi).deserialize(bytes, m.return);
}
