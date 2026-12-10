// Test-only key (audit AB-120). chains.js honours the `swaps` and `deployments` options (turn the mainnet switch on,
// list other contracts) ONLY when they come with { testOnly: TEST_ONLY } from this file. No page may import this
// file: tests/test-overrides-guard.test.js fails if anything under site/ or a tool's src/ (other than chains.js and
// swap.js) does. Without it, the switch and the listed contracts are always the ones written in chains.js.
export const TEST_ONLY = Object.freeze({ testOnly: 'tests only, never a page' });
