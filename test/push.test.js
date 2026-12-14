import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
const ece = createRequire(import.meta.url)('http_ece');
import { encryptPayload, generateVapidKeys, _test } from '../src/push.js';
import { b64url, unb64url } from '../src/util.js';

// A "browser" subscription: P-256 key pair + 16-byte auth secret.
function browser() {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  return { ecdh, p256dh: b64url(ecdh.getPublicKey()), auth: b64url(auth), authRaw: auth };
}

test('payload decrypts with an independent aes128gcm implementation (http_ece)', async () => {
  const b = browser();
  const message = JSON.stringify({ title: 'Tezga: čćšžđ test', body: 'x'.repeat(2500) });
  const body = await encryptPayload(message, b.p256dh, b.auth);
  const plain = ece.decrypt(Buffer.from(body), { version: 'aes128gcm', privateKey: b.ecdh, authSecret: b.authRaw });
  assert.equal(plain.toString('utf8'), message);
});

test('header carries salt, record size 4096 and our public key', async () => {
  const b = browser();
  const body = await encryptPayload('hi', b.p256dh, b.auth);
  assert.equal(new DataView(body.buffer).getUint32(16), 4096);
  assert.equal(body[20], 65);
  assert.equal(body[21], 4); // uncompressed point
});

test('VAPID header is a valid ES256 JWT for the push service origin', async () => {
  const keys = await generateVapidKeys();
  const h = await _test.vapidAuthorization('https://web.push.apple.com/abc', keys, 'https://pult.kharcan.trade');
  const m = h.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.ok(m);
  const [hdr, payload, sig] = m[1].split('.');
  const claims = JSON.parse(Buffer.from(unb64url(payload)).toString());
  assert.equal(claims.aud, 'https://web.push.apple.com');
  assert.equal(claims.sub, 'https://pult.kharcan.trade');
  assert.ok(claims.exp > Date.now() / 1000 && claims.exp <= Date.now() / 1000 + 24 * 3600);
  const pub = crypto.createPublicKey({
    key: { kty: 'EC', crv: 'P-256', x: b64url(unb64url(m[2]).slice(1, 33)), y: b64url(unb64url(m[2]).slice(33)) },
    format: 'jwk',
  });
  const ok = crypto.verify('sha256', Buffer.from(`${hdr}.${payload}`), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(unb64url(sig)));
  assert.ok(ok);
});
