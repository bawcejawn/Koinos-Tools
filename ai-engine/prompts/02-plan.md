# Plan prompt

GOAL: Make the hub headline and the "Showing all" line describe the same set of tools (task T1 in ai-engine/TASKS.md). Today toolTotals in site/assets/registry.js counts 94 live non-upgrade tools, and the cards count 85 because site/assets/families.js folds nine tabs into five family cards.

CONTEXT: ai-engine/PROJECT-BRIEF.md, ai-engine/HANDOFF.md, site/assets/registry.js, site/assets/families.js, tests/registry.test.js.

CONSTRAINTS: Follow AGENTS.md and CLAUDE.md. Touch only site/assets/registry.js and tests/registry.test.js unless a test you run proves another file must change. Do not edit site/tools.json statuses. Do not edit the book. Do not deploy.

OUTPUT: A plan of at most 5 steps. Each step names the file and the command (`npm test`).

DONE WHEN: The home page count and "Showing all N tools" match, a beginner can tell that a family of tabs is one card, and tests/registry.test.js fails if the two numbers drift. npm test passes.

Ask at most 3 questions first if the wording of the count is unclear. Then wait. Do not write code until I approve.
