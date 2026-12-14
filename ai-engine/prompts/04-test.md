# Test prompt

Write tests for the hub counts in site/assets/registry.js. Cover:

- the normal case: live non-upgrade tools and family cards are both reported, and the sentence a visitor sees is plain
- one edge case: a family of tabs counts once on the card line
- one failure case: a live tool with no page, or a removed tool, is not counted as live

Put the test in tests/registry.test.js. Run `npm test`. Show only failures. Do not change app code in this step. Do not edit site/book.
