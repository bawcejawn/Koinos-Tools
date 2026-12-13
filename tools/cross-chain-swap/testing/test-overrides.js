// Test-only key (audit AB-120). chains.js honours the `swaps` and `deployments` options (turn the mainnet switch on,
// list other contracts) ONLY when they come with { testOnly: TEST_ONLY } and TEST_ONLY was registered by this file.
// This folder is never copied to the site (scripts/build-site.js ships src/ folders only), and registerTestKey works
// only in Node, never in a browser page or worker. tests/test-overrides-guard.test.js fails if a page or a tool's
// src/ or app/ file names the key, registers one, or imports anything through a computed specifier.
import { registerTestKey } from '../src/chains.js';

export const TEST_ONLY = registerTestKey(Object.freeze({ testOnly: 'tests only, never a page' }));
