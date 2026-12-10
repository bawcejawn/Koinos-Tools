// Starter app (item 101): what the page needs to hand a builder the app. No network, no wallet.
// The app itself is in ../template/ (copied as a whole by the command below).

export const TEMPLATE = 'gitlab:bawcejawn-group/koinos-tools/tools/starter-app/template';
export const DEGIT = 'degit@2.8.4'; // copies one folder of a GitHub repo, without its history (MIT, pinned)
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
 * One line that copies the template, installs and starts it. Windows (the default): for PowerShell, with npx.cmd and
 * npm.cmd, because Windows PowerShell's default policy blocks the npx.ps1 / npm.ps1 scripts. windows: false gives the
 * line for macOS and Linux terminals.
 */
export function getCommand(folder = DEFAULT_FOLDER, { windows = true } = {}) {
  const f = cleanFolder(folder);
  const [npx, npm] = windows ? ['npx.cmd', 'npm.cmd'] : ['npx', 'npm'];
  return `${npx} --yes ${DEGIT} ${TEMPLATE} ${f}; cd ${f}; ${npm} install; ${npm} start`;
}
