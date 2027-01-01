// The one step only Carl does, on his own PC: signs the games' Android app files with his own key. Needs Node and nothing else.
// The key is made here the first time, in a folder of its own in his user folder, and is never shown, copied or sent.
// The folder to run it in is made by: npm run game-apps:android -- --for-signing
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fingerprint, newKey, signApk } from './sign-apk.js';

export const SIGNER = 'Koinos Tools games'; // in the certificate: can't change once people have a signed file

/** Signs every file named in `folder`/unsigned.json into `folder`/signed. Says what happened, never anything about the key but its public fingerprint. */
export function signAll(folder, keyFolder, say = console.log) {
  const list = Object.entries(JSON.parse(readFileSync(join(folder, 'unsigned.json'), 'utf8')));
  const files = list.map(([name, sum]) => {
    if (!/^[a-z0-9-]+\.apk$/.test(name)) throw new Error(`Odd file name: ${name}`);
    const data = readFileSync(join(folder, name));
    if (createHash('sha256').update(data).digest('hex') !== sum) throw new Error(`${name} is damaged. Nothing was signed. Ask Claude for the folder again.`);
    return [name, data];
  });
  if (!files.length) throw new Error('There is nothing to sign here.');
  const keyFile = join(keyFolder, 'game-apps-key.pem');
  const isNew = !existsSync(keyFile);
  if (isNew) {
    mkdirSync(keyFolder, { recursive: true });
    writeFileSync(keyFile, newKey(), { mode: 0o600, flag: 'wx' }); // never over a key that is there
  }
  const key = readFileSync(keyFile, 'utf8');
  let signed;
  try {
    signed = files.map(([name, data]) => [name, signApk(data, key, SIGNER)]);
  } catch (e) {
    if (/app file/.test(e.message)) throw e;
    throw new Error(`Your key file can't be used: ${keyFile}\nPut your backup copy there and run this again. Don't delete it: a new key can't update the apps people already have.`);
  }
  mkdirSync(join(folder, 'signed'), { recursive: true });
  for (const [name, data] of signed) writeFileSync(join(folder, 'signed', name), data);
  const print = fingerprint(key, SIGNER);
  writeFileSync(join(folder, 'signed', 'fingerprint.txt'), `${print}\n`); // public: it only says who signed
  say(`Done. ${signed.length} games are signed.`);
  say(isNew ? `\nYour key was made just now. It is this one file:\n  ${keyFile}\nCopy that file to your USB stick or D: drive. Without it the apps can never be updated.\nNever send it to anyone, not even Claude.` : '\nSigned with the key you already had.');
  return print;
}

if (/[\\/]sign(\.js)?$/.test(process.argv[1] ?? '')) { // by name: Windows may write the same folder in two ways
  try {
    signAll(dirname(fileURLToPath(import.meta.url)), join(homedir(), 'game-apps-key'));
  } catch (e) {
    console.log(`\nIt did not work: ${e.message}`);
    process.exitCode = 1;
  }
}
