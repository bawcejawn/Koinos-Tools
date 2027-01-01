// Puts the app parts on every game: the tags on its play page, the app details, the small worker file and the "Get the app" page.
// npm run game-apps:pages (add `-- --check` to only look). Icons are drawn by scripts/icons.js.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GAMES, HOME } from '../src/games.js';

const SITE = new URL('../../../site/', import.meta.url);
const START = '  <!-- game app: made by npm run game-apps:pages, do not edit -->';
const END = '  <!-- /game app -->';
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'";

/** The play page with the app's tags just before its own script. */
export function tagged(html, game) {
  const block = `${START}
  <link rel="manifest" href="app.webmanifest">
  <link rel="apple-touch-icon" href="icon-180.png">
  <meta name="apple-mobile-web-app-title" content="${game.name}">
  <meta name="theme-color" content="${game.back}">
  <link rel="stylesheet" href="../../assets/game-app.css">
  <script type="module" src="../../assets/game-app.js"></script>
${END}\n`;
  const bare = html.replace(/ {2}<!-- game app:[\s\S]*?<!-- \/game app -->\r?\n/, '');
  const at = bare.indexOf('  <script type="module" src="app.js">');
  if (at < 0) throw new Error(`${game.id}: no app.js script on its play page`);
  return bare.slice(0, at) + block + bare.slice(at);
}
export const manifest = (game) => `${JSON.stringify({
  name: game.name, short_name: game.name, description: game.line, id: './', start_url: './', scope: './',
  display: 'standalone', orientation: 'portrait', background_color: game.back, theme_color: game.back, categories: ['games'],
  icons: [
    { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
}, null, 2)}\n`;
export const worker = (game) => `// Keeps ${game.name} on the phone it is installed on. Made by npm run game-apps:pages.\nself.GAME = '${game.id}';\nimportScripts('../../assets/game-sw.js');\n`;
export function getPage(game, hasFile) {
  const file = hasFile ? `
    <section class="card" id="file" hidden>
      <h2>Or take the app file</h2>
      <p><a href="${game.id}.apk" download>Download ${game.name}.apk</a></p>
      <p>Your phone warns about apps from outside its store. The button above needs no warning.</p>
    </section>` : '\n    <section id="file" hidden></section>';
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="${CSP}">
  <title>Get ${game.name} on your phone</title>
  <meta name="description" content="${game.line} Put ${game.name} on your home screen. Free, and it works without internet.">
  <meta property="og:type" content="website">
  <meta property="og:title" content="Get ${game.name} on your phone">
  <meta property="og:description" content="${game.line} Free, and it works without internet.">
  <meta property="og:url" content="${HOME}${game.id}/play/get/">
  <meta property="og:image" content="${HOME}${game.id}/share.png">
  <link rel="icon" href="../icon-192.png" type="image/png">
  <link rel="manifest" href="../app.webmanifest">
  <link rel="apple-touch-icon" href="../icon-180.png">
  <meta name="apple-mobile-web-app-title" content="${game.name}">
  <meta name="theme-color" content="#2b1840">
  <link rel="stylesheet" href="../../../assets/dare.css">
  <link rel="stylesheet" href="../../../assets/game-get.css">
  <script type="module" src="../../../assets/game-get.js"></script>
</head>
<body data-name="${game.name}">
  <main class="get">
    <img src="../icon-512.png" width="132" height="132" alt="">
    <h1>${game.name}</h1>
    <p>Free. Opens from its own icon, works without internet, and updates by itself.</p>
    <button class="dare-button is-main" id="install" type="button" hidden>Install</button>
    <p class="card" id="done" role="status" hidden>Installed. Look for the ${game.name} icon on your phone.</p>
    <section class="card" id="how" hidden><h2 id="steps-title"></h2><ol id="steps"></ol></section>${file}
    <a class="dare-button" href="../">Play it here</a>
  </main>
  <noscript>Open this page in Safari or Chrome with JavaScript on.</noscript>
</body>
</html>
`;
}

/** Every file this script keeps: [path under site/, its text]. */
export function wanted(site = SITE) {
  return GAMES.filter((g) => existsSync(new URL(`${g.id}/play/index.html`, site))).flatMap((g) => {
    const play = `${g.id}/play/`;
    return [
      [`${play}index.html`, tagged(readFileSync(new URL(`${play}index.html`, site), 'utf8'), g)],
      [`${play}app.webmanifest`, manifest(g)],
      [`${play}sw.js`, worker(g)],
      [`${play}get/index.html`, getPage(g, existsSync(new URL(`${play}get/${g.id}.apk`, site)))],
    ];
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  let off = 0;
  for (const [path, text] of wanted()) {
    const url = new URL(path, SITE);
    if (existsSync(url) && readFileSync(url, 'utf8') === text) continue;
    off += 1;
    console.log(`${check ? 'out of date' : 'wrote'}: site/${path}`);
    if (!check) { mkdirSync(new URL('./', url), { recursive: true }); writeFileSync(url, text); }
  }
  if (check && off) process.exitCode = 1;
  if (!off) console.log('Every game has its app parts.');
}
