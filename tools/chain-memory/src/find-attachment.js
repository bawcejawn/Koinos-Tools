// Finds the scan file the repo owner attached to a "Contract scan result" issue. Used by the
// Chain memory import workflow. Only the owner's own text counts (issue body and their comments),
// and only a GitHub attachment link to a file named like the scanner's output.
//
//   node tools/chain-memory/src/find-attachment.js <issue.json> <comments.json> <owner>
//   prints the link, or fails

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ATTACHMENT = /https:\/\/github\.com\/user-attachments\/files\/\d{1,15}\/contract-index\.json(?:\.gz)?(?![\w./-])/g;

export function findAttachment(issue, comments, owner) {
  const texts = [];
  if (issue?.user?.login === owner) texts.push(issue.body ?? '');
  for (const c of comments ?? []) if (c?.user?.login === owner) texts.push(c.body ?? '');
  const links = texts.flatMap((t) => String(t).match(ATTACHMENT) ?? []);
  if (!links.length) throw new Error(`no contract-index.json.gz attached by ${owner} in this issue`);
  return links.at(-1); // the newest, if attached more than once
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const [issueFile, commentsFile, owner] = process.argv.slice(2);
    const read = (f) => JSON.parse(readFileSync(f, 'utf8'));
    console.log(findAttachment(read(issueFile), read(commentsFile), owner));
  } catch (e) {
    console.error(`Error: ${e.message}`);
    process.exitCode = 1;
  }
}
