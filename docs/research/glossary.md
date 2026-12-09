# Plain-word glossary

## Item 106: Plain-word glossary

**Real-world use.** A beginner meets Mana, VHP, burn, allowance and seed phrase in their first hour on Koinos. One
plain sentence and a picture for each, with a link to a tool that shows the real thing, gets them past the words. The
picture book and other pages can link straight to one word (`glossary/#mana`).

**What exists (checked 2026-12-08).** docs.koinos.io explains these ideas for builders, at length (Mana and resources,
proof of burn, governance, KCS-4). Wallet sites explain their own words. Nothing gave short, beginner meanings in one
place. We write our own sentences (none copied) and link to the official docs for depth.

**How it is built.**
- One file, `tools/glossary/src/glossary.js`: about 50 words in six topics, each with an emoji picture, other names
  people search for (RC for Mana, approval for allowance) and, where there is one, the tool that shows it.
- `checkWords` keeps each meaning between 6 and 30 words and ending as a sentence, ids and words unique, and each
  "See it" link pointing to a tool that is live (tested against `site/tools.json`).
- `findWords` ranks exact names, then other names, then words inside the meanings. The page needs no network.
