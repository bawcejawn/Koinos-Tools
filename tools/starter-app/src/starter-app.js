// Starter app (item 101): what the page needs to hand a builder the app. No network, no wallet.
// The app itself is in ../template/ (copied as a whole by the command below).

export const TEMPLATE = 'tools/starter-app/template';
// The pinned version (AB-127): the command downloads tools/starter-app/get.mjs from this exact commit, refuses it unless
// its SHA-256 matches, and get.mjs refuses the template unless it matches the fingerprint. Nothing from main is run.
// scripts/installer-pin.js re-pins these; tests check them against scripts/installer-pin.json and git.
export const PIN = Object.freeze({
  commit: 'd566160dac7cc723cf55cd90bad97d937b42ac2c',
  getSha256: 'b2f1f1371bae20759e3eff4862beb699c054e42e027736d4596baee1920dadf8',
  treeSha256: 'ed58bcfd266c9025623647a07fb0040a0fcb06cdfd848f0fa17a61eb52c20469',
});
// GitLab's API link (project 90164035): it answers scripts, where the web /-/raw/ link may ask for a browser check.
const GET_URL = 'https://gitlab.com/api/v4/projects/90164035/repository/files/tools%2Fstarter-app%2Fget.mjs/raw?ref=';
export const DEFAULT_FOLDER = 'my-koinos-app';

// The template's files, in the order a builder meets them.
export const FILES = Object.freeze([
  Object.freeze({ name: 'config.js', what: 'Your settings: app name, node, which tokens to show.' }),
  Object.freeze({ name: 'index.html', what: 'The page: balances and a Send box.' }),
  Object.freeze({ name: 'app.js', what: 'Connect, read balances, send with a preview before signing.' }),
  Object.freeze({ name: 'koinos.js', what: 'Small helpers (amounts, addresses, Mana limit), all tested.' }),
  Object.freeze({ name: 'connect-button-kit.js', what: 'A Connect button that never hangs.' }),
  Object.freeze({ name: 'serve.js', what: 'npm start runs it on your computer; npm run build makes dist/ to publish.' }),
  Object.freeze({ name: 'test/koinos.test.js', what: 'npm test checks every helper.' }),
]);

/** A safe folder name for the new app (letters, numbers, - and _), or throws a plain Error. */
export function cleanFolder(text) {
  const s = String(text ?? '').trim() || DEFAULT_FOLDER;
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/.test(s)) throw new Error('Use letters, numbers, - or _ for the folder name (no spaces), up to 40.');
  return s;
}

/**
 * One line that copies the template from the pinned commit (fingerprints checked), installs and starts it. Windows (the
 * default): for PowerShell (Get-FileHash checks get.mjs; node runs npm.cmd, which the default policy allows).
 * windows: false gives the line for macOS and Linux terminals (shasum checks get.mjs).
 */
export function getCommand(folder = DEFAULT_FOLDER, { windows = true } = {}) {
  const f = cleanFolder(folder);
  const run = `node get-starter.mjs ${windows ? '$c' : '"$c"'} ${PIN.treeSha256} ${f}`;
  if (windows) {
    return `$c='${PIN.commit}'; irm ('${GET_URL}'+$c) -OutFile get-starter.mjs; ` +
      `if ((Get-FileHash get-starter.mjs).Hash -ne '${PIN.getSha256}') { Remove-Item get-starter.mjs; throw 'This is not the pinned get-starter.mjs. Nothing was run.' }; ${run}`;
  }
  return `c=${PIN.commit}; curl -fsSL -o get-starter.mjs "${GET_URL}$c" && ` +
    `echo "${PIN.getSha256}  get-starter.mjs" | shasum -a 256 -c - && ${run}`;
}
