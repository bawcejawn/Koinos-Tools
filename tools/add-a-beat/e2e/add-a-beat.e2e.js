// Add a Beat in a real browser: a layer tapped in, the song passed on by link, a full song, sound off, and the loudness
// of every sound. Not part of "npm test". Run it with:  npm run test:add-a-beat  (needs Playwright's Chromium).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { watchPage } from '../../kit/testing/pretend-node.js';
import { INSTRUMENTS, MOODS, addTap, emptyLayer, newSong, readSong, songName, withLayer, writeSong } from '../src/song.js';
import { dareHash, readDare } from '../../../site/assets/dare.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const PHONE = { viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true };
const simple = (inst) => [0, 6, 12, 20].reduce((l, s, i) => addTap(l, s, i), emptyLayer(inst));
const songOf = (n) => INSTRUMENTS.slice(0, n).reduce((s, _, i) => withLayer(s, simple(i)), newSong(0, 42)); // 42: a song that asks for the instruments in their usual order

/** Every link that is not this game's own small "Get the app", which opens beside the song (Carl, 2026-12-31: nothing leads to another game). */
const onlyOwnApp = (links) => links.filter((a) => a.target !== '_blank' || !a.href.endsWith('/add-a-beat/play/get/')).map((a) => a.href);

test('add a beat', { timeout: 5 * 60_000 }, async (t) => {
  const { chromium } = await import('playwright');
  buildSite();
  const server = createSiteServer(SITE);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); server.close(); });
  const site = `http://127.0.0.1:${server.address().port}`;
  const base = `${site}/add-a-beat/play/`;

  /** A page whose sound card can be listened to: loud() is the loudest moment of the next second. */
  async function open(hash = '', options = PHONE) {
    const context = await browser.newContext(options);
    const page = await context.newPage();
    const seen = watchPage(page);
    page.on('request', (r) => assert.ok(r.url().startsWith(site), `asked for ${r.url()}`));
    await page.addInitScript(() => {
      const real = AudioNode.prototype.connect;
      AudioNode.prototype.connect = function connect(to, ...rest) {
        if (this.context instanceof AudioContext) window.clock = this.context;
        if (to === this.context.destination && this instanceof GainNode) {
          const ear = this.context.createAnalyser();
          ear.fftSize = 2048;
          real.call(this, ear);
          window.loud = async () => {
            let top = 0;
            const wave = new Float32Array(2048);
            for (let i = 0; i < 25; i += 1) { ear.getFloatTimeDomainData(wave); top = Math.max(top, ...wave.map(Math.abs)); await new Promise((r) => { setTimeout(r, 40); }); }
            return top;
          };
        }
        return real.call(this, to, ...rest);
      };
    });
    await page.goto(base + (hash && `#${hash}`));
    return { page, seen, close: async () => { assert.deepEqual(seen.errors, []); assert.deepEqual(seen.dialogs, []); await context.close(); } };
  }
  const pad = (page, i) => page.locator('#pads button').nth(i);
  /** The song in the link that Send hands over. */
  async function sent(page) {
    await page.evaluate(() => { navigator.share = async (x) => { window.shared = x; }; });
    await page.tap('#dare-send');
    await page.waitForFunction(() => window.shared);
    const { text } = await page.evaluate(() => window.shared);
    const [, link] = text.match(/ (http:\S+)$/);
    assert.ok(link.startsWith(`${base}#`));
    return { text, hash: link.split('#')[1], song: readSong(readDare(link.split('#')[1])?.[0]) };
  }

  await Promise.all([
    t.test('new song: tap, the taps come round, the song lands by itself, a friend adds the next part', async () => {
      const { page, close } = await open();
      await page.tap('#go');
      assert.match(await page.textContent('#turn'), /Your turn: Drums/);
      assert.ok(await page.locator('#done').isDisabled(), 'nothing to finish yet');
      assert.ok(await page.evaluate(() => window.loud()) > 0.02, 'music plays before the first tap');
      for (const i of [0, 2, 1, 2]) { await pad(page, i).tap(); await page.waitForTimeout(330); }
      assert.match(await page.textContent('#turn'), /in the song/);
      await page.waitForSelector('.dare-card', { timeout: 40_000 }); // no Done: the turn ends on its own
      assert.match(await page.textContent('.dare-card'), /Your Drums are in\. 5 more to go\./);
      assert.deepEqual(await page.$$eval('a', onlyOwnApp), [], 'no link leads away from the song');
      const first = await sent(page);
      assert.match(first.text, /has 1 of 6 parts\. I did the Drums\. You’re next: http/);
      assert.equal(first.song.layers.length, 1);
      assert.deepEqual([...new Set(first.song.layers[0].taps.map((x) => x.pad))].sort(), [0, 1, 2]);
      await page.reload();
      assert.match(await page.textContent('#lead'), /Drums are in/, 'a reload keeps the song');
      await close();

      const friend = await open(first.hash);
      assert.match(await friend.page.textContent('#lead'), /Drums are in\. Hear it, then add the Bass\./);
      assert.equal(await friend.page.textContent('#dare-score'), songName(first.song));
      await friend.page.tap('#go');
      await pad(friend.page, 0).tap();
      await friend.page.tap('#done');
      await friend.page.waitForSelector('.dare-card', { timeout: 15_000 });
      const second = await sent(friend.page);
      assert.deepEqual(second.song.layers.map((l) => l.inst), [0, 1]);
      assert.deepEqual(second.song.layers[0], first.song.layers[0], 'the friend\'s part is untouched');
      await friend.close();
    }),

    t.test('other sound, clear, redo, one more part, new song', async () => {
      const { page, close } = await open();
      await page.tap('#go');
      await page.tap('#swap');
      assert.match(await page.textContent('#turn'), /Bass/);
      await pad(page, 1).tap();
      await page.tap('#clear');
      assert.ok(await page.locator('#done').isDisabled(), 'cleared');
      await pad(page, 3).tap();
      await page.tap('#done');
      await page.waitForSelector('.dare-card', { timeout: 15_000 });
      const song = async () => readSong(readDare(await page.evaluate(() => location.hash))[0]);
      assert.deepEqual((await song()).layers.map((l) => [l.inst, l.taps.map((x) => x.pad)]), [[1, [3]]]);
      await page.getByRole('button', { name: 'Change mine' }).tap();
      await page.tap('#undo'); // my one tap is still there, and goes
      await pad(page, 0).tap();
      await page.tap('#done');
      await page.waitForSelector('.dare-card', { timeout: 15_000 });
      assert.deepEqual((await song()).layers.map((l) => l.taps.map((x) => x.pad)), [[0]]);
      await page.getByRole('button', { name: 'Add Drums' }).tap();
      assert.match(await page.textContent('#turn'), /Drums/);
      await pad(page, 0).tap();
      await page.tap('#done');
      await page.waitForSelector('.dare-card', { timeout: 15_000 });
      const { name } = await song();
      assert.equal((await song()).layers.length, 2);
      await page.getByRole('button', { name: 'New song' }).tap();
      assert.equal(await page.evaluate(() => location.hash), '');
      assert.ok(await page.evaluate(() => window.loud()) > 0.02, 'the next song already plays');
      const which = () => page.textContent('#which');
      const seenSongs = new Set([await which()]);
      for (let i = 1; i < MOODS.length; i += 1) { await page.tap('#after'); seenSongs.add(await which()); }
      assert.equal(seenSongs.size, MOODS.length, 'every song can be picked');
      await page.tap('#prev');
      const picked = await which();
      await page.tap('#go');
      assert.equal(await which(), picked);
      assert.match(await page.textContent('#turn'), /Drums/);
      assert.ok(Number.isInteger(name));
      await close();
    }),

    t.test('the sixth part finishes the song; a finished song can still be passed on', async () => {
      const { page, close } = await open(dareHash(writeSong(songOf(5))));
      await page.tap('#go');
      assert.match(await page.textContent('#turn'), /Voices/);
      await pad(page, 0).tap();
      await page.tap('#done');
      await page.waitForFunction(() => document.querySelector('#cheer').textContent === 'Drums!', null, { timeout: 15_000 });
      assert.equal(await page.locator('.dare-card').count(), 0, 'first the whole song, part by part');
      await page.waitForFunction(() => document.querySelector('#cheer').textContent === 'Voices!', null, { timeout: 15_000 });
      await page.waitForSelector('.dare-card', { timeout: 15_000 });
      assert.match(await page.textContent('.dare-card'), /finished/);
      assert.deepEqual(await page.$$eval('a', onlyOwnApp), [], 'nor from a finished one');
      const done = await sent(page);
      assert.match(done.text, /is finished/);
      await close();
      const next = await open(done.hash);
      assert.match(await next.page.textContent('#lead'), /full.*your own Drums/);
      await next.page.tap('#go');
      await pad(next.page, 3).tap();
      await next.page.tap('#done');
      await next.page.waitForFunction(() => document.querySelector('#cheer').textContent === 'Keys!', null, { timeout: 15_000 });
      await next.page.touchscreen.tap(200, 200); // a tap skips the rest
      await next.page.waitForSelector('.dare-card', { timeout: 15_000 });
      const after = await sent(next.page);
      assert.equal(after.song.layers.length, 6);
      assert.deepEqual(after.song.layers.at(-1).taps.map((x) => x.pad), [3]);
      await next.close();
    }),

    t.test('sound off: silent, but the game goes on; sound on again; off is remembered', async () => {
      const { page, close } = await open(dareHash(writeSong(songOf(3))));
      await page.tap('#go');
      assert.ok(await page.evaluate(() => window.loud()) > 0.05);
      await page.tap('#dare-mute');
      await page.waitForTimeout(300);
      assert.ok(await page.evaluate(() => window.loud()) < 0.001, 'silent');
      await pad(page, 1).tap();
      await page.tap('#done');
      await page.waitForSelector('.dare-card', { timeout: 15_000 });
      await page.reload();
      await page.tap('#go');
      assert.ok(await page.evaluate(() => window.loud()) < 0.001, 'still off after a reload');
      await page.tap('#dare-mute');
      await page.waitForTimeout(300);
      assert.ok(await page.evaluate(() => window.loud()) > 0.05);
      await close();
    }),

    t.test('a phone that freezes past the end of the turn still finishes; buttons pressed right then do no harm', async () => {
      const { page, close } = await open(dareHash(writeSong(songOf(1))));
      await page.tap('#go');
      await pad(page, 0).tap();
      await page.tap('#done');
      await page.evaluate(() => { const end = Date.now() + 5500; while (Date.now() < end); });
      await page.evaluate(() => new Promise((done) => {
        const timer = setInterval(() => {
          if (document.querySelector('.dare-card')) { clearInterval(timer); done(); return; }
          if (window.pressed) return;
          window.pressed = true;
          setTimeout(() => document.querySelector('#done').click(), 0);
        }, 5);
      }));
      assert.match(await page.textContent('.dare-card'), /Your Bass is in/);
      await page.evaluate(() => { document.querySelector('#clear').click(); document.querySelector('#swap').click(); });
      assert.ok(await page.locator('.dare-card').isVisible());
      await close();
    }),

    t.test('undo takes back the last noise, one at a time; the last one starts the turn over', async () => {
      const { page, close } = await open('', { viewport: { width: 800, height: 700 } });
      await page.click('#go');
      assert.ok(await page.locator('#undo').isDisabled());
      await page.waitForTimeout(600);
      for (const k of ['1', '2', '4']) { await page.keyboard.press(k); await page.waitForTimeout(400); }
      await page.click('#undo');
      await page.keyboard.press('Backspace');
      await page.click('#done');
      await page.waitForSelector('.dare-card', { timeout: 15_000 });
      const part = async () => readSong(readDare(await page.evaluate(() => location.hash))[0]).layers[0].taps.map((x) => x.pad);
      assert.deepEqual(await part(), [0]);
      await page.getByRole('button', { name: 'Change mine' }).click();
      await page.click('#undo');
      assert.ok(await page.locator('#undo').isDisabled());
      assert.ok(await page.locator('#done').isDisabled(), 'nothing left to finish');
      await page.keyboard.press('3');
      await page.click('#done');
      await page.waitForSelector('.dare-card', { timeout: 15_000 });
      assert.deepEqual(await part(), [2]);
      await close();
    }),

    t.test('a phone whose sound comes 110 ms late: the game learns it, and taps to the music land on the beat', async () => {
      const { page, close } = await open();
      const id = await page.evaluate(() => document.body.dataset.mood);
      const step = 60 / MOODS.find((m) => m.id === id).bpm / 4;
      await page.evaluate(async (beat) => {
        document.querySelector('#go').click();
        const from = window.clock.currentTime + 0.12;
        const now = () => window.clock.currentTime - Math.min(0.35, window.clock.outputLatency || window.clock.baseLatency || 0);
        for (let i = 1; i < 18; i += 1) {
          while (now() < from + i * beat + 0.11) await new Promise((r) => { setTimeout(r, 4); });
          if (i === 9) document.querySelector('#clear').click(); // by now it is learned
          dispatchEvent(new KeyboardEvent('keydown', { key: '1' })); dispatchEvent(new KeyboardEvent('keyup', { key: '1' }));
        }
      }, step * 4);
      await page.tap('#done');
      await page.waitForSelector('.dare-card', { timeout: 15_000 });
      const { taps } = readSong(readDare(await page.evaluate(() => location.hash))[0]).layers[0];
      assert.ok(taps.length >= 8 && taps.every((x) => x.step % 4 === 0), JSON.stringify(taps));
      const delay = Number(await page.evaluate(() => localStorage.getItem('koinos-tools.add-a-beat.delay')));
      assert.ok(delay > 0.07 && delay < 0.15, String(delay));
      await close();
    }),

    t.test('Just listen: a shared song goes round and round, parts switch off and on, effects and the drop, then my part', async () => {
      const signed = songOf(3);
      signed.layers[0].by = 'carl'; signed.layers[2].by = 'mia';
      const { page, close } = await open(dareHash(writeSong(signed)));
      assert.match(await page.textContent('#lead'), /^Carl and Mia made this\./);
      await page.tap('#listen');
      assert.equal(await page.locator('#parts button').count(), 3);
      assert.match(await page.textContent('#parts'), /DrumsCarl.*KeysMia/);
      await page.waitForTimeout(12_000); // longer than one round of the song
      const full = await page.evaluate(() => window.loud());
      assert.ok(full > 0.05, 'still playing after the end of the song');
      for (const b of await page.locator('#parts button').all()) await b.tap();
      assert.equal(await page.locator('#parts [aria-pressed="false"]').count(), 3);
      await page.waitForTimeout(700);
      assert.ok(await page.evaluate(() => window.loud()) < full * 0.8, 'the parts are off');
      await page.locator('#stutter').dispatchEvent('pointerdown'); await page.waitForTimeout(400);
      assert.ok(await page.evaluate(() => document.querySelector('#stutter').classList.contains('on')));
      await page.locator('#stutter').dispatchEvent('pointerup');
      await page.locator('#under').dispatchEvent('pointerdown'); await page.waitForTimeout(200); await page.locator('#under').dispatchEvent('pointerup');
      assert.equal(await page.locator('#fx .on').count(), 0);
      await page.tap('#drop');
      await page.waitForFunction(() => document.querySelectorAll('#parts [aria-pressed="true"]').length === 3, null, { timeout: 10_000 });
      await page.setViewportSize({ width: 320, height: 568 });
      for (const id of ['#parts button', '#drop', '#jamtools button']) {
        const b = await page.locator(id).last().boundingBox();
        assert.ok(b.x >= 0 && b.x + b.width <= 320 && b.y + b.height <= 568 && b.height >= 40, `${id} ${JSON.stringify(b)}`);
      }
      await page.getByRole('button', { name: /^Add Bells/ }).tap();
      assert.match(await page.textContent('#turn'), /Bells/);
      await pad(page, 1).tap();
      await page.tap('#done');
      await page.waitForSelector('.dare-card', { timeout: 15_000 });
      // A short phone: its keyboard leaves a page wider than tall, and the card must stay where it is until the phone is really turned.
      const beside = () => page.evaluate(() => new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(() => r(document.body.classList.contains('beside')))); }));
      const turned = async (width, height) => { await page.setViewportSize({ width, height }); return beside(); };
      assert.equal(await turned(360, 560), false);
      await page.tap('#by');
      assert.equal(await turned(360, 300), false, 'typing keeps the page upright');
      assert.equal((await page.locator('.dare-over').boundingBox()).width, 360);
      await page.evaluate(() => document.activeElement.blur());
      assert.equal(await beside(), false, 'still upright while the keyboard goes away');
      assert.equal(await turned(360, 340), false);
      assert.equal(await turned(360, 560), false);
      await page.tap('#by');
      assert.equal(await turned(640, 280), true, 'a phone turned on its side');
      assert.equal(await turned(360, 560), false);
      await page.fill('#by', 'Zoë 7');
      const mineNow = await sent(page);
      assert.deepEqual(mineNow.song.layers.map((l) => l.by), ['carl', undefined, 'mia', 'zoe']);
      await page.getByRole('button', { name: 'Mix it' }).tap();
      await page.getByRole('button', { name: 'Back' }).tap();
      assert.equal(await page.inputValue('#by'), 'Zoe', 'the card is back, signed');
      await close();
    }),

    t.test('eight taps on the beat bring fever; it is over when the turn is', async () => {
      const { page, close } = await open();
      await page.waitForFunction(() => document.querySelector('#go').onclick);
      const id = await page.evaluate(() => document.body.dataset.mood);
      const beat = 60 / MOODS.find((m) => m.id === id).bpm;
      await page.evaluate(async (gap) => {
        document.querySelector('#go').click();
        const from = window.clock.currentTime + 0.12;
        const now = () => window.clock.currentTime - Math.min(0.35, window.clock.outputLatency || window.clock.baseLatency || 0);
        for (let i = 2; i < 13; i += 1) {
          while (now() < from + i * gap) await new Promise((r) => { setTimeout(r, 4); });
          dispatchEvent(new KeyboardEvent('keydown', { key: '1' })); dispatchEvent(new KeyboardEvent('keyup', { key: '1' }));
        }
      }, beat);
      assert.ok(await page.evaluate(() => document.querySelector('#pads').classList.contains('fever')));
      await page.tap('#done');
      await page.waitForSelector('.dare-card', { timeout: 15_000 });
      assert.ok(!await page.evaluate(() => document.querySelector('#pads').classList.contains('fever')));
      await close();
    }),

    t.test('holding a pad rolls; letting go, or a press by keyboard or screen reader, does not', async () => {
      const { page, close } = await open('', { viewport: { width: 800, height: 700 } });
      await page.click('#go');
      await page.keyboard.down('2'); await page.waitForTimeout(1500); await page.keyboard.up('2');
      await page.waitForTimeout(300);
      await pad(page, 3).focus(); await page.keyboard.press('Enter');
      await page.waitForTimeout(1200);
      const box = await pad(page, 2).boundingBox();
      await page.mouse.move(box.x + 20, box.y + 20); await page.mouse.down(); await page.waitForTimeout(1500); await page.mouse.up();
      await page.click('#done');
      await page.waitForSelector('.dare-card', { timeout: 15_000 });
      const [layer] = readSong(readDare(await page.evaluate(() => location.hash))[0]).layers;
      const count = (p) => layer.taps.filter((x) => x.pad === p).length;
      assert.ok(count(1) >= 4 && count(1) <= 8, `key: ${count(1)}`);
      assert.ok(count(2) >= 4 && count(2) <= 8, `mouse: ${count(2)}`);
      assert.equal(count(3), 1);
      await close();
    }),

    t.test('the song as a video: made here, with sound even when the game is silent; dropped by New song', async () => {
      const { page, close } = await open(dareHash(writeSong(songOf(3))), { viewport: { width: 800, height: 700 }, acceptDownloads: true });
      /** A stand-in for the phone's "keep the screen on": window.awake counts how many are held. */
      const screen = (how) => page.evaluate((h) => {
        window.awake = 0; window.asked = 0;
        const request = async (type) => {
          window.asked += 1;
          if (type !== 'screen' || h === 'refused') throw new DOMException('no', 'NotAllowedError');
          if (h === 'late') await new Promise((r) => { setTimeout(r, 800); });
          window.awake += 1;
          return { release: async () => { window.awake -= 1; } };
        };
        Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: h === 'missing' ? undefined : { request } });
      }, how);
      const awake = () => page.evaluate(() => window.awake);
      await screen('on');
      await page.click('#go');
      await pad(page, 0).click();
      await page.click('#done');
      await page.waitForSelector('.dare-card', { timeout: 15_000 });
      await page.click('#dare-mute');
      assert.equal(await page.evaluate(() => window.asked), 0, 'the screen is kept on only for a film');
      const file = page.waitForEvent('download', { timeout: 40_000 });
      await page.getByRole('button', { name: 'Save video' }).click();
      const left = Number((await page.waitForFunction(() => document.querySelector('#dare-status').textContent.match(/song: (\d+)/)?.[1]).then((x) => x.jsonValue())));
      assert.ok(left >= 29 && left < 46, `a whole video lasts ${left} seconds`);
      assert.equal(await awake(), 1, 'the screen stays on while filming');
      await page.getByRole('button', { name: 'Stop here' }).click(); // the test needs only one round
      await page.waitForFunction(() => /Filming your song: \d/.test(document.querySelector('#dare-status').textContent));
      const saved = await file;
      assert.equal(await awake(), 0, 'the screen may sleep again');
      assert.match(saved.suggestedFilename(), /^[a-z]+-[a-z]+\.(mp4|webm)$/);
      const bytes = await readFile(await saved.path());
      if (process.env.KEEP) await writeFile(process.env.KEEP, bytes);
      const blank = await page.context().newPage(); // the game's own page may not open videos
      const film = await blank.evaluate(async (list) => {
        const data = new Uint8Array(list);
        const v = document.createElement('video');
        v.src = URL.createObjectURL(new Blob([data])); v.muted = true;
        await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = () => no(new Error('unreadable video')); });
        const sound = await new OfflineAudioContext(1, 48000, 48000).decodeAudioData(data.buffer.slice(0));
        const wave = sound.getChannelData(0);
        let top = 0;
        for (const x of wave) top = Math.max(top, Math.abs(x));
        return { width: v.videoWidth, height: v.videoHeight, seconds: sound.duration, top };
      }, [...bytes]);
      assert.deepEqual([film.width, film.height], [720, 1280]);
      assert.ok(film.seconds > 7 && film.seconds < 16, `${film.seconds} seconds`);
      assert.ok(film.top > 0.1, 'the video has sound');
      await blank.close();
      await page.getByRole('button', { name: 'Save again' }).click();
      let more = 0;
      await page.waitForTimeout(500); // Save again's own download
      page.on('download', () => { more += 1; });
      for (const how of ['refused', 'missing', 'late']) {
        await page.reload();
        await screen(how);
        await page.click('#go');
        await pad(page, 0).click();
        await page.click('#done');
        await page.waitForSelector('.dare-card', { timeout: 15_000 });
        await page.getByRole('button', { name: 'Save video' }).click();
        await page.waitForFunction(() => /Filming your song: \d/.test(document.querySelector('#dare-status').textContent));
        await page.getByRole('button', { name: 'New song' }).click();
        await page.waitForTimeout(1500);
        assert.equal(more, 0);
        assert.equal(await awake(), 0, `${how}: nothing keeps the screen on after the film`);
        assert.equal(await page.evaluate(() => window.asked), how === 'missing' ? 0 : 1, how);
      }
      await close();
    }),

    t.test('a broken link starts a new song; keys 1 to 4 play; small and wide screens fit', async () => {
      const cut = dareHash(writeSong(songOf(2))).slice(0, -4);
      const { page, close } = await open(cut, { viewport: { width: 1280, height: 720 }, reducedMotion: 'reduce' });
      assert.equal(await page.textContent('#title'), 'Add a Beat');
      await page.keyboard.press('Tab');
      await page.click('#go');
      await page.keyboard.press('2');
      await page.waitForFunction(() => /in the song/.test(document.querySelector('#turn').textContent));
      for (const [width, height] of [[320, 568], [844, 390], [1280, 720]]) {
        await page.setViewportSize({ width, height });
        await page.waitForFunction((side) => document.body.classList.contains('beside') === side, width >= height); // set in the next picture
        for (const id of ['#pads button', '#done', '#dare-mute']) {
          const b = await page.locator(id).first().boundingBox();
          assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.width <= width && b.y + b.height <= height && b.height >= 40, `${id} at ${width}x${height}: ${JSON.stringify(b)}`);
        }
      }
      await page.setViewportSize({ width: 320, height: 568 });
      await page.click('#done');
      await page.waitForSelector('.dare-card', { timeout: 15_000 });
      const b = await page.locator('.dare-card').boundingBox();
      assert.ok(b.x >= 0 && b.y >= 0 && b.y + b.height <= 568, JSON.stringify(b));
      await close();
    }),

    t.test('every sound can be heard, none is far louder than the rest, and a full mashed song never clips', async () => {
      const { page, close } = await open();
      const heard = await page.evaluate(async () => {
        const S = await import('/lib/tools/add-a-beat/src/song.js');
        const { makeBand } = await import('/lib/tools/add-a-beat/src/synth.js');
        async function render(mood, seconds, fill) {
          const ac = new OfflineAudioContext(2, Math.round(44100 * seconds), 44100);
          const band = makeBand(ac);
          band.setMood(mood);
          fill(band);
          const out = await ac.startRendering();
          let peak = 0; let best = 0; let broken = 0;
          const d = out.getChannelData(0); const e = out.getChannelData(1);
          for (let i = 0, sum = 0; i < d.length; i += 1) {
            if (!Number.isFinite(d[i] + e[i])) broken += 1;
            peak = Math.max(peak, Math.abs(d[i]), Math.abs(e[i]));
            sum += (d[i] ** 2 + e[i] ** 2) / 2;
            if (i % 4410 === 4409) { best = Math.max(best, sum / 4410); sum = 0; }
          }
          return { peak, loud: 10 * Math.log10(best), broken };
        }
        const one = async (mood) => {
          const list = [];
          for (const [i, inst] of S.INSTRUMENTS.entries()) for (const [p, name] of inst.pads.entries()) list.push({ name: `${mood.id} ${inst.id} ${name}`, ...await render(mood, 0.5, (b) => b.play(mood, i, p, 0, 0.02)) });
          list.push({ name: `alone ${mood.id}`, ...await render(mood, 5, (b) => { for (let s = 0; s < 32; s += 1) b.behind(mood, s, 0.02 + S.stepStart(mood, s)); }) });
          list.push({ name: `full ${mood.id}`, ...await render(mood, 5, (b) => {
            for (let s = 0; s < 32; s += 1) { b.party(mood, s, 0.02 + S.stepStart(mood, s)); b.behind(mood, s, 0.02 + S.stepStart(mood, s)); }
            for (let s = 0; s < 32; s += 1) for (let i = 0; i < 6; i += 1) for (let p = 0; p < 4; p += 1) if ((s * 7 + p * 3 + i) % 5 < 2) b.play(mood, i, p, s, 0.02 + S.stepStart(mood, s));
          }) });
          return list;
        };
        return (await Promise.all(S.MOODS.map(one))).flat();
      });
      if (process.env.SHOW) for (const s of heard) t.diagnostic(`${s.name} ${s.peak.toFixed(2)} ${s.loud.toFixed(1)}`);
      for (const s of heard) {
        assert.equal(s.broken, 0, s.name);
        assert.ok(s.peak < 0.95, `${s.name} clips: ${s.peak}`);
        assert.ok(s.loud > -40 && s.loud < -8, `${s.name}: ${s.loud.toFixed(1)} dB`);
      }
      await close();
    }),
  ]);
});
