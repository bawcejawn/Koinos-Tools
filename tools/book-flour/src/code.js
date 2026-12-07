// Every FLOUR (taxed reward token) build this repo published: SHA-256 of the code -> template. Keep old ones once
// one is on mainnet. Its own file so the reward token's reader (tools/book-rewards) can accept FLOUR too without
// loading the rest of this tool. tools/book-flour/contract/wasm.sha256 must equal the last one (a test checks).
export const FLOUR_TEMPLATE = 'koinos-tools-flour-token/1';
export const FLOUR_CODE = Object.freeze({
  '5e6b4ff03bf92007d3a7c2d6b93a211ab951b42ddb4d410704a5b255327a417e': FLOUR_TEMPLATE,
});
export const FLOUR_SHA256 = Object.keys(FLOUR_CODE).at(-1);
