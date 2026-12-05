// A tiny web server on 127.0.0.1 that hands out test tokens on the local chain.
// Only this computer can reach it, and it only ever mints on the local test chain.
//   GET  /info              -> chain details (RPC address, token addresses)
//   POST /fund {"address"}  -> mints test KOIN and test tokens to that address

import { createServer } from 'node:http';

const MAX_BODY = 4096;

// Pages served from this computer (any port) may call the faucet; other websites may not.
export function allowedOrigin(origin) {
  if (!origin) return null;
  try {
    const url = new URL(origin);
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]';
    return url.protocol === 'http:' && local ? origin : null;
  } catch {
    return null;
  }
}

// The Host header must name this computer. This blocks "DNS rebinding", where a website points
// its own name at 127.0.0.1 to reach local servers.
export function allowedHost(host, port) {
  return [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`].includes(String(host ?? '').toLowerCase());
}

export function createFaucet(chain, { log = console.error } = {}) {
  const server = createServer(async (req, res) => {
    const origin = allowedOrigin(req.headers.origin);
    const send = (status, body) => {
      const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
      if (origin) Object.assign(headers, { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' });
      res.writeHead(status, headers);
      res.end(JSON.stringify(body));
    };
    if (!allowedHost(req.headers.host, server.address()?.port)) return send(421, { error: 'wrong host' });
    if (req.headers.origin && !origin) return send(403, { error: 'only pages on this computer may use the faucet' });
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        ...(origin && { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' }),
        'Access-Control-Allow-Methods': 'GET, POST',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      return res.end();
    }
    const path = new URL(req.url, 'http://127.0.0.1').pathname;
    if (req.method === 'GET' && path === '/info') return send(200, chain.info);
    if (req.method !== 'POST' || path !== '/fund') return send(404, { error: 'use GET /info or POST /fund' });

    let raw = '';
    let tooBig = false;
    req.setEncoding('utf8');
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > MAX_BODY) { tooBig = true; break; }
    }
    if (tooBig) return send(413, { error: 'request too large' });
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return send(400, { error: 'body must be JSON like {"address": "1..."}' });
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return send(400, { error: 'body must be a JSON object' });
    const grant = {};
    for (const key of ['koin', 'token']) {
      if (body[key] === undefined) continue;
      if (typeof body[key] !== 'string' && typeof body[key] !== 'number') return send(400, { error: `${key} must be an amount` });
      grant[key] = String(body[key]);
    }
    try {
      return send(200, await chain.fund(body.address, grant));
    } catch (error) {
      if (/address|amount|not running/.test(error.message)) return send(400, { error: error.message });
      log(`Faucet: minting failed: ${error.message}`);
      return send(500, { error: 'minting failed; see the local chain window for details' });
    }
  });
  return server;
}

export function listen(server, port) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen({ port, host: '127.0.0.1' }, () => resolve(server.address().port));
  });
}
