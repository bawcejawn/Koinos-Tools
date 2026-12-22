// Koinos Tools boss raid (template "koinos-tools-boss-raid/3"). MIT licensed.
//
// One giant monster for a whole community:
//  - every wallet hits it once per UTC day, in two steps (audit AB-137): aim, then hit. The aim uses up the day's turn
//    and records the id and height of the block it lands in; no damage is rolled then. The hit must land within
//    STRIKE_BLOCKS blocks after it. The damage, 1 to max_hit, is sha256(aim block id ++ hit block id ++ wallet ++ day), so
//    nobody picks their own damage and anyone can check it afterwards (the hit event carries both block ids).
//  - the hit that takes the boss's health to 0 slays it: that wallet is the round's slayer, and a new boss with full
//    health appears at once (the next round). A hit never does more damage than the health left.
//  - each round keeps its top 10 hitters by damage (most first; on a tie the earlier keeps its place) and its slayer.
// Rules:
//  - Free except Mana: no fee, and the contract never holds, moves or reads tokens. It calls no other contract.
//  - A player signs and pays for their own hit, from a plain wallet (no contract code), directly, as the only operation
//    in its transaction. Otherwise code the player controls (a second operation, a smart wallet's authorize, a calling
//    or paying contract) could read the same block id, work out the damage and undo a hit it does not like, then try
//    again next block. Its Mana limit must be at least the raid's min_rc, set far above any hit's cost, so a limit that
//    only the cheaper outcomes fit in can't undo the others. There is no owner: the name, the boss health, the biggest
//    hit and min_rc are set once and never change.
//  - No stored lock: hit checks who signed FIRST (a plain wallet runs no code then), reads the state only after that, and makes every check before its
//    first write, so a call that fails leaves nothing half done.
//  - Set up once, on an address with no records, by its own deploy transaction. That transaction's id and block height
//    are saved in the settings, so a page can check on the chain how the raid was set up.
//  - SEALED: nobody can ever upload new code to it, call contracts or send transactions as the raid.
//  - Honest limits: one wallet = one hit a day, but a person can make many wallets (each hit still costs Mana); a
//    block producer could pick which block a hit lands in; and a player who sends another transaction just before the
//    hit, in the same block, can see the roll there and, if they don't like it, empty the wallet's Mana so the hit
//    fails. The two steps limit that: the turn is used up at the aim, so such a player gets only the few blocks of the
//    strike window to try again, not the whole day (or forever, as before), and a hit that misses the window is lost.
//    A contract can't read an older block's id, so it can't be closed fully here. It is a game, not a lottery: nothing
//    of value is won.
//
// The set-up signed by the contract key and the direct-call check follow the Koinos Tools game kit (tools/game-kit).

import { System, Storage, Protobuf, Arrays, Crypto, authority, value } from "@koinos/sdk-as";
import { bossraid } from "./proto";

export const TEMPLATE = "koinos-tools-boss-raid/3";

const DAY_MS: u64 = 86400000;
const TOP_SIZE: i32 = 10;
const MAX_HEALTH: u64 = 1000000000000; // a million million
const MIN_RC_FLOOR: u64 = 1000000;      // 0.01 KOIN of Mana: the lowest min_rc a raid may set
export const STRIKE_BLOCKS: u64 = 40;   // the hit must land within this many blocks after the aim (about 2 minutes)

const SETTINGS_SPACE_ID = 0;
const BOSS_SPACE_ID = 1;
const PLAYERS_SPACE_ID = 2; // player -> player
const ROUNDS_SPACE_ID = 3;  // round (8 bytes, big endian) -> round
const DAMAGE_SPACE_ID = 4;  // round (8 bytes, big endian) + player -> entry

function isAddress(a: Uint8Array): bool {
  return a.length == 25 && a[0] == 0;
}

function u64Bytes(n: u64): Uint8Array {
  const k = new Uint8Array(8);
  for (let i = 0; i < 8; i++) k[i] = u8((n >> (u64(56) - u64(i) * 8)) & 0xff);
  return k;
}

function damageKey(round: u64, player: Uint8Array): Uint8Array {
  const k = new Uint8Array(33);
  k.set(u64Bytes(round), 0);
  k.set(player, 8);
  return k;
}

function plainText(t: string, min: i32, max: i32): bool {
  if (t.length < min || t.length > max) return false;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c < 32 || c > 126) return false;
  }
  return true;
}

function makeEntry(player: Uint8Array, damage: u64): bossraid.entry {
  const e = new bossraid.entry();
  e.player = player;
  e.damage = damage;
  return e;
}

// 1 to maxHit, from sha256(seed ++ player ++ day): the first 8 bytes of the digest, big endian.
export function rollDamage(seed: Uint8Array, player: Uint8Array, day: u64, maxHit: u64): u64 {
  const msg = new Uint8Array(seed.length + player.length + 8);
  msg.set(seed, 0);
  msg.set(player, seed.length);
  msg.set(u64Bytes(day), seed.length + player.length);
  const digest = System.hash(Crypto.multicodec.sha2_256, msg)!;
  // the chain answers a multihash: 0x12 (SHA-256), 0x20 (32 bytes), then the digest
  System.require(digest.length == 34 && digest[0] == 0x12 && digest[1] == 0x20, "unexpected hash from the chain");
  let n: u64 = 0;
  for (let i = 0; i < 8; i++) n = (n << 8) | u64(digest[2 + i]);
  return (n % maxHit) + 1;
}

export class BossRaid {
  contractId: Uint8Array = System.getContractId();

  settings: Storage.Obj<bossraid.settings> = new Storage.Obj(
    this.contractId, SETTINGS_SPACE_ID, bossraid.settings.decode, bossraid.settings.encode, () => new bossraid.settings()
  );
  boss: Storage.Obj<bossraid.boss> = new Storage.Obj(
    this.contractId, BOSS_SPACE_ID, bossraid.boss.decode, bossraid.boss.encode, () => new bossraid.boss()
  );
  players: Storage.Map<Uint8Array, bossraid.player> = new Storage.Map(
    this.contractId, PLAYERS_SPACE_ID, bossraid.player.decode, bossraid.player.encode, () => new bossraid.player()
  );
  rounds: Storage.Map<Uint8Array, bossraid.round> = new Storage.Map(
    this.contractId, ROUNDS_SPACE_ID, bossraid.round.decode, bossraid.round.encode, () => new bossraid.round()
  );
  damages: Storage.Map<Uint8Array, bossraid.entry> = new Storage.Map(
    this.contractId, DAMAGE_SPACE_ID, bossraid.entry.decode, bossraid.entry.encode, () => new bossraid.entry()
  );

  // ---------- helpers ----------

  _now(): u64 {
    const now = System.getHeadInfo().head_block_time;
    System.require(now > 0, "no block time");
    return now;
  }

  _ready(): bossraid.settings {
    const s = this.settings.get()!;
    System.require(s.health > 0, "this raid is not set up yet");
    return s;
  }

  // A hit must be the whole transaction, sent and paid by a plain wallet, so no code of the player's can see the roll
  // and undo the hit when it does not like it (a second operation, a smart wallet's authorize, a calling contract, or
  // a paying contract could all read the same block id and make the transaction fail, then try again next block).
  // The Mana limit must be at least min_rc (well above any hit's cost): a player can't pick a limit that only the cheaper
  // outcomes fit in. Nobody but the player may be the payee (a payee's code could run first).
  _requirePlainHit(player: Uint8Array, minRc: u64): void {
    System.require(System.getCaller().caller.length == 0, "the player must call this directly, not through a contract");
    const meta = System.getContractMetadata(player);
    System.require(meta == null || meta!.hash.length == 0, "only a plain wallet can hit (not a smart wallet or contract)");
    const payer = System.getTransactionField("header.payer");
    System.require(payer != null && Arrays.equal(payer!.bytes_value, player), "the player must pay for their own hit");
    const payee = System.getTransactionField("header.payee");
    System.require(payee == null || payee!.bytes_value.length == 0 || Arrays.equal(payee!.bytes_value, player), "nobody else may be the payee of a hit");
    const rc = System.getTransactionField("header.rc_limit");
    System.require(rc != null && rc!.uint64_value >= minRc, "the Mana limit of a hit must be at least " + minRc.toString() + " (this raid's smallest)");
    const ops = System.getTransactionField("operations");
    System.require(ops != null && ops!.message_value != null && ops!.message_value!.value != null, "no operations");
    const list = Protobuf.decode<value.list_type>(ops!.message_value!.value!, value.list_type.decode);
    System.require(list.values.length == 1, "a hit must be the only operation in its transaction");
    System.require(System.checkAuthority(authority.authorization_type.contract_call, player), "not signed by the player");
  }

  _requirePlayer(player: Uint8Array): void {
    System.require(isAddress(player) && !Arrays.equal(player, this.contractId), "player must be a Koinos address");
  }

  // the id of the block this transaction is in (the head while a block is being applied)
  _blockId(): Uint8Array {
    const id = System.getHeadInfo().head_topology!.id;
    System.require(id.length > 0, "no block id");
    return id;
  }

  _height(): u64 {
    const h = System.getHeadInfo().head_topology!.height;
    System.require(h > 0, "no block height");
    return h;
  }

  // ---------- reads ----------

  get_settings(): bossraid.settings {
    return this.settings.get()!;
  }

  get_boss(): bossraid.boss {
    return this.boss.get()!;
  }

  get_player(args: bossraid.player_args): bossraid.player {
    this._requirePlayer(args.player);
    return this.players.get(args.player)!;
  }

  get_round(args: bossraid.round_args): bossraid.round {
    const r = this.rounds.get(u64Bytes(args.round))!;
    r.round = args.round;
    return r;
  }

  get_damage(args: bossraid.round_player_args): bossraid.entry {
    this._requirePlayer(args.player);
    const e = this.damages.get(damageKey(args.round, args.player))!;
    e.player = args.player;
    return e;
  }

  // The set-up is one transaction signed by this address: this code uploaded with every "authorizes" switch on, then
  // initialize, on an address with no records. Its id and height are saved in the settings, so pages can check it.
  _requireCleanStart(): void {
    const meta = System.getContractMetadata(this.contractId);
    System.require(
      meta != null && meta!.authorizes_call_contract && meta!.authorizes_transaction_application && meta!.authorizes_upload_contract,
      "upload the raid with all three 'authorizes' options on, so its key can never act for it"
    );
    const empty = new Uint8Array(0);
    System.require(
      this.boss.get()!.round == 0 && this.boss.get()!.health == 0 && this.boss.get()!.left == 0 &&
      this.players.getNext(empty) == null && this.rounds.getNext(empty) == null && this.damages.getNext(empty) == null,
      "this address already holds data from other code: set up a raid on a NEW, empty account"
    );
  }

  // ---------- set up ----------

  initialize(args: bossraid.initialize_args): bossraid.empty_object {
    const s = this.settings.get()!;
    System.require(s.health == 0, "already set up");
    System.require(this._signedByContractKey(), "set up needs the raid address's own signature (the deploy transaction)");
    this._requireCleanStart();
    System.require(plainText(args.name, 1, 40), "name: 1 to 40 plain characters");
    System.require(args.health > 0 && args.health <= MAX_HEALTH, "health: 1 to 1,000,000,000,000");
    System.require(args.max_hit > 0 && args.max_hit <= args.health, "biggest hit: 1 to the boss's health");
    System.require(args.min_rc >= MIN_RC_FLOOR, "smallest Mana limit for a hit: at least 0.01 KOIN (1,000,000)");
    const now = this._now();
    const n = new bossraid.settings();
    n.name = args.name;
    n.template = TEMPLATE;
    n.health = args.health;
    n.max_hit = args.max_hit;
    n.min_rc = args.min_rc;
    n.strike_blocks = STRIKE_BLOCKS;
    n.setup_transaction = System.getTransactionField("id")!.bytes_value;
    n.setup_height = this._height();
    this.settings.put(n);
    const b = new bossraid.boss();
    b.round = 1;
    b.health = args.health;
    b.left = args.health;
    b.started = now;
    this.boss.put(b);
    System.event("bossraid.settings_event", Protobuf.encode(n, bossraid.settings.encode), []);
    return new bossraid.empty_object();
  }

  // ---------- players ----------

  // Step 1: uses up today's turn and records the block this lands in. No damage is rolled here, so there is nothing to
  // undo: the roll needs the id of a later block (the hit's).
  aim(args: bossraid.player_args): bossraid.aim_event {
    const first = this._ready();
    this._requirePlayer(args.player);
    this._requirePlainHit(args.player, first.min_rc);
    // read everything only after the checks
    const s = this._ready();
    const day = this._now() / DAY_MS;
    const p = this.players.get(args.player)!;
    const isNew = p.aims == 0 && p.hits == 0;
    System.require(isNew || day > p.last_day, "already used today's turn (UTC): come back tomorrow");
    const b = this.boss.get()!;
    System.require(b.left > 0 && b.round > 0, "no boss to hit");
    const height = this._height();
    const seed = this._blockId();
    p.last_day = day;
    p.aim_day = day;
    p.aim_height = height;
    p.aim_seed = seed;
    p.aims += 1;
    this.players.put(args.player, p);
    if (isNew) {
      s.players += 1;
      this.settings.put(s);
    }
    const e = new bossraid.aim_event();
    e.player = args.player;
    e.day = day;
    e.height = height;
    e.seed = seed;
    System.event("bossraid.aim_event", Protobuf.encode(e, bossraid.aim_event.encode), [args.player]);
    return e;
  }

  // Step 2: in one of the STRIKE_BLOCKS blocks after the aim. The damage comes from the aim's block id and this block's.
  hit(args: bossraid.player_args): bossraid.hit_event {
    const first = this._ready();
    this._requirePlayer(args.player);
    this._requirePlainHit(args.player, first.min_rc);
    // read everything only after the checks
    const s = this._ready();
    const now = this._now();
    const p = this.players.get(args.player)!;
    System.require(p.aim_height > 0 && p.aim_seed.length > 0, "aim first (step 1), then hit");
    const height = this._height();
    // (a node checks a transaction against the head block when it is sent, so a hit sent right after its aim is
    // checked at the aim's height; it lands in a later block)
    System.require(height >= p.aim_height, "the hit can't come before its aim");
    System.require(height <= p.aim_height + STRIKE_BLOCKS, "too late: the hit had to land within " + STRIKE_BLOCKS.toString() + " blocks of the aim, so today's turn is lost");
    const day = p.aim_day;
    const b = this.boss.get()!;
    System.require(b.left > 0 && b.round > 0, "no boss to hit");

    const seed = this._blockId();
    const aimSeed = p.aim_seed;
    const both = new Uint8Array(aimSeed.length + seed.length);
    both.set(aimSeed, 0);
    both.set(seed, aimSeed.length);
    let dmg = rollDamage(both, args.player, day, s.max_hit);
    if (dmg > b.left) dmg = b.left;
    const round = b.round;

    // this wallet's damage to this boss, and the round's top 10
    const dk = damageKey(round, args.player);
    const mine = this.damages.get(dk)!;
    const total = mine.damage + dmg;
    const rk = u64Bytes(round);
    const r = this.rounds.get(rk)!;
    const kept = new Array<bossraid.entry>();
    for (let i = 0; i < r.top.length; i++) {
      if (!Arrays.equal(r.top[i].player, args.player)) kept.push(r.top[i]);
    }
    let pos = kept.length;
    for (let i = 0; i < kept.length; i++) {
      if (kept[i].damage < total) { pos = i; break; }
    }
    const top = new Array<bossraid.entry>();
    for (let i = 0; i < kept.length && top.length < TOP_SIZE; i++) {
      if (i == pos) top.push(makeEntry(args.player, total));
      if (top.length < TOP_SIZE) top.push(kept[i]);
    }
    if (pos == kept.length && top.length < TOP_SIZE) top.push(makeEntry(args.player, total));

    // every check is done: write
    const slain = dmg == b.left;
    b.left -= dmg;
    b.hits += 1;
    r.round = round;
    r.top = top;
    r.hits = b.hits;
    if (slain) {
      r.slayer = args.player;
      r.ended = now;
      p.slain += 1;
    }
    this.damages.put(dk, makeEntry(args.player, total));
    this.rounds.put(rk, r);
    if (slain) {
      const next = new bossraid.boss();
      next.round = round + 1;
      next.health = s.health;
      next.left = s.health;
      next.started = now;
      this.boss.put(next);
    } else this.boss.put(b);
    p.hits += 1;
    p.damage += dmg;
    p.aim_height = 0;
    p.aim_day = 0;
    p.aim_seed = new Uint8Array(0);
    if (dmg > p.best_hit) p.best_hit = dmg;
    this.players.put(args.player, p);

    const e = new bossraid.hit_event();
    e.player = args.player;
    e.round = round;
    e.day = day;
    e.damage = dmg;
    e.left = b.left;
    e.slain = slain;
    e.seed = seed;
    e.aim_seed = aimSeed;
    System.event("bossraid.hit_event", Protobuf.encode(e, bossraid.hit_event.encode), [args.player]);
    return e;
  }

  // ---------- sealed ----------

  // Uploaded with all three authorizes_* switches on, so the chain asks this contract, and the answer is always no:
  // nobody can upload new code, call contracts or send transactions as the raid.
  authorize(args: authority.authorize_arguments): authority.authorize_result {
    return new authority.authorize_result(false);
  }

  // true if the transaction carries a signature by this contract's own key (as in the game kit)
  _signedByContractKey(): bool {
    const idField = System.getTransactionField("id");
    if (!idField || idField.bytes_value.length == 0) return false;
    const id = idField.bytes_value;
    const sigField = System.getTransactionField("signatures");
    if (!sigField || !sigField.message_value || !sigField.message_value!.value) return false;
    const sigs = Protobuf.decode<value.list_type>(sigField.message_value!.value!, value.list_type.decode);
    for (let i = 0; i < sigs.values.length; i++) {
      const sig = sigs.values[i].bytes_value;
      if (sig.length == 0) continue;
      const pub = System.recoverPublicKey(sig, id);
      if (pub && Arrays.equal(Crypto.addressFromPublicKey(pub), this.contractId)) return true;
    }
    return false;
  }
}
