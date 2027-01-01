# The games as phone apps

Every full-screen game (`site/<id>/play/`) can be put on a phone with its own icon and name. It opens full screen, plays without
internet, and takes each newly published version by itself. A friend who taps a dare link still plays at once in the browser.

| Phone | How | Warning? |
| --- | --- | --- |
| Android | "Get the app" page (`site/<id>/play/get/`), Install | None |
| iPhone, iPad | The same page: Share, "Add to Home Screen" | None |
| Android, app file (.apk) | Download it, allow it, install it | Yes, Android warns about apps from outside its store |

An iPhone can't install a downloaded app file. Only the App Store can (99 dollars a year), or "Add to Home Screen" (free).

## How a new version gets onto phones

1. A change to a game is merged and Carl's PC runner publishes the site, as always. `npm run build:site` writes
   `site/lib/game-apps/<id>.json` (and writes it again as the last step of a publish): every file the game loads, with its fingerprint.
2. When an installed game is opened it plays its own copy at once and looks at that list. If it changed, it fetches the new files,
   checks every fingerprint, and only then switches. Nobody has touched the game yet: it starts again right away as the new
   version, keeping a friend's dare. Somebody is playing: a yellow
   "Update" button waits for them, and one tap starts the new version.

The button (`game-app.js`) is there before the first tap and on every result card, so anyone can look for a new version themselves. It
hides during play. An app looks when it opens, when somebody comes back to it, and every 10 minutes while it stays open.

Test files read the same list on the live site, so they get nothing new until the games are published.

So no new app file is needed when a game changes, only when `tools/game-apps/android/` or an Android icon does.

## Parts

- `tools/game-apps/src/games.js`: names, icons (our own drawings), app ids and the address of the site. **App ids and the address
  can't change once people have signed app files.**
- `npm run game-apps:pages` puts the tags, app details, worker and "Get the app" page on every game. `node tools/game-apps/scripts/icons.js`
  redraws the icons. A new game: add it to `games.js`, run both.
- `site/assets/game-app.js` and `game-app.css` (on every play page; in a plain visit it only adds "Get the app" to the result card), `game-sw.js` (the copy on the phone),
  `game-get.js` and `game-get.css` (the "Get the app" page).
- `tools/game-apps/android/`: a small app that shows the game from files on the phone. It asks for internet (new versions) and
  vibration, nothing else, and opens every other link in the browser. The screen stays on for three minutes after the last tap, so
  a song's video can finish.
- `npm run game-apps:android -- --try` builds files to try, signed with a throwaway key made on that
  computer (a try-out from another computer has to be removed from the phone first). `npm run test:game-apps`
  tests the browser side.

## The signing key

Android takes an update of an app file only from the same key. That key is Carl's: it is made on his PC, never leaves it, and Claude
never sees it. `src/sign-apk.js` signs with Node alone, so his PC needs no Android tools.

1. `npm run build:site`, then `npm run game-apps:android -- --for-signing` makes `tools/game-apps/out/game-signing/`: the five unsigned
   files, their fingerprints and `sign.js`. That folder goes to Carl's PC.
2. Carl runs `sign.js` there. The first time it makes his key in `game-apps-key` in his user folder, outside every folder Claude can open.
   It writes the signed files to `signed/`. Those are public.
3. The signed files go to `site/<id>/play/get/<id>.apk`, then `npm run game-apps:pages` offers them on the "Get the app" pages.

Google is bringing in identity checks for makers of apps outside its store: Brazil, Indonesia, Singapore and Thailand since
September 30, 2026, everywhere from 2027. The Install button on the web page is not an app file and needs none of this.
Source: https://developer.android.com/developer-verification/guides/faq
