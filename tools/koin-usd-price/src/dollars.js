// Can a Koinos pool tell us a price in real dollars right now? One answer for every page that shows dollars.
//
// Every dollar price on this site comes from pools that hold vUSDT or vUSDC, counted as $1 each. That holds only while
// the Vortex bridge that made them can turn them back into USDT and USDC. It was hacked on 2026-12-10 and its Koinos
// contract was paused on 2026-12-12 at 18:36 UTC (block 41,859,054), so for now they are just tokens with their own price.
//
// Set DOLLARS_OK to true again only when both have changed: the bridge's contract is no longer paused (or something else
// redeems the two coins one to one), and koinos.io says it is safe to use. It is a switch a person turns after checking,
// never a live read: "not paused" alone does not mean the coins are backed. No network, no dependencies.
//
// Turning it on takes one small pull request, not only this line. The pages' numbers, columns and labels follow the
// switch by themselves, but the fixed sentences about the pause must go (search site/ for links to vortex-exploit: the
// twap-price, portfolio, koin-usd-price and top-tokens pages), and the page tests that expect no dollars (tools/*/e2e
// and test/dollars.test.js) need their dollar checks back.

export const DOLLARS_OK = false;

/** The two coins, as people see them. */
export const STABLE_WORDS = 'vUSDT or vUSDC';

/** Why there is no dollar value, in plain words. Used by every page, so they all say the same. */
export const NO_DOLLARS_WHY = 'vUSDT and vUSDC, the dollar coins on Koinos, can\'t be turned back into USDT or USDC for now, so no page counts one as a dollar until the bridge reopens. The Vortex bridge that made them was hacked on December 10, 2026 and has been paused since December 12.';

/** The page that tells the story, from any tool's page. */
export const BRIDGE_STORY = '../vortex-exploit/';

/** A dollar number when the coins behind it can be trusted, or null. */
export const inDollars = (price, dollarsOk = DOLLARS_OK) => (dollarsOk && Number.isFinite(price) && price > 0 ? price : null);
