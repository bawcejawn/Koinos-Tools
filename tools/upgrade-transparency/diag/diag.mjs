import { readUploads, readTxTime } from '../src/upgrades.js';
const url = 'https://api.koinos.io';
for (const a of ['19qj51eTbSFJYU7ZagudkpxPgNSzPMfdPX', '1BTQCpospHJRA7VAtZ4wvitdcqYCvkwBCD', '1Ee4FLRyLWEhmhGZzwiRe82yXtJmq5J7yJ', '1F81UPvBW4g2jFLU5VuBvoPeZFFHL5fPqQ']) {
  try {
    const r = await readUploads(url, a, { pages: 2, pageSize: 100, oldest: true });
    console.log(a, 'read', r.read, 'complete', r.complete, JSON.stringify(r.uploads));
    for (const u of r.uploads.slice(0, 2)) console.log('  time', JSON.stringify(await readTxTime(url, u.tx)));
  } catch (e) { console.log(a, 'ERR', e.message); }
}
