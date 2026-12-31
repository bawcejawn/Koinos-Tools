// The Big Dig token (template "koinos-tools-dig-token/1"). MIT licensed.
//
// Tokens are found by digging in the game, moved to the player's own wallet, and spent in the game. Rules:
//  - There is NO way to sell or send them: no transfer, no approve, and no code that moves a balance between wallets.
//  - At most 1 billion, on a fixed release curve: every 5 years half of what is left, so 75% by year 10. A list of finds
//    above the curve is refused, whoever signed it.
//  - The game posts a list of finds (its Merkle root and total). It counts only when enough independent checkers signed
//    it. The signed text holds the chain, this contract, the list's number, the root and the total, so a signature works
//    once, here only.
//  - Lists hold running totals per player. A claim mints only what is new for that player, to that player, so a claim
//    can be sent by anyone, any time, and twice does nothing. All claims together never pass the posted total.
//  - Spending burns, for good. The player's key signs the spend itself (chain, contract, amount, item, its number and a time limit), so
//    each signature works once. Anyone may send it and pay the Mana, and no code of the player's ever runs in that
//    transaction: a wallet that pays for strangers must never run a stranger's contract. Only the key of the address itself can spend.
//  - No owner. Nobody can pause it, take a share or change the curve. The checkers can only replace each other, by the
//    same number of signatures. If they stop, the last list still pays out.
//  - No stored lock: every call makes all its checks before its first write, and calls no other contract after one.
//  - SEALED: nobody can upload new code to it, call contracts or send transactions as the token.

import { System, Storage, Protobuf, Arrays, Crypto, StringBytes, authority, value } from "@koinos/sdk-as";
import { dig } from "./proto";

export const TEMPLATE = "koinos-tools-dig-token/1";

const SUPPLY: u64 = 100000000000000000;   // 1,000,000,000 tokens with 8 decimals
const HALF_MS: u64 = 157680000000;        // 5 years of 365 days: half of what is left comes out
const STEPS: u64 = 60;                    // steps in each half, a straight line between them
const STEP_MS: u64 = 2628000000;
const MAX_CHECKERS: i32 = 9;
const MAX_PROOF: i32 = 32 * 40;

// What is out after each step of the first 5 years: floor(SUPPLY * (1 - 2^(-step / 60))).
const CURVE: u64[] = [
  0, 1148597964710386, 2284003156575404, 3406367107515444, 4515839608958344,
  5612568731830650, 6696700846319258, 7768380641406078, 8827751144178319, 9874953738916975,
  10910128185966069, 11933412640385155, 12944943670387586, 13944856275566994, 14933283904914430,
  15910358474628545, 16876210385721222, 17830968541420971, 18774760364376447, 19707711813662353,
  20629947401590026, 21541590210324926, 22442761908313268, 23333582766519971, 24214171674480095,
  25084646156165925, 25945122385671787, 26795715202718728, 27636538127981096, 28467703378237082,
  29289321881345247, 30101503291049028, 30904356001611195, 31697987162280224, 32482502691590500,
  33258007291498281, 34024604461355287, 34782396511721787, 35531484578021040, 36271968634036892,
  37003947505256341, 37727518882058854, 38442779332754185, 39149824316470452, 39848748195894167,
  40539644249863946, 41222604685819564, 41897720652108019, 42565082250148249, 43224778546456131,
  43876897584531350, 44521526396607749, 45158751015268701, 45788656484929081, 46411326873185341,
  47026845282035236, 47635293858968664, 48236753807931124, 48831305400161254, 49419027984903875,
  50000000000000000,
];

const INFO_SPACE_ID = 0;
const STATE_SPACE_ID = 1;
const BALANCES_SPACE_ID = 2; // wallet -> tokens now
const CLAIMED_SPACE_ID = 3;  // wallet -> everything ever moved to it
const COMMITS_SPACE_ID = 4;  // game wallet -> the newest round it locked
const SPENDS_SPACE_ID = 5;   // wallet -> its newest spend

// The most that may be out `ms` after the start. Always a little under the true curve: the curve bends down, so a
// straight line between two of its points is below it, and every division rounds down.
export function allowedAfter(ms: u64): u64 {
  const half = ms / HALF_MS;
  if (half >= 57) return SUPPLY - 1; // 285 years on; less than one unit is left
  const left = half == 0 ? SUPPLY : (SUPPLY >> half) + 1;
  const rest = ms % HALF_MS;
  const i = i32(rest / STEP_MS);
  const from = CURVE[i];
  const out = from + ((CURVE[i + 1] - from) / STEP_MS) * (rest % STEP_MS);
  return SUPPLY - left + (out >> half);
}

function isAddress(a: Uint8Array): bool {
  return a.length == 25 && a[0] == 0;
}

function plainText(t: string, max: i32): bool {
  if (t.length < 1 || t.length > max) return false;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c < 32 || c > 126) return false;
  }
  return true;
}

function join(parts: Uint8Array[]): Uint8Array {
  let size = 0;
  for (let i = 0; i < parts.length; i++) size += parts[i].length;
  const out = new Uint8Array(size);
  let at = 0;
  for (let i = 0; i < parts.length; i++) {
    out.set(parts[i], at);
    at += parts[i].length;
  }
  return out;
}

function number(n: u64): Uint8Array {
  const b = new Uint8Array(8);
  for (let i = 0; i < 8; i++) b[i] = u8((n >> (u64(56) - u64(i) * 8)) & 0xff);
  return b;
}

function byte(n: u8): Uint8Array {
  const b = new Uint8Array(1);
  b[0] = n;
  return b;
}

// sha256 as a multihash (0x12 0x20 + 32 bytes), the form recoverPublicKey takes
function multihash(data: Uint8Array): Uint8Array {
  return System.hash(Crypto.multicodec.sha2_256, data)!;
}

function sha256(data: Uint8Array): Uint8Array {
  return multihash(data).slice(2);
}

function before(a: Uint8Array, b: Uint8Array): bool {
  for (let i = 0; i < 32; i++) {
    if (a[i] != b[i]) return a[i] < b[i];
  }
  return true;
}

function num(v: u64): dig.uint64 {
  const n = new dig.uint64();
  n.value = v;
  return n;
}

export class DigToken {
  contractId: Uint8Array = System.getContractId();

  info: Storage.Obj<dig.info> = new Storage.Obj(
    this.contractId, INFO_SPACE_ID, dig.info.decode, dig.info.encode, () => new dig.info()
  );
  state: Storage.Obj<dig.state> = new Storage.Obj(
    this.contractId, STATE_SPACE_ID, dig.state.decode, dig.state.encode, () => new dig.state()
  );
  balances: Storage.Map<Uint8Array, dig.uint64> = new Storage.Map(
    this.contractId, BALANCES_SPACE_ID, dig.uint64.decode, dig.uint64.encode, () => new dig.uint64()
  );
  claimed: Storage.Map<Uint8Array, dig.uint64> = new Storage.Map(
    this.contractId, CLAIMED_SPACE_ID, dig.uint64.decode, dig.uint64.encode, () => new dig.uint64()
  );

  commits: Storage.Map<Uint8Array, dig.commit> = new Storage.Map(
    this.contractId, COMMITS_SPACE_ID, dig.commit.decode, dig.commit.encode, () => new dig.commit()
  );

  spends: Storage.Map<Uint8Array, dig.spend> = new Storage.Map(
    this.contractId, SPENDS_SPACE_ID, dig.spend.decode, dig.spend.encode, () => new dig.spend()
  );

  // ---------- helpers ----------

  _ready(): dig.info {
    const s = this.info.get()!;
    System.require(s.threshold > 0, "this token is not set up yet");
    return s;
  }

  _allowed(s: dig.info): u64 {
    const now = System.getHeadInfo().head_block_time;
    return now > s.start ? allowedAfter(now - s.start) : 0;
  }

  _requirePlayer(a: Uint8Array): void {
    System.require(isAddress(a) && !Arrays.equal(a, this.contractId), "player must be a Koinos address");
  }

  _requireCheckers(list: Uint8Array[], threshold: u32): void {
    System.require(list.length >= 1 && list.length <= MAX_CHECKERS, "1 to 9 checkers");
    System.require(threshold <= u32(list.length) && threshold * 2 > u32(list.length), "more than half of the checkers must sign");
    for (let i = 0; i < list.length; i++) {
      System.require(isAddress(list[i]) && !Arrays.equal(list[i], this.contractId), "every checker must be a Koinos address");
      for (let j = 0; j < i; j++) System.require(!Arrays.equal(list[i], list[j]), "the same checker is listed twice");
    }
  }

  // Counts each checker once, however many signatures they sent.
  _requireSigned(s: dig.info, action: string, post: u64, rest: Uint8Array, signatures: dig.signature[]): void {
    System.require(signatures.length <= MAX_CHECKERS, "too many signatures");
    const text = multihash(join([StringBytes.stringToBytes(TEMPLATE + ":" + action), System.getChainId(), this.contractId, number(post), rest]));
    const signed = new Array<bool>(s.checkers.length).fill(false);
    let count: u32 = 0;
    for (let i = 0; i < signatures.length; i++) {
      if (signatures[i].value.length != 65) continue;
      const key = System.recoverPublicKey(signatures[i].value, text);
      if (!key) continue;
      const who = Crypto.addressFromPublicKey(key!);
      for (let j = 0; j < s.checkers.length; j++) {
        if (signed[j] || !Arrays.equal(who, s.checkers[j])) continue;
        signed[j] = true;
        count++;
      }
    }
    System.require(count >= s.threshold, "signed by " + count.toString() + " checkers, " + s.threshold.toString() + " needed");
  }

  // ---------- reads ----------

  name(): dig.str {
    const r = new dig.str();
    r.value = this.info.get()!.name;
    return r;
  }

  symbol(): dig.str {
    const r = new dig.str();
    r.value = this.info.get()!.symbol;
    return r;
  }

  decimals(): dig.uint32 {
    const r = new dig.uint32();
    r.value = 8;
    return r;
  }

  total_supply(): dig.uint64 {
    const s = this.state.get()!;
    return num(s.minted - s.burned);
  }

  balance_of(args: dig.balance_of_args): dig.uint64 {
    return this.balances.get(args.owner)!;
  }

  claimed_by(args: dig.player_args): dig.uint64 {
    return this.claimed.get(args.player)!;
  }

  get_info(): dig.info {
    return this.info.get()!;
  }

  get_state(): dig.state {
    const s = this.state.get()!;
    s.allowed = this._allowed(this._ready());
    return s;
  }

  spends_by(args: dig.player_args): dig.spend {
    return this.spends.get(args.player)!;
  }

  get_commit(args: dig.commit_of_args): dig.commit {
    return this.commits.get(args.by)!;
  }

  // ---------- set up ----------

  // One transaction signed by this address: this code uploaded with every "authorizes" switch on, then initialize, on
  // an address with no records. Its id and height are saved, so a page can check it.
  initialize(args: dig.initialize_args): dig.empty_object {
    System.require(this.info.get()!.threshold == 0, "already set up");
    System.require(this._signedByContractKey(), "set up needs the token address's own signature (the deploy transaction)");
    const meta = System.getContractMetadata(this.contractId);
    System.require(
      meta != null && meta!.authorizes_call_contract && meta!.authorizes_transaction_application && meta!.authorizes_upload_contract,
      "upload the token with all three 'authorizes' options on, so its key can never act for it"
    );
    const empty = new Uint8Array(0);
    const old = this.state.get()!;
    System.require(
      this.balances.getNext(empty) == null && this.claimed.getNext(empty) == null && this.commits.getNext(empty) == null && this.spends.getNext(empty) == null &&
      old.posts == 0 && old.found == 0 && old.minted == 0 && old.burned == 0,
      "this address already holds data from other code: set up the token on a NEW, empty account"
    );
    System.require(plainText(args.name, 32), "name: 1 to 32 plain characters");
    System.require(plainText(args.symbol, 10), "symbol: 1 to 10 plain characters");
    this._requireCheckers(args.checkers, args.threshold);
    const head = System.getHeadInfo();
    System.require(head.head_block_time > 0 && head.head_topology!.height > 0, "no block time");
    const s = new dig.info();
    s.name = args.name;
    s.symbol = args.symbol;
    s.checkers = args.checkers;
    s.threshold = args.threshold;
    s.template = TEMPLATE;
    s.start = head.head_block_time;
    s.setup_transaction = System.getTransactionField("id")!.bytes_value;
    s.setup_height = head.head_topology!.height;
    this.info.put(s);
    System.event("dig.checkers_event", Protobuf.encode(s, dig.info.encode), s.checkers);
    return new dig.empty_object();
  }

  // ---------- checkers ----------

  post(args: dig.post_args): dig.state {
    const info = this._ready();
    const s = this.state.get()!;
    System.require(args.post == s.posts + 1, "the next list is number " + (s.posts + 1).toString());
    System.require(args.root.length == 32, "root must be 32 bytes");
    System.require(args.found >= s.found, "what was found can never go down");
    const allowed = this._allowed(info);
    System.require(args.found <= allowed, "above the release curve");
    this._requireSigned(info, "post", args.post, join([args.root, number(args.found)]), args.signatures);
    s.posts = args.post;
    s.root = args.root;
    s.found = args.found;
    s.allowed = 0;
    this.state.put(s);
    const e = new dig.post_event();
    e.post = args.post;
    e.root = args.root;
    e.found = args.found;
    System.event("dig.post_event", Protobuf.encode(e, dig.post_event.encode), []);
    s.allowed = allowed;
    return s;
  }

  change_checkers(args: dig.change_args): dig.info {
    const info = this._ready();
    const s = this.state.get()!;
    System.require(args.post == s.posts + 1, "the next number is " + (s.posts + 1).toString());
    this._requireCheckers(args.checkers, args.threshold);
    this._requireSigned(info, "checkers", args.post, join([number(args.threshold), join(args.checkers)]), args.signatures);
    s.posts = args.post;
    this.state.put(s);
    info.checkers = args.checkers;
    info.threshold = args.threshold;
    this.info.put(info);
    System.event("dig.checkers_event", Protobuf.encode(info, dig.info.encode), info.checkers);
    return info;
  }

  // Only a record: it moves nothing, and each game wallet has its own numbers. The checkers follow one game wallet, and
  // take a round's list only from here, so a list can't be changed or taken back once its luck is known.
  commit_round(args: dig.commit_args): dig.commit {
    this._ready();
    this._requirePlayer(args.by);
    // Only a direct call: another contract the wallet called can't lock a round for it.
    System.require(System.getCaller().caller.length == 0, "the game wallet must call this directly");
    System.require(System.checkAuthority(authority.authorization_type.contract_call, args.by), "not signed by the game wallet");
    System.require(args.root.length == 32, "root must be 32 bytes");
    const last = this.commits.get(args.by)!;
    System.require(args.round == last.round + 1, "the next round is number " + (last.round + 1).toString());
    const c = new dig.commit();
    c.by = args.by;
    c.round = args.round;
    c.root = args.root;
    c.height = System.getHeadInfo().head_topology!.height;
    this.commits.put(args.by, c);
    System.event("dig.commit_event", Protobuf.encode(c, dig.commit.encode), [args.by]);
    return c;
  }

  // ---------- players ----------

  claim(args: dig.claim_args): dig.uint64 {
    this._ready();
    this._requirePlayer(args.player);
    const s = this.state.get()!;
    System.require(s.root.length == 32, "no list of finds yet");
    System.require(args.proof.length % 32 == 0 && args.proof.length <= MAX_PROOF, "bad proof");
    let h = sha256(join([byte(0), this.contractId, args.player, number(args.found)]));
    for (let i = 0; i < args.proof.length; i += 32) {
      const other = args.proof.slice(i, i + 32);
      h = sha256(before(h, other) ? join([byte(1), h, other]) : join([byte(1), other, h]));
    }
    System.require(Arrays.equal(h, s.root), "these finds are not in the newest list: load it again");
    const had = this.claimed.get(args.player)!.value;
    System.require(args.found > had, "nothing new to move");
    const fresh = args.found - had;
    System.require(fresh <= s.found - s.minted, "more than was found");
    s.minted += fresh;
    this.state.put(s);
    this.claimed.put(args.player, num(args.found));
    this.balances.put(args.player, num(this.balances.get(args.player)!.value + fresh));
    const e = new dig.mint_event();
    e.to = args.player;
    e.value = fresh;
    System.event("koinos.contracts.token.mint_event", Protobuf.encode(e, dig.mint_event.encode), [args.player]);
    return num(fresh);
  }

  burn(args: dig.burn_args): dig.empty_object {
    this._ready();
    this._requirePlayer(args.from);
    System.require(args.value > 0, "spend more than 0");
    const last = this.spends.get(args.from)!.spend;
    System.require(args.spend == last + 1, "this player's next spend is number " + (last + 1).toString());
    System.require(System.getHeadInfo().head_block_time <= args.until, "this spend is too old");
    System.require(args.signature.length == 65, "not signed by the player");
    const text = multihash(join([
      StringBytes.stringToBytes(TEMPLATE + ":burn"), System.getChainId(), this.contractId, args.from, number(args.value), number(args.item), number(args.spend), number(args.until),
    ]));
    const key = System.recoverPublicKey(args.signature, text);
    System.require(key != null && Arrays.equal(Crypto.addressFromPublicKey(key!), args.from), "not signed by the player");
    const has = this.balances.get(args.from)!.value;
    System.require(has >= args.value, "not enough tokens");
    const sp = new dig.spend();
    sp.spend = args.spend;
    sp.value = args.value;
    sp.item = args.item;
    this.spends.put(args.from, sp);
    const s = this.state.get()!;
    s.burned += args.value;
    this.state.put(s);
    this.balances.put(args.from, num(has - args.value));
    const e = new dig.burn_event();
    e.from = args.from;
    e.value = args.value;
    System.event("koinos.contracts.token.burn_event", Protobuf.encode(e, dig.burn_event.encode), [args.from]);
    return new dig.empty_object();
  }

  // ---------- sealed ----------

  // Uploaded with all three authorizes_* switches on, so the chain asks this contract, and the answer is always no:
  // nobody can upload new code, call contracts or send transactions as the token.
  authorize(args: authority.authorize_arguments): authority.authorize_result {
    return new authority.authorize_result(false);
  }

  // true if the transaction carries a signature by this contract's own key (as in the game kit contract)
  _signedByContractKey(): bool {
    const idField = System.getTransactionField("id");
    if (!idField || idField.bytes_value.length == 0) return false;
    const id = idField.bytes_value;
    const sigField = System.getTransactionField("signatures");
    if (!sigField || !sigField.message_value || !sigField.message_value!.value) return false;
    const sigs = Protobuf.decode<value.list_type>(sigField.message_value!.value!, value.list_type.decode);
    for (let i = 0; i < sigs.values.length; i++) {
      const sig = sigs.values[i].bytes_value;
      if (sig.length != 65) continue;
      const pub = System.recoverPublicKey(sig, id);
      if (pub && Arrays.equal(Crypto.addressFromPublicKey(pub), this.contractId)) return true;
    }
    return false;
  }
}
