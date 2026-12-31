// Contract safety check (item 68): for ANY contract, not only tokens, four plain questions answered from
// the code it runs NOW: can someone make more coins, pause it, block wallets, take coins out, and who can
// change its code. Runs in Node.js 22+ and in the browser.
//
// READ ONLY. The chain is read through the starter kit's client (tools/kit/src/chain-read.js): one
// get_contract_metadata call gives the live code fingerprint and its upload switches. What that code can
// do comes from this site's contract audit (site/known-contracts/code-audit.json), which read the code of
// every family on mainnet; the chain memory says how often the address was uploaded. Nothing is signed.

import { addressBytes } from '../../kit/src/chain-read.js';
import { familyOf, mintsByChain, mintsByClaims, mintsOnce, neverUpgrades, setUpSeen, trustedName } from '../../contract-audit/src/lookup.js';

const WHO = { owner: 'its owner', governance: 'a governance vote', community: 'a community vote', admin: 'an admin' };

// The questions, in the order the page shows them. power = the contract audit's power id.
export const QUESTIONS = Object.freeze([
  { id: 'mint', power: 'mint', ask: 'Can someone make more coins?' },
  { id: 'pause', power: 'pause', ask: 'Can someone pause or freeze it?' },
  { id: 'block', power: 'block', ask: 'Can someone block wallets?' },
  { id: 'withdraw', power: 'withdraw', ask: 'Can someone take coins out of it?' },
  { id: 'change', power: null, ask: 'Can its code be changed?' },
]);

/**
 * Who may replace the code, from the switches read from the chain now. family: the audit's family for the
 * live code, or null. When the switch hands the choice to the code and the code was read and has no
 * authorize function, nobody can ever replace it.
 */
export function changeAnswer(live, family = null) {
  if (live.system) {
    return { answer: 'governance', words: 'Only a governance vote of the block producers can replace it (a Koinos system contract).' };
  }
  if (live.switches?.authorizesUploadContract && family && neverUpgrades(family)) {
    return { answer: 'never', words: 'No: the chain asks its own code before any new upload, and its code has no way to say yes. Nobody can replace it.' };
  }
  if (live.switches?.authorizesUploadContract) {
    return { answer: 'contract', words: 'The contract itself decides who may replace its code. Read its rules, or ask the project who that is.' };
  }
  return { answer: 'key', words: "Yes: whoever holds this contract's own key can replace its code at any time, with no notice. That is normal on Koinos, but you are trusting that person." };
}

/**
 * Works out the answers. Pure: no network.
 * address: the address asked about. live: reader.contractCode(address). memory: the chain memory entry for
 * the address ({ codeSha256, uploads }) or null. audit: indexAudit(code-audit.json) or null when it did not
 * load. Returns { address, kind: 'wallet' | 'contract', name, codeSha256, family, questions, notes, level,
 * changedSinceAudit, uploads }.
 *   questions: [{ id, ask, answer: 'yes' | 'normal' | 'once' | 'no' | 'unknown' | 'key' | 'contract' | 'never' | 'governance', words, functions }]
 *   level: 'watch' (a yes to make, pause or block, or hidden functions), 'ok' (none found), 'unknown' (code not read).
 */
export function checkContract({ address, live, memory = null, audit = null }) {
  if (!live?.exists) {
    return { address, kind: 'wallet', name: null, codeSha256: null, family: null, questions: [], notes: [], level: 'wallet', changedSinceAudit: false, uploads: 0 };
  }
  const family = audit ? familyOf(audit, { codeSha256: live.codeSha256 }) : null;
  // No fingerprint in chain memory: a new upload it could not read. One with more than one upload did change.
  const changedSinceAudit = Boolean(memory && (memory.codeSha256 ? memory.codeSha256 !== live.codeSha256 : memory.uploads > 1));
  const readable = Boolean(family?.codeRead && family.level !== 'unknown');
  const powers = new Map((family?.powers ?? []).map((p) => [p.id, p]));
  const who = (family?.guards ?? []).map((g) => WHO[g] ?? g);
  const whoWords = who.length ? ` Its own error messages say this needs ${who.join(' or ')}.` : '';

  const questions = QUESTIONS.map((q) => {
    if (q.id === 'change') return { id: q.id, ask: q.ask, ...changeAnswer(live, readable ? family : null), functions: [] };
    if (!readable) {
      return { id: q.id, ask: q.ask, answer: 'unknown', words: audit ? 'We have not read this code yet, so we cannot say.' : 'Our code audit did not load, so we cannot say. Try again.', functions: [] };
    }
    const p = powers.get(q.power);
    if (!p) return { id: q.id, ask: q.ask, answer: 'no', words: 'None of the usual functions for this were found in its code.', functions: [] };
    if (q.id === 'mint' && p.level !== 'watch' && mintsOnce(family)) {
      return { id: q.id, ask: q.ask, answer: 'once', words: p.words, functions: [...p.functions] };
    }
    const answer = p.level === 'watch' ? 'yes' : 'normal';
    return { id: q.id, ask: q.ask, answer, words: `${p.words}${answer === 'yes' ? whoWords : ''}`, functions: [...p.functions] };
  });

  const notes = [];
  // "Made once" and "only by claims" describe the code; only an address whose set-up we saw proves its supply.
  const supplyUnproven = readable && (mintsByChain(family) ? !live.system
    : (mintsOnce(family) || mintsByClaims(family)) && (!setUpSeen(family, address) || memory?.uploads > 1));
  if (supplyUnproven) notes.push('We can\'t confirm how this token was set up, so don\'t treat its supply as certain.');
  if (changedSinceAudit) notes.push('Its code changed since our whole-chain scan read it: the answers are for the code it runs now.');
  if (!family && audit) notes.push('This code is not in our audit yet (new, or changed since our last read of the whole chain). Be careful until it is.');
  if (family?.hidden?.length) notes.push(`Its code answers ${family.hidden.length} function${family.hidden.length === 1 ? '' : 's'} its published ABI leaves out (${family.hidden.join(', ')}), so wallets and apps won't show them.`);
  if (readable && family.unnamed > 0 && !live.switches?.authorizesCallContract) notes.push(`Its code also answers ${family.unnamed} function${family.unnamed === 1 ? '' : 's'} we cannot name, which this check cannot judge.`);
  if (!live.system && (live.switches?.authorizesCallContract || live.switches?.authorizesTransactionApplication)) notes.push('It is a smart wallet or contract account: its own code, not just a key, approves what this address does.');
  if (memory?.uploads > 1) notes.push(`Its code has been replaced ${memory.uploads - 1} time${memory.uploads === 2 ? '' : 's'} since it was first uploaded.`);
  if (readable && family.members > 1) notes.push(`${family.members.toLocaleString('en-US')} contracts run this same code.`);

  const watch = questions.some((q) => q.answer === 'yes') || (family?.hidden?.length ?? 0) > 0;
  const level = !readable ? 'unknown' : watch ? 'watch' : 'ok';
  return {
    address, kind: 'contract', name: trustedName(family, address), codeSha256: live.codeSha256, claimsOnly: mintsByClaims(family), chainOnly: mintsByChain(family), supplyUnproven, family: family ? { name: family.name, kind: family.kind, confidence: family.confidence, summary: family.summary ?? null } : null,
    questions, notes, level, changedSinceAudit, uploads: memory?.uploads ?? null, system: Boolean(live.system),
  };
}

/** One plain line for the top of the result. */
export function verdictLine(result) {
  if (result.kind === 'wallet') return 'This is a plain wallet, not a contract: no code runs here.';
  // A Koinos system contract (KOIN, VHP, governance...) whose newest code our audit has not read yet: say what it is,
  // not "send only what you can lose" (live 2026-12-16, real KOIN after its code was replaced by a governance vote).
  if (result.level === 'unknown' && result.system) return 'This is part of Koinos itself (a system contract): only a governance vote of the block producers can change it. We have not read its newest code yet, so the answers below say unknown.';
  if (result.level === 'unknown') return 'We could not read what this code can do. Be careful: send only what you can lose.';
  const yes = result.questions.filter((q) => q.answer === 'yes').map((q) => ({ mint: 'make more coins', pause: 'pause it', block: 'block wallets' }[q.id] ?? q.id));
  if (yes.length) return `Careful: someone can ${yes.join(', ')}. Find out who before you approve or deposit.`;
  if (result.level === 'watch') return 'Careful: its code has functions that wallets and apps do not show.';
  const change = result.questions.find((q) => q.id === 'change')?.answer;
  if (result.supplyUnproven) return 'Its code can\'t make more coins at will, but we can\'t confirm how this token was set up: don\'t treat its supply as certain.';
  if (result.system && result.chainOnly) return 'This is part of Koinos itself. No person can make its coins directly (only Koinos system code can, such as block rewards and the KOIN claim), pause it or block wallets. Only a governance vote can change its code.';
  if (change === 'never' && result.claimsOnly) return 'Nobody can make coins at will (only claims of its fixed airdrops make them), pause it, block wallets or replace its code.';
  if (change === 'never') return 'No way to make more coins, pause it or block wallets was found in its code, and nobody can replace its code.';
  return 'No way to make more coins, pause it or block wallets was found in its code. Its code can still be changed: see below.';
}

/**
 * Reads the live code and works out the answers. reader: createReader(...) from the kit.
 * memoryIndex: Map address -> chain memory entry, or null. audit: indexAudit(...) or null.
 */
export async function checkAddress(reader, address, { memoryIndex = null, audit = null } = {}) {
  await addressBytes(address); // a plain-words error for a typo, before any request
  const clean = String(address).trim();
  const live = await reader.contractCode(clean);
  return checkContract({ address: clean, live, memory: memoryIndex?.get(clean) ?? null, audit });
}
