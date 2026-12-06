// The token lock builds this repo published, by SHA-256. No dependencies, so read-only tools (like the
// token report card) can spot a token lock by its code fingerprint without loading koilib.
// Keep old builds here once used on mainnet. The last one is the current build; set-up only uses it.

export const TEMPLATE = 'koinos-tools-token-lock/1';
export const TEMPLATE_CODE = Object.freeze({
  // First build (PR 57): actions in a person's name also passed for any app contract they signed a transaction for.
  'ce22fdddf6fa4e9fff919ab156a143f73f8753e70bd0e4257134b84a415d4610': TEMPLATE,
  '8a2f7ef11dccf7e6cf6af75b7dd071e03dd669aba921c45ebcc3e0a93b63f9f6': TEMPLATE,
});
export const TEMPLATE_SHA256 = Object.keys(TEMPLATE_CODE).at(-1);
