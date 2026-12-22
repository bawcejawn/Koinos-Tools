// Starter app (item 101): what the page needs to hand a builder the app. No network, no wallet.
// The app itself is in ../template/ (copied as a whole by the command below).

export const TEMPLATE = 'tools/starter-app/template';
// The pinned version (AB-127): the command downloads tools/starter-app/get.mjs from this exact commit, refuses it unless
// its SHA-256 matches, and get.mjs refuses the template unless it matches the fingerprint. Nothing from main is run.
// scripts/installer-pin.js re-pins these; tests check them against scripts/installer-pin.json and git.
export const PIN = Object.freeze({
  commit: 'ba8c6a735e1dba54b777561efba3f23aa13e0eb5',
  getSha256: '52a93ac89cbe65356aa57a84e8ea11cb28bcd29c63ba4b5000e202835df4eb06',
  treeSha256: 'e450fd6d7fc7257ecb0a624f7794fe9d2b83b6a299d1f20f3322ce5c06885e12',
});
// GitHub's raw link: the stored bytes of get.mjs at the pinned commit.
const RAW = 'https://raw.githubusercontent.com/bawcejawn/Koinos-Tools/';
const GET_PATH = 'tools/starter-app/get.mjs';
export const DEFAULT_FOLDER = 'my-koinos-app';

// The template's files, in the order a builder meets them.
export const FILES = Object.freeze([
  Object.freeze({ name: 'config.js', what: 'Your settings: app name, node, which tokens to show.' }),
  Object.freeze({ name: 'index.html', what: 'The page: balances and a Send box.' }),
  Object.freeze({ name: 'app.js', what: 'What happens on Connect, Refresh and Send.' }),
  Object.freeze({ name: 'send.js', what: 'Sends any contract call safely: preview, wallet, Mana, and a clear end. Use it for your own contract.' }),
  Object.freeze({ name: 'mana-station.js', what: 'Lets a Mana Station pay your users\' Mana, when you set one in config.js.' }),
  Object.freeze({ name: 'contract/', what: 'A small contract of your own (a guestbook) to change, build and put on the test chain.' }),
  Object.freeze({ name: 'guestbook.js', what: 'The card in the app that reads and signs that contract.' }),
  Object.freeze({ name: 'koinos.js', what: 'Small helpers (amounts, addresses, Mana limit), all tested.' }),
  Object.freeze({ name: 'connect-button-kit.js', what: 'A Connect button that never hangs.' }),
  Object.freeze({ name: 'serve.js', what: 'npm start runs it on your computer; npm run build makes dist/ to publish.' }),
  Object.freeze({ name: 'practice.js', what: 'npm run practice: the same app with fake coins and a throwaway wallet.' }),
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
    return `$c='${PIN.commit}'; irm ('${RAW}'+$c+'/${GET_PATH}') -OutFile get-starter.mjs; ` +
      `if ((Get-FileHash get-starter.mjs).Hash -ne '${PIN.getSha256}') { Remove-Item get-starter.mjs; throw 'This is not the pinned get-starter.mjs. Nothing was run.' }; ${run}`;
  }
  return `c=${PIN.commit}; curl -fsSL -o get-starter.mjs "${RAW}$c/${GET_PATH}" && ` +
    `echo "${PIN.getSha256}  get-starter.mjs" | shasum -a 256 -c - && ${run}`;
}
