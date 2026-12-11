// Alerts as GitHub issues, in the repository that runs the watch (GitHub emails people who watch
// it, which by default includes its owner). Uses GitHub's REST API with the short-lived token
// GitHub gives every workflow run (github.token): no personal token, nothing to store.
// The token is read from the environment, sent only to the GitHub API, and never printed.
//
// One issue per watch, found by a hidden marker in its body (not by title or label, which people
// may change). What was already reported is remembered as hidden markers in the issue and its
// comments, so a transaction is reported once, even when checks overlap.

const MARK = 'koinos-alert';
const KEY_CHARS = /^[A-Za-z0-9:._|-]{1,200}$/;

// A short fingerprint of a watch's settings, for its marker (FNV-1a, enough to tell watches apart).
export function watchMarker(id) {
  let h = 0x811c9dc5;
  for (const ch of String(id)) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `<!-- ${MARK}-watch: ${h.toString(16).padStart(8, '0')} -->`;
}

export const keyMarker = (key) => {
  if (!KEY_CHARS.test(key)) throw new Error('bad alert key');
  return `<!-- ${MARK}-key: ${key} -->`;
};

export function keysIn(text) {
  return [...String(text ?? '').matchAll(/<!-- koinos-alert-key: ([A-Za-z0-9:._|-]{1,200}) -->/g)].map((m) => m[1]);
}

// Markdown for findings. Every text in a finding was made safe by the recipes (plain words,
// addresses and numbers only); links are only ones the recipes build.
export function findingsMarkdown(findings) {
  return findings.map((f) => {
    const lines = [`### ${f.title}`, '', ...f.lines.map((l) => `- ${l}`)];
    if (f.link && /^https:\/\/(koinosscan\.com|koinos-tools\.pages\.dev)\//.test(f.link)) lines.push(`- [Details](${f.link})`);
    lines.push(keyMarker(f.key));
    return lines.join('\n');
  }).join('\n\n');
}

export function github({ token, repo, api = 'https://api.github.com', fetchFn = globalThis.fetch }) {
  if (!token) throw new Error('no GitHub token: give the workflow "permissions: issues: write"');
  if (!/^[\w.-]+\/[\w.-]+$/.test(String(repo))) throw new Error('GITHUB_REPOSITORY is not set');
  if (!/^https:\/\//.test(api)) throw new Error('the GitHub API address must be https');
  const call = async (method, path, body) => {
    const res = await fetchFn(`${api}/repos/${repo}${path}`, {
      method,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'x-github-api-version': '2022-11-28',
        'user-agent': 'koinos-tools-event-recipes',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      const hint = res.status === 403 || res.status === 404 ? ' (does the workflow have "permissions: issues: write"?)' : '';
      throw new Error(`GitHub answered ${res.status} to ${method} ${path.split('?')[0]}${hint}`);
    }
    return res.status === 204 ? null : res.json();
  };
  return {
    // Issues made by this repository's workflows, newest first (pull requests left out).
    async botIssues() {
      const out = [];
      for (let page = 1; page <= 3; page += 1) {
        const list = await call('GET', `/issues?state=all&creator=${encodeURIComponent('github-actions[bot]')}&sort=created&direction=desc&per_page=100&page=${page}`);
        out.push(...list.filter((i) => !i.pull_request));
        if (list.length < 100) break;
      }
      return out;
    },
    async comments(number) {
      return call('GET', `/issues/${number}/comments?per_page=100`);
    },
    open: (title, body) => call('POST', '/issues', { title, body }),
    comment: (number, body) => call('POST', `/issues/${number}/comments`, { body }),
    close: (number) => call('PATCH', `/issues/${number}`, { state: 'closed', state_reason: 'completed' }),
  };
}

// Applies one check's result to the issues. Returns what it did, in plain words.
//   result:   from runRecipe ({ kind, findings, summary })
//   watch:    { id, name, settingsText }
export async function applyToIssues(gh, result, watch, { runUrl = '' } = {}) {
  const marker = watchMarker(watch.id);
  const mine = (await gh.botIssues()).filter((i) => String(i.body ?? '').includes(marker));
  const openIssue = mine.find((i) => i.state === 'open');
  const title = `Koinos alert: ${watch.name}`;
  const footer = `\n\n---\n${watch.settingsText}${runUrl ? `\n[This check](${runUrl})` : ''}\n${marker}`;

  if (result.kind === 'condition') {
    const f = result.findings[0];
    if (f && !openIssue) {
      await gh.open(title, `${findingsMarkdown([f])}${footer}`);
      return `Opened an alert issue: ${f.title}`;
    }
    if (f && openIssue) {
      const seen = new Set([...keysIn(openIssue.body), ...(await gh.comments(openIssue.number)).flatMap((c) => keysIn(c.body))]);
      if (seen.has(f.key)) return `Still the same (issue #${openIssue.number} stays open).`;
      await gh.comment(openIssue.number, findingsMarkdown([f]));
      return `Added to issue #${openIssue.number}: ${f.title}`;
    }
    if (!f && openIssue) {
      await gh.comment(openIssue.number, `All clear again: ${result.summary}`);
      await gh.close(openIssue.number);
      return `All clear: closed issue #${openIssue.number}.`;
    }
    return 'All clear.';
  }

  // Events: report only what no earlier issue or comment of this watch has reported.
  if (!result.findings.length) return 'Nothing new.';
  const seen = new Set();
  for (const issue of mine.slice(0, 10)) {
    for (const k of keysIn(issue.body)) seen.add(k);
    if (issue.comments > 0) for (const c of await gh.comments(issue.number)) for (const k of keysIn(c.body)) seen.add(k);
  }
  const fresh = result.findings.filter((f) => !seen.has(f.key)).reverse(); // oldest first
  if (!fresh.length) return 'Nothing new (already reported).';
  // GitHub limits a comment to 65,536 characters: 20 findings per issue or comment, 100 per check.
  const batches = [];
  for (let i = 0; i < Math.min(fresh.length, 100); i += 20) batches.push(fresh.slice(i, i + 20));
  let number = openIssue?.number;
  if (!number) {
    number = (await gh.open(title, `${findingsMarkdown(batches[0])}${footer}`)).number;
    batches.shift();
  }
  for (const b of batches) await gh.comment(number, findingsMarkdown(b));
  return `Reported ${Math.min(fresh.length, 100)} new in issue #${number}.`;
}
