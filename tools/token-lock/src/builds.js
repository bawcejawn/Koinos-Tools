// Every token lock build this repo published, by code fingerprint (SHA-256) -> template name. No
// dependencies, so read-only pages (wallet safety scanner, contract diff) can name a token lock without
// loading koilib. lock.js re-exports these; keep old builds once anything uses them on mainnet.

export const TEMPLATE_V1 = 'koinos-tools-token-lock/1';
export const TEMPLATE_V2 = 'koinos-tools-token-lock/2';
export const TEMPLATE = 'koinos-tools-token-lock/3';
export const TEMPLATE_CODE = Object.freeze({
  // First build (PR 57): actions in a person's name also passed for any app contract they signed a transaction for.
  'ce22fdddf6fa4e9fff919ab156a143f73f8753e70bd0e4257134b84a415d4610': TEMPLATE_V1,
  '8a2f7ef11dccf7e6cf6af75b7dd071e03dd669aba921c45ebcc3e0a93b63f9f6': TEMPLATE_V1,
  // Template /2: staking pool options (start date, decaying payout, stake lock time or early exit, limits
  // that only loosen, a bonus reward token).
  '579fad318a0545acb008dd9bf1485a98df1372da0294eed9144b008e008900b6': TEMPLATE_V2,
  // Template /3 (audits AB-028, AB-030): the busy lock lasts one transaction, and deposits are taken by the
  // contract itself (only what arrives counts, so the upload's spare KOIN can't be booked).
  '6198abf079cf50347e7df2d16a6867c1ae2a8f4a7dfda8ac80160aa8ab4b79ff': TEMPLATE,
  // The same template: a pool with exactly 2^63 units staked in all shares its rewards rightly too. The build to upload.
  'cb1c9937c6bca0dd333cf1bdb7a3ce0e6b336bab8ccdb45b1e36f0302268ba91': TEMPLATE,
});
