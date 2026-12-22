// Koinos Tools game kit (template "koinos-tools-game-kit/2"). MIT licensed.
//
// One contract per game. It keeps, for every wallet that plays:
//  - daily check-ins: once per UTC day; days in a row make a streak, and streaks of 3, 7, 30 and 100 days earn
//    the streak badges 1 to 4 for good;
//  - badges 5 to 63: the owner names them and gives or takes them back;
//  - leaderboards: any number of boards (the game picks the number: a week, a level). Each keeps every wallet's
//    best score and the top 10, best first; on a tie the earlier score keeps its place.
// Rules:
//  - Free except Mana: no fee, and the contract never holds, moves or even reads tokens. It calls no other contract.
//  - A player signs their own check-in. Scores are posted by the player, or, if the game was set up with
//    owner_scores, only by the owner (who checks a score before posting it). Self-posted scores can't be proven:
//    games that need fair boards use owner_scores.
//  - The owner can hand the owner role to another wallet (propose_owner, then accept_owner signed by it), take a
//    wallet's score off a board (clear_score: a cheat or a typo), and set at set-up the highest score boards take.
//  - No stored lock: every write checks who signed FIRST (a smart wallet's authorize may run other calls then), reads
//    the state only after that, and makes every check before its first write. So a call that fails leaves nothing
//    half done, even for a caller that ignores the failure.
//  - Set up once, on an address with no records, by its own deploy transaction. That transaction's id and block height
//    are saved in the settings, so a page can check on the chain how the game was set up.
//  - SEALED: nobody can ever upload new code to it, call contracts or send transactions as the game. A new
//    version is a new game contract.
//
// The set-up signed by the contract key, the direct-call check and the owner hand-over follow the Koinos Tools
// community polls contract (tools/community-polls).

import { System, Storage, Protobuf, Arrays, Crypto, authority, value } from "@koinos/sdk-as";
import { gamekit } from "./proto";

export const TEMPLATE = "koinos-tools-game-kit/2";

const DAY_MS: u64 = 86400000;
const BOARD_SIZE: i32 = 10;
const STREAK_BADGES: u32 = 4;   // ids 1..4
const MAX_BADGE: u32 = 63;      // bit 63 is the highest bit of a u64
const STREAK_MARKS: u32[] = [3, 7, 30, 100];

const SETTINGS_SPACE_ID = 0;
const PLAYERS_SPACE_ID = 1; // player -> player
const BADGES_SPACE_ID = 2;  // badge id (1 byte) -> badge (owner badges only)
const SCORES_SPACE_ID = 3;  // board (8 bytes, big endian) + player -> entry
const BOARDS_SPACE_ID = 4;  // board (8 bytes, big endian) -> board (top 10)
const RANKS_SPACE_ID = 5;   // board + (u64 max - score) + at + player -> nothing: every best score in board order (AB-138)

function isAddress(a: Uint8Array): bool {
  return a.length == 25 && a[0] == 0;
}

function boardKey(board: u64): Uint8Array {
  const k = new Uint8Array(8);
  for (let i = 0; i < 8; i++) k[i] = u8((board >> (u64(56) - u64(i) * 8)) & 0xff);
  return k;
}

function scoreKey(board: u64, player: Uint8Array): Uint8Array {
  const k = new Uint8Array(33);
  k.set(boardKey(board), 0);
  k.set(player, 8);
  return k;
}

// Sorts best score first, then the earlier score, so a clear can refill the top 10 from the next ones in order.
function rankKey(board: u64, e: gamekit.entry): Uint8Array {
  const k = new Uint8Array(49);
  k.set(boardKey(board), 0);
  k.set(boardKey(u64.MAX_VALUE - e.score), 8);
  k.set(boardKey(e.at), 16);
  k.set(e.player, 24);
  return k;
}

function badgeKey(id: u32): Uint8Array {
  const k = new Uint8Array(1);
  k[0] = u8(id);
  return k;
}

function bit(id: u32): u64 {
  return u64(1) << u64(id);
}

function plainText(t: string, min: i32, max: i32): bool {
  if (t.length < min || t.length > max) return false;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c < 32 || c > 126) return false;
  }
  return true;
}

function streakName(id: u32): string {
  return STREAK_MARKS[id - 1].toString() + "-day streak";
}

function makeBadge(id: u32, name: string): gamekit.badge {
  const b = new gamekit.badge();
  b.id = id;
  b.name = name;
  return b;
}

function makeEntry(player: Uint8Array, score: u64, at: u64): gamekit.entry {
  const e = new gamekit.entry();
  e.player = player;
  e.score = score;
  e.at = at;
  return e;
}

export class GameKit {
  contractId: Uint8Array = System.getContractId();

  settings: Storage.Obj<gamekit.settings> = new Storage.Obj(
    this.contractId, SETTINGS_SPACE_ID, gamekit.settings.decode, gamekit.settings.encode, () => new gamekit.settings()
  );
  players: Storage.Map<Uint8Array, gamekit.player> = new Storage.Map(
    this.contractId, PLAYERS_SPACE_ID, gamekit.player.decode, gamekit.player.encode, () => new gamekit.player()
  );
  badges: Storage.Map<Uint8Array, gamekit.badge> = new Storage.Map(
    this.contractId, BADGES_SPACE_ID, gamekit.badge.decode, gamekit.badge.encode, () => new gamekit.badge()
  );
  scores: Storage.Map<Uint8Array, gamekit.entry> = new Storage.Map(
    this.contractId, SCORES_SPACE_ID, gamekit.entry.decode, gamekit.entry.encode, () => new gamekit.entry()
  );
  boards: Storage.Map<Uint8Array, gamekit.board> = new Storage.Map(
    this.contractId, BOARDS_SPACE_ID, gamekit.board.decode, gamekit.board.encode, () => new gamekit.board()
  );
  ranks: Storage.Map<Uint8Array, gamekit.empty_object> = new Storage.Map(
    this.contractId, RANKS_SPACE_ID, gamekit.empty_object.decode, gamekit.empty_object.encode, () => new gamekit.empty_object()
  );

  // ---------- helpers ----------

  _now(): u64 {
    const now = System.getHeadInfo().head_block_time;
    System.require(now > 0, "no block time");
    return now;
  }

  _height(): u64 {
    const h = System.getHeadInfo().head_topology!.height;
    System.require(h > 0, "no block height");
    return h;
  }

  _ready(): gamekit.settings {
    const s = this.settings.get()!;
    System.require(s.owner.length > 0, "this game is not set up yet");
    return s;
  }

  // The chain's authority check passes for ANY contract running inside a transaction the account signed, so a
  // contract the person called for something else could act for them here. Allow only a direct call (no calling
  // contract) or a call by the account itself (a smart wallet).
  _requireAuthority(account: Uint8Array, who: string): void {
    const caller = System.getCaller().caller;
    System.require(caller.length == 0 || Arrays.equal(caller, account), "the " + who + " must call this directly, not through another contract");
    System.require(System.checkAuthority(authority.authorization_type.contract_call, account), "not signed by the " + who);
  }

  // Checks the owner signed, then reads the settings again: the owner's smart wallet may have changed them while
  // its authorize ran, and what is returned must be what is stored now.
  _requireOwner(): gamekit.settings {
    this._requireAuthority(this._ready().owner, "owner");
    return this._ready();
  }

  _requirePlayer(player: Uint8Array): void {
    System.require(isAddress(player) && !Arrays.equal(player, this.contractId), "player must be a Koinos address");
  }

  _settingsEvent(s: gamekit.settings, also: Uint8Array): void {
    const imp: Uint8Array[] = [s.owner];
    if (s.pending_owner.length > 0) imp.push(s.pending_owner);
    if (also.length > 0 && !Arrays.equal(also, s.owner) && !Arrays.equal(also, s.pending_owner)) imp.push(also);
    System.event("gamekit.settings_event", Protobuf.encode(s, gamekit.settings.encode), imp);
  }

  // ---------- reads ----------

  get_settings(): gamekit.settings {
    return this.settings.get()!;
  }

  get_player(args: gamekit.player_args): gamekit.player {
    this._requirePlayer(args.player);
    return this.players.get(args.player)!;
  }

  get_board(args: gamekit.board_args): gamekit.board {
    const b = this.boards.get(boardKey(args.board))!;
    b.board = args.board;
    return b;
  }

  get_score(args: gamekit.board_player_args): gamekit.entry {
    this._requirePlayer(args.player);
    return this.scores.get(scoreKey(args.board, args.player))!;
  }

  get_badges(): gamekit.badges {
    const out = new gamekit.badges();
    for (let id: u32 = 1; id <= MAX_BADGE; id++) {
      if (id <= STREAK_BADGES) {
        out.badges.push(makeBadge(id, streakName(id)));
        continue;
      }
      const b = this.badges.get(badgeKey(id))!;
      if (b.id == id) out.badges.push(b);
    }
    return out;
  }

  // The set-up is one transaction signed by this address: this code uploaded with every "authorizes" switch on, then
  // initialize, on an address with no records. Its id and height are saved in the settings, so pages can check it.
  _requireCleanStart(): void {
    const meta = System.getContractMetadata(this.contractId);
    System.require(
      meta != null && meta!.authorizes_call_contract && meta!.authorizes_transaction_application && meta!.authorizes_upload_contract,
      "upload the game with all three 'authorizes' options on, so its key can never act for it"
    );
    const empty = new Uint8Array(0);
    System.require(
      this.players.getNext(empty) == null && this.badges.getNext(empty) == null && this.scores.getNext(empty) == null &&
      this.boards.getNext(empty) == null && this.ranks.getNext(empty) == null,
      "this address already holds data from other code: set up a game on a NEW, empty account"
    );
  }

  // ---------- set up ----------

  initialize(args: gamekit.initialize_args): gamekit.empty_object {
    const s = this.settings.get()!;
    System.require(s.owner.length == 0, "already set up");
    System.require(this._signedByContractKey(), "set up needs the game address's own signature (the deploy transaction)");
    this._requireCleanStart();
    System.require(plainText(args.name, 1, 40), "name: 1 to 40 plain characters");
    System.require(isAddress(args.owner) && !Arrays.equal(args.owner, this.contractId), "owner must be another Koinos address, not the game itself");
    const n = new gamekit.settings();
    n.name = args.name;
    n.owner = args.owner;
    n.template = TEMPLATE;
    n.owner_scores = args.owner_scores;
    n.max_score = args.max_score;
    n.setup_transaction = System.getTransactionField("id")!.bytes_value;
    n.setup_height = this._height();
    this.settings.put(n);
    this._settingsEvent(n, new Uint8Array(0));
    return new gamekit.empty_object();
  }

  // ---------- players ----------

  check_in(args: gamekit.player_args): gamekit.player {
    this._ready();
    this._requirePlayer(args.player);
    this._requireAuthority(args.player, "player");
    const s = this._ready();
    const day = this._now() / DAY_MS;
    const p = this.players.get(args.player)!;
    const isNew = p.checkins == 0;
    if (isNew) p.first_day = day;
    else System.require(day > p.last_day, "already checked in today (UTC): come back tomorrow");
    p.streak = p.checkins > 0 && day == p.last_day + 1 ? p.streak + 1 : 1;
    p.checkins += 1;
    p.last_day = day;
    if (p.streak > p.best_streak) p.best_streak = p.streak;
    for (let id: u32 = 1; id <= STREAK_BADGES; id++) {
      if (p.streak >= STREAK_MARKS[id - 1]) p.badges |= bit(id);
    }
    this.players.put(args.player, p);
    if (isNew) {
      s.players += 1;
      this.settings.put(s);
    }
    const e = new gamekit.check_in_event();
    e.player = args.player;
    e.day = day;
    e.streak = p.streak;
    e.badges = p.badges;
    System.event("gamekit.check_in_event", Protobuf.encode(e, gamekit.check_in_event.encode), [args.player]);
    return p;
  }

  post_score(args: gamekit.score_args): gamekit.entry {
    this._requirePlayer(args.player);
    if (this._ready().owner_scores) this._requireOwner();
    else this._requireAuthority(args.player, "player");
    const s = this._ready();
    System.require(args.score > 0, "score must be more than 0");
    System.require(s.max_score == 0 || args.score <= s.max_score, "score is above this game's highest score (" + s.max_score.toString() + ")");
    const key = scoreKey(args.board, args.player);
    const best = this.scores.get(key)!;
    System.require(args.score > best.score, "not higher than this wallet's best on this board");
    const entry = makeEntry(args.player, args.score, this._now());

    // the top 10, best first; on a tie the earlier score keeps its place
    const bk = boardKey(args.board);
    const b = this.boards.get(bk)!;
    const kept = new Array<gamekit.entry>();
    for (let i = 0; i < b.entries.length; i++) {
      if (!Arrays.equal(b.entries[i].player, args.player)) kept.push(b.entries[i]);
    }
    let pos = kept.length;
    for (let i = 0; i < kept.length; i++) {
      if (kept[i].score < args.score) { pos = i; break; }
    }
    let rank: u32 = 0;
    const top = new Array<gamekit.entry>();
    for (let i = 0; i < kept.length && top.length < BOARD_SIZE; i++) {
      if (i == pos) top.push(entry);
      if (top.length < BOARD_SIZE) top.push(kept[i]);
    }
    if (pos == kept.length && top.length < BOARD_SIZE) top.push(entry);
    if (pos < BOARD_SIZE) rank = u32(pos + 1);
    b.board = args.board;
    b.entries = top;
    if (best.score > 0) this.ranks.remove(rankKey(args.board, best));
    this.ranks.put(rankKey(args.board, entry), new gamekit.empty_object());
    this.scores.put(key, entry);
    this.boards.put(bk, b);
    const e = new gamekit.score_event();
    e.board = args.board;
    e.player = args.player;
    e.score = args.score;
    e.rank = rank;
    System.event("gamekit.score_event", Protobuf.encode(e, gamekit.score_event.encode), [args.player]);
    return entry;
  }

  // ---------- owner: boards ----------

  clear_score(args: gamekit.board_player_args): gamekit.board {
    this._requirePlayer(args.player);
    this._requireOwner();
    const key = scoreKey(args.board, args.player);
    const old = this.scores.get(key)!;
    System.require(old.score > 0, "this wallet has no score on this board");
    this.scores.remove(key);
    this.ranks.remove(rankKey(args.board, old));
    // Refill the top 10 from every remaining best score, in order (AB-138: a clear left a hole that later scores
    // filled out of order). The ranks index is sorted, so this reads at most 10 records.
    const bk = boardKey(args.board);
    const b = new gamekit.board();
    b.board = args.board;
    let at = bk;
    while (b.entries.length < BOARD_SIZE) {
      const next = this.ranks.getNext(at);
      if (next == null || !Arrays.equal(next.key!.subarray(0, 8), bk)) break;
      const k = next.key!;
      b.entries.push(this.scores.get(scoreKey(args.board, k.subarray(24, 49)))!);
      at = k;
    }
    this.boards.put(bk, b);
    System.event("gamekit.clear_event", Protobuf.encode(args, gamekit.board_player_args.encode), [args.player]);
    return b;
  }

  // ---------- owner: badges ----------

  define_badge(args: gamekit.badge): gamekit.badge {
    this._requireOwner();
    System.require(args.id > STREAK_BADGES && args.id <= MAX_BADGE, "badge number must be 5 to 63 (1 to 4 are the streak badges)");
    System.require(plainText(args.name, 1, 30), "badge name: 1 to 30 plain characters");
    const b = makeBadge(args.id, args.name);
    this.badges.put(badgeKey(args.id), b);
    System.event("gamekit.badge_defined_event", Protobuf.encode(b, gamekit.badge.encode), []);
    return b;
  }

  set_badge(args: gamekit.badge_award_args): gamekit.player {
    this._requirePlayer(args.player);
    this._requireOwner();
    System.require(args.id > STREAK_BADGES && args.id <= MAX_BADGE, "only badges 5 to 63 are given by the owner (streak badges are earned)");
    System.require(this.badges.get(badgeKey(args.id))!.id == args.id, "name this badge first (define_badge)");
    const p = this.players.get(args.player)!;
    const has = (p.badges & bit(args.id)) != 0;
    System.require(has != args.on, args.on ? "this wallet already has that badge" : "this wallet does not have that badge");
    if (args.on) p.badges |= bit(args.id);
    else p.badges &= ~bit(args.id);
    this.players.put(args.player, p);
    const e = new gamekit.badge_event();
    e.player = args.player;
    e.id = args.id;
    e.on = args.on;
    System.event("gamekit.badge_event", Protobuf.encode(e, gamekit.badge_event.encode), [args.player]);
    return p;
  }

  // ---------- owner role ----------

  propose_owner(args: gamekit.address): gamekit.settings {
    const s = this._requireOwner();
    const prev = s.pending_owner;
    if (args.value.length > 0) {
      System.require(isAddress(args.value) && !Arrays.equal(args.value, this.contractId), "owner must be another Koinos address, not the game itself");
      s.pending_owner = args.value;
    } else s.pending_owner = new Uint8Array(0);
    this.settings.put(s);
    this._settingsEvent(s, prev);
    return s;
  }

  accept_owner(): gamekit.settings {
    const offered = this._ready().pending_owner;
    System.require(offered.length > 0, "no owner offer");
    this._requireAuthority(offered, "offered owner");
    const s = this._ready();
    System.require(Arrays.equal(s.pending_owner, offered), "the owner offer changed: try again");
    const old = s.owner;
    s.owner = s.pending_owner;
    s.pending_owner = new Uint8Array(0);
    this.settings.put(s);
    this._settingsEvent(s, old);
    return s;
  }

  // ---------- sealed ----------

  // Uploaded with all three authorizes_* switches on, so the chain asks this contract, and the answer is always no:
  // nobody can upload new code, call contracts or send transactions as the game.
  authorize(args: authority.authorize_arguments): authority.authorize_result {
    return new authority.authorize_result(false);
  }

  // true if the transaction carries a signature by this contract's own key (as in the community polls contract)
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
