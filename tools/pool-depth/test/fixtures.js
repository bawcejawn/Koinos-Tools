// Real answers from Koinos mainnet, captured 2026-12-06 (read only, through api.koinos.io):
// every A Few Pools KOIN pool, and the KoinDX pairs this tool reads (from its known pairs and the
// KOINDX-LP entries of the verified token list), plus two KoinDX pairs without KOIN.
const AFP = '17JXKTCKbhAemkUnU7414frEXBj2X6DebR';
const GET_POOL = 1544779537;
const GET_TOKENS = 2103140055;
const GET_RESERVES = 1829526207;

// get_pool(pair) for each A Few Pools pool that exists. Every other pair answered '' (no such pool).
const AFP_POOLS = [
  ['ChkAENkhMJcHUv9oer8IuCZYgNi3q2rCNepOEhkAWrG7DutiUIS3gYyjz82aGDNnN76l-vLA', 'CAESGQAQ2SEwlwdS_2h6vwi4JliA2LerasI16k4aGQBasbsO62JQhLeBjKPPzZoYM2c3vqX68sAggMivoCUogMivoCUwZDjoB0CAyK-gJQ=='],
  ['ChkABQqKph8yV4lQdlMhFPO-G6aS9SCmPzMjEhkAWrG7DutiUIS3gYyjz82aGDNnN76l-vLA', 'CAESGQAFCoqmHzJXiVB2UyEU874bppL1IKY_MyMaGQBasbsO62JQhLeBjKPPzZoYM2c3vqX68sAgmbGhBSiFwZ_W_CMwrAI46AdAien20w1IwD9QgenR4gM='],
  ['ChkAEGpqf_pwf7znl1R8btCdpOlEEigi1F3oEhkAWrG7DutiUIS3gYyjz82aGDNnN76l-vLA', 'CAESGQAQamp_-nB_vOeXVHxu0J2k6UQSKCLUXegaGQBasbsO62JQhLeBjKPPzZoYM2c3vqX68sAgufyKqkQoiquH9eMiMKwCOOgHQO-ImqenBEjO5RlQroKhIg=='],
  ['ChkAWrG7DutiUIS3gYyjz82aGDNnN76l-vLAEhkA59A8mf2_Cd4yOG2a0nU4fQUNWK06Ojh0', 'CAESGQBasbsO62JQhLeBjKPPzZoYM2c3vqX68sAaGQDn0DyZ_b8J3jI4bZrSdTh9BQ1YrTo6OHQgir2-8s8nKNSFobdOMKwCOOgHQK7Ryub1BEis0dqWAVC44RM='],
  ['ChkAS3y8HpaPx6T__mf3PPAKWvwz6t3U-9u9EhkAWrG7DutiUIS3gYyjz82aGDNnN76l-vLA', 'CAESGQBLfLwelo_HpP_-Z_c88Apa_DPq3dT7270aGQBasbsO62JQhLeBjKPPzZoYM2c3vqX68sAghubZlePE1AEo9tjw7f0SMKwCOOgHQKPSn9zFzgVQrqulCA=='],
];

// [pair, get_tokens answer, get_reserves answer]
const KOINDX_PAIRS = [
  ['1NqLghiFRwkXZR7NBFHHiCJkF5gLHyJap1', 'ChkAENkhMJcHUv9oer8IuCZYgNi3q2rCNepOEhkAWrG7DutiUIS3gYyjz82aGDNnN76l-vLA', 'Chs5MTUzMzc3NTcwMTY3Mjk4MDUyNzA2NDc5MjQQlZP4wMTyBhiYk_7iuPAGIMLtssukNA=='],
  ['1E8AjPZxKLJGFouXtNNkPcYxAgsTh4AUTN', 'ChkAWrG7DutiUIS3gYyjz82aGDNnN76l-vLAEhkAEGpqf_pwf7znl1R8btCdpOlEEigi1F3o', 'ChU5NzM2MTAyNTA4NjM4OTUxMjk2NjYQ1Kbf1KAHGMPvqcoOILjH_MqkNA=='],
  ['19ygpmxRiM9zU7yiVc9wnbtHEK4Aa6s2gL', 'ChkAWrG7DutiUIS3gYyjz82aGDNnN76l-vLAEhkA59A8mf2_Cd4yOG2a0nU4fQUNWK06Ojh0', 'ChczNjQwMzg5NTU0NjAxMDQ1NzEzOTgzMhD8svjfrSwY0qOgk1kg5pHYyqQ0'],
  ['1PWto4ZxqG9HMiBLzesRUiBULuzosKexsg', 'ChkAWrG7DutiUIS3gYyjz82aGDNnN76l-vLAEhkABQqKph8yV4lQdlMhFPO-G6aS9SCmPzMj', 'ChUxNDYzNDQ4MTYyNDA3MDc3MjUxMDQQuryiyp91GO2RsxEglLS_y6Q0'],
  ['147VtrwCSKnHSFXZ2HJg7Y9YxmbVFLhamu', 'ChkAWrG7DutiUIS3gYyjz82aGDNnN76l-vLAEhkAs2--9aQXUiwQpUpCrS5KvOnU2Tsvy3RP', 'ChY5MTg3MDMyNzEwMjgyMjQzNzkxNzUyEOva5JXADhj5_briRCCo-JPMpDQ='],
  ['14spZaoF657JJsJ7UpxQguPRH2VKbDUzp7', 'ChkAWrG7DutiUIS3gYyjz82aGDNnN76l-vLAEhkA4NEK8M1ZEbaC2njFwWoGrpWvQlMHnRZT', 'ChYxOTYyNTY5NDA1NDU2MTA3NDE5Nzg4ELrq3BEY7pSy95qEDCDm867ihzQ='],
  ['1914pEZsFMmAUJ1BkPgRzhTSn8muxKgRYa', 'ChkAWrG7DutiUIS3gYyjz82aGDNnN76l-vLAEhkAS3y8HpaPx6T__mf3PPAKWvwz6t3U-9u9', 'ChwxMDIzNzcxOTEwMzIzNzY1MjExNDI1MTAyNzI4EI_JrL-BGRjQ3IzDl4mPAiDo8vDNpDQ='],
  ['1A2LTLJupXkMCMxpmTbThAuSLLcWXoDfmR', 'ChkAWrG7DutiUIS3gYyjz82aGDNnN76l-vLAEhkAr60C9H8ktn424nV-NMtrIHUS4skSeoLL', 'Chc1MjYyMTIyNjg0MDQxODM4MTYxNDY1NRDF6ryfiQEYpNC23NIpIJ6B5MukNA=='],
  ['1AuatHj3td32SrojyzEbFGhGrVsYkCaFAh', 'ChkAWrG7DutiUIS3gYyjz82aGDNnN76l-vLAEhkAl1nW1M2ossoo9-R5YVb6ELsGMYSVK2eb', 'Ch0xMTYxNzY3NzUxODcyNzMzMzEyMjcxMDY1NTcxOBCq-vqg5QEY3KfD5dP7o9ACIMSi8MukNA=='],
  ['1Bm9nGrjBo9MdSA5w26QmrdrJ1XBqBL6o3', 'ChkAWrG7DutiUIS3gYyjz82aGDNnN76l-vLAEhkAPHaZ3jwfkf0rbwqZY_LhL1apSWKM9gpj', 'Chc4NjAwNTc3Nzg1MTg5OTU0NjIzODk0OBDb2KjslQgY1LjPoPUIIKrx-8ukNA=='],
  ['1EEydZQc3hLhC45GZx524kjDAJXgvZRrAN', 'ChkAWrG7DutiUIS3gYyjz82aGDNnN76l-vLAEhkA2RgV8CAcOEIiph3jQCLMj47XN-_ws5Vg', 'ChYxOTQyNzA1MTY4NTU4NzQwMzg2MDc2EI_GtOzMAhiFgr2AUSD85bPMpDQ='],
  ['1FBxxoeHipit6amAchi4C3LY4vZMJeFvcS', 'ChkAWrG7DutiUIS3gYyjz82aGDNnN76l-vLAEhkAXIFFL45Bv7wce8sVjpFICZy3GXpVOLMS', 'ChY2Njk0ODYzODU4MDA5MDI2OTg3NzE2ELWbxvoNGObV_dWANCCozJWIizQ='],
  ['1HkJL8BntFaXFoM9QYQwk5QSkWkJE53zFK', 'ChkAWrG7DutiUIS3gYyjz82aGDNnN76l-vLAEhkArU45uQJJJA42rM8ZCRdbj5lng25WGaaO', 'ChkxNDg4MDQ2MTkyMjI2MTQ1MzQyNzA5Mzc2ENXvg-uxAhik3I3ozI8EIKaf7ouLNA=='],
  ['1K5jcPuQ7Jj4tf35jctRyZF7HFNqrETYHh', 'ChkAWrG7DutiUIS3gYyjz82aGDNnN76l-vLAEhkAqKcTdQmMID6DrjUV39mzU37WIsyJmJZq', 'ChwxMDI4MjQ4NjE0MTU3NjAzMDg4ODIxNzc1NTQ5ENPbyIqNBxjaqe-9oYTAByCs66XLpDQ='],
  ['1MAndwKz7eE73ft5g7TZsuCmJcdNKjBTkn', 'ChkAWrG7DutiUIS3gYyjz82aGDNnN76l-vLAEhkAeWIWzPdrbE0fBVRvjqmCf8x4Tixq8Njx', 'Ch81ODE4NDE5OTIyNzUzNzA2MDIxNjc5NjM1Mjk2MDIwEPrYm-LbNRi_hZqmr6-l4ysgqvH7y6Q0'],
  ['1MYEx1o2iUzJBpdWzCfD8PUt5KbgtTB6jA', 'ChkAWrG7DutiUIS3gYyjz82aGDNnN76l-vLAEhkAnyj20GWJoPrhDVbsfvw_JsNE4UAj781m', 'ChU0MDczNjg3MjUxOTAzMTg5NDI3NTQQsN7k2ikY7NXG84cBIJqGycykNA=='],
  ['1NX7QQF1CYsipajH1seZJDm1eXoxqv3grq', 'ChkAWrG7DutiUIS3gYyjz82aGDNnN76l-vLAEhkAUBSxov38jlPOkyICSyZb688rvwCfAtzU', 'ChkyNzQxNzcxNDUyMDY5ODc3MzgxODUxNDk0EIKY8No-GM-2msr5iiUgtJaHzKQ0'],
  // no KOIN in these two
  ['137yyAEod6a3bbBc4JkBneW8zbvebebMXG', 'ChkAs2--9aQXUiwQpUpCrS5KvOnU2Tsvy3RPEhkAY_6lBxp80N1M2MXlfa3ZIJpRvkqsStp9', 'ChQzMTM3NzQ4NTU3NjkzNDUyNTk3MBDnweOYPBjir6WeByDqkr3NpDQ='],
  ['13UCJdGDHK32v8Q89mwK6r442QczJMZfaA', 'ChkAS3y8HpaPx6T__mf3PPAKWvwz6t3U-9u9EhkANbMwVg1prL4EamvEx-8IM-j-jmTw1QP8', 'ChYxMjU5NTU2MTUyNTg1MDY2NDExMTg0ELGhu-ObzCsY8ISRAyDC7bLLpDQ='],
];

export const KOINDX_PAIR_IDS = Object.freeze(KOINDX_PAIRS.map((p) => p[0]));

/** [contract, entry point, args, result] */
export const REAL = Object.freeze([
  ...AFP_POOLS.map(([args, result]) => [AFP, GET_POOL, args, result]),
  ...KOINDX_PAIRS.flatMap(([pair, tokens, reserves]) => [[pair, GET_TOKENS, '', tokens], [pair, GET_RESERVES, '', reserves]]),
]);

/**
 * A fetch that answers from REAL. An A Few Pools get_pool for any other pair answers '' (no pool), like
 * mainnet. scale: { [contract or pool args]: factor } shrinks reserves to play a drain. calls are kept.
 */
export function fixtureFetch({ answers = REAL, chainId = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==', fail = [], afp = AFP } = {}) {
  const calls = [];
  const norm = (a) => String(a ?? '').replace(/=+$/, '');
  const fetchFn = async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    calls.push({ method, params });
    let body;
    if (method === 'chain.get_chain_id') body = { result: { chain_id: chainId } };
    else if (method === 'chain.read_contract' && !fail.includes(params.contract_id)) {
      const hit = answers.find(([c, e, a]) => c === params.contract_id && e === params.entry_point && norm(a) === norm(params.args));
      if (hit) body = { result: { result: hit[3] } };
      else if (params.contract_id === afp && params.entry_point === GET_POOL) body = { result: {} };
      else body = { error: { message: 'contract does not exist' } };
    } else body = { error: { message: 'unexpected call' } };
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ jsonrpc: '2.0', id: 1, ...body }) };
  };
  return { fetchFn, calls };
}
