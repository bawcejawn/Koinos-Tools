# Koin clicker daily

## Item 121: Koin clicker daily

**Real-world use.** A 30-second daily game that makes Mana click (literally): every tap uses Mana, the bar refills
at a steady rate, an empty bar does nothing. Players learn why a burst of sends fails before they ever send one.

**What exists (checked 2026-12-08).** Clicker games are everywhere (Cookie Clicker and many crypto "tap to earn"
apps), but none teaches Koinos Mana, and the tap-to-earn kind pays tokens, which we don't do. Nothing on
docs.koinos.io/resources, npm or the GitHub topic `koinos`. Built from scratch; no code or art copied.

**How it is built.** Pure rules as functions of time so tests drive them with exact moments and a fake clock. Gold
moments come from the date seed shared with Spot the fake. The only saved thing is today's best in the browser. Saving
a best score on chain with one signature waits for the game kit contracts (item 112) and their independent review.
