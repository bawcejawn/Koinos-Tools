# Found in search, nice when shared

## Item 156: Found in search, nice when shared

**Real-world use.** Carl (2026-12-09) wants reach beyond people who already know Koinos. People find tools by
searching and share links in Telegram, Discord and X; a link that shows a title, a short line and a picture gets
opened. Feed readers let people follow New on Koinos and This week without visiting.

**What exists (checked 2026-12-09).** Open Graph tags, the sitemap protocol (sitemaps.org) and RSS 2.0 are open
standards every chat app, search engine and feed reader reads. No Koinos project publishes feeds of new contracts or a
weekly roundup. Static site generators make these, but this site has no generator, so a small script does.

**How it is built.** One script writes the tags into every page's HTML (between marked comments, so it can run again
and a test can check it), plus `sitemap.xml`. One shared picture for every page keeps it to one committed file.
Feeds are made by the Pages build from the lists it already makes, with no network; This week has one entry per
calendar week, so readers get one item a week, not one every 30 minutes. A `robots.txt` only works at the root of a
domain, so it waits for the site's own domain (item 150); until then the sitemap can be submitted by hand.
