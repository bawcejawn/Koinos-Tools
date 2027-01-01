# Operation Beach Legend

A free home workout app, at <https://koinos-tools.pages.dev/apps/beach-legend/>. It is not a Koinos tool: it has no
wallet, reads no node and is not in the tool list or the menu. It lives in `site/apps/beach-legend/`.

- **On a phone:** open the page, then Add to Home Screen (iPhone, Safari) or Install app (Android). No sign-in.
- **What is saved:** workouts, reps and weights, only on that phone (localStorage key `beachlegend`).
- **Reminders:** `node tools/beach-legend/src/reminders.js` writes one calendar file per hour into `remind/`.
- **Icons:** `node tools/beach-legend/src/icons.js` redraws the PNGs from `icon.svg`.
- **Tests:** `node --test tools/beach-legend/test/beach-legend.test.js` and `npm run test:beach-legend` (needs Playwright's Chromium).
