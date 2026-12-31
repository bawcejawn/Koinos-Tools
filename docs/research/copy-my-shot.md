# Copy My Shot

## Item 174: Copy My Shot

**Real-world use.** Something to send to a friend who has never used Koinos: they tap the link, watch your shot and try to make it.

**What exists (checked 2026-12-31).** Copying each other's shots is an old playground game, and pull-back-and-let-go ball games are
common. We know of none in the Koinos community. All code, drawings, sounds and courts are our own.

**How it is built.** A shot is a court and two whole numbers, how far the ball was pulled back. The rules
(`tools/copy-my-shot/src/copy-my-shot.js`) move the ball in fixed steps with only `+ - * /` and square roots, which the JavaScript standard rounds
one way only. `scripts/fingerprint.js` turns about 6,000 whole paths into one number; it is the same in V8 (Chrome, Edge, Android),
JavaScriptCore (Safari) and SpiderMonkey (Firefox), and a test keeps it fixed. **Copied** means the same things hit in the same order, and
in: touching one thing twice in a row counts once, so nobody loses on a bounce too small to see. A friend sees numbers where the ball
bounced, and from the third ball its whole path. The parts shared with the other games are in `site/assets/dare.js`
([how to use them](../dare-games.md)).

**Why people come back.** A dare gives one point, to the friend who copies it or to the one who set it, and first to three wins, so a match
is three to five messages. Alone, there are three stars to win on each of the twenty courts (in, 2 bounces, 4 bounces) and one shot a day that
everyone gets. Courts were tuned by playing every third pull on each and counting how many close pulls go in the same way.

**Courts are frozen once live.** Changing one would change every shot already sent on it. New ones go at the end of the list.
