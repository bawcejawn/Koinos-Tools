# How a tool page should feel

Carl, 2026-12-21: pages "feel like a block explorer" and "need to be straight forward to operate". Every tool aims for 9 or
more out of 10 in each of five marks.

## The marks

| Mark | What a 9 means |
| --- | --- |
| Looks | It looks like a polished everyday app, on a phone and on a computer, light and dark. |
| Easy to use | Someone new gets the result with no help: one obvious first press, nothing to look up first. |
| Easy to understand | The heading and the answer are plain words. No ABI, allowance, TWAP or hash before the answer. |
| Purpose | A visitor sees in five seconds why they would want it, and no other tool here does the same job. |
| Functionality | It does what it says today, on mainnet, with fresh data. "Practice only" cannot score a 9. |

10: nothing to improve. 8: good, one small snag. 7: works, but you must read to get going. 6: a confusing start or a bare form.
5: most newcomers give up. 4 or less: broken. A 6 is a 6, and nobody marks a page they built.

## What every page gets by itself (`site/assets/shell.js`, `style.css`)

The tool comes first at full width. What it is / Why it matters / How to use it follow it as "How it works", closed, in one list with
the technical details and the code example. "Advanced: network" moves
below the button, the code example folds on pages that are not for developers, and and it gets its category's colour, its drawing and one project spot at the end.

The sizes come from the tokens at the top of `style.css`: two corners (`--r` controls, `--r-card` boxes), sizes `--fs-xs` to
`--fs-2xl` and `1rem`, weights 400 / 600 / 700, one page width (`--page`). A new page adds none of its own.

- **One filled button in sight:** the thing to do now. Connect, Copy, Next and side actions are outlined.
- **One box deep:** the tool's card. Inside it, use space, a heading or a line, not another box.
- **No blended gradients, glows or shadows** except on what floats (menus) and inside a game's own picture. The two flat shades of a
  solid colour (below) are the only "light" on the site.
- **Say it once:** no pill, badge or line that repeats the heading, the button or the safety line. On an answer, green, amber and red mean good, careful and bad.

## The colours (`site/assets/look.css`, Carl 2026-12-26)

Carl wants each tool to have "their own character their own flow but also have similarities that keep the platform unique and in unison",
with "color differences and different shading". So:

- **Twelve categories, twelve colours.** `site/assets/topics.js` puts every live tool in one category; `scripts/site-map.js` writes that
  category on the page (`<body data-cat="mana">`) and the number of tools on Home's tiles. `look.css` holds each colour once: `--cat`
  and its shaded side `--cat-d`, `--cat-on` for words on it, `--accent` for links, `--soft` for pale boxes. Never write a colour into a page.
  **Calm, not bright** (Carl, 2026-12-31): the first colours were too bright, so each was toned back; the test keeps them there. No words
  smaller than 14 pixels, and every page must fit from 320 to 1920 pixels wide.
- **One light, from the left.** Every solid colour has a darker right side with a straight slanted edge: `background: var(--shade)`.
- **A drawing, not an emoji.** `site/assets/signs.js` has one for every tool and category: thin lines and one yellow part, on a
  24 x 24 grid. A page asks for one with `<span data-sign="token-lock"></span>`. Draw one for a new tool.
- **Tabs are folders** on the coloured header; the open one joins the page.
- **Strong colour only at the top.** The top bar, a low header and the main button are solid; everything inside a tool page (examples,
  answers, picked tiles, step numbers, footer links) is a pale tint with dark words (Carl, 2026-12-31: "it's the actual tools pages
  themselves"). Only a real warning, `careful`, is solid red.
- **The answer is a pale panel with a strong edge.** `p.answer-big` first inside `.answer.good`, `.unsure` or `.danger`; the details sit under it in the
  pale box. The `.sample` beside an empty form wears the same panel, so people see what they will get.
- **One touch of its own.** What people come to the page for gets a shape nothing else has: the grade as large as on a school report,
  the Mana answer in a tank as full as the wallet, the price on a wall. One per page, made of the shared colours, and it must say something.
- **Projects have a place.** Home, each category and each tool page show one of Carl's projects (`site/assets/spots.js`): the picture
  book, the tour, Mana Station, A Few Pools, Knode Games. One per page, never on top of the tool.
- The picture book and Pocket Signer have looks of their own and never load `look.css`.

`tests/look.test.js` measures every pair of colours (4.5 to 1 or better, light and dark), `tests/site-look.test.js` and
`tests/topics.test.js` keep the pages, counts and categories in step.

## What each page still has to do

1. **Ask the person's question as the heading**: "What is in your wallet, and what is it worth?", not "See a portfolio".
2. **One first action.** One box and one button, or one button. Everything optional goes in a closed `<details>`. Never offer the same
   action twice.
3. **Start with something real.** Read by itself on opening when it can; otherwise a "Try ..." button beside the box.
4. **Show what you will get** beside an empty form: `<div class="try-it">` holds the form and a
   `<figure class="sample" data-until="results">` card. Label it as an example ("Example, not your wallet"). It leaves when the
   element with that id shows.
5. **Explain the result in a helpful way** (Carl, 2026-12-31): "This is the estimated value of all your tokens", never a scare like "if that
   price drops, the whole wallet drops". A warning that matters (a fake token, a spending right) keeps a line of its own: `careful` in
   `report()` of `site/assets/viewer.js`. Give results room: no text smaller than the page's own, and never say a number twice.
   **Answer first, in one big plain sentence** or number, coloured good / warn / bad. Tables, addresses and hashes go under it, folded.
6. **Different people, different jobs?** `<nav class="paths jobs">` tiles (`data-name`, `data-steps="1 3"`) with `wizard.js`: each
   person sees only their own steps. Parts for some jobs only carry `data-job="vote ask"`. See `site/dao-voting/`.
   A step that needs something first carries `data-wizard-needs="wallet result"` (ids) and `data-wizard-needs-say="Open a wallet
   first."`: Next stays put and says it while a box is empty or a result is hidden, so nobody lands on an empty step.
7. **Say honestly where it runs.** Never "Works on mainnet" while the contract is not there: say "Practice only for now".
8. **Empty is not broken.** An empty board says what will be here and what to do now.

## What must not get weaker

Warnings, amounts, fees, which network, and "Check before you sign" stay in sight, never in a fold. Changes to code that builds or
sends a transaction still need the independent review. Words are matched in `tools/*/e2e`: search there after changing any.

Good examples: `site/portfolio/` (form with a sample), `site/koin-usd-price/` (answer first), `site/dao-voting/` (jobs).
