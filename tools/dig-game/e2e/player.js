// A pretend player for tests: its own random wallet, one connection, digs straight down.
import { randomBytes } from 'node:crypto';
import { Signer, utils } from 'koilib';
import { WebSocket } from 'ws';
import { spendText } from '../src/finds.js';
import { joinText } from '../src/server.js';

export class Player {
  constructor(url, { signer = new Signer({ privateKey: randomBytes(32) }), headers = {} } = {}) {
    Object.assign(this, { signer, address: signer.getAddress(), heard: [], waiting: [], found: 0n, rocks: 0, closed: null });
    this.ws = new WebSocket(url.replace('http', 'ws'), { headers });
    this.ws.on('error', () => {});
    this.ws.on('close', (code) => { this.closed = code; });
    this.ws.on('message', (d) => {
      const m = JSON.parse(d);
      if (m.m) { this.at = m.m; return; }
      if (m.hi) this.hello = m;
      if (m.rocks && m.open) { this.rocks += m.rocks.length; for (const [, , u] of m.rocks) this.found += BigInt(u); for (const b of m.big) if (b.id === this.id) this.found += BigInt(b.units); }
      if (m.you) this.id = m.you;
      if (m.money) this.money = m.money;
      this.heard.push(m);
      this.waiting = this.waiting.filter(([want, ok]) => { if (!want(m)) return true; ok(m); return false; });
    });
  }

  next(want, ms = 30_000) {
    return new Promise((ok, no) => {
      const t = setTimeout(() => no(new Error(`waited too long; heard ${JSON.stringify(this.heard.slice(-3)).slice(0, 400)}`)), ms);
      this.waiting.push([want, (m) => { clearTimeout(t); ok(m); }]);
    });
  }

  send(o) { if (o.buy) this.lastSent = o; this.ws.send(JSON.stringify(o)); }

  async join(signer = this.signer) {
    if (!this.hello) await this.next((m) => m.hi);
    const answer = this.next((m) => m.you || m.sorry);
    this.send({ join: this.address, sig: utils.encodeBase64url(await signer.signMessage(joinText(this.hello.hi))) });
    return answer;
  }

  digDown(everyMs = 1000, moves = 'ddd') { this.timer = setInterval(() => this.ws.readyState === 1 && this.send({ d: moves }), everyMs); }

  async ask(o, want, ms) {
    const answer = this.next((m) => m.sorry || want(m), ms);
    this.send(o);
    return answer;
  }

  async move() { return this.ask({ move: 1 }, (m) => m.moved, 60_000); }

  /** Spends like the page does. change lets a test cheat before signing, after lets it cheat after. */
  async buy(good, { signer = this.signer, change = {}, after = {} } = {}) {
    const order = { item: good.item, units: good.units, spend: this.money.spends + 1, until: Date.now() + 600_000, ...change };
    const text = spendText({ chainId: this.hello.chain, contract: this.hello.token }, { from: this.address, ...order });
    const answer = await this.ask({ buy: { ...order, sig: utils.encodeBase64url(await signer.signHash(text)), ...after } }, (m) => m.spent, 60_000);
    await this.next((m) => m.money, 3_000).catch(() => {});
    return answer;
  }

  close() { clearInterval(this.timer); this.ws.terminate(); }
}
