// Found in search, nice when shared (roadmap item 156): the title, description and preview picture every page shows
// when its link is shared, the sitemap search engines read, and RSS feeds for New on Koinos and This week.
// No network: everything is made from site/tools.json and the site's own files. Runs in Node.js 22+ and the browser.

export const SITE_URL = 'https://koinos-tools.pages.dev/';
export const SITE_NAME = 'Koinos Tools';
export const IMAGE = 'assets/share-card.png';
export const IMAGE_ALT = 'Koinos Tools: free tools for everyone on Koinos';
export const START = '<!-- search-previews: made by npm run search-previews, do not edit -->';
export const END = '<!-- /search-previews -->';
const MAX_DESCRIPTION = 200;

// Pages that are not one tool (folder under site/ -> title and description).
export const EXTRA_PAGES = Object.freeze({
  '': { title: SITE_NAME, description: 'Free, open tools and standards for the whole Koinos community. Nothing to install, no sign-up, never asks for your keys.' },
  contents: { title: `All tools · ${SITE_NAME}`, description: 'Every Koinos Tools page in one list, sorted into groups: wallet, trading, network, developer, create and play.' },
  roadmap: { title: `Roadmap · ${SITE_NAME}`, description: 'Everything built and planned for Koinos Tools, in order, with what comes next.' },
});

// Characters XML 1.0 forbids (most controls, U+FFFE/U+FFFF) and lone surrogate halves: one of them makes the whole
// feed.xml unreadable (audit AB-146), so they are dropped before escaping.
const NOT_XML = /[^\x09\x0A\x0D\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu;

export function escapeAttr(text) {
  return String(text ?? '').replace(NOT_XML, '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
const escapeXml = escapeAttr;
const unescapeAttr = (text) => String(text).replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

/** A description of at most 200 characters, cut at a word with "…". */
export function shorten(text, max = MAX_DESCRIPTION) {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max / 2)).replace(/[\s,.;:]+$/, '')}…`;
}

/** Every page that gets a preview: the extra pages, then each live tool with its own page, once. */
export function pagesOf(registry) {
  const out = Object.entries(EXTRA_PAGES).map(([path, meta]) => ({ path, ...meta }));
  const seen = new Set(out.map((p) => p.path));
  for (const tool of registry.tools ?? []) {
    if (tool.status !== 'live' || !tool.page || tool.kind === 'upgrade' || seen.has(tool.page)) continue;
    if (!/^[a-z0-9-]+$/.test(tool.page)) throw new Error(`odd page folder: ${tool.page}`);
    seen.add(tool.page);
    out.push({ path: tool.page, title: `${tool.name} · ${SITE_NAME}`, description: shorten(tool.summary ?? tool.tagline) });
  }
  return out;
}

export const urlOf = (path, base = SITE_URL) => new URL(path ? `${path}/` : '', base).href;

/** The tags that go in a page's <head>, between START and END. description: false leaves out <meta name="description">. */
export function metaBlock({ path, title, description }, { base = SITE_URL, withDescription = true } = {}) {
  const url = urlOf(path, base);
  const image = new URL(IMAGE, base).href;
  return [
    START,
    withDescription ? `<meta name="description" content="${escapeAttr(description)}">` : null,
    '<meta property="og:type" content="website">',
    `<meta property="og:site_name" content="${SITE_NAME}">`,
    `<meta property="og:title" content="${escapeAttr(title)}">`,
    `<meta property="og:description" content="${escapeAttr(description)}">`,
    `<meta property="og:url" content="${escapeAttr(url)}">`,
    `<meta property="og:image" content="${escapeAttr(image)}">`,
    '<meta property="og:image:width" content="1200">',
    '<meta property="og:image:height" content="630">',
    `<meta property="og:image:alt" content="${escapeAttr(IMAGE_ALT)}">`,
    '<meta name="twitter:card" content="summary_large_image">',
    END,
  ].filter(Boolean).map((line) => `  ${line}`).join('\n');
}

const BLOCK = new RegExp(`\\n?[ \\t]*${START.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${END.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);

/** The page with its block put in (or replaced), right after <title>. A page's own description stays where it is. */
export function applyMeta(html, page, options = {}) {
  const without = html.replace(BLOCK, '');
  const own = without.match(/<meta name="description" content="([^"]*)">/);
  if (!own && /<meta name="description"/.test(without)) throw new Error(`odd description tag in ${page.path || 'the hub'}`);
  // A page's own description is what search engines show, so a shared link says the same.
  const description = own ? unescapeAttr(own[1]) : page.description;
  const block = metaBlock({ ...page, description }, { ...options, withDescription: !own });
  const at = without.indexOf('</title>');
  if (at < 0) throw new Error(`no <title> in ${page.path || 'the hub'}`);
  const end = at + '</title>'.length;
  return `${without.slice(0, end)}\n${block}${without.slice(end)}`;
}

/** sitemap.xml for every page. */
export function sitemap(pages, base = SITE_URL) {
  const urls = pages.map((p) => `  <url><loc>${escapeXml(urlOf(p.path, base))}</loc></url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
}

function rss({ title, link, description, self, items }) {
  const entries = items.map((it) => [
    '  <item>',
    `    <title>${escapeXml(it.title)}</title>`,
    `    <link>${escapeXml(it.link)}</link>`,
    `    <guid isPermaLink="false">${escapeXml(it.guid)}</guid>`,
    it.date ? `    <pubDate>${new Date(it.date).toUTCString()}</pubDate>` : null,
    `    <description>${escapeXml(it.description)}</description>`,
    '  </item>',
  ].filter(Boolean).join('\n'));
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
  <title>${escapeXml(title)}</title>
  <link>${escapeXml(link)}</link>
  <atom:link href="${escapeXml(self)}" rel="self" type="application/rss+xml"/>
  <description>${escapeXml(description)}</description>
${entries.join('\n')}
</channel>
</rss>
`;
}

const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{25,40}$/;
const KINDS = { token: 'New token', contract: 'New contract', upgrade: 'Contract upgraded' };

/** RSS for New on Koinos, from site/new-on-koinos/new.json (koinos-new-on-chain/1). Newest 50. */
export function newOnKoinosFeed(data, base = SITE_URL) {
  if (data?.standard !== 'koinos-new-on-chain/1' || !Array.isArray(data.items)) throw new Error('not a koinos-new-on-chain/1 file');
  const page = urlOf('new-on-koinos', base);
  const items = data.items
    .filter((it) => ADDRESS.test(String(it.address ?? '')) && Number.isSafeInteger(it.height))
    .sort((a, b) => b.height - a.height)
    .slice(0, 50)
    .map((it) => {
      const what = KINDS[it.kind] ?? 'New on Koinos';
      const name = it.symbol || it.name || it.title || it.address;
      const flags = Array.isArray(it.flags) && it.flags.length ? ` Warning signs: ${it.flags.length}.` : '';
      return {
        title: `${what}: ${String(name).slice(0, 80)}`,
        link: it.kind === 'token'
          ? new URL(`../token-report-card/?token=${encodeURIComponent(it.address)}`, page).href
          : new URL(`../chain-memory/?address=${encodeURIComponent(it.address)}`, page).href,
        guid: `${it.address}@${it.height}`,
        date: Number.isFinite(it.time) ? it.time : null,
        description: shorten(`${String(it.title ?? what).slice(0, 120)} at ${it.address}, block ${it.height.toLocaleString('en-US')}.${flags} Check it before you trust it.`),
      };
    });
  return rss({ title: 'New on Koinos · Koinos Tools', link: page, self: new URL('feed.xml', page).href,
    description: 'New contracts and tokens on Koinos, with warning signs, from Koinos Tools.', items });
}

/** Monday (UTC) of the week a time falls in, as YYYY-MM-DD. */
export function mondayOf(time) {
  const d = new Date(time);
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/**
 * RSS for This week on Koinos, from the page's summary (summarizeWeek of tools/this-week). One entry per calendar week,
 * so a reader sees one new item a week, not one every hour; its numbers are the latest for that week.
 */
export function thisWeekFeed(summary, base = SITE_URL) {
  const page = urlOf('this-week', base);
  const to = Date.parse(summary?.to ?? '');
  const tx = Number.isSafeInteger(summary?.tx) ? summary.tx : null;
  const wallets = Number.isSafeInteger(summary?.wallets) ? summary.wallets : null;
  const items = Number.isFinite(to) ? [{
    title: `This week on Koinos, week of ${mondayOf(to)}`,
    link: page,
    guid: `this-week-${mondayOf(to)}`,
    date: to,
    description: tx === null
      ? 'The last 7 days of the whole Koinos chain in plain words: the busiest contracts, the Koinos Fund and new pairs.'
      : `The last 7 days of the whole Koinos chain in plain words: ${tx.toLocaleString('en-US')} transactions${wallets === null ? '' : ` from ${wallets.toLocaleString('en-US')} wallets`}, plus the busiest contracts, the Koinos Fund and new pairs.`,
  }] : [];
  return rss({ title: 'This week on Koinos · Koinos Tools', link: page, self: new URL('feed.xml', page).href,
    description: 'The weekly Koinos roundup from Koinos Tools.', items });
}
