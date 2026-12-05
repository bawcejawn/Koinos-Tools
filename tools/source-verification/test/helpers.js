// Shared test data (no tests here).
import { STANDARD } from '../src/verify.js';

const SHA = 'c665d3ec2d9a30de4237e302a4fd7a60ca73b9ef20055c394a63b3fa466d2cbe';

export function goodRecord(overrides = {}) {
  return {
    standard: STANDARD,
    codeSha256: SHA,
    name: 'Example contract',
    license: 'MIT',
    source: { repo: 'https://github.com/example/contracts', commit: 'd51d18c8e519954113c8756def383c70dd1659f0' },
    build: {
      image: 'node:20.18.1-bookworm@sha256:968ca0550acc7589a8b1324401ec6e39ace53b2c82d2aed3a278e9ff491c2b1c',
      workdir: 'contracts/votes',
      install: [['npm', 'ci', '--no-audit']],
      command: ['npm', 'run', 'build'],
      output: 'contracts/votes/build/release/votes.wasm',
    },
    ...overrides,
  };
}
