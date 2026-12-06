// Every token lock build this repo published, by code fingerprint (SHA-256) -> template name. No
// dependencies, so read-only pages (wallet safety scanner, contract diff) can name a token lock without
// loading koilib. lock.js re-exports these; keep old builds once anything uses them on mainnet.

export const TEMPLATE_V1 = 'koinos-tools-token-lock/1';
export const TEMPLATE = 'koinos-tools-token-lock/2';
export const TEMPLATE_CODE = Object.freeze({
  // First build (PR 57): actions in a person's name also passed for any app contract they signed a transaction for.
  'ce22fdddf6fa4e9fff919ab156a143f73f8753e70bd0e4257134b84a415d4610': TEMPLATE_V1,
  '8a2f7ef11dccf7e6cf6af75b7dd071e03dd669aba921c45ebcc3e0a93b63f9f6': TEMPLATE_V1,
  // Template /2: staking pool options (start date, decaying payout, stake lock time or early exit, limits
  // that only loosen, a bonus reward token).
  '237d14b741295b9cde4659b8f2c5d7168284badc09c76773ec7d2ab848d67c5c': TEMPLATE,
});
