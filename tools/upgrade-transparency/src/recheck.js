// Checks every contract on the upgrade watch list against Koinos mainnet: the code it runs (its
// fingerprint), its permission flags, and for system contracts the address their name points to.
// Also reports where each upgrade notice stands. READ ONLY: nothing is signed or sent, no key is used.
//
//   npm run upgrades:recheck                 (uses https://api.koinos.io, then a backup node)
//   node tools/upgrade-transparency/src/recheck.js --node https://your-node --list path --notices path
//
// Exits with code 1 when anything changed since it was recorded, when a contract has no recorded
// state yet, or when no node answers. It then prints the new "known" values to review and record.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  SYSTEM_NAMES, compareStates, mapLimit, noticeStatus, readChainId, readContractState, readSystemAddress, readTxTime,
  readUploadSender, readUploads, shortSha,
  validateNotices, validateWatchlist,
} from './upgrades.js';

export const DEFAULT_LIST = fileURLToPath(new URL('../../../site/upgrade-transparency/watchlist.json', import.meta.url));
export const DEFAULT_NOTICES = fileURLToPath(new URL('../../../site/upgrade-transparency/notices.json', import.meta.url));
export const DEFAULT_NODES = ['https://api.koinos.io', 'https://api.koinosblocks.com'];

async function pickNode(nodes, chainId, options, log) {
  for (const url of nodes) {
    try {
      const id = await readChainId(url, options);
      if (id === chainId) return url;
      log(`  ${url}: different chain (${id}), skipped`);
    } catch (e) {
      log(`  ${url}: ${e.message}`);
    }
  }
  throw new Error('no node on the list\'s chain answered');
}

async function withRetry(fn, tries = 3) {
  let last;
  for (let i = 0; i < tries; i += 1) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      await new Promise((r) => setTimeout(r, 500 * (i + 1)));
    }
  }
  throw last;
}

const today = () => new Date().toISOString().slice(0, 10);

// The newest uploads of a contract in plain lines: when, the new code, its flags, who paid and what else ran.
export async function uploadLines(url, address, options = {}, newest = 3) {
  try {
    const { uploads } = await withRetry(() => readUploads(url, address, { pages: 1, pageSize: 100, ...options }));
    if (!uploads.length) return ['no upload found in its newest 100 history entries'];
    const lines = [];
    for (const u of uploads.slice(0, newest)) {
      const [when, sender] = await Promise.all([
        withRetry(() => readTxTime(url, u.tx, options)).catch(() => null),
        withRetry(() => readUploadSender(url, u.tx, options)).catch(() => null),
      ]);
      const on = Object.entries(u.flags).filter(([, v]) => v).map(([k]) => k).join(', ') || 'none';
      const time = when?.time ? new Date(when.time).toISOString() : 'time unknown';
      const who = sender ? `paid by ${sender.payer}${sender.payee && sender.payee !== sender.payer ? ` for ${sender.payee}` : ''}, `
        + `${sender.signatures} signature(s), operations: ${sender.operations.join('; ')}` : 'sender unknown';
      lines.push(`upload ${u.tx} at block ${when?.height ?? '?'} (${time}): code ${shortSha(u.codeSha256)}, flags on: ${on}; ${who}`);
    }
    return lines;
  } catch (e) {
    return [`could not read its uploads (${e.message})`];
  }
}

export async function recheck({ list, notices = null, nodes = DEFAULT_NODES, options = {}, log = console.log, now = Date.now() } = {}) {
  const errors = validateWatchlist(list).map((e) => `watch list: ${e}`);
  const checked = notices ? validateNotices(notices) : { errors: [], warnings: [] };
  errors.push(...checked.errors.map((e) => `notices: ${e}`));
  if (errors.length) return { ok: false, problems: errors, updates: [], notes: [] };
  const url = await pickNode(nodes, list.chainId, options, log);
  log(`Reading from ${url}`);
  const problems = [];
  const notes = checked.warnings.map((w) => `notices: ${w}`);
  const updates = []; // { address, known } to record after a person has looked at the change
  const states = new Map();

  await mapLimit(list.contracts, 2, async (c) => {
    const label = `${c.name} ${c.address}`;
    if (c.systemName) {
      try {
        const points = await withRetry(() => readSystemAddress(url, c.systemName, options));
        if (points !== c.address) problems.push(`${label}: the system name "${c.systemName}" now points to ${points ?? 'nothing'}`);
      } catch (e) {
        problems.push(`${label}: could not read where the system name "${c.systemName}" points (${e.message})`);
      }
    }
    try {
      const state = await withRetry(() => readContractState(url, c.address, options));
      states.set(c.address, state);
      if (!state.exists) {
        problems.push(`${label}: no contract code at this address`);
        return;
      }
      const fresh = { codeSha256: state.codeSha256, system: state.system, flags: state.flags, checked: today() };
      if (c.known === null) {
        problems.push(`${label}: nothing recorded yet`);
        updates.push({ address: c.address, known: fresh });
        log(`  NEW      ${label} code ${shortSha(state.codeSha256)}`);
        return;
      }
      const changes = compareStates(c.known, state);
      // A project that ships updates often: a new upload is news, not an alarm. Losing the
      // permission rule (or any flag change) is still a problem.
      const flagChanges = changes.filter((ch) => !ch.startsWith('code changed'));
      const report = c.updatesOften ? flagChanges : changes;
      for (const ch of report) problems.push(`${label}: ${ch}`);
      for (const ch of changes.filter((x) => !report.includes(x))) notes.push(`${label}: ${ch} (it updates often)`);
      if (changes.length) {
        updates.push({ address: c.address, known: fresh });
        // Who changed it and when, so the person checking can tell their own upgrade from someone else's.
        for (const line of await uploadLines(url, c.address, options)) notes.push(`${label}: ${line}`);
      }
      log(`  ${changes.length ? 'CHANGED ' : 'ok      '} ${label} code ${shortSha(state.codeSha256)}`);
    } catch (e) {
      problems.push(`${label}: could not read its code and permissions (${e.message})`);
    }
  });

  // System contract names that are not on the list (a new system contract, or a name that moved).
  const listed = new Set(list.contracts.map((c) => c.systemName).filter(Boolean));
  for (const name of SYSTEM_NAMES.filter((n) => !listed.has(n))) {
    try {
      const points = await withRetry(() => readSystemAddress(url, name, options));
      if (points) problems.push(`system contract "${name}" is at ${points}, which is not on the watch list (systemName "${name}")`);
      else notes.push(`system name "${name}" points to nothing`);
    } catch (e) {
      notes.push(`system name "${name}": could not read it (${e.message})`);
    }
  }

  for (const n of notices?.notices ?? []) {
    let state = null;
    if (n.contract) {
      state = states.get(n.contract) ?? null;
      if (!state) {
        try {
          state = await withRetry(() => readContractState(url, n.contract, options));
        } catch (e) {
          notes.push(`notice ${n.id}: could not read ${n.contract} (${e.message})`);
        }
      }
    }
    const status = noticeStatus(n, state, now);
    notes.push(`notice ${n.id}: ${status.text}`);
    if (status.key === 'unexpected' || status.key === 'early') problems.push(`notice ${n.id}: ${status.text}`);
  }
  return { ok: problems.length === 0, problems, notes, updates, node: url };
}

function parseArgs(argv) {
  const args = { list: DEFAULT_LIST, notices: DEFAULT_NOTICES, nodes: DEFAULT_NODES };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--list') args.list = argv[++i];
    else if (argv[i] === '--notices') args.notices = argv[++i];
    else if (argv[i] === '--node') args.nodes = [argv[++i]];
    else throw new Error(`unknown option ${argv[i]}`);
  }
  return args;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const list = JSON.parse(readFileSync(args.list, 'utf8'));
    const notices = JSON.parse(readFileSync(args.notices, 'utf8'));
    const result = await recheck({ list, notices, nodes: args.nodes });
    for (const n of result.notes) console.log(`note: ${n}`);
    for (const p of result.problems) console.error(`PROBLEM: ${p}`);
    if (result.updates.length) {
      console.log('\nAfter checking why, record these in site/upgrade-transparency/watchlist.json ("known"):');
      console.log(JSON.stringify(result.updates, null, 2));
    }
    console.log(result.ok ? 'Every watched contract is as recorded.' : `${result.problems.length} problem(s) found.`);
    process.exitCode = result.ok ? 0 : 1;
  } catch (e) {
    console.error(`Error: ${e.message}`);
    process.exitCode = 1;
  }
}
