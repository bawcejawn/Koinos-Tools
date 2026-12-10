// Talks to Docker: checks it is ready, and starts or stops the node's containers.
// Every check returns a plain-words message, because the kit is meant for beginners.

import { execFile } from 'node:child_process';
import { createServer } from 'node:net';
import { COMPOSE_FILE } from './assets.js';

export const DEFAULT_PROJECT = 'koinos-tools-local';

// Runs a program without a shell (no quoting problems on Windows) and never throws:
// resolves to { code, stdout, stderr }; code is 'ENOENT' when the program is not installed.
export function run(cmd, args, { env, timeout = 0 } = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { env: { ...process.env, ...env }, timeout, windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout, stderr) => {
        const code = error ? (error.code ?? 1) : 0;
        resolve({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
      });
  });
}

export const MESSAGES = {
  notInstalled:
    'Docker is not installed. Install Docker Desktop (free for personal use) from ' +
    'https://www.docker.com/products/docker-desktop/ then run this again. ' +
    'See tools/local-chain/README.md for step-by-step help.',
  notRunning:
    'Docker is installed but not running. Open Docker Desktop from the Start menu, wait until it ' +
    'says "Engine running", then run this again.',
  windowsContainers:
    'Docker is set to Windows containers. Right-click the Docker whale icon near the clock and ' +
    'choose "Switch to Linux containers...", then run this again.',
  noCompose:
    'Docker Compose is missing. Update Docker Desktop to the latest version, then run this again.',
};

// Checks Docker step by step. Resolves to { ok: true } or { ok: false, problem: <message> }.
export async function checkDocker(runImpl = run) {
  const server = await runImpl('docker', ['version', '--format', '{{.Server.Os}}'], { timeout: 30_000 });
  if (server.code === 'ENOENT') return { ok: false, problem: MESSAGES.notInstalled };
  if (server.code !== 0) return { ok: false, problem: MESSAGES.notRunning };
  const os = server.stdout.trim().toLowerCase();
  if (os === 'windows') return { ok: false, problem: MESSAGES.windowsContainers };
  if (os !== 'linux') return { ok: false, problem: MESSAGES.notRunning };
  const compose = await runImpl('docker', ['compose', 'version'], { timeout: 30_000 });
  if (compose.code !== 0) return { ok: false, problem: MESSAGES.noCompose };
  return { ok: true };
}

// Resolves true when nothing on this computer is listening on 127.0.0.1:port.
export function isPortFree(port) {
  return new Promise((resolve) => {
    const server = createServer();
    server.once('error', () => resolve(false));
    server.listen({ port, host: '127.0.0.1', exclusive: true }, () => server.close(() => resolve(true)));
  });
}

// Only projects named koinos-tools-... may be started or stopped, so this kit can never
// remove another Docker project's containers or data (for example a real node's).
export const PROJECT_PATTERN = /^koinos-tools-[a-z0-9-]{1,40}$/;

export function assertProject(project) {
  if (typeof project !== 'string' || !PROJECT_PATTERN.test(project)) {
    throw new Error(`Docker project name must look like koinos-tools-<name> (got "${project}")`);
  }
  return project;
}

export function composeEnv({ project = DEFAULT_PROJECT, runDir, rpcPort }) {
  assertProject(project);
  return {
    LOCAL_CHAIN_PROJECT: project,
    // Forward slashes and no trailing slash, so compose builds a clean path on Windows too.
    LOCAL_CHAIN_RUN_DIR: String(runDir).replace(/\\/g, '/').replace(/\/+$/, ''),
    LOCAL_CHAIN_RPC_PORT: String(rpcPort),
  };
}

export function composeArgs(project, ...rest) {
  assertProject(project);
  return ['compose', '-p', project, '-f', COMPOSE_FILE, ...rest];
}

async function compose(options, args, runImpl, timeout) {
  const result = await runImpl('docker', composeArgs(options.project ?? DEFAULT_PROJECT, ...args),
    { env: composeEnv(options), timeout });
  if (result.code !== 0) {
    const detail = (result.stderr || result.stdout).trim().split('\n').slice(-5).join('\n');
    throw new Error(`docker compose ${args[0]} failed:\n${detail}`);
  }
  return result;
}

// A download from Docker Hub that broke off half way (seen on CI runners 2026-12-09: "failed to copy:
// httpReadSeeker ... connection reset by peer"). Worth trying again; any other failure is not.
export const PULL_HICCUP = /connection reset by peer|failed to copy|TLS handshake timeout|i\/o timeout|unexpected EOF|toomanyrequests|net\/http: request canceled/i;
export const UP_TRIES = 3;

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// Starts the containers from a clean state. The first run downloads about 300 MB of images.
// A broken-off download is tried again (up to UP_TRIES times, waiting longer each time); images
// already downloaded are kept, so a retry only fetches what is missing.
export async function composeUp(options, runImpl = run, wait = pause) {
  await composeDown(options, runImpl);
  for (let n = 1; ; n += 1) {
    try {
      return await compose(options, ['up', '-d', '--quiet-pull'], runImpl, 15 * 60_000);
    } catch (e) {
      if (n >= UP_TRIES || !PULL_HICCUP.test(e.message)) throw e;
      await wait(10_000 * n);
      await composeDown(options, runImpl);
    }
  }
}

// Stops the containers and deletes the chain's data (every start is a fresh chain).
export async function composeDown(options, runImpl = run) {
  // runDir is not needed to stop, but compose checks that the variable is set.
  return compose({ runDir: '.', rpcPort: 8085, ...options }, ['down', '-v', '--remove-orphans'], runImpl, 5 * 60_000);
}
