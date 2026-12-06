// "Your turn" steps: the reader does each one right here in the book, in practice mode (ledger.js).
// Every step that would be a transaction first shows what it will do in plain words, with Continue
// and Cancel (the same idea as the "Preview before signing" add-on), and says who pays the Mana.
import * as Ledger from './ledger.js';
import { backupText, createGuest } from './guest-wallet.js';

const { fmt, units, parseAmount, AIRDROPS, FRIENDS } = Ledger;

function make(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
}
function btn(label, onClick, className = 'act-btn') {
  const b = make('button', className, label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}
function field(labelText, input) {
  const l = make('label', 'act-field');
  l.append(make('span', null, labelText), input);
  return l;
}
function input(value, attrs = {}) {
  const i = document.createElement('input');
  i.type = 'text';
  i.value = value;
  i.autocomplete = 'off';
  i.spellcheck = false;
  for (const [k, v] of Object.entries(attrs)) i.setAttribute(k, v);
  return i;
}
const err = (e) => (e instanceof Ledger.LedgerError ? e.message : `Something went wrong: ${e?.message ?? e}`);

// The book sets this before it draws a step: rerender() and flash() after a step succeeds.
let current = null;
export function setContext(ctx) {
  current = ctx;
}

// "Check before you sign": plain words, who pays the Mana, Continue / Cancel.
export function preview(root, lines, onGo) {
  root.querySelector('.preview')?.remove();
  const box = make('div', 'preview');
  box.append(make('p', 'preview-title', '📝 Check before you sign'));
  const ul = make('ul');
  for (const line of lines) ul.append(make('li', null, line));
  box.append(ul, make('p', 'preview-mana', '⚡ Mana: paid by the book sponsor. Free for you.'));
  const row = make('div', 'act-row');
  const said = make('p', 'act-say');
  said.setAttribute('aria-live', 'polite');
  row.append(btn('✓ Continue', () => {
    try {
      const message = onGo();
      if (current) {
        current.flash(message ?? 'Done!');
        current.rerender();
      } else box.replaceWith(make('p', 'act-say good', message ?? 'Done!'));
    } catch (e) {
      said.className = 'act-say oops';
      said.textContent = err(e);
    }
  }, 'act-btn go'), btn('✕ Cancel', () => box.replaceWith(make('p', 'act-say', 'Cancelled. Nothing happened.')), 'act-btn secondary'));
  box.append(row, said);
  root.append(box);
  box.querySelector('button')?.focus();
  return box;
}

function table(rows, head) {
  const t = make('table', 'act-table');
  if (head) {
    const tr = make('tr');
    for (const h of head) tr.append(make('th', null, h));
    t.append(tr);
  }
  for (const r of rows) {
    const tr = make('tr');
    for (const c of r) tr.append(make('td', null, c));
    t.append(tr);
  }
  return t;
}

function needWallet(root, ctx) {
  if (ctx.wallet()) return false;
  root.append(make('p', 'act-say oops', 'You need a wallet first.'), btn('Go make my wallet', () => ctx.goTo('make-wallet'), 'act-btn secondary'));
  return true;
}
function needToken(root, ctx) {
  if (ctx.L().own) return false;
  root.append(make('p', 'act-say oops', 'Make your own coin first.'), btn('Go make my coin', () => ctx.goTo('launch'), 'act-btn secondary'));
  return true;
}

function claimAction(id) {
  return {
    title: `Claim: ${AIRDROPS[id].title}`,
    done: (ctx) => Boolean(ctx.L()?.claims[id]),
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const a = AIRDROPS[id];
      const L = ctx.L();
      if (L.claims[id]) return root.append(make('p', 'act-say good', `✓ You claimed ${a.amount} ${a.token}.`));
      root.append(make('p', 'act-big', `🎁 ${a.amount} ${a.token} waiting for you`));
      if (a.onlyHolders) root.append(make('p', 'act-hint', `Only for wallets holding ${a.onlyHolders}. You hold ${fmt(Ledger.balanceOf(L, L.me, a.onlyHolders))}.`));
      root.append(btn('Claim it', () => preview(root, [
        `Claim ${a.amount} ${a.token} from the book's airdrop (${a.title}).`,
        'Each wallet can claim this once.',
        `Goes to your wallet ${ctx.short(L.me)}.`,
      ], () => {
        Ledger.claim(L, id);
        ctx.commit(true);
        return `🎉 ${a.amount} ${a.token} is in your wallet!`;
      })));
    },
  };
}

export const ACTIONS = {
  'make-wallet': {
    title: 'Make your guest wallet',
    done: (ctx) => Boolean(ctx.wallet()),
    render(root, ctx) {
      const w = ctx.wallet();
      if (w) {
        root.append(make('p', 'act-say good', '✓ Your wallet is ready. This is your address. It is safe to share:'), make('code', 'act-addr', w.address));
        return;
      }
      root.append(make('p', 'act-hint', 'Your browser makes a brand-new secret key. It never leaves this browser.'));
      root.append(btn('👛 Make my wallet', () => {
        try {
          ctx.setWallet(createGuest(ctx.Signer));
          ctx.celebrate();
          ctx.rerender();
        } catch (e) {
          root.append(make('p', 'act-say oops', err(e)));
        }
      }));
    },
  },

  backup: {
    title: 'Back up your key',
    skippable: true,
    done: (ctx) => Boolean(ctx.wallet()?.backedUp || ctx.wallet()?.kondor),
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const w = ctx.wallet();
      root.append(make('p', 'act-hint', 'Download a backup file and keep it private. Anyone who has the key can take your coins.'));
      const row = make('div', 'act-row');
      const download = btn('⬇️ Download backup', () => {
        const blob = new Blob([backupText(w)], { type: 'text/plain' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `koinos-guest-wallet-${w.address.slice(0, 6)}.txt`;
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
        ctx.setWallet({ ...w, backedUp: true });
        ctx.rerender();
      });
      const show = btn('👁️ Show my key', () => {
        root.querySelector('.key-box')?.remove();
        const box = make('div', 'key-box');
        box.append(make('p', 'act-say oops', 'Secret! Do not show this to anyone, and never paste it into a website.'), make('code', 'act-addr', w.wif));
        box.append(btn('I wrote it down', () => { ctx.setWallet({ ...ctx.wallet(), backedUp: true }); ctx.rerender(); }, 'act-btn secondary'), btn('Hide', () => box.remove(), 'act-btn secondary'));
        show.after(box);
      }, 'act-btn secondary');
      row.append(download, show);
      root.append(row);
      if (w.backedUp) root.append(make('p', 'act-say good', '✓ Backed up. Check the file is in your Downloads, and keep it somewhere safe.'));
    },
  },

  'claim-welcome': claimAction('welcome'),
  'claim-flour': claimAction('flour'),
  'claim-holders': claimAction('holders'),

  history: {
    title: 'Read your wallet history',
    done: () => true,
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const log = ctx.L().log.slice(0, 8);
      if (log.length === 0) return root.append(make('p', 'act-hint', 'Nothing yet. Claim your welcome gift first.'));
      const ol = make('ol', 'act-log');
      for (const item of log) ol.append(make('li', null, item.text));
      root.append(make('p', 'act-title', `📜 Your wallet, newest first`), ol);
    },
  },

  portfolio: {
    title: 'See your portfolio',
    done: () => true,
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const rows = Ledger.portfolio(ctx.L());
      if (rows.length === 0) return root.append(make('p', 'act-hint', 'Your wallet is empty. Claim your welcome gift first.'));
      let total = 0n;
      const out = rows.map((r) => {
        if (r.inBun !== null) total += r.inBun;
        return [`${r.token}`, fmt(r.amount), r.fake ? '⚠️ fake, not counted' : r.inBun === null ? 'no pool yet' : `${fmt(r.inBun)} BUN`];
      });
      root.append(table(out, ['Coin', 'Amount', 'Worth']), make('p', 'act-big', `Total: about ${fmt(total)} BUN`), make('p', 'act-hint', 'Prices come from the A Few Pools pools.'));
    },
  },

  name: {
    title: 'Pick your @name',
    skippable: true,
    done: (ctx) => Boolean(ctx.L()?.name),
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const L = ctx.L();
      if (L.name) return root.append(make('p', 'act-say good', `✓ Your name is ${L.name}`));
      const box = input('@', { 'aria-label': 'Your @name', maxlength: '17' });
      root.append(field('Your name (small letters and numbers)', box));
      root.append(btn('Make my name', () => {
        const name = box.value.trim().toLowerCase();
        preview(root, [`Make the name ${name}, pointing to your wallet ${ctx.short(L.me)}.`, 'Free. Friends can send to the name instead of the long address.'], () => {
          Ledger.setName(L, name);
          ctx.commit(true);
          return `🎉 You are ${name}!`;
        });
      }));
    },
  },

  contacts: {
    title: 'Save a friend, and check an address',
    done: (ctx) => (ctx.L()?.contacts.length ?? 0) > 0,
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const L = ctx.L();
      root.append(make('p', 'act-hint', 'Mia sent you two addresses. One is real, one is a copy made to look the same. Which one do you save?'));
      const real = '@mia';
      const said = make('p', 'act-say');
      const row = make('div', 'act-row');
      for (const option of ['@mia', '@m1a']) {
        row.append(btn(option, () => {
          if (option !== real) {
            said.className = 'act-say oops';
            said.textContent = '⚠️ Careful! @m1a has a number 1 where Mia has an i. That is a copy. Try again.';
            return;
          }
          try { Ledger.addContact(L, real, real); } catch { /* already saved */ }
          ctx.commit();
          said.className = 'act-say good';
          said.textContent = '✓ Saved @mia. Next time you send, the address book checks it for you.';
        }, 'act-btn mono'));
      }
      root.append(row, said);
      if (L.contacts.length) root.append(make('p', 'act-hint', `In your book: ${L.contacts.map((c) => c.name).join(', ')}`));
    },
  },

  scan: {
    title: 'Scan your wallet',
    done: (ctx) => Boolean(ctx.L()?.done.scan),
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const L = ctx.L();
      const out = make('div', 'scan-out');
      root.append(btn('🩺 Scan my wallet', () => {
        const risky = L.allowances.filter((a) => a.owner === L.me);
        const fakes = Ledger.portfolio(L).filter((p) => p.fake);
        out.replaceChildren();
        out.append(make('p', risky.length ? 'act-say oops' : 'act-say good', risky.length ? `⚠️ ${risky.length} risky permission: "${risky[0].label}" may spend ALL your ${risky[0].token}.` : '✓ No risky permissions.'));
        out.append(make('p', fakes.length ? 'act-say oops' : 'act-say good', fakes.length ? `⚠️ Fake coin in your wallet: ${fakes.map((f) => f.token).join(', ')}. Do not trade it.` : '✓ No fake coins.'));
        Ledger.markDone(L, 'scan');
        ctx.commit();
      }), out);
    },
  },

  revoke: {
    title: 'Cancel the risky permission',
    done: (ctx) => Boolean(ctx.L()) && !ctx.L().allowances.some((a) => a.owner === ctx.L().me),
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const L = ctx.L();
      const mine = L.allowances.filter((a) => a.owner === L.me);
      if (mine.length === 0) return root.append(make('p', 'act-say good', '✓ No permissions left. Your BUN is safe.'));
      for (const a of mine) {
        const row = make('div', 'perm');
        row.append(make('span', null, `🎮 "${a.label}" may spend ALL your ${a.token}`), btn('Cancel it', () => preview(root, [`Cancel the permission you gave "${a.label}" to spend your ${a.token}.`, 'It will not be able to move your coins any more.'], () => {
          Ledger.revoke(L, a.spender);
          ctx.commit(true);
          return '🎉 Cancelled. The Copycat cannot touch your BUN.';
        }), 'act-btn small'));
        root.append(row);
      }
    },
  },

  'fake-coin': {
    title: 'Spot the fake coin',
    done: (ctx) => Boolean(ctx.L()?.done.fake),
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const L = ctx.L();
      Ledger.copycatSendsFake(L);
      ctx.commit();
      root.append(make('p', 'act-hint', 'Check each coin in your wallet against the token list. Tap the one that is NOT real.'));
      const said = make('p', 'act-say');
      const row = make('div', 'act-row');
      for (const t of Object.keys(L.bal[L.me] ?? {}).filter((x) => !x.startsWith('LP:'))) {
        row.append(btn(t, () => {
          if (L.tokens[t]?.fake) {
            Ledger.markDone(L, 'fake');
            ctx.commit();
            said.className = 'act-say good';
            said.textContent = `✓ Right! ${t} is not on the token list. It copies the name KOIN. Never trade it.`;
          } else {
            said.className = 'act-say';
            said.textContent = `${t} is real: it is on the token list. Try another.`;
          }
        }, 'act-btn mono'));
      }
      root.append(row, said);
    },
  },

  swap: {
    title: 'Swap BUN for FLOUR on A Few Pools',
    done: (ctx) => Boolean(ctx.L()?.done.swap),
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const L = ctx.L();
      const amount = input('10', { inputmode: 'decimal', 'aria-label': 'BUN to swap' });
      const q = make('p', 'act-big');
      const show = () => {
        try {
          const out = Ledger.quote(L, 'BUN', 'FLOUR', parseAmount(amount.value));
          q.textContent = `You get about ${fmt(out)} FLOUR`;
        } catch (e) { q.textContent = err(e); }
      };
      amount.addEventListener('input', show);
      root.append(field('BUN to swap', amount), q, make('p', 'act-hint', '🏊 Best price: the BUN/FLOUR pool on A Few Pools (fee 0.3%).'));
      root.append(btn('💱 Swap', () => {
        let a;
        try { a = parseAmount(amount.value); } catch (e) { return root.append(make('p', 'act-say oops', err(e))); }
        const out = Ledger.quote(L, 'BUN', 'FLOUR', a);
        preview(root, [`Send ${fmt(a)} BUN to the A Few Pools BUN/FLOUR pool.`, `Get about ${fmt(out)} FLOUR back.`], () => {
          const got = Ledger.swap(L, 'BUN', 'FLOUR', a);
          Ledger.markDone(L, 'swap');
          ctx.commit(true);
          return `🎉 Swapped! You got ${fmt(got)} FLOUR.`;
        });
      }));
      show();
    },
  },

  'add-liquidity': {
    title: 'Add liquidity on A Few Pools',
    done: (ctx) => Boolean(ctx.L()?.done.lp),
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const L = ctx.L();
      const p = Ledger.poolFor(L, 'BUN', 'FLOUR');
      const ratio = Number(BigInt(p.r[0]) * 100n / BigInt(p.r[1])) / 100;
      const bun = input('20', { inputmode: 'decimal', 'aria-label': 'BUN to add' });
      const flour = make('p', 'act-big');
      const show = () => {
        try { flour.textContent = `+ about ${fmt((parseAmount(bun.value) * BigInt(p.r[1])) / BigInt(p.r[0]))} FLOUR (the pool keeps ${ratio} BUN for each FLOUR)`; } catch (e) { flour.textContent = err(e); }
      };
      bun.addEventListener('input', show);
      root.append(field('BUN to put in', bun), flour);
      root.append(btn('🏊 Add to the pool', () => {
        let a;
        try { a = parseAmount(bun.value); } catch (e) { return root.append(make('p', 'act-say oops', err(e))); }
        const b = (a * BigInt(p.r[1])) / BigInt(p.r[0]) + 1n;
        preview(root, [`Put ${fmt(a)} BUN and about ${fmt(b)} FLOUR into the A Few Pools BUN/FLOUR pool.`, 'You get pool shares. They earn a part of every swap fee.', 'You can take your coins back out any time.'], () => {
          const r = Ledger.addLiquidity(L, L.me, 'BUN', 'FLOUR', a, b);
          Ledger.markDone(L, 'lp');
          ctx.commit(true);
          return `🎉 You are now a pool provider! ${fmt(r.usedA)} BUN and ${fmt(r.usedB)} FLOUR are working for you.`;
        });
      }));
      show();
    },
  },

  'remove-liquidity': {
    title: 'Remove liquidity',
    done: (ctx) => Boolean(ctx.L()?.done.unlp),
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const L = ctx.L();
      const shares = Ledger.balanceOf(L, L.me, 'LP:BUN/FLOUR');
      if (shares <= 0n) return root.append(make('p', 'act-say oops', 'You have no pool shares yet.'), btn('Go add liquidity', () => ctx.goTo('add-liquidity'), 'act-btn secondary'));
      const row = make('div', 'act-row');
      for (const pct of [25n, 50n, 100n]) {
        row.append(btn(`Take out ${pct}%`, () => preview(root, [`Take ${pct}% of your shares out of the A Few Pools BUN/FLOUR pool.`, 'You get both BUN and FLOUR back, plus the fees your share earned.'], () => {
          const out = Ledger.removeLiquidity(L, L.me, 'BUN', 'FLOUR', (shares * pct) / 100n);
          Ledger.markDone(L, 'unlp');
          ctx.commit(true);
          return `🎉 Back in your wallet: ${fmt(out.BUN)} BUN and ${fmt(out.FLOUR)} FLOUR.`;
        }), 'act-btn small'));
      }
      root.append(row);
    },
  },

  kondor: {
    title: 'Move to a real wallet (optional)',
    skippable: true,
    done: (ctx) => Boolean(ctx.wallet()?.kondor),
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const w = ctx.wallet();
      if (w.kondor) return root.append(make('p', 'act-say good', `✓ Kondor connected: ${ctx.short(w.kondor)}. The warning is gone.`));
      const steps = make('ol', 'act-steps');
      for (const s of ['Install Kondor from the Chrome Web Store (or Koin Vault on your phone).', 'In Kondor, choose Import account and paste your key (press "Show my key" on the backup page).', 'Come back here and press Connect Kondor.']) steps.append(make('li', null, s));
      const said = make('p', 'act-say');
      root.append(steps, btn('🔐 Connect Kondor', async () => {
        said.className = 'act-say';
        said.textContent = 'Check Kondor…';
        try {
          const address = await ctx.connectKondor();
          ctx.setWallet({ ...ctx.wallet(), kondor: address });
          said.className = 'act-say good';
          said.textContent = address === w.address ? '✓ Connected, and it is your guest wallet. Well done!' : `✓ Connected Kondor ${ctx.short(address)}. Your book coins stay in the guest wallet for now.`;
          ctx.rerender();
        } catch (e) {
          said.className = 'act-say oops';
          said.textContent = err(e);
        }
      }), said, make('p', 'act-hint', 'You can skip this and keep going as a guest. The warning stays until a real wallet is connected.'));
    },
  },

  'create-token': {
    title: 'Launch your own coin',
    done: (ctx) => Boolean(ctx.L()?.own),
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const L = ctx.L();
      if (L.own) return root.append(make('p', 'act-say good', `✓ You launched ${L.tokens[L.own].name} (${L.own}).`));
      const name = input('Sam Cakes', { 'aria-label': 'Coin name', maxlength: '24' });
      const sym = input('CAKE', { 'aria-label': 'Coin symbol', maxlength: '8' });
      sym.addEventListener('input', () => { sym.value = sym.value.toUpperCase(); });
      root.append(field('Name', name), field('Symbol', sym), make('p', 'act-hint', `Supply: ${Ledger.OWN_SUPPLY.toLocaleString('en-US')}, fixed forever. No tax. Made from the checked launch template. Next: airdrop it, lock some, and open a staking pool.`));
      root.append(btn('🚀 Launch', () => {
        try { Ledger.checkNewToken(name.value, sym.value, Object.keys(L.tokens)); } catch (e) { return root.append(make('p', 'act-say oops', err(e))); }
        preview(root, [`Make a new coin: ${name.value.trim()} (${sym.value}).`, `${Ledger.OWN_SUPPLY.toLocaleString('en-US')} coins, all sent to you. Nobody can ever make more.`, 'Code: the checked launch template, the same one anyone can verify.'], () => {
          Ledger.createToken(L, name.value, sym.value);
          ctx.commit(true);
          return `🎉 ${sym.value} is born! It is in your wallet.`;
        });
      }));
    },
  },

  'airdrop-send': {
    title: 'Airdrop your coin to every BUN holder, or keep it',
    done: (ctx) => Boolean(ctx.L()?.done.drop),
    render(root, ctx) {
      if (needWallet(root, ctx) || needToken(root, ctx)) return;
      const L = ctx.L();
      if (L.done.drop) return root.append(make('p', 'act-say good', L.done.drop === 'kept' ? '✓ You kept your coins.' : '✓ Airdrop sent!'));
      const to = Ledger.holders(L, 'BUN').filter((h) => h !== L.me);
      root.append(make('p', 'act-hint', `${to.length} wallets hold BUN: ${to.join(', ')}. They get it straight away, no claim needed.`));
      const each = input('1000', { inputmode: 'decimal', 'aria-label': 'Coins for each holder' });
      root.append(field(`${L.own} for each holder`, each));
      const row = make('div', 'act-row');
      row.append(btn('🎁 Send the airdrop', () => {
        let a;
        try { a = parseAmount(each.value); } catch (e) { return root.append(make('p', 'act-say oops', err(e))); }
        preview(root, [`Send ${fmt(a)} ${L.own} to each of ${to.length} BUN holders, in one go.`, `Total: ${fmt(a * BigInt(to.length))} ${L.own}.`, 'Your coin passed the safety checks (checked template).'], () => {
          Ledger.airdropToHolders(L, a);
          L.done.drop = 'sent';
          ctx.commit(true);
          return `🎉 ${to.length} people just got your coin!`;
        });
      }), btn('Keep them all', () => { L.done.drop = 'kept'; ctx.commit(); ctx.rerender(); }, 'act-btn secondary'));
      root.append(row);
    },
  },

  lock: {
    title: 'Lock some of your coins',
    done: (ctx) => (ctx.L()?.locks.length ?? 0) > 0,
    render(root, ctx) {
      if (needWallet(root, ctx) || needToken(root, ctx)) return;
      const L = ctx.L();
      for (const l of L.locks) root.append(make('p', 'act-say good', `🔒 ${fmt(BigInt(l.amount))} ${l.token} locked: ${l.left} of ${l.days} days left (${l.label}).`));
      const amount = input('100000', { inputmode: 'decimal', 'aria-label': 'Coins to lock' });
      const days = input('365', { inputmode: 'numeric', 'aria-label': 'Days' });
      root.append(field(`${L.own} to lock`, amount), field('For how many days', days));
      root.append(btn('🔒 Lock them', () => {
        let a;
        try { a = parseAmount(amount.value); } catch (e) { return root.append(make('p', 'act-say oops', err(e))); }
        const d = Number(days.value);
        preview(root, [`Lock ${fmt(a)} ${L.own} for ${d} days in the token lock.`, 'Nobody, not even you, can take them out early. Anyone can see the lock.'], () => {
          Ledger.lockTokens(L, L.own, a, d, 'team coins');
          ctx.commit(true);
          ctx.rerender();
          return '🎉 Locked. Buyers can trust you will not dump them.';
        });
      }));
    },
  },

  stake: {
    title: 'Staking pools',
    done: (ctx) => (ctx.L()?.stakingPools.length ?? 0) > 0 && Boolean(ctx.L()?.done.unstake),
    render(root, ctx) {
      if (needWallet(root, ctx) || needToken(root, ctx)) return;
      const L = ctx.L();
      if (L.stakingPools.length === 0) {
        root.append(make('p', 'act-title', `1. Make a staking pool for ${L.own}`));
        return root.append(btn('🌱 Make it (10,000 coins of rewards)', () => preview(root, [`Make a staking pool for ${L.own}.`, `Put in ${fmt(units(10_000))} ${L.own} as rewards for people who stake.`], () => {
          Ledger.makeStakingPool(L, L.own, units(10_000));
          ctx.commit(true);
          ctx.rerender();
          return '🎉 Your staking pool is open.';
        })));
      }
      root.append(make('p', 'act-say good', `✓ Your ${L.own} staking pool is open.`), make('p', 'act-title', '2. Try staking yourself: the bakery pool pays 1% a week in BUN'));
      const staked = L.stakes.reduce((t, s) => t + BigInt(s.amount), 0n);
      const weeks = L.stakes[0]?.weeks ?? 0;
      if (L.done.unstake) return root.append(make('p', 'act-say good', '✓ You staked, waited and collected your reward.'));
      if (staked === 0n) {
        return root.append(btn('Stake 20 BUN', () => preview(root, ['Stake 20 BUN in the bakery staking pool.', 'Take it back any time, with rewards.'], () => {
          Ledger.stake(L, units(20));
          ctx.commit(true);
          ctx.rerender();
          return 'Staked!';
        })));
      }
      root.append(make('p', 'act-big', `Staked: ${fmt(staked)} BUN · ${weeks} week${weeks === 1 ? '' : 's'}`));
      const row = make('div', 'act-row');
      row.append(btn('⏩ Wait a week', () => { Ledger.waitWeek(L); ctx.commit(); ctx.rerender(); }, 'act-btn secondary'), btn('Collect', () => preview(root, ['Take your BUN out of the bakery staking pool, with its rewards.'], () => {
        const r = Ledger.unstake(L);
        Ledger.markDone(L, 'unstake');
        ctx.commit(true);
        ctx.rerender();
        return `🎉 You earned ${fmt(r)} BUN!`;
      })));
      root.append(row);
    },
  },

  vote: {
    title: 'Vote on the new flavor',
    done: (ctx) => Boolean(ctx.L()?.vote.mine),
    render(root, ctx) {
      if (needWallet(root, ctx)) return;
      const L = ctx.L();
      if (L.vote.mine) {
        root.append(make('p', 'act-say good', `✓ You voted ${L.vote.mine}.`));
        if (BigInt(L.vote.locked) > 0n) root.append(btn('End the vote and get my BUN back', () => { Ledger.endVote(L); ctx.commit(true); ctx.rerender(); }, 'act-btn secondary'));
        return;
      }
      const row = make('div', 'act-row');
      for (const [choice, icon] of [['chocolate', '🍫'], ['strawberry', '🍓']]) {
        row.append(btn(`${icon} ${choice}`, () => preview(root, [`Vote ${choice} with 10 BUN.`, 'Your 10 BUN is locked until the vote ends, then it comes back.'], () => {
          Ledger.vote(L, choice, units(10));
          ctx.commit(true);
          ctx.rerender();
          return '🗳️ Voted!';
        })));
      }
      root.append(row);
    },
  },
};

export { FRIENDS };
