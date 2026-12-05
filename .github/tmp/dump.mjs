const url = 'https://api.koinos.io';
for (const n of ['koin2', 'pob3', 'governance2', 'claim2', 'fund3']) {
  const args = Buffer.concat([Buffer.from([0x0a, n.length]), Buffer.from(n)]).toString('base64url');
  const pad = args + '='.repeat((4 - args.length % 4) % 4);
  const r = await (await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'chain.read_contract', params: { contract_id: '1GArWiQwb1Wn1yB7VBSUfyhJr4Yv9SW8Pj', entry_point: 0xb61ca37c, args: pad } }) })).json();
  const s = r.result.result;
  for (let i = 0; i < s.length; i += 60000) console.log(`CODE ${n} ${i} ${s.slice(i, i + 60000)}`);
}
