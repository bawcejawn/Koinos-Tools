// The weekly post (run by .github/workflows/auto-posts.yml, and by anyone):
//   npm run auto-post -- --week <week.json file> [--dry-run]
// Builds the post from the site's published week.json and sends it to Telegram and Discord where the keys are set
// (environment: TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, DISCORD_WEBHOOK_URL). --dry-run only prints the text.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { postText, sendPost } from './auto-post.js';
import { validateWeek } from './this-week.js';

export async function main(argv = process.argv.slice(2), { env = process.env, now = Date.now(), log = console.log, fetchImpl } = {}) {
  const { values } = parseArgs({ args: argv, options: { week: { type: 'string' }, 'dry-run': { type: 'boolean', default: false } } });
  if (!values.week) throw new Error('Give --week <week.json>');
  const data = JSON.parse(readFileSync(values.week, 'utf8'));
  const problems = validateWeek(data);
  if (problems.length) throw new Error(`The week file is damaged (${problems[0]}): nothing posted.`);
  const text = postText(data, { now });
  if (!text) {
    log('The week file is empty or more than 3 days old: nothing posted.');
    return [];
  }
  log(text);
  if (values['dry-run']) return [];
  const results = await sendPost(text, env, fetchImpl ? { fetchImpl } : {});
  for (const r of results) log(`${r.where}: ${r.note}`);
  if (results.some((r) => !r.ok)) throw new Error('A post did not go out (see above).');
  return results;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    console.error(`auto-post: ${e.message}`);
    process.exit(1);
  });
}
