// Signs an Android app file (APK Signature Scheme v2, RSA 2048 with SHA-256) with nothing but Node, so Carl's PC needs no Android tools.
// The format: https://source.android.com/docs/security/features/apksigning/v2 . Checked against Google's own apksigner in the build.
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';

const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const long = (...parts) => { const b = Buffer.concat(parts); return Buffer.concat([u32(b.length), b]); };
const sha256 = (...parts) => { const h = createHash('sha256'); for (const p of parts) h.update(p); return h.digest(); };
const RSA_SHA256 = 0x0103;
const MAGIC = Buffer.from('APK Sig Block 42');

// ---------- a certificate of our own (Android asks for one, nobody else has to vouch for it) ----------
const der = (tag, ...parts) => {
  const body = Buffer.concat(parts);
  if (body.length < 128) return Buffer.concat([Buffer.from([tag, body.length]), body]);
  const size = Buffer.from(body.length.toString(16).padStart(body.length > 255 ? 4 : 2, '0'), 'hex');
  return Buffer.concat([Buffer.from([tag, 0x80 | size.length]), size, body]);
};
const SHA256_RSA = der(0x30, Buffer.from('06092a864886f70d01010b', 'hex'), Buffer.from('0500', 'hex'));

function certificate(key, name) {
  const who = der(0x30, der(0x31, der(0x30, Buffer.from('0603550403', 'hex'), der(0x0c, Buffer.from(name)))));
  const time = der(0x30, der(0x17, Buffer.from('260101000000Z')), der(0x18, Buffer.from('20760101000000Z')));
  const spki = createPublicKey(key).export({ type: 'spki', format: 'der' });
  const serial = der(0x02, Buffer.concat([Buffer.from([1]), sha256(spki).subarray(0, 8)]));
  const body = der(0x30, der(0xa0, der(0x02, Buffer.from([2]))), serial, SHA256_RSA, who, time, who, spki);
  return der(0x30, body, SHA256_RSA, der(0x03, Buffer.from([0]), sign('sha256', body, key)));
}

/** A new signing key as text (PEM). Whoever holds it can make updates that phones accept: it stays with its owner. */
export const newKey = () => generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });

/** The fingerprint phones and Google use to know the signer: sha256 of the certificate, as AA:BB:... */
export const fingerprint = (pem, name) => sha256(certificateOf(pem, name)).toString('hex').toUpperCase().match(/../g).join(':');
const certificateOf = (pem, name) => certificate(createPrivateKey(pem), name);

/** Where the parts of the file are. Only plain, unsigned app files as our build makes them. */
function parts(apk) {
  const end = apk.length - 22;
  if (end < 0 || apk.readUInt32LE(end) !== 0x06054b50) throw new Error('This is not an app file our build made.');
  const size = apk.readUInt32LE(end + 12);
  const start = apk.readUInt32LE(end + 16);
  if (start + size !== end || (start >= 16 && apk.subarray(start - 16, start).equals(MAGIC))) throw new Error('This app file is damaged or already signed.');
  return { entries: apk.subarray(0, start), directory: apk.subarray(start, end), end: apk.subarray(end) };
}

/** The signed app file. `name` goes in the certificate and must stay the same as long as the key does. */
export function signApk(apk, pem, name) {
  const key = createPrivateKey(pem);
  if (key.asymmetricKeyType !== 'rsa' || key.asymmetricKeyDetails.modulusLength !== 2048) throw new Error('The key must be a 2048-bit RSA key.');
  const { entries, directory, end } = parts(apk);
  const chunks = [];
  for (const part of [entries, directory, end]) { // `end` still says the directory starts where the signature will be
    for (let i = 0; i < part.length; i += 1048576) {
      const c = part.subarray(i, i + 1048576);
      chunks.push(sha256(Buffer.from([0xa5]), u32(c.length), c));
    }
  }
  const digest = sha256(Buffer.from([0x5a]), u32(chunks.length), ...chunks);
  const signed = Buffer.concat([long(long(u32(RSA_SHA256), long(digest))), long(long(certificate(key, name))), long()]);
  const signer = long(long(signed), long(long(u32(RSA_SHA256), long(sign('sha256', signed, key)))), long(createPublicKey(key).export({ type: 'spki', format: 'der' })));
  const value = long(signer);
  let pairs = Buffer.concat([u64(value.length + 4), u32(0x7109871a), value]);
  // Padding, so the whole block is a multiple of 4096 bytes like Google's own tool makes it.
  const pad = 4096 - ((pairs.length + 32 + 12) % 4096);
  pairs = Buffer.concat([pairs, u64(pad + 4), u32(0x42726577), Buffer.alloc(pad)]);
  const size = u64(pairs.length + 24);
  const block = Buffer.concat([size, pairs, size, MAGIC]);
  const newEnd = Buffer.from(end);
  newEnd.writeUInt32LE(entries.length + block.length, 16);
  return Buffer.concat([entries, block, directory, newEnd]);
}
