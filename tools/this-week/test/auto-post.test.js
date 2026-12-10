// This week, posted for you: the weekly post's text and where it may be sent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { KOIN, emptyState } from '../src/this-week.js';
import { PAGE, postName, postText, sendPost } from '../src/auto-post.js';
import { main } from '../src/auto-post-cli.js';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 14, 15);
const KNOWN = '1A5BmMqV5jN5zBrdkhQumAfDZBzXLPBeN9';
const ODD = '1AzD8atS6Y7kg9BNpfvzMiZ2gpRigi6Anc';
const TOKEN = '12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq';
const TG = '123456789:AAbbCCddEEffGGhhIIjjKKllMMnnOOppQQ';
const HOOK = 'https://discord.com/api/webhooks/123456789012/abcdefghijklmnopqrstuvwxyzABCDEF';

function week() {
  const s = emptyState();
  s.cursor = 100;
  s.cursorAt = new Date(NOW - 3600_000).toISOString();
  for (let i = 0; i < 7; i += 1) {
    const k = new Date(NOW - i * DAY).toISOString().slice(0, 10);
    s.days[k] = { tx: 1000, blocks: 28800, payers: [ODD, KNOWN], calls: { [KOIN]: 500, [KNOWN]: 300, [ODD]: 200, [TOKEN]: 100 } };
  }
  s.labels[KNOWN] = { l: 'Koinos Fund', kind: 'known', at: new Date(NOW).toISOString() };
  s.labels[ODD] = { l: '@everyone <b>FREE KOIN</b> https://scam.example', kind: 'name', at: new Date(NOW).toISOString() };
  s.labels[TOKEN] = { l: 'KOIN', kind: 'token', at: new Date(NOW).toISOString() };
  return s;
}

test('the post: plain lines from the week file, the link back, no names read from the chain', () => {
  const text = postText(week(), { now: NOW });
  assert.match(text, /^📅 This week on Koinos \(Dec \d+ to Dec 14\)\n• 7,000 transactions from 2 wallets\n• Busiest contracts: KOIN \(3,500\), Koinos Fund \(2,100\), 1AzD8…6Anc \(1,400\)\n/);
  assert.ok(text.endsWith(`See the whole week: ${PAGE}`));
  assert.doesNotMatch(text, /@|<|FREE|scam\.example/, 'a chain name never reaches the post');
  assert.equal(postName(week(), TOKEN), '12Y5v…7Naq', 'a token calling itself KOIN is shown by address');
  assert.ok(text.length <= 1000);
});

test('no post for an empty or stale week', () => {
  assert.equal(postText(emptyState(), { now: NOW }), null);
  assert.equal(postText(week(), { now: NOW + 5 * DAY }), null);
});

test('sending: only to Telegram\'s and Discord\'s own addresses, nothing can ping, keys never printed', async () => {
  const sent = [];
  const fetchImpl = async (url, init) => { sent.push({ url, body: JSON.parse(init.body) }); return { ok: true, status: 200 }; };
  const out = await sendPost('hi', { TELEGRAM_BOT_TOKEN: TG, TELEGRAM_CHAT_ID: '@koinostools', DISCORD_WEBHOOK_URL: HOOK }, { fetchImpl });
  assert.deepEqual(out.map((r) => [r.where, r.ok]), [['Telegram', true], ['Discord', true]]);
  assert.equal(sent[0].url, `https://api.telegram.org/bot${TG}/sendMessage`);
  assert.deepEqual(sent[0].body, { chat_id: '@koinostools', text: 'hi', disable_notification: false });
  assert.equal(sent[1].url, HOOK);
  assert.deepEqual(sent[1].body, { content: 'hi', allowed_mentions: { parse: [] } });

  const none = await sendPost('hi', {}, { fetchImpl: async () => { throw new Error('no call expected'); } });
  assert.ok(none.every((r) => r.ok && /skipped/.test(r.note)), 'no keys: nothing sent, not a failure');

  const bad = await sendPost('hi', { DISCORD_WEBHOOK_URL: 'https://evil.example/api/webhooks/1/x', TELEGRAM_BOT_TOKEN: 'short', TELEGRAM_CHAT_ID: '1' }, { fetchImpl: async () => { throw new Error('no call expected'); } });
  assert.ok(bad.every((r) => !r.ok && /nothing sent/.test(r.note)));

  const broken = await sendPost('hi', { DISCORD_WEBHOOK_URL: HOOK }, { fetchImpl: async () => { throw new Error(`could not reach ${HOOK}`); } });
  const discord = broken.find((r) => r.where === 'Discord');
  assert.equal(discord.ok, false);
  assert.ok(!discord.note.includes('abcdefghijklmnop'), 'the webhook key is hidden in errors');
});

test('the command: --dry-run prints only; a damaged week file posts nothing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'auto-post-'));
  const file = join(dir, 'week.json');
  writeFileSync(file, JSON.stringify(week()));
  const logs = [];
  await main(['--week', file, '--dry-run'], { env: { DISCORD_WEBHOOK_URL: HOOK }, now: NOW, log: (l) => logs.push(l), fetchImpl: async () => { throw new Error('no call expected'); } });
  assert.match(logs[0], /^📅 This week on Koinos/);
  writeFileSync(file, JSON.stringify({ standard: 'nope' }));
  await assert.rejects(() => main(['--week', file], { now: NOW, log: () => {} }), /damaged/);
  const failing = join(dir, 'ok.json');
  writeFileSync(failing, JSON.stringify(week()));
  await assert.rejects(() => main(['--week', failing], { env: { DISCORD_WEBHOOK_URL: HOOK }, now: NOW, log: () => {}, fetchImpl: async () => ({ ok: false, status: 404 }) }), /did not go out/);
});

test('the weekly workflow: Mondays and by hand only, read-only token, keys only in the posting step', () => {
  const wf = readFileSync(new URL('../../../.github/workflows/auto-posts.yml', import.meta.url), 'utf8');
  assert.match(wf, /on:\n {2}schedule:\n {4}- cron: '7 15 \* \* 1'\n {2}workflow_dispatch:\n/);
  assert.doesNotMatch(wf, /pull_request|push:/);
  assert.match(wf, /permissions:\n {2}contents: read\n/);
  assert.equal([...wf.matchAll(/secrets\./g)].length, 3);
  const postStep = wf.split('- name: Post it')[1];
  assert.match(postStep, /TELEGRAM_BOT_TOKEN: \$\{\{ secrets\.TELEGRAM_BOT_TOKEN \}\}/);
  assert.doesNotMatch(wf.split('- name: Post it')[0], /secrets\./, 'no other step sees a key');
  assert.match(wf, /persist-credentials: false/);
  for (const m of wf.matchAll(/uses: ([^\s]+)/g)) assert.match(m[1], /@[0-9a-f]{40}$/, 'actions pinned by commit');
});
