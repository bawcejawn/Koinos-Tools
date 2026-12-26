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
below the button, the code example folds on pages that are not for developers, and each group has its own colour, behind its icon only.

The look comes from the tokens at the top of `style.css`: two corners (`--r` controls, `--r-card` boxes), sizes `--fs-xs` to
`--fs-2xl` and `1rem`, weights 400 / 600 / 700, one page width (`--page`). A new page adds none of its own.

- **One filled button in sight:** the thing to do now. Connect, Copy, Next and side actions are outlined.
- **One box deep:** the tool's card. Inside it, use space, a heading or a line, not another box.
- **No gradients, glows or shadows** except on what floats (menus) and inside a game's own picture.
- **Say it once:** no pill, badge or line that repeats the heading, the button or the safety line. Colour means good, warn or bad.

## What each page still has to do

1. **Ask the person's question as the heading**: "What is in your wallet, and what is it worth?", not "See a portfolio".
2. **One first action.** One box and one button, or one button. Everything optional goes in a closed `<details>`. Never offer the same
   action twice.
3. **Start with something real.** Read by itself on opening when it can; otherwise a "Try ..." button beside the box.
4. **Show what you will get** beside an empty form: `<div class="try-it">` holds the form and a
   `<figure class="sample" data-until="results">` card. Label it as an example ("Example, not your wallet"). It leaves when the
   element with that id shows.
5. **Answer first, in one big plain sentence** or number, coloured good / warn / bad. Tables, addresses and hashes go under it, folded.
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
