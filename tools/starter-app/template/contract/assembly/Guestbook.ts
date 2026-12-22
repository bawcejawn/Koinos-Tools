// A guestbook: anyone leaves a message under their own name. It holds no coins.
// Change this file and ../messages.js, then run `npm run contract:deploy`.
import { Protobuf, Storage, System, authority } from "@koinos/sdk-as";
import { guestbook } from "./proto";

const MAX_MESSAGE: i32 = 200;
const MAX_READ: u64 = 20; // a read has a compute limit too: never "return everything"

export class Guestbook {
  contractId: Uint8Array = System.getContractId();

  // Each kind of record has its own number (0, 1, ...). Never reuse one for something else.
  counter: Storage.Obj<guestbook.counter> = new Storage.Obj(
    this.contractId, 0, guestbook.counter.decode, guestbook.counter.encode, () => new guestbook.counter()
  );
  entries: Storage.Map<string, guestbook.entry> = new Storage.Map(
    this.contractId, 1, guestbook.entry.decode, guestbook.entry.encode, null
  );

  sign(args: guestbook.sign_args): guestbook.entry {
    // 1. Check everything that was sent. A field nobody filled in is empty here (length 0), so check the length.
    System.require(args.signer.length == 25, "signer must be a Koinos address");
    System.require(args.message.length > 0, "the message is empty");
    System.require(args.message.length <= MAX_MESSAGE, "the message is too long (200 characters at most)");
    // 2. Check who asks. Without this anyone could write under your name. The caller is empty when a person's own
    //    transaction calls; it is a contract's address when another contract does.
    System.require(System.getCaller().caller.length == 0, "call the guestbook directly");
    System.requireAuthority(authority.authorization_type.contract_call, args.signer);
    // 3. Only then change anything.
    const count = this.counter.get()!;
    const entry = new guestbook.entry();
    entry.id = count.value;
    entry.signer = args.signer;
    entry.message = args.message;
    entry.time = System.getHeadInfo().head_block_time; // milliseconds
    this.entries.put(entry.id.toString(), entry);
    count.value += 1;
    this.counter.put(count);
    // An event lets apps and explorers follow along. Name it after its message, or it can't be read back.
    System.event("guestbook.entry", Protobuf.encode(entry, guestbook.entry.encode), [entry.signer]);
    return entry;
  }

  get_latest(args: guestbook.latest_args): guestbook.latest {
    const out = new guestbook.latest();
    out.total = this.counter.get()!.value;
    let left: u64 = args.limit == 0 || <u64>args.limit > MAX_READ ? MAX_READ : args.limit;
    for (let id = out.total; id > 0 && left > 0; id--, left--) {
      const entry = this.entries.get((id - 1).toString());
      if (entry) out.entries.push(entry);
    }
    return out;
  }
}
