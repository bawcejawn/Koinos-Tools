# Merge Rush

## Item 175: Merge Rush

**Real-world use.** Something to send to a friend who has never used Koinos: they tap the link and are playing, with the same gems.

**What exists (checked 2026-12-31).** Games where matching things fall and join are a well-known kind. A GitHub search found none for
Koinos, and none of our own games is like it. The code, rules, drawings and sounds are our own; nothing was copied.

**How it is built.** The rules (`tools/merge-rush/src/merge-rush.js`) move round gems in fixed steps, 60 a second, with only `+ - * /` and
square roots, so the same gems and drops score the same on every phone. That makes a dare link just the board's name and a score, and
`replay()` can check a score from its drops.

**How it was tuned.** Simple robot players played many boards. The first rules paid for speed: dropping anywhere, fast, beat careful play.
So a chain now counts only gems that were joined a moment ago, a full tray costs points and two seconds, and points grow more slowly
than the gems. At the same speed (one drop in two thirds of a second) a robot that looks ahead scores about twice a robot that drops
anywhere. Everybody still sees big gems, so a first game feels good.

**Its own rules.** A star every tenth gem joins with anything. The last 10 seconds count double. The tray starts with six gems, so the first
drop can already join. At the end every gem left pays once more. Nobody loses early: a full tray spills and the game goes on.
