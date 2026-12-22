import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ENTRY } from '../src/abi.js';
import { ALL_OPTIONS_ON_MAINNET, TEMPLATE_SHA256, isPromiseOnly } from '../src/settings.js';
import { MAINNET_CHAIN_ID, ONE_WAY, buildLaunchOperations, buildOwnerAction, describeError, launchSummary, launchToken, mainnetProblems, readLaunchForm, sendOwnerAction, verifyLaunchTransaction, verifyOwnerTransaction } from '../src/launch.js';

const TOKEN = '12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq';
const OWNER = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const OTHER = '1KD9Es7LBBjA1FY3ViCgQJ7e6WH1ipKbhz';
const GOOD = { name: 'My Token', symbol: 'mytkn', decimals: '8', supply: '1,000,000', owner: OWNER, buyTax: '3', sellTax: '5.5', taxTo: OWNER, burnTax: false, lockCode: true };

test('readLaunchForm: good input becomes exact arguments', () => {
  const { args, problems } = readLaunchForm(GOOD);
  assert.deepEqual(problems, []);
  assert.deepEqual(args, {
    name: 'My Token', symbol: 'MYTKN', decimals: 8, supply: '100000000000000', owner: OWNER, buy_tax_bps: 300, sell_tax_bps: 550, tax_to: OWNER, lock_code: true,
    mint_cap: '0', mint_end_ms: '0', tax_burn_bps: 0, max_wallet: '0', max_tx: '0', limits_end_ms: '0', trading_start_ms: '0',
    team_wallet: '', team_amount: '0', team_cliff_ms: '0', team_end_ms: '0', logo_url: '', website: '', description: '',
  });
  // no taxes: no tax wallet needed, and none is set
  assert.equal(readLaunchForm({ ...GOOD, buyTax: '0', sellTax: '', taxTo: '' }).args.tax_to, '');
  assert.equal(readLaunchForm({ ...GOOD, burnTax: true }).args.tax_to, '');
  assert.equal(readLaunchForm({ ...GOOD, lockCode: false }).args.lock_code, false);
});

test('readLaunchForm: every bad field is named in plain words', () => {
  const cases = [
    [{ name: '' }, /Name/], [{ name: 'Émoji 🚀' }, /Name/], [{ name: 'x'.repeat(33) }, /Name/],
    [{ symbol: 'MY-TKN' }, /Symbol/], [{ symbol: 'ABCDEFGHIJK' }, /Symbol/],
    [{ decimals: '19' }, /Decimals/], [{ decimals: '-1' }, /Decimals/],
    [{ supply: '0' }, /more than 0/], [{ supply: '1e9' }, /plain number/], [{ supply: '1.123456789' }, /At most 8 decimals/],
    [{ supply: '184467440737.09551616' }, /more than a Koinos token can hold/],
    [{ owner: 'nope' }, /Owner/], [{ buyTax: '10.01' }, /at most 10%/], [{ sellTax: '-1' }, /number like/],
    [{ sellTax: '2.555' }, /at most 2 decimals/], [{ taxTo: '' }, /Tax wallet/], [{ token: OWNER }, /another wallet/],
    [{ token: OTHER, taxTo: OTHER }, /tax wallet must be another wallet/],
  ];
  for (const [change, why] of cases) {
    const { problems } = readLaunchForm({ ...GOOD, ...change });
    assert.ok(problems.some((p) => why.test(p)), `${JSON.stringify(change)}: ${problems.join(' | ')}`);
  }
  assert.deepEqual(readLaunchForm({ ...GOOD, supply: '184467440737.09551615' }).problems, [], 'the largest supply fits');
});

test('launchSummary says what can and cannot change', () => {
  const text = launchSummary(readLaunchForm(GOOD).args).join(' ');
  assert.match(text, /Buy tax 3%, sell tax 5\.5%/);
  assert.match(text, /Total supply: 1,000,000 MYTKN\./, 'the supply is shown before the wallet opens');
  assert.match(text, /never raise/);
  assert.match(text, /locked forever/);
  assert.match(launchSummary(readLaunchForm({ ...GOOD, buyTax: '0', sellTax: '0' }).args).join(' '), /No taxes\. \(They can never be added later/);
});

async function goodLaunch() {
  const { args } = readLaunchForm(GOOD);
  const operations = JSON.parse(JSON.stringify(await buildLaunchOperations({ token: TOKEN, bytecode: Uint8Array.from([0, 97, 115, 109]), args })));
  const tx = { header: { payer: TOKEN, chain_id: MAINNET_CHAIN_ID, rc_limit: '100', nonce: 'KAE=' }, operations: structuredClone(operations) };
  return { tx, operations, target: { token: TOKEN, operations } };
}

test('buildLaunchOperations: upload with the code lock switch, then initialize', async () => {
  const { operations } = await goodLaunch();
  assert.equal(operations.length, 2);
  const up = operations[0].upload_contract;
  assert.equal(up.contract_id, TOKEN);
  assert.equal(up.bytecode, 'AGFzbQ==');
  assert.equal(up.authorizes_upload_contract, true);
  assert.equal(up.authorizes_call_contract, undefined);
  assert.equal(up.authorizes_transaction_application, undefined);
  assert.equal(JSON.parse(up.abi).methods.initialize.entry_point, ENTRY.initialize);
  assert.equal(operations[1].call_contract.contract_id, TOKEN);
  assert.equal(operations[1].call_contract.entry_point, ENTRY.initialize);
});

test('verifyLaunchTransaction accepts exactly the built launch and refuses every change', async () => {
  const { tx, target } = await goodLaunch();
  verifyLaunchTransaction(tx, target, { chainId: MAINNET_CHAIN_ID, network: 'mainnet', header: { ...tx.header } });
  const cases = {
    'another account pays': (t) => { t.header.payer = OWNER; },
    payee: (t) => { t.header.payee = OWNER; },
    'another chain': (t) => { t.header.chain_id = 'x'; },
    'changed its rc_limit': (t) => { t.header.rc_limit = '999999'; },
    'exactly two operations': (t) => { t.operations.push(t.operations[1]); },
    'first operation is not the upload': (t) => { t.operations.reverse(); },
    'uploads to another address': (t) => { t.operations[0].upload_contract.contract_id = OTHER; },
    'other permissions': (t) => { t.operations[0].upload_contract.authorizes_call_contract = true; },
    'code lock switch is off': (t) => { t.operations[0].upload_contract.authorizes_upload_contract = false; },
    'operations were changed': (t) => { t.operations[0].upload_contract.bytecode = 'AGFzbg=='; },
  };
  for (const [why, change] of Object.entries(cases)) {
    const t = structuredClone(tx);
    change(t);
    assert.throws(() => verifyLaunchTransaction(t, target, { chainId: MAINNET_CHAIN_ID, network: 'mainnet', header: { ...tx.header } }), (e) => /Nothing was sent/.test(e.message) && e.message.includes(why), why);
  }
  const t = structuredClone(tx);
  t.operations[1].call_contract.args = 'AA';
  assert.throws(() => verifyLaunchTransaction(t, target, {}), /operations were changed/);
  assert.throws(() => verifyLaunchTransaction(tx, target, { network: 'test' }), /for mainnet/);
  // Paid by the owner's wallet: only that wallet, and the token address must be the payee (its own turn number).
  const paid = { ...target, payer: OWNER };
  const p = structuredClone(tx);
  Object.assign(p.header, { payer: OWNER, payee: TOKEN });
  verifyLaunchTransaction(p, paid, { chainId: MAINNET_CHAIN_ID, network: 'mainnet', header: { ...p.header } });
  assert.throws(() => verifyLaunchTransaction(tx, paid, {}), /another account pays/);
  assert.throws(() => verifyLaunchTransaction({ ...p, header: { ...p.header, payee: undefined } }, paid, {}), /not its payee/);
  assert.throws(() => verifyLaunchTransaction({ ...p, header: { ...p.header, payee: OTHER } }, paid, {}), /payee/);
});

test('buildOwnerAction checks the rules before the wallet opens', async () => {
  const settings = { buy_tax_bps: 300, sell_tax_bps: 500, code_locked: false };
  const lower = await buildOwnerAction(TOKEN, 'set_taxes', { buyTax: '1', sellTax: '5' }, settings);
  assert.deepEqual(lower.args, { buy_tax_bps: 100, sell_tax_bps: 500 });
  assert.equal(lower.operation.call_contract.entry_point, ENTRY.set_taxes);
  await assert.rejects(buildOwnerAction(TOKEN, 'set_taxes', { buyTax: '3.01', sellTax: '5' }, settings), /only go down/);
  await assert.rejects(buildOwnerAction(TOKEN, 'set_pool', { address: 'x' }, settings), /Paste the address/);
  await assert.rejects(buildOwnerAction(TOKEN, 'set_pool', { address: TOKEN }, settings), /itself/);
  assert.match((await buildOwnerAction(TOKEN, 'set_pool', { address: OTHER, enabled: false }, settings)).words, /Unmark/);
  assert.match((await buildOwnerAction(TOKEN, 'set_tax_to', { address: '' }, settings)).words, /Burn/);
  await assert.rejects(buildOwnerAction(TOKEN, 'lock_code', {}, { ...settings, code_locked: true }), /already locked/);
  await assert.rejects(buildOwnerAction(TOKEN, 'transfer_ownership', { address: '' }, settings), /Lock the code first/);
  assert.match((await buildOwnerAction(TOKEN, 'transfer_ownership', { address: '' }, { ...settings, code_locked: true })).words, /Give up ownership forever/);
  await assert.rejects(buildOwnerAction(TOKEN, 'set_tax_to', { address: TOKEN }, settings), /not the token address/);
  await assert.rejects(buildOwnerAction(TOKEN, 'approve', {}, settings), /Unknown action/);
  assert.deepEqual([...ONE_WAY], ['lock_code', 'transfer_ownership', 'limit_minting', 'set_tax_burn', 'loosen_limits', 'set_trading_start']);
});

test('verifyOwnerTransaction refuses anything but the one built call, paid by the owner', async () => {
  const { operation } = await buildOwnerAction(TOKEN, 'set_pool', { address: OTHER }, null);
  const tx = { header: { payer: OWNER, chain_id: 'test', rc_limit: '1', nonce: 'KAE=' }, operations: [structuredClone(operation)] };
  const target = { owner: OWNER, token: TOKEN, operation };
  verifyOwnerTransaction(tx, target, { network: 'test' });
  const bad = [
    (t) => { t.header.payer = TOKEN; },
    (t) => { t.operations.push(t.operations[0]); },
    (t) => { t.operations[0].call_contract.contract_id = OTHER; },
    (t) => { t.operations[0].call_contract.args = 'AA'; },
    (t) => { t.operations[0] = { upload_contract: {} }; },
  ];
  for (const change of bad) {
    const t = structuredClone(tx);
    change(t);
    assert.throws(() => verifyOwnerTransaction(t, target, { network: 'test' }), /Nothing was sent/);
  }
});

test('mainnet launches are fixed supply with locked code while the newest build is not cleared for more', async () => {
  assert.equal(ALL_OPTIONS_ON_MAINNET, !isPromiseOnly(TEMPLATE_SHA256));
  const args = readLaunchForm(GOOD).args;
  assert.equal(args.lock_code, true);
  assert.deepEqual(mainnetProblems(args, 'mainnet', false), []);
  for (const change of [{ mint_cap: '5' }, { team_amount: '1' }, { lock_code: false }, { lock_code: undefined }]) {
    assert.match(mainnetProblems({ ...args, ...change }, 'mainnet', false).join(), /paused on Koinos mainnet/);
    assert.deepEqual(mainnetProblems({ ...args, ...change }, 'test', false), []);
    assert.deepEqual(mainnetProblems({ ...args, ...change }, 'mainnet', true), []);
  }
  // launchToken itself refuses, before the node or the wallet is asked anything
  if (ALL_OPTIONS_ON_MAINNET) return;
  const never = async () => { throw new Error('asked'); };
  const signer = { getAddress: () => TOKEN, signTransaction: never };
  for (const change of [{ lockCode: false }, { mintable: true, mintCap: '2000000', mintDays: '10' }, { team: true, teamAmount: '10', teamWallet: OTHER, teamDays: '60' }]) {
    await assert.rejects(launchToken({ provider: { getChainId: never }, nodeUrl: 'http://x', signer, bytecode: new Uint8Array(4), form: { ...GOOD, ...change }, network: 'mainnet' }), /paused on Koinos mainnet.*Nothing was sent/);
  }
});

test('launchToken and sendOwnerAction refuse before anything is signed', async () => {
  let signed = 0;
  const signer = { getAddress: () => TOKEN, signTransaction: async () => { signed += 1; } };
  const provider = { getChainId: async () => MAINNET_CHAIN_ID };
  await assert.rejects(launchToken({ provider, nodeUrl: 'http://x', signer, bytecode: new Uint8Array(4), form: { ...GOOD, sellTax: '20' }, network: 'mainnet' }), /at most 10%/);
  await assert.rejects(launchToken({ provider, nodeUrl: 'http://x', signer, bytecode: new Uint8Array(4), form: GOOD, network: 'test' }), /MAINNET, but a test chain/);
  await assert.rejects(launchToken({ provider, nodeUrl: 'http://x', signer, bytecode: new Uint8Array(4), form: GOOD, network: 'mainnet' }), /not the current build published by Koinos Tools/);
  await assert.rejects(sendOwnerAction({ provider, nodeUrl: 'http://x', signer, token: TOKEN, action: 'lock_code', params: {}, network: 'test' }), /MAINNET/);
  assert.equal(signed, 0);
});

test('describeError in plain words', () => {
  assert.match(describeError(Object.assign(new Error('x'), { name: 'ManaError' }), 'estimate'), /not have enough Mana.*add KOIN to it/);
  assert.match(describeError(Object.assign(new Error('User rejected'), { fromWallet: true }), 'sign'), /You said no in Kondor/);
  assert.match(describeError(new Error('The transaction is not the one that was built (x). Nothing was sent.'), 'sign'), /^Stopped for your safety/);
  assert.match(describeError(new Error('timeout'), 'wait'), /did not confirm it in time/);
});

const NOW = Date.UTC(2027, 0, 1);
const DAY = 24 * 3600 * 1000;
const HOUR = 3600 * 1000;
const ALL = {
  ...GOOD, taxBurnPercent: '25', mintable: true, mintCap: '2,000,000', mintDays: '365', team: true, teamAmount: '100000', teamWallet: OTHER,
  teamDays: '90', teamCliffDays: '30', limits: true, maxWalletPercent: '1', maxTxPercent: '0.5', limitsDays: '7', tradingDelay: true, tradingHours: '24',
  logoUrl: 'https://example.com/logo.png', website: 'https://example.com', description: 'A test token.',
};

test('readLaunchForm: every /2 option becomes exact arguments, with room for the block time', () => {
  const { args, problems } = readLaunchForm(ALL, NOW);
  assert.deepEqual(problems, []);
  assert.equal(args.tax_burn_bps, 2500);
  assert.equal(args.mint_cap, '200000000000000');
  assert.equal(args.mint_end_ms, String(NOW + 365 * DAY));
  assert.equal(args.team_amount, '10000000000000');
  assert.equal(args.team_wallet, OTHER);
  assert.equal(args.team_end_ms, String(NOW + 90 * DAY + HOUR), 'an hour of room over the 30-day minimum');
  // The longest choices stay inside the contract's 10-year limit (a launch past it would revert).
  const longest = readLaunchForm({ ...ALL, teamDays: '3650', mintDays: '3650' }, NOW).args;
  assert.ok(Number(longest.team_end_ms) < NOW + 3650 * DAY && Number(longest.mint_end_ms) < NOW + 3650 * DAY);
  assert.equal(args.team_cliff_ms, String(NOW + 30 * DAY + HOUR));
  // Limits are a percent of everything made at launch (supply + team share).
  assert.equal(args.max_wallet, String(110_000_000_000_000n / 100n));
  assert.equal(args.max_tx, String(110_000_000_000_000n / 200n));
  assert.equal(args.limits_end_ms, String(NOW + 7 * DAY));
  assert.equal(args.trading_start_ms, String(NOW + 24 * HOUR));
  assert.equal(args.website, 'https://example.com');
  // Burning all of the tax: no share to pick.
  assert.equal(readLaunchForm({ ...ALL, burnTax: true }, NOW).args.tax_burn_bps, 0);
  // 0.1% that rounds a hair under the contract's minimum is lifted to it.
  const tiny = readLaunchForm({ ...GOOD, supply: '1234.56789', decimals: '8', limits: true, maxWalletPercent: '0.1', maxTxPercent: '', limitsDays: '1' }, NOW);
  assert.deepEqual(tiny.problems, []);
  assert.equal(BigInt(tiny.args.max_wallet), 123456789000n / 1000n);
});

test('readLaunchForm: /2 options outside the honest limits are refused in plain words', () => {
  const cases = [
    [{ teamDays: '29' }, /at least 30 days/], [{ teamDays: '3651' }, /Team unlock time/], [{ teamCliffDays: '91' }, /Team cliff/],
    [{ teamWallet: 'x' }, /Team wallet/], [{ teamAmount: '0' }, /Team share: type/], [{ token: OTHER }, /team wallet must be another wallet/],
    [{ mintCap: '1,000,000' }, /at least the supply made at launch/], [{ mintDays: '0' }, /Minting ends after/], [{ mintDays: '3651' }, /Minting ends after/],
    [{ maxWalletPercent: '0.05' }, /at least 0\.1%/], [{ maxWalletPercent: '', maxTxPercent: '' }, /type a max per wallet/],
    [{ limitsDays: '31' }, /1 to 30 days/], [{ tradingHours: '721' }, /1 to 720 hours/], [{ tradingHours: '0' }, /1 to 720 hours/],
    [{ taxBurnPercent: '101' }, /At most 100%/],
    [{ logoUrl: 'http://example.com/a.png' }, /Logo link/], [{ website: 'https://example.com/a b' }, /Website/],
    [{ website: 'https://example.com/"onload' }, /Website/], [{ website: 'javascript:alert(1)' }, /Website/],
    [{ description: 'x'.repeat(281) }, /Description/], [{ description: 'Émoji 🚀' }, /Description/],
  ];
  for (const [change, why] of cases) {
    const { problems } = readLaunchForm({ ...ALL, ...change }, NOW);
    assert.ok(problems.some((p) => why.test(p)), `${JSON.stringify(change)}: ${problems.join(' | ')}`);
  }
});

test('launchSummary names every /2 option before the wallet opens', () => {
  const text = launchSummary(readLaunchForm(ALL, NOW).args).join(' ');
  assert.match(text, /Total supply: 1,100,000 MYTKN\./);
  assert.match(text, /1,000,000 MYTKN goes to the owner wallet/);
  assert.match(text, /Team share: 100,000 MYTKN stays locked in the token and unlocks bit by bit to 1KD9.*starting 2027-01-31.*by 2027-04-01.*Nobody can release it sooner/);
  assert.match(text, /Mintable: you can make new tokens up to a total of 2,000,000 MYTKN, until 2028-01-01/);
  assert.match(text, /25% of the tax is burned, the rest goes to 19GY/);
  assert.match(text, /Launch limits: at most 11,000 MYTKN per wallet and at most 5,500 MYTKN per buy or sell, until 2027-01-08/);
  assert.match(text, /Trading with pools opens 2027-01-02/);
  assert.match(text, /counted and public/);
  assert.doesNotMatch(text, /No more can ever be made/, 'a mintable token never says it is fixed');
});

test('owner actions for /2 options only move in holders\' favour', async () => {
  const s = { symbol: 'MYTKN', decimals: 8, mint_cap: 200n, minted: 100n, mint_end_ms: Date.now() + DAY, tax_burn_bps: 2500, max_wallet: 10n, max_tx: 5n, limits_end_ms: Date.now() + DAY, trading_start_ms: Date.now() + DAY, initial_supply: 100n };
  const mint = await buildOwnerAction(TOKEN, 'mint', { address: OTHER, amount: '0.00000100' }, s);
  assert.deepEqual(mint.args, { to: OTHER, value: '100' });
  await assert.rejects(buildOwnerAction(TOKEN, 'mint', { address: OTHER, amount: '0.00000101' }, s), /passes the mint cap/);
  await assert.rejects(buildOwnerAction(TOKEN, 'mint', { address: OTHER, amount: '1' }, { ...s, mint_cap: 0n }), /fixed supply/);
  await assert.rejects(buildOwnerAction(TOKEN, 'mint', { address: OTHER, amount: '0.00000001' }, { ...s, mint_end_ms: Date.now() - 1 }), /ended for good/);
  await assert.rejects(buildOwnerAction(TOKEN, 'mint', { address: TOKEN, amount: '0.00000001' }, s), /own address/);
  assert.match((await buildOwnerAction(TOKEN, 'limit_minting', { close: true }, s)).words, /End minting forever/);
  await assert.rejects(buildOwnerAction(TOKEN, 'limit_minting', { cap: '0.00000201' }, s), /only go down/);
  await assert.rejects(buildOwnerAction(TOKEN, 'limit_minting', { cap: '0.00000099' }, s), /only go down/);
  assert.equal((await buildOwnerAction(TOKEN, 'limit_minting', { cap: '0.0000015', days: '3000' }, s)).args.mint_end_ms, String(s.mint_end_ms), 'the end never moves later');
  await assert.rejects(buildOwnerAction(TOKEN, 'set_tax_burn', { percent: '10' }, s), /only go up/);
  assert.equal((await buildOwnerAction(TOKEN, 'set_tax_burn', { percent: '100' }, s)).args.tax_burn_bps, 10000);
  await assert.rejects(buildOwnerAction(TOKEN, 'loosen_limits', { maxWalletPercent: '1' }, { ...s, max_wallet: 10n ** 6n }), /never tighter/);
  assert.deepEqual((await buildOwnerAction(TOKEN, 'loosen_limits', { removeAll: true }, s)).args, { max_wallet: '0', max_tx: '0', limits_end_ms: String(s.limits_end_ms) });
  assert.deepEqual((await buildOwnerAction(TOKEN, 'set_trading_start', {}, s)).args, { time_ms: '0' });
  await assert.rejects(buildOwnerAction(TOKEN, 'set_trading_start', {}, { ...s, trading_start_ms: 0 }), /already open/);
  await assert.rejects(buildOwnerAction(TOKEN, 'set_metadata', { website: 'javascript:alert(1)' }, s), /Website/);
  assert.deepEqual((await buildOwnerAction(TOKEN, 'set_metadata', { website: 'https://a.test', description: 'Hi' }, s)).args, { logo_url: '', website: 'https://a.test', description: 'Hi' });
  for (const a of ['limit_minting', 'set_tax_burn', 'loosen_limits', 'set_trading_start']) assert.ok(ONE_WAY.includes(a), a);
});

test('AB-031: on mainnet only the A Few Pools pool contract can be marked as a pool (the page says so before the wallet opens)', async () => {
  const { AFP_POOL } = await import('../src/liquidity.js');
  await assert.rejects(buildOwnerAction(TOKEN, 'set_pool', { address: OTHER, network: 'mainnet' }, null), /only the A Few Pools pool contract .* or a KoinDX pair/);
  await assert.rejects(buildOwnerAction(TOKEN, 'set_pool', { address: OTHER, network: 'mainnet', poolCodeSha256: 'ab'.repeat(32) }, null), /KoinDX pair/);
  const { KOINDX_PAIR_CODES } = await import('../src/liquidity.js');
  const { KOINDX_PAIR_CODES: audited } = await import('../../contract-audit/src/audit.js');
  assert.deepEqual([...KOINDX_PAIR_CODES], [...audited], 'the same KoinDX pair codes as the contract audit');
  for (const code of KOINDX_PAIR_CODES) assert.match((await buildOwnerAction(TOKEN, 'set_pool', { address: OTHER, network: 'mainnet', poolCodeSha256: code }, null)).words, /Mark/);
  assert.match((await buildOwnerAction(TOKEN, 'set_pool', { address: AFP_POOL, network: 'mainnet' }, null)).words, /Mark/);
  assert.match((await buildOwnerAction(TOKEN, 'set_pool', { address: OTHER, network: 'mainnet', enabled: false }, null)).words, /Unmark/, 'unmarking is always allowed');
  assert.match((await buildOwnerAction(TOKEN, 'set_pool', { address: OTHER, network: 'test' }, null)).words, /Mark/);
});

test('AB-133: tax wallet, team wallet, new owner and mint receiver with a one-letter typo are refused by their checksum', async () => {
  const typo = (a) => a.slice(0, -1) + (a.endsWith('z') ? 'y' : 'z'); // one wrong letter: the checksum no longer matches
  assert.ok(readLaunchForm({ ...GOOD, taxTo: typo(OTHER) }).problems.some((p) => /^Tax wallet: .*checksum/.test(p)));
  assert.ok(readLaunchForm({ ...ALL, teamWallet: typo(OTHER) }, NOW).problems.some((p) => /^Team wallet: .*checksum/.test(p)));
  const settings = { buy_tax_bps: 300, sell_tax_bps: 500, code_locked: true, mint_cap: 10n, minted: 0n, mint_end_ms: Date.now() + 86_400_000, decimals: 8 };
  await assert.rejects(buildOwnerAction(TOKEN, 'transfer_ownership', { address: typo(OTHER) }, settings), /typo|checksum/);
  await assert.rejects(buildOwnerAction(TOKEN, 'set_tax_to', { address: typo(OTHER) }, settings), /typo|checksum/);
  await assert.rejects(buildOwnerAction(TOKEN, 'mint', { address: typo(OTHER), amount: '1' }, settings), /typo|checksum/);
});
