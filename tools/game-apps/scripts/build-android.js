// Builds the Android app file of every game, unsigned, into tools/game-apps/out/ (git-ignored). Needs Ubuntu's Android tools:
//   sudo apt-get install aapt zipalign apksigner dalvik-exchange libandroid-23-java
// npm run game-apps:android            unsigned files
// npm run game-apps:android -- --try   signed with a throwaway key, under a ".tryout" name, to try on a phone. The key is
//   made on first use and kept in this computer's home folder, never in the repo, so a newer try-out goes over the older one
// npm run game-apps:android -- --for-signing   a folder with unsigned files and the signing step for Carl's PC (src/sign.js)
// The game inside updates itself from the site, so a new app file is needed only when android/ or an icon changes.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listOf } from '../src/files.js';
import { GAMES, HOME } from '../src/games.js';
import { newKey, signApk } from '../src/sign-apk.js';

const HERE = fileURLToPath(new URL('../', import.meta.url));
const SITE = new URL('../../../site/', import.meta.url);
const ANDROID = '/usr/lib/android-sdk/platforms/android-23/android.jar';
export const SHELL = { number: 3, version: '1.2' }; // raise both when android/ changes
const env = { ...process.env, JAVA_TOOL_OPTIONS: '', _JAVA_OPTIONS: '' }; // nothing here needs the internet
const OLDEST = 99; // the first Chrome (2022) that has everything the five games use (roundRect came last)
const run = (cmd, ...args) => execFileSync(cmd, args, { env, stdio: ['ignore', 'pipe', 'inherit'] });
const xml = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function buildApk(game, out, { tryout = false, site = SITE, oldest = OLDEST } = {}) {
  const work = join(out, `work-${game.id}`);
  rmSync(work, { recursive: true, force: true });
  const put = (path, text) => { mkdirSync(dirname(join(work, path)), { recursive: true }); writeFileSync(join(work, path), text); };
  const words = { ...SHELL, id: game.id, host: new URL(HOME).host, pack: tryout ? `${game.pack}.tryout` : game.pack };
  put('AndroidManifest.xml', readFileSync(join(HERE, 'android/AndroidManifest.xml'), 'utf8').replace(/\{\{(\w+)\}\}/g, (_, k) => xml(String(words[k]))).replace(/<!--[\s\S]*?-->\n/, ''));
  put('res/values/values.xml', `<resources><string name="name">${xml(game.name)}</string><string name="home">${HOME}</string><string name="oldest">${oldest}</string><color name="back">${game.back}</color>
    <style name="Game" parent="android:Theme.Material.NoActionBar"><item name="android:windowBackground">@color/back</item><item name="android:statusBarColor">@color/back</item><item name="android:navigationBarColor">@color/back</item>${light(game.back) ? '<item name="android:windowLightStatusBar">true</item>' : ''}</style></resources>`);
  put('res/mipmap-anydpi-v26/icon.xml', '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android"><background android:drawable="@mipmap/back"/><foreground android:drawable="@mipmap/front"/></adaptive-icon>');
  for (const n of ['front', 'back']) { mkdirSync(join(work, 'res/mipmap-xxxhdpi'), { recursive: true }); cpSync(join(HERE, `android/icons/${game.id}/${n}.png`), join(work, `res/mipmap-xxxhdpi/${n}.png`)); }
  cpSync(new URL(`${game.id}/play/icon-192.png`, site), join(work, 'res/mipmap-xxxhdpi/icon.png'));
  const list = listOf(site, game.id);
  put('assets/list.json', JSON.stringify(list));
  for (const f of Object.keys(list.files)) put(`assets/site/${f}`, readFileSync(new URL(f, site)));
  mkdirSync(join(work, 'classes'));
  run('javac', '-nowarn', '-Xlint:-options', '-source', '8', '-target', '8', '-bootclasspath', ANDROID, '-d', join(work, 'classes'), ...readdirSync(join(HERE, 'android/java/app')).map((f) => join(HERE, 'android/java/app', f)));
  run('dalvik-exchange', '--dex', '--min-sdk-version=24', `--output=${join(work, 'classes.dex')}`, join(work, 'classes'));
  const raw = join(work, 'raw.apk');
  run('aapt', 'package', '-f', '-M', join(work, 'AndroidManifest.xml'), '-S', join(work, 'res'), '-A', join(work, 'assets'), '-I', ANDROID, '-0', 'arsc', '-F', raw);
  execFileSync('aapt', ['add', raw, 'classes.dex'], { cwd: work, stdio: ['ignore', 'ignore', 'inherit'] });
  const file = join(out, `${game.id}${tryout ? '-tryout' : ''}.apk`);
  run('zipalign', '-f', '-p', '4', raw, file);
  if (tryout) {
    writeFileSync(file, signApk(readFileSync(file), tryoutKey(), 'Tryout'));
    run('apksigner', 'verify', '--min-sdk-version', '24', file);
  }
  rmSync(work, { recursive: true });
  return file;
}
function tryoutKey() {
  const file = join(homedir(), '.game-apps-tryout.pem');
  if (!existsSync(file)) writeFileSync(file, newKey(), { mode: 0o600 });
  return readFileSync(file, 'utf8');
}
const light = (hex) => { const [r, g, b] = hex.match(/\w\w/g).map((x) => parseInt(x, 16)); return r * 0.3 + g * 0.59 + b * 0.11 > 150; };

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const forSigning = process.argv.includes('--for-signing');
  const out = join(HERE, forSigning ? 'out/game-signing' : 'out');
  if (forSigning) rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const files = GAMES.filter((x) => existsSync(new URL(`${x.id}/play/index.html`, SITE))).map((g) => buildApk(g, out, { tryout: process.argv.includes('--try') && !forSigning }));
  if (forSigning) {
    writeFileSync(join(out, 'unsigned.json'), JSON.stringify(Object.fromEntries(files.map((f) => [basename(f), createHash('sha256').update(readFileSync(f)).digest('hex')])), null, 2));
    writeFileSync(join(out, 'package.json'), '{ "type": "module" }\n');
    for (const f of ['sign.js', 'sign-apk.js']) cpSync(join(HERE, 'src', f), join(out, f));
  }
  for (const f of files) console.log(f);
}
