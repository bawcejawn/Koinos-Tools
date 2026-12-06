// A pretend Koinos node for page tests in a real browser (Playwright). It answers the page's JSON-RPC
// calls from a plain object you give it, records every call, and blocks every request that is not
// this test's own site, so a page test can never reach mainnet or any other server.
//
//   const node = await pretendNode(page, { site: `http://127.0.0.1:${port}`, answers: {
//     'chain.get_head_info': { head_topology: { height: '100', id: '0x12' } },
//     'chain.get_account_rc': ({ account }) => ({ rc: '500000000' }),
//   } });
//   ... node.calls -> [{ method, params, url }]
//
// An answer is a value, or a function (params, url) => value; a function that throws sends back a
// JSON-RPC error with its message (the way a real node refuses). A method with no answer gets an
// error too, so a page that starts calling something new fails loudly in its test.

export const MAINNET_NODES = ['https://api.koinos.io', 'https://api.koinosblocks.com'];

export async function pretendNode(page, { site, answers = {}, nodes = MAINNET_NODES, down = [] } = {}) {
  if (!site) throw new Error('pretendNode needs site: the test server origin');
  const calls = [];
  await page.route('**/*', (route) => (route.request().url().startsWith(site) ? route.continue() : route.abort('internetdisconnected')));
  for (const node of nodes) {
    await page.route(`${node}/**`, async (route) => {
      if (down.includes(node)) return route.abort('connectionrefused');
      let call;
      try {
        call = JSON.parse(route.request().postData() ?? '');
      } catch {
        return route.fulfill({ status: 400, body: 'not JSON' });
      }
      calls.push({ method: call.method, params: call.params, url: node });
      let body;
      try {
        if (!(call.method in answers)) throw new Error(`pretend node: no answer for ${call.method}`);
        const a = answers[call.method];
        body = { jsonrpc: '2.0', id: call.id, result: typeof a === 'function' ? await a(call.params ?? {}, node) : a };
      } catch (e) {
        body = { jsonrpc: '2.0', id: call.id, error: { code: -32603, message: e.message } };
      }
      return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
    });
  }
  return { calls };
}

/** Collects page errors, console errors and dialogs (dismissed), so a test can assert there were none. */
export function watchPage(page) {
  const errors = [];
  const dialogs = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss(); });
  return { errors, dialogs };
}
