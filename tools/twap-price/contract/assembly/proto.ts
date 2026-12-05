// Protobuf messages of the reference price feed, written by hand so the build needs no protoc download.
// They match standards/twap-price/price-feed.proto field for field (a test checks the field numbers).
import { Reader, Writer } from "as-proto";

export namespace feed {
  // get_price_observation arguments: the pair asked about, in either order.
  export class pair_arguments {
    static encode(message: pair_arguments, writer: Writer): void {
      if (message.token_a.length != 0) { writer.uint32(10); writer.bytes(message.token_a); }
      if (message.token_b.length != 0) { writer.uint32(18); writer.bytes(message.token_b); }
    }

    static decode(reader: Reader, length: i32): pair_arguments {
      const end: usize = length < 0 ? reader.end : reader.ptr + length;
      const message = new pair_arguments();
      while (reader.ptr < end) {
        const tag = reader.uint32();
        switch (tag >>> 3) {
          case 1: message.token_a = reader.bytes(); break;
          case 2: message.token_b = reader.bytes(); break;
          default: reader.skipType(tag & 7); break;
        }
      }
      return message;
    }

    token_a: Uint8Array;
    token_b: Uint8Array;

    constructor(token_a: Uint8Array = new Uint8Array(0), token_b: Uint8Array = new Uint8Array(0)) {
      this.token_a = token_a;
      this.token_b = token_b;
    }
  }

  export class set_reserves_arguments {
    static encode(message: set_reserves_arguments, writer: Writer): void {
      if (message.reserve_a != 0) { writer.uint32(8); writer.uint64(message.reserve_a); }
      if (message.reserve_b != 0) { writer.uint32(16); writer.uint64(message.reserve_b); }
    }

    static decode(reader: Reader, length: i32): set_reserves_arguments {
      const end: usize = length < 0 ? reader.end : reader.ptr + length;
      const message = new set_reserves_arguments();
      while (reader.ptr < end) {
        const tag = reader.uint32();
        switch (tag >>> 3) {
          case 1: message.reserve_a = reader.uint64(); break;
          case 2: message.reserve_b = reader.uint64(); break;
          default: reader.skipType(tag & 7); break;
        }
      }
      return message;
    }

    reserve_a: u64;
    reserve_b: u64;

    constructor(reserve_a: u64 = 0, reserve_b: u64 = 0) {
      this.reserve_a = reserve_a;
      this.reserve_b = reserve_b;
    }
  }

  // The standard's result. Totals are 128-bit numbers split in two: total = hi * 2^64 + lo.
  export class price_observation {
    static encode(message: price_observation, writer: Writer): void {
      if (message.price_a_hi != 0) { writer.uint32(8); writer.uint64(message.price_a_hi); }
      if (message.price_a_lo != 0) { writer.uint32(16); writer.uint64(message.price_a_lo); }
      if (message.price_b_hi != 0) { writer.uint32(24); writer.uint64(message.price_b_hi); }
      if (message.price_b_lo != 0) { writer.uint32(32); writer.uint64(message.price_b_lo); }
      if (message.time_s != 0) { writer.uint32(40); writer.uint64(message.time_s); }
      if (message.token_a.length != 0) { writer.uint32(50); writer.bytes(message.token_a); }
      if (message.token_b.length != 0) { writer.uint32(58); writer.bytes(message.token_b); }
      if (message.reserve_a != 0) { writer.uint32(64); writer.uint64(message.reserve_a); }
      if (message.reserve_b != 0) { writer.uint32(72); writer.uint64(message.reserve_b); }
    }

    static decode(reader: Reader, length: i32): price_observation {
      const end: usize = length < 0 ? reader.end : reader.ptr + length;
      const message = new price_observation();
      while (reader.ptr < end) {
        const tag = reader.uint32();
        switch (tag >>> 3) {
          case 1: message.price_a_hi = reader.uint64(); break;
          case 2: message.price_a_lo = reader.uint64(); break;
          case 3: message.price_b_hi = reader.uint64(); break;
          case 4: message.price_b_lo = reader.uint64(); break;
          case 5: message.time_s = reader.uint64(); break;
          case 6: message.token_a = reader.bytes(); break;
          case 7: message.token_b = reader.bytes(); break;
          case 8: message.reserve_a = reader.uint64(); break;
          case 9: message.reserve_b = reader.uint64(); break;
          default: reader.skipType(tag & 7); break;
        }
      }
      return message;
    }

    price_a_hi: u64 = 0;
    price_a_lo: u64 = 0;
    price_b_hi: u64 = 0;
    price_b_lo: u64 = 0;
    time_s: u64 = 0;
    token_a: Uint8Array = new Uint8Array(0);
    token_b: Uint8Array = new Uint8Array(0);
    reserve_a: u64 = 0;
    reserve_b: u64 = 0;

    copy(): price_observation {
      const c = new price_observation();
      c.price_a_hi = this.price_a_hi; c.price_a_lo = this.price_a_lo;
      c.price_b_hi = this.price_b_hi; c.price_b_lo = this.price_b_lo;
      c.time_s = this.time_s;
      c.token_a = this.token_a; c.token_b = this.token_b;
      c.reserve_a = this.reserve_a; c.reserve_b = this.reserve_b;
      return c;
    }
  }

  // preview_accumulate arguments: the pure accumulator step, so tests can check it against the test vectors.
  export class preview_arguments {
    static encode(message: preview_arguments, writer: Writer): void {
      if (message.observation != null) {
        writer.uint32(10);
        writer.fork();
        price_observation.encode(message.observation!, writer);
        writer.ldelim();
      }
      if (message.now_s != 0) { writer.uint32(16); writer.uint64(message.now_s); }
    }

    static decode(reader: Reader, length: i32): preview_arguments {
      const end: usize = length < 0 ? reader.end : reader.ptr + length;
      const message = new preview_arguments();
      while (reader.ptr < end) {
        const tag = reader.uint32();
        switch (tag >>> 3) {
          case 1: message.observation = price_observation.decode(reader, reader.uint32()); break;
          case 2: message.now_s = reader.uint64(); break;
          default: reader.skipType(tag & 7); break;
        }
      }
      return message;
    }

    observation: price_observation | null = null;
    now_s: u64 = 0;
  }

  export class empty_object {
    static encode(message: empty_object, writer: Writer): void {}

    static decode(reader: Reader, length: i32): empty_object {
      const end: usize = length < 0 ? reader.end : reader.ptr + length;
      while (reader.ptr < end) reader.skipType(reader.uint32() & 7);
      return new empty_object();
    }
  }
}
