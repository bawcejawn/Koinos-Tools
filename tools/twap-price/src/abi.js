// koilib ABIs. PRICE_FEED_ABI is the standard itself (the same content as standards/twap-price/abi.json; a test
// checks): any contract that follows the standard can be read with it. REFERENCE_FEED_ABI adds the methods that
// exist only on the reference feed contract in tools/twap-price/contract/ (used by tests and the local chain demo).
const addr = { options: { '(koinos.btype)': 'ADDRESS' } };
const u64 = (id) => ({ type: 'uint64', id, options: { jstype: 'JS_STRING' } });

export const REFERENCE_FEED_ABI = {
  methods: {
    get_price_observation: {
      entry_point: 0xe7f0c49f,
      argument: 'feed.pair_arguments',
      return: 'feed.price_observation',
      read_only: true,
      description: 'Running price totals of a pair, carried forward to the current block',
    },
    preview_accumulate: {
      entry_point: 0x2dc56ede,
      argument: 'feed.preview_arguments',
      return: 'feed.price_observation',
      read_only: true,
      description: 'Reference feed only: one accumulator step on any input',
    },
    configure: {
      entry_point: 0x90d08e58,
      argument: 'feed.pair_arguments',
      return: 'feed.empty_object',
      read_only: false,
      description: 'Reference feed only: set the pair once (contract key)',
    },
    set_reserves: {
      entry_point: 0x567d318b,
      argument: 'feed.set_reserves_arguments',
      return: 'feed.empty_object',
      read_only: false,
      description: 'Reference feed only: set reserves (contract key)',
    },
  },
  koilib_types: {
    nested: {
      feed: {
        nested: {
          pair_arguments: {
            fields: { token_a: { type: 'bytes', id: 1, ...addr }, token_b: { type: 'bytes', id: 2, ...addr } },
          },
          set_reserves_arguments: { fields: { reserve_a: u64(1), reserve_b: u64(2) } },
          price_observation: {
            fields: {
              price_a_hi: u64(1),
              price_a_lo: u64(2),
              price_b_hi: u64(3),
              price_b_lo: u64(4),
              time_s: u64(5),
              token_a: { type: 'bytes', id: 6, ...addr },
              token_b: { type: 'bytes', id: 7, ...addr },
              reserve_a: u64(8),
              reserve_b: u64(9),
            },
          },
          preview_arguments: {
            fields: { observation: { type: 'price_observation', id: 1 }, now_s: u64(2) },
          },
          empty_object: { fields: {} },
        },
      },
    },
  },
};

// The standard only: one read method and its two messages.
export const PRICE_FEED_ABI = {
  methods: { get_price_observation: REFERENCE_FEED_ABI.methods.get_price_observation },
  koilib_types: {
    nested: {
      feed: {
        nested: {
          pair_arguments: REFERENCE_FEED_ABI.koilib_types.nested.feed.nested.pair_arguments,
          price_observation: REFERENCE_FEED_ABI.koilib_types.nested.feed.nested.price_observation,
        },
      },
    },
  },
};

// A Few Pools pool contract (v2 and later): only the two read methods this library uses, with the field numbers of
// its pool.proto (A-Few-Pools contracts/pool/build/pool-abi.json, commit 2b9d1c6e). get_oracle returns the same
// running totals as the standard's fields 1 to 5; get_pool gives the pool's own token order and reserves.
const afpPair = REFERENCE_FEED_ABI.koilib_types.nested.feed.nested.pair_arguments;
const obsFields = REFERENCE_FEED_ABI.koilib_types.nested.feed.nested.price_observation.fields;
export const AFP_POOL_ABI = {
  methods: {
    get_oracle: { entry_point: 0x36c62fcd, argument: 'pool.pair_arguments', return: 'pool.oracle_object', read_only: true },
    get_pool: { entry_point: 0x5c137711, argument: 'pool.pair_arguments', return: 'pool.pool_object', read_only: true },
  },
  koilib_types: {
    nested: {
      pool: {
        nested: {
          pair_arguments: afpPair,
          oracle_object: {
            fields: {
              price_a_hi: obsFields.price_a_hi, price_a_lo: obsFields.price_a_lo,
              price_b_hi: obsFields.price_b_hi, price_b_lo: obsFields.price_b_lo,
              time_s: obsFields.time_s,
            },
          },
          pool_object: {
            fields: {
              exists: { type: 'bool', id: 1 },
              token_a: { type: 'bytes', id: 2, ...addr },
              token_b: { type: 'bytes', id: 3, ...addr },
              reserve_a: u64(4),
              reserve_b: u64(5),
            },
          },
        },
      },
    },
  },
};
