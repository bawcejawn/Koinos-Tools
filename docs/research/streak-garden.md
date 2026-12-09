# Streak garden

## Item 122: Streak garden

**Real-world use.** A daily habit for beginners: open the site, press Water, come back tomorrow. Habit apps
(Duolingo's streak, Forest) show that a growing picture and a forgiving rule ("streak freeze") keep people coming back
without punishing one bad day.

**What exists (checked 2026-12-09).** Nothing on Koinos: no streak or habit game in the official repos,
docs.koinos.io/resources, npm or the GitHub topic `koinos`. Our own game kit (item 112) keeps check-in streaks on
chain; this game is the no-wallet version and uses the same marks (3, 7, 30, 100). No code was copied from anywhere.

**How it is built.** Pure functions of a UTC day number, so the page and the tests run the same rules. The free rain
day is the "streak freeze" idea, limited to one per Monday-to-Sunday week and only for a single missed day, so it
forgives a busy day but not a week away. The garden is saved in localStorage only; nothing is read from a node or
sent, so the page's CSP allows `connect-src 'self'`.
