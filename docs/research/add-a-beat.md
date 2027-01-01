# Add a Beat

## Item 176: Add a Beat

**Real-world use.** Something to make with friends who have never used Koinos: tap your part, pass the song on, and wait to
hear what comes back.

**What exists (checked 2026-12-31).** Loop makers and music toys are an old idea. We know of none in the Koinos community, and none
that we copied from. All code, drawings, chords and sounds are our own.

**How it is built.** A song is a mood, a made-up name and up to six layers. A layer is one instrument and which of its four pads
play on 32 steps. The whole song fits in the link (`tools/add-a-beat/src/song.js`, at most 220 letters), so there is no server.
Three rules make a beginner sound good: taps move to the beat, pads play notes of the chord sounding at that moment, and a layer
keeps only its newest taps. The sounds (`synth.js`) are made from waves and noise with Web Audio; a test measures how loud each one
is, because a computer can't tell whether it is pretty. It uses the parts all games to send share ([how](../dare-games.md)), with an
audio clock of its own: with the sound off the song must go on in silence. Sixteen songs (`MOODS`) share the
eight instruments but tune them differently, and each has a soft band and a short tune of its own, written for this game.

**Landing on the beat.** Android phones often hide how late their sound comes out. The game learns it from the taps (`learn`): when
they all fall equally late, that is the delay, and it is taken off. A tap a little early waits for its beat, and strong steps pull
harder. The pads light up with a rhythm to follow (`GUIDES`); nobody has to.

**Mix it.** A shared song can be played round and round without adding to it. Each part is a switch, and Under water, Stutter and Drop
change the whole song for a moment. A person may sign their part: up to 8 plain letters, kept in the link and in their browser.

**Video.** A song can be saved as a short video, filmed from the game's own drawing and sound in the browser.
