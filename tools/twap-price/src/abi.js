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
