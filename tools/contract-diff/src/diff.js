// Contract diff: compare two versions of a Koinos contract, or the code of two contracts. It says
// whether the code is the same (fingerprint), how its size changed, which upgrade rights changed, and
// which functions (ABI methods) and events were added, removed or changed.
//
// Where versions come from: every upload of new code is an upload_contract operation in the
// contract's own history. It carries the whole code (so its fingerprint and size) and the rights
// flags, and usually the ABI the uploader attached. Nobody checks that ABI: it can be wrong.
//
// READ ONLY: reads go through the upgrade watcher's and the ABI registry's read-only helpers, which
// refuse anything that is not a read call. ABIs are only checked and compared as data (normalizeAbi),
// never handed to a decoder. No dependencies: runs in Node 22+ and in the browser.

import {
  FLAGS, KOINOS_ADDRESS, addressBytes, base64ToBytes, flagWords, readContractState, readTxTime, rpc, sha256Hex, shortSha,
} from '../../upgrade-transparency/src/upgrades.js';
import { entryHex, normalizeAbi } from '../../abi-registry/src/abi.js';
import { readChainAbi, readOnlyRpc } from '../../abi-registry/src/chain.js';
import { templateOf } from './templates.js';

export { KOINOS_ADDRESS, shortSha };
export const MAX_PAGES = 20;
export const PAGE_SIZE = 100;
// Longest bytecode we hash in the browser (Koinos caps contracts far below this).
export const MAX_CODE_BYTES = 4 * 1024 * 1024;

// One upload operation -> a version, or null when it is not an upload of this address.
export async function versionFromUpload(op, address) {
  const up = op?.upload_contract;
  if (!up || up.contract_id !== address) return null;
  let code = null;
  try {
    if (typeof up.bytecode === 'string' && up.bytecode.length <= MAX_CODE_BYTES * 1.4) code = base64ToBytes(up.bytecode);
  } catch {
    code = null;
  }
  const version = {
    codeSha256: code ? await sha256Hex(code) : null,
    size: code ? code.length : null,
    flags: Object.fromEntries(Object.entries(FLAGS).map(([k, chainName]) => [k, up[chainName] === true])),
    abi: null,
    abiError: null,
  };
  if (typeof up.abi === 'string' && up.abi.trim()) {
    try {
      version.abi = normalizeAbi(up.abi);
    } catch (e) {
      version.abiError = e.message;
    }
  }
  return version;
}

/**
 * Every upload of new code to `address` found in its history, newest first:
 * [{ tx, seq, codeSha256, size, flags, abi, abiError }].
 * Busy contracts have long histories: this reads up to `pages` pages of 100 entries from the newest,
 * plus the first 100 (where the contract was created). complete is true when nothing was skipped.
 */
export async function readVersions(url, address, { pages = 5, ...options } = {}) {
  await addressBytes(address);
  const limit = Math.max(1, Math.min(MAX_PAGES, Math.floor(pages)));
  const found = new Map(); // seq -> version
  const scan = async (values) => {
    for (const v of values) {
      const trx = v?.trx;
      if (!trx?.transaction || trx.receipt?.reverted) continue;
      for (const op of trx.transaction.operations ?? []) {
        const version = await versionFromUpload(op, address);
        if (!version) continue;
        const seq = Number(v.seq_num ?? 0);
        found.set(seq, { tx: String(trx.transaction.id ?? ''), seq, ...version });
      }
    }
  };
  let seq = null;
  let read = 0;
  let complete = false;
  let lowest = Infinity;
  for (let page = 0; page < limit && !complete; page += 1) {
    const params = { address, limit: PAGE_SIZE, ascending: false, irreversible: false };
    if (seq !== null) params.seq_num = String(seq);
    const result = await rpc(url, 'account_history.get_account_history', params, options);
    const values = Array.isArray(result.values) ? result.values : [];
    read += values.length;
    await scan(values);
    for (const v of values) lowest = Math.min(lowest, Number(v?.seq_num ?? 0));
    const lastSeq = Number(values[values.length - 1]?.seq_num ?? 0);
    if (values.length < PAGE_SIZE || lastSeq <= 0) complete = true;
    else seq = lastSeq - 1;
  }
  if (!complete) {
    const result = await rpc(url, 'account_history.get_account_history', { address, seq_num: '0', limit: PAGE_SIZE, ascending: true, irreversible: false }, options);
    const values = (Array.isArray(result.values) ? result.values : []).filter((v) => Number(v?.seq_num ?? 0) < lowest);
    read += values.length;
    await scan(values);
    if (values.length && Number(values[values.length - 1]?.seq_num ?? 0) >= lowest - 1) complete = true;
  }
  return { versions: [...found.values()].sort((a, b) => b.seq - a.seq), read, complete };
}

/**
 * What runs at `address` now, as a version: fingerprint and flags from the chain, and the ABI the
 * node keeps for it (the last uploaded one). Size is known only when the upload was found in history.
 */
export async function readCurrent(url, address, { versions = [], ...options } = {}) {
  await addressBytes(address);
  const state = await readContractState(url, address, options);
  if (!state.exists) return { exists: false };
  const upload = versions.find((v) => v.codeSha256 === state.codeSha256);
  let abi = upload?.abi ?? null;
  let abiError = upload?.abiError ?? null;
  if (!abi && !abiError) {
    try {
      const chain = await readChainAbi(readOnlyRpc(url, { fetchFn: options.fetchFn }), address);
      if (chain.published) ({ abi = null, error: abiError = null } = chain);
    } catch {
      abi = null;
    }
  }
  return {
    exists: true,
    system: state.system,
    codeSha256: state.codeSha256,
    size: upload?.size ?? null,
    flags: state.flags,
    abi,
    abiError,
    tx: upload?.tx ?? null,
  };
}

/**
 * The version list the page shows, newest first, with plain labels (walk-through fix, 2026-12-16):
 * - back-to-back uploads of the same code, rights and ABI are one row (`repeats` counts the extra uploads),
 * - when the code that runs now is not among the uploads found (very long histories, like KOIN's), a "Now"
 *   row is added from the chain and the note says why, in plain words,
 * - "Version N" numbers are used only when the whole history was read; otherwise rows say
 *   "First upload" and "Earlier upload", since the real count is unknown.
 * Returns { versions, note }.
 */
export function labelVersions(found, current) {
  const same = (a, b) => a.codeSha256 === b.codeSha256
    && JSON.stringify(a.flags ?? {}) === JSON.stringify(b.flags ?? {})
    && JSON.stringify(a.abi ?? null) === JSON.stringify(b.abi ?? null);
  const list = [];
  for (const v of found.versions ?? []) {
    const last = list[list.length - 1];
    if (last && same(last, v)) {
      last.repeats = (last.repeats ?? 0) + 1;
      continue;
    }
    list.push({ ...v, repeats: 0 });
  }
  const complete = Boolean(found.complete);
  const n = list.length;
  let versions = list.map((v, i) => {
    let label;
    if (i === 0 && v.codeSha256 === current.codeSha256) label = 'Now';
    else if (complete) label = `Version ${n - i}`;
    else if (i === n - 1) label = 'First upload';
    else label = 'Earlier upload';
    if (complete && i === 0 && v.codeSha256 === current.codeSha256) label = `Version ${n} (now)`;
    if (v.repeats) label += ` (uploaded ${v.repeats + 1} times, same code)`;
    return { ...v, label };
  });
  const notes = [];
  if (!versions.some((v) => v.codeSha256 === current.codeSha256)) {
    versions = [{ ...current, label: 'Now', time: null, repeats: 0 }, ...versions];
    notes.push(current.system
      ? 'This is a system contract: its code is changed only by a governance vote. Its history is so long that the upload of the code it runs now could not be found, so "Now" is read straight from the chain.'
      : 'Its history is so long that the upload of the code it runs now could not be found, so "Now" is read straight from the chain.');
  }
  if (!complete) notes.push('Only the newest and the first part of its history were read, so uploads in the middle may be missing.');
  if (versions.length) versions[0] = { ...versions[0], flags: current.flags };
  return { versions, note: notes.join(' ') };
}

// When each version's upload got into a block (ms), for the newest `max` versions. Mutates and
// returns the list; a version whose time can't be read keeps time: null.
export async function addTimes(url, versions, { max = 12, ...options } = {}) {
  for (const v of versions.slice(0, max)) {
    try {
      v.time = (await readTxTime(url, v.tx, options))?.time ?? null;
    } catch {
      v.time = null;
    }
  }
  return versions;
}

const methodsOf = (abi) => Object.entries(abi?.methods ?? {}).map(([name, m]) => ({ name, ...m }));
const sig = (m) => `${m.argument || '(none)'} -> ${m.return || '(none)'}`;

/**
 * Compares two ABIs (clean ones from normalizeAbi). Methods are matched by name, then a removed and
 * an added method with the same entry point are reported as a rename.
 * Returns { added, removed, renamed, changed, eventsAdded, eventsRemoved, same }.
 */
export function diffAbis(a, b) {
  const before = new Map(methodsOf(a).map((m) => [m.name, m]));
  const after = new Map(methodsOf(b).map((m) => [m.name, m]));
  let added = [...after.values()].filter((m) => !before.has(m.name));
  let removed = [...before.values()].filter((m) => !after.has(m.name));
  const renamed = [];
  for (const r of [...removed]) {
    const twin = added.find((m) => m.entry_point === r.entry_point);
    if (twin) {
      renamed.push({ from: r.name, to: twin.name, entryHex: entryHex(r.entry_point) });
      added = added.filter((m) => m !== twin);
      removed = removed.filter((m) => m !== r);
    }
  }
  const changed = [];
  for (const [name, m] of after) {
    const old = before.get(name);
    if (!old) continue;
    const what = [];
    if (old.entry_point !== m.entry_point) what.push(`entry point ${entryHex(old.entry_point)} -> ${entryHex(m.entry_point)}`);
    if (old.read_only && !m.read_only) what.push('was read only, now it can change things');
    if (!old.read_only && m.read_only) what.push('now read only');
    if (sig(old) !== sig(m)) what.push(`takes/returns ${sig(old)} -> ${sig(m)}`);
    if (what.length) changed.push({ name, what, risky: old.read_only && !m.read_only });
  }
  const evA = Object.keys(a?.events ?? {});
  const evB = Object.keys(b?.events ?? {});
  const eventsAdded = evB.filter((e) => !evA.includes(e));
  const eventsRemoved = evA.filter((e) => !evB.includes(e));
  const view = (m) => ({ name: m.name, entryHex: entryHex(m.entry_point), readOnly: m.read_only });
  return {
    added: added.map(view),
    removed: removed.map(view),
    renamed,
    changed,
    eventsAdded,
    eventsRemoved,
    same: !added.length && !removed.length && !renamed.length && !changed.length && !eventsAdded.length && !eventsRemoved.length,
  };
}

/**
 * Compares two versions ({ codeSha256, size, flags, abi, abiError }; a is the older or "first" one).
 * Returns { sameCode, size: { a, b, change }, flags: [{ flag, from, to, words, risky }], abi, notes }.
 * notes are plain-words lines, most important first; level is 'same', 'changed', 'warning' or 'unknown' (one side's code
 * could not be read, and nothing riskier was found).
 */
export function compareVersions(a, b) {
  const sameCode = Boolean(a.codeSha256 && a.codeSha256 === b.codeSha256);
  const flags = [];
  for (const flag of Object.keys(FLAGS)) {
    const from = Boolean(a.flags?.[flag]);
    const to = Boolean(b.flags?.[flag]);
    if (from !== to) flags.push({ flag, from, to, words: flagWords(flag, to), risky: to });
  }
  const abi = a.abi && b.abi ? diffAbis(a.abi, b.abi) : null;
  const notes = [];
  let level = 'same';
  if (sameCode) notes.push('Same code: both fingerprints match, so the two run exactly the same program.');
  else if (a.codeSha256 && b.codeSha256) {
    level = 'changed';
    notes.push(`Different code: fingerprint ${shortSha(a.codeSha256)} became ${shortSha(b.codeSha256)}.`);
  } else {
    // Never "no difference" for code nobody could read (audit AB-131): its own grey answer.
    level = 'unknown';
    notes.push('The code of one side could not be read, so the code itself is not compared.');
  }
  // Koinos Tools templates are named, with the options each build offers.
  const templates = { a: a.codeSha256 ? templateOf(a.codeSha256) : null, b: b.codeSha256 ? templateOf(b.codeSha256) : null };
  if (templates.a && templates.b && templates.a.template !== templates.b.template) {
    const added = templates.b.options.filter((o) => !templates.a.options.includes(o));
    notes.push(`Koinos Tools template: ${templates.a.name} became ${templates.b.name}.${added.length ? ` Options the newer one offers: ${added.join(' ')}` : ''}`);
  } else if (templates.a && templates.b) {
    if (!sameCode) notes.push(`Both are builds of the ${templates.b.name.replace(/ \(build \d+\)$/, '')}: build ${templates.a.build} and build ${templates.b.build}. Its options: ${templates.b.options.join(' ')}`);
    else notes.push(`It is the ${templates.b.name}. Its options: ${templates.b.options.join(' ')}`);
  } else {
    for (const [side, t] of [['First', templates.a], ['Second', templates.b]]) if (t) notes.push(`${side}: the ${t.name}. Its options: ${t.options.join(' ')}`);
  }
  for (const f of flags) {
    level = f.risky ? 'warning' : level === 'same' ? 'changed' : level;
    notes.push(`${f.risky ? 'Rights gained' : 'Rights given up'}: ${f.words}`);
  }
  if (abi) {
    if (abi.removed.length) notes.push(`Functions removed: ${abi.removed.map((m) => m.name).join(', ')}. Apps calling them will fail.`);
    if (abi.added.length) notes.push(`Functions added: ${abi.added.map((m) => m.name).join(', ')}.`);
    if (abi.renamed.length) notes.push(`Functions renamed: ${abi.renamed.map((r) => `${r.from} to ${r.to}`).join(', ')}.`);
    const risky = abi.changed.filter((c) => c.risky);
    if (risky.length) {
      level = 'warning';
      notes.push(`Was read only, now can change things: ${risky.map((c) => c.name).join(', ')}.`);
    }
    if (abi.changed.length > risky.length) notes.push(`Functions changed: ${abi.changed.filter((c) => !c.risky).map((c) => c.name).join(', ')}.`);
    if (!sameCode && abi.same) notes.push('The functions (ABI) look the same: the change is inside the code.');
    if (sameCode && !abi.same) notes.push('Same code but different ABIs: an ABI is only a label the uploader attached, so trust the code.');
    if (level === 'same' && !abi.same) level = 'changed';
  } else if (!a.abi || !b.abi) {
    notes.push('No usable ABI on one side, so functions are not compared.');
  }
  return {
    sameCode,
    size: { a: a.size ?? null, b: b.size ?? null, change: a.size != null && b.size != null ? b.size - a.size : null },
    flags,
    abi,
    notes,
    level,
    templates,
  };
}
