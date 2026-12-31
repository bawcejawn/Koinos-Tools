// Add a Beat in a real browser: a layer tapped in, the song passed on by link, a full song, sound off, and the loudness
// of every sound. Not part of "npm test". Run it with:  npm run test:add-a-beat  (needs Playwright's Chromium).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { watchPage } from '../../kit/testing/pretend-node.js';
import { INSTRUMENTS, addTap, emptyLayer, newSong, readSong, songName, withLayer, writeSong } from '../src/song.js';
import { dareHash, readDare } from '../../../site/assets/dare.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const PHONE = { viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true };
const simple = (inst) => [0, 6, 12, 20].reduce((l, s, i) => addTap(l, s, i), emptyLayer(inst));
const songOf = (n) => INSTRUMENTS.slice(0, n).reduce((s, _, i) => withLayer(s, simple(i)), newSong(0, 40));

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
      const first = await sent(page);
      assert.match(first.text, /I put the Drums on/);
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
      await page.getByRole('button', { name: 'Redo mine' }).tap();
      assert.match(await page.textContent('#turn'), /Bass/);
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
      assert.match(await page.textContent('#turn'), /Drums/);
      assert.ok(Number.isInteger(name));
      await close();
    }),

    t.test('the sixth part finishes the song; a finished song can still be passed on', async () => {
      const { page, close } = await open(dareHash(writeSong(songOf(5))));
      await page.tap('#go');
      assert.match(await page.textContent('#turn'), /Voices/);
      assert.ok(await page.locator('#swap').isHidden(), 'only one part is missing');
      await pad(page, 0).tap();
      await page.tap('#done');
      await page.waitForSelector('.dare-card', { timeout: 15_000 });
      assert.match(await page.textContent('.dare-card'), /finished/);
      const done = await sent(page);
      assert.match(done.text, /is finished/);
      await close();
      const next = await open(done.hash);
      assert.match(await next.page.textContent('#lead'), /full.*your own Drums/);
      await next.page.tap('#go');
      await pad(next.page, 3).tap();
      await next.page.tap('#done');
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
          const ac = new OfflineAudioContext(2, 44100 * seconds, 44100);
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
        const list = [];
        for (const [i, inst] of S.INSTRUMENTS.entries()) for (const [p, name] of inst.pads.entries()) list.push({ name: `${inst.id} ${name}`, ...await render(S.MOODS[0], 1, (b) => b.play(S.MOODS[0], i, p, 0, 0.02)) });
        for (const mood of S.MOODS) {
          list.push({ name: `full ${mood.id}`, ...await render(mood, 5, (b) => {
            for (let s = 0; s < 32; s += 1) for (let i = 0; i < 6; i += 1) for (let p = 0; p < 4; p += 1) if ((s * 7 + p * 3 + i) % 5 < 2) b.play(mood, i, p, s, 0.02 + S.stepStart(mood, s));
          }) });
        }
        return list;
      });
      for (const s of heard) {
        assert.equal(s.broken, 0, s.name);
        assert.ok(s.peak < 0.95, `${s.name} clips: ${s.peak}`);
        assert.ok(s.loud > -40 && s.loud < -8, `${s.name}: ${s.loud.toFixed(1)} dB`);
      }
      await close();
    }),
  ]);
});
