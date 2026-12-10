// The supporters wall on the tip jar page (roadmap item 152): everyone who tipped Koinos Tools in the last 30 days.
// It reads only this site's own files (tools.json for the donate address, supporters.json made by the Pages build),
// never a node or a wallet. Everything is shown with textContent.

import { checkWall } from '../lib/tools/tip-jar/src/supporters.js';

const $ = (id) => document.getElementById(id);
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const day = (ms) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

async function getJson(path) {
  const res = await fetch(path, { cache: 'no-cache' });
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
  return res.json();
}

function say(text) {
  $('wall-status').textContent = text;
}

async function show() {
  let jar = null;
  try {
    jar = (await getJson('../tools.json')).donate?.koinos ?? null;
  } catch { /* the wall can still show */ }
  if (!jar) {
    $('wall').hidden = true; // no donate address set yet: nothing to thank anyone for
    return;
  }
  const tip = new URL('./', location.href);
  tip.searchParams.set('to', jar);
  tip.searchParams.set('title', 'Support Koinos Tools');
  $('wall-tip').href = `${tip.pathname}${tip.search}`;
  let wall;
  try {
    wall = checkWall(await getJson('supporters.json'), { jar });
  } catch (e) {
    say(e.status === 404 ? 'The wall is made with each site update: check back soon.' : 'The supporters wall did not load. Try again in a minute.');
    return;
  }
  const list = $('wall-list');
  list.replaceChildren();
  const now = Date.now();
  for (const s of wall.supporters.filter((x) => x.until > now)) {
    const li = document.createElement('li');
    const who = document.createElement('strong');
    who.textContent = s.name ? `@${s.name}` : short(s.address);
    who.title = s.address;
    const when = document.createElement('span');
    when.className = 'hint';
    when.textContent = `tipped ${day(s.last)}`;
    li.append('💛 ', who, ' ', when);
    list.append(li);
  }
  const count = list.children.length;
  say(count
    ? `Thank you! ${count} supporter${count === 1 ? '' : 's'} in the last ${wall.days} days${wall.updated ? `, checked ${day(wall.updated)}` : ''}.`
    : `Nobody yet this month. Be the first: tip 1 KOIN or more and your @name shows here for ${wall.days} days.`);
}

show();
