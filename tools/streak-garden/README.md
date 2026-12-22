# Streak garden

Water your plant once a day; it grows with your streak, and one free rain day a week covers a missed day.
Page: https://koinos-tools.pages.dev/streak-garden/

## How it works

- `src/streak-garden.js`: the rules as pure functions of a UTC day number: `water` (first, grew, rain, wilted,
  already), `look` (empty, watered, thirsty, rain-saves, wilted), `stageOf`, `weekRow`, `readGarden` (refuses broken
  saved data), `said` and `shareLine`.
- Stages grow at 1, 3, 7, 14, 30 and 100 days; 3, 7, 30 and 100 are the game kit's streak badges (item 112).
- Missing exactly one day uses that day's week's rain day (weeks start Monday, UTC) and counts as watered. A bigger
  gap, or a second miss in one week, wilts the plant: the next watering plants a new seed; the best streak stays.
- `src/plant.js`: the plant's drawing as plain shapes; every day of watering up to 100 changes it, and `tomorrow` says
  what the next watering brings.
- It reads nothing from a node and signs nothing. The page keeps the garden in this browser only
  (`koinos-tools.streak-garden.v1`: streak, best, last day, rain week, last 60 days; no address).

## Tests

- `npm test`: the rules (`test/streak-garden.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:streak-garden` (Playwright's Chromium): the page with a fake clock over several days; every request
  outside the site is blocked.
