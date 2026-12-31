// The airdrop audit gate: a token must pass every check here before the airdrop tool will send it.
//
// Carl's rule (2026-12-05): "any token sent through the airdrop must pass a full contract audit from
// our tools". Airdrops are a common way to push scam tokens into many wallets, so the gate is strict
// and fails closed: when something cannot be read, the token does not pass.
//
// The checks reuse the site's other tools:
//   - token list (tools/token-list): known copies and look-alike names of verified tokens;
//   - source verification (tools/source-verification): the code it runs was rebuilt from public source;
//   - code templates (token list codeTemplates): the exact code was checked by a person;
//   - upgrade transparency (tools/upgrade-transparency): who can replace its code;
//   - the wallet safety scanner's readers (tools/wallet-scanner), plain JSON-RPC, read only.
// Code fingerprints (sha256 of the wasm) are the same on every chain, so source records and code
// templates count on a local test chain too. Addresses on the token list only count on mainnet.
//
// Nothing here signs or sends. Every node call is a read (READ_METHODS in the scanner).

import {
  MAINNET_CHAIN_ID, NodeSaid, checkFiles, readBalance, readChainId, readContractState, readTokenInfo,
} from '../../wallet-scanner/src/scanner.js';
import { addressBytes, upgradeRule } from '../../upgrade-transparency/src/upgrades.js';
import { checkToken, hasHiddenLetters, tierOf } from '../../token-list/src/token-list.js';
import { isMainnetChainId } from '../../kit/src/chain-id.js';

export { loadSiteFiles } from '../../wallet-scanner/src/scanner.js';

export const PASS = 'pass';
export const FAIL = 'fail';
export const WARN = 'warn';

const short = (error) => String(error?.message ?? error).slice(0, 200);

// Where to send someone whose token did not pass.
export const FIX_LINKS = Object.freeze({
  source: { text: 'Get its source code verified', tool: 'source-verification' },
  tokenList: { text: 'Look it up in the token list', tool: 'token-list' },
  upgrades: { text: 'See who can change it', tool: 'upgrade-transparency' },
});

/**
 * Decides, from facts already read, whether a token passes. Pure: no reads, so it is easy to test.
 * facts: { address, chainId, info: { symbol, name, decimals } | null, infoError, state | null, stateError }
 * files: { tokenList, sourceIndex } as checked by the scanner's checkFiles (a missing list is null).
 * Returns { pass, checks: [{ id, level, title, detail, action? }], codeSha256, checkedBy }.
 * checkedBy says how the code was checked: 'system', 'source', 'template', 'verified-list' or null.
 */
export function judgeToken(facts, files = {}) {
  const checks = [];
  const add = (id, level, title, detail = '', action) => checks.push({ id, level, title, detail, ...(action && { action }) });
  const { address, chainId, info, state } = facts;
  const onMainnet = isMainnetChainId(chainId);
  // With the same-names file, a token named after a famous coin or sharing a name is checked too (item 63).
  const tokenList = files.tokenList && files.sameNames?.chainId === files.tokenList.chainId ? { ...files.tokenList, sameNames: files.sameNames } : files.tokenList ?? null;
  const sourceIndex = files.sourceIndex ?? null;
  let checkedBy = null;

  // 1. It answers like a token.
  if (info) {
    add('token', PASS, `It answers like a token: ${info.symbol} (${info.name}), ${info.decimals} decimals.`);
  } else {
    add('token', FAIL, 'It does not answer like a token.', facts.infoError ?? 'The node gave no symbol, name or decimals for this address.');
  }

  // 2. Its code has been checked by someone.
  const sha = state?.exists ? state.codeSha256 : null;
  if (!state) {
    add('code', FAIL, 'Could not read which code it runs, so it cannot pass.', facts.stateError ?? '', FIX_LINKS.source);
  } else if (!state.exists) {
    add('code', FAIL, 'No contract runs at this address.', 'A token is a contract. This is a plain wallet, or nothing was uploaded here.');
  } else if (state.system) {
    checkedBy = 'system';
    add('code', PASS, 'It is a Koinos system contract.', 'Its code comes only through governance proposals that block producers vote on.');
  } else if (!tokenList && !sourceIndex) {
    add('code', FAIL, 'Could not read the lists of checked code, so it cannot pass.', 'Reload the page and try again.');
  } else {
    const record = sourceIndex?.records?.find((r) => r.codeSha256 === sha);
    const template = tokenList?.codeTemplates?.find((c) => c.codeSha256 === sha);
    const entry = onMainnet ? tokenList?.tokens?.find((t) => t.address === address) : undefined;
    const verifiedEntry = entry && tierOf(entry) === 'verified' ? entry : undefined;
    if (record) {
      checkedBy = 'source';
      add('code', PASS, record.edited ? `Its code is known: ${record.name}.` : `Its source code is verified: ${record.name}.`, `The code it runs was rebuilt from public source code${record.edited ? ' plus a small change, shown on the source verification page,' : ','} and the fingerprints match.`);
    } else if (template) {
      checkedBy = 'template';
      add('code', PASS, `It runs a token code that was checked: ${template.name}.`, template.note ?? '');
    } else if (verifiedEntry && (!verifiedEntry.codeSha256 || verifiedEntry.codeSha256 === sha)) {
      checkedBy = 'verified-list';
      add('code', PASS, `It is ${verifiedEntry.symbol} on the verified token list.`, 'Its address and code were checked by hand.');
    } else if (verifiedEntry) {
      add('code', FAIL, 'Its code changed since it was checked.', `The verified token list has a different code fingerprint for ${verifiedEntry.symbol}. The new code has not been checked yet.`, FIX_LINKS.upgrades);
    } else {
      add('code', FAIL, 'Nobody has checked this token\'s code.', 'Its source code is not verified and it does not run a checked token code. The airdrop tool only sends tokens whose code was checked. Verify its source first.', FIX_LINKS.source);
    }
  }

  // 3. It is not a copy of another token.
  if (info) {
    const hidden = hasHiddenLetters(info.symbol) || hasHiddenLetters(info.name);
    if (hidden) {
      add('lookalike', FAIL, 'Its name or symbol uses hidden letters or letters from other alphabets.', 'That is a common trick to copy a well-known token\'s name.', FIX_LINKS.tokenList);
    } else if (onMainnet && !tokenList) {
      add('lookalike', FAIL, 'Could not read the token list, so look-alikes could not be ruled out.', 'Reload the page and try again.');
    } else if (onMainnet) {
      const check = checkToken(tokenList, { address, symbol: info.symbol });
      if (check.status === 'known-lookalike') {
        add('lookalike', FAIL, `It is a known copy${check.real ? ` of ${check.real.symbol}` : ''}.`, check.lookalike?.reason ?? '', FIX_LINKS.tokenList);
      } else if (check.status === 'lookalike') {
        add('lookalike', FAIL, `Its symbol reads like ${check.real.symbol}, but it is a different token.`, `The real ${check.real.symbol} is at ${check.real.address}.`, FIX_LINKS.tokenList);
      } else if (check.status === 'verified' && check.warnings.length) {
        add('lookalike', FAIL, 'It does not match its entry on the verified token list.', check.warnings.join(' '), FIX_LINKS.tokenList);
      } else if (check.near) {
        add('lookalike', WARN, `Its symbol is almost ${check.near.symbol}, but it is a different token.`, `The real ${check.near.symbol} is at ${check.near.address}. Make sure this is the token you mean.`, FIX_LINKS.tokenList);
      } else {
        add('lookalike', PASS, check.status === 'verified' ? 'It is the real token of that name (verified list).' : 'Its name does not copy a verified token.');
      }
    } else {
      add('lookalike', PASS, 'No hidden letters in its name. (The token list is for mainnet, so names were not compared on this test chain.)');
    }
  }

  // 4. Who can change it. Shown, never blocks: most Koinos tokens can be upgraded by their owner.
  if (state?.exists) {
    const rule = upgradeRule(state);
    const level = rule.level === 'system' ? PASS : WARN;
    add('upgrades', level, rule.level === 'one-key' ? 'Its owner can replace its code at any time.' : rule.level === 'own-rules' ? 'Its own code decides who may replace its code.' : 'Only governance can change it.', rule.text, level === WARN ? FIX_LINKS.upgrades : undefined);
  }

  return { pass: checks.length > 0 && checks.every((c) => c.level !== FAIL), checks, codeSha256: sha, checkedBy };
}

/**
 * Reads what the gate needs and judges the token. Read only.
 * options: { url, token, files (from loadSiteFiles), network: 'mainnet' | 'test', fetchFn, timeoutMs }
 * network 'mainnet' requires a mainnet node; 'test' requires a node that is NOT mainnet.
 * Returns judgeToken's answer plus { address, chainId, info, state, notes }.
 */
export async function auditToken({ url, token, files = {}, network, ...options }) {
  await addressBytes(token); // a typo fails the checksum here
  const chainId = await readChainId(url, options);
  if (!chainId) throw new Error('The node did not give its chain id.');
  if (network === 'mainnet' && !isMainnetChainId(chainId)) throw new Error('This node is not on Koinos mainnet. Pick the network it is on.');
  if (network === 'test' && isMainnetChainId(chainId)) throw new Error('This node is on Koinos mainnet, not a test chain. Pick Koinos mainnet.');
  const checked = checkFiles(files);
  const facts = { address: token, chainId, info: null, state: null };
  try {
    facts.info = await readTokenInfo(url, token, options);
  } catch (error) {
    facts.infoError = error instanceof NodeSaid ? 'The contract refused to give its symbol, name or decimals.' : `Could not read it: ${short(error)}`;
  }
  try {
    facts.state = await readContractState(url, token, options);
  } catch (error) {
    facts.stateError = short(error);
  }
  const verdict = judgeToken(facts, checked.files);
  return { ...verdict, address: token, chainId, info: facts.info, state: facts.state, notes: checked.notes };
}

/**
 * Right before each batch is sent: the token must still run the code that passed the audit.
 * A token can be upgraded between the audit and the send; then nothing more is sent.
 */
export async function assertSameCode({ url, token, codeSha256, ...options }) {
  const state = await readContractState(url, token, options);
  if (!state?.exists || state.codeSha256 !== codeSha256) {
    throw new Error('The token\'s code changed after it passed the audit. Nothing more was sent. Check it again before you continue.');
  }
}

// The sender's balance of the token (BigInt). Read only.
export async function senderBalance({ url, token, sender, ...options }) {
  return readBalance(url, token, sender, options);
}
