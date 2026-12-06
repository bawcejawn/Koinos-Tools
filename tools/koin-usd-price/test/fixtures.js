// Real answers from Koinos mainnet, captured 2026-12-06 (read only): the four KOIN/stablecoin pools.
const AFP = '17JXKTCKbhAemkUnU7414frEXBj2X6DebR';
const GET_POOL = 1544779537;
const GET_TOKENS = 0x7d5b5ed7;
const GET_RESERVES = 0x6d0c5abf;
const USDT_PAIR = 'ChkAEGpqf_pwf7znl1R8btCdpOlEEigi1F3oEhkAWrG7DutiUIS3gYyjz82aGDNnN76l-vLA';
const USDC_PAIR = 'ChkAWrG7DutiUIS3gYyjz82aGDNnN76l-vLAEhkA59A8mf2_Cd4yOG2a0nU4fQUNWK06Ojh0';

// [contract, entry point, args] -> result
export const REAL = Object.freeze([
  [AFP, GET_POOL, USDT_PAIR, 'CAESGQAQamp_-nB_vOeXVHxu0J2k6UQSKCLUXegaGQBasbsO62JQhLeBjKPPzZoYM2c3vqX68sAgufyKqkQoiquH9eMiMKwCOOgHQO-ImqenBEjO5RlQroKhIg=='],
  [AFP, GET_POOL, USDC_PAIR, 'CAESGQBasbsO62JQhLeBjKPPzZoYM2c3vqX68sAaGQDn0DyZ_b8J3jI4bZrSdTh9BQ1YrTo6OHQgir2-8s8nKNSFobdOMKwCOOgHQK7Ryub1BEis0dqWAVC44RM='],
  ['1E8AjPZxKLJGFouXtNNkPcYxAgsTh4AUTN', GET_TOKENS, '', 'ChkAWrG7DutiUIS3gYyjz82aGDNnN76l-vLAEhkAEGpqf_pwf7znl1R8btCdpOlEEigi1F3o'],
  ['1E8AjPZxKLJGFouXtNNkPcYxAgsTh4AUTN', GET_RESERVES, '', 'ChU5NzM2MTAyNTA4NjM4OTUxMjk2NjYQ1Kbf1KAHGMPvqcoOILjH_MqkNA=='],
  ['19ygpmxRiM9zU7yiVc9wnbtHEK4Aa6s2gL', GET_TOKENS, '', 'ChkAWrG7DutiUIS3gYyjz82aGDNnN76l-vLAEhkA59A8mf2_Cd4yOG2a0nU4fQUNWK06Ojh0'],
  ['19ygpmxRiM9zU7yiVc9wnbtHEK4Aa6s2gL', GET_RESERVES, '', 'ChczNjQwMzg5NTU0NjAxMDQ1NzEzOTgzMhD8svjfrSwY0qOgk1kg5pHYyqQ0'],
]);

/** A fetch that answers from REAL (or `answers`), and refuses anything else. calls are kept. */
export function fixtureFetch({ answers = REAL, chainId = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==', fail = [] } = {}) {
  const calls = [];
  const norm = (a) => String(a ?? '').replace(/=+$/, '');
  const fetchFn = async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    calls.push({ method, params });
    let body;
    if (method === 'chain.get_chain_id') body = { result: { chain_id: chainId } };
    else if (method === 'chain.read_contract' && !fail.includes(params.contract_id)) {
      const hit = answers.find(([c, e, a]) => c === params.contract_id && e === params.entry_point && norm(a) === norm(params.args));
      body = hit ? { result: { result: hit[3] } } : { error: { message: 'contract does not exist' } };
    } else body = { error: { message: 'unexpected call' } };
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ jsonrpc: '2.0', id: 1, ...body }) };
  };
  return { fetchFn, calls };
}
