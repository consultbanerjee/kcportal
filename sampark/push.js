'use strict';
// Notifications when the app is closed (Web Push). No outside package: the message is encrypted for the person's browser
// as the standard says (RFC 8291, aes128gcm) and signed with this server's own key pair (VAPID, RFC 8292).
// The key pair is made on first start and kept in the data folder (vapid.json), never in the code.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const b64u = (b) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Buffer.from(String(s || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64');

// Only the notification services of the browser makers are ever contacted (a made-up address is refused).
const HOSTS = [/^fcm\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/, /\.push\.apple\.com$/, /\.notify\.windows\.com$/];

module.exports = function makePush(db, { DATA, SUBJECT }) {
  db.exec(`CREATE TABLE IF NOT EXISTS push_subs (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
    created TEXT DEFAULT CURRENT_TIMESTAMP, fails INTEGER DEFAULT 0);
    CREATE INDEX IF NOT EXISTS push_user ON push_subs(user_id);`);
  const extra = String(process.env.PUSH_ALLOW || '').split(',').map((s) => s.trim()).filter(Boolean);   // tests only: host:port of a stand-in service

  // ---- this server's key pair
  const file = path.join(DATA, 'vapid.json');
  let jwk = null;
  try { jwk = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { jwk = null; }
  if (!jwk || !jwk.d || !jwk.x || !jwk.y) {
    jwk = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' });
    fs.writeFileSync(file, JSON.stringify(jwk), { mode: 0o600 });
  }
  const privateKey = crypto.createPrivateKey({ key: jwk, format: 'jwk' });
  const publicKey = b64u(Buffer.concat([Buffer.from([4]), unb64u(jwk.x), unb64u(jwk.y)]));

  function endpointOk(url) {
    let u; try { u = new URL(String(url)); } catch (e) { return false; }
    if (String(url).length > 1000 || u.username || u.password) return false;
    if (extra.includes(u.host)) return true;
    return u.protocol === 'https:' && !u.port && HOSTS.some((h) => h.test(u.hostname));
  }
  function keysOk(p256dh, auth) {
    const p = unb64u(p256dh), a = unb64u(auth);
    return p.length === 65 && p[0] === 4 && a.length === 16;
  }

  // ---- RFC 8291: encrypt for one browser
  function encrypt(p256dh, auth, plain) {
    const ua = unb64u(p256dh), secret = unb64u(auth);
    const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
    const as = ecdh.getPublicKey(), shared = ecdh.computeSecret(ua);
    const ikm = Buffer.from(crypto.hkdfSync('sha256', shared, secret, Buffer.concat([Buffer.from('WebPush: info\0'), ua, as]), 32));
    const salt = crypto.randomBytes(16);
    const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
    const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
    const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
    const body = Buffer.concat([c.update(Buffer.concat([Buffer.from(plain), Buffer.from([2])])), c.final(), c.getAuthTag()]);
    const head = Buffer.alloc(21); salt.copy(head, 0); head.writeUInt32BE(4096, 16); head[20] = as.length;
    return Buffer.concat([head, as, body]);
  }
  // ---- RFC 8292: who is sending
  function vapid(endpoint) {
    const aud = new URL(endpoint).origin;
    const data = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' })) + '.' + b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: SUBJECT }));
    const sig = crypto.sign('sha256', Buffer.from(data), { key: privateKey, dsaEncoding: 'ieee-p1363' });
    return 'vapid t=' + data + '.' + b64u(sig) + ', k=' + publicKey;
  }

  function subscribe(uid, endpoint, p256dh, auth) {
    db.prepare('INSERT INTO push_subs(user_id,endpoint,p256dh,auth) VALUES (?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id, p256dh=excluded.p256dh, auth=excluded.auth, fails=0').run(uid, endpoint, p256dh, auth);
    // at most 10 devices a person: the oldest go
    for (const r of db.prepare('SELECT id FROM push_subs WHERE user_id=? ORDER BY id DESC LIMIT -1 OFFSET 10').all(uid)) db.prepare('DELETE FROM push_subs WHERE id=?').run(r.id);
    return db.prepare('SELECT id FROM push_subs WHERE endpoint=?').get(endpoint).id;
  }
  const unsubscribe = (uid, endpoint) => db.prepare('DELETE FROM push_subs WHERE user_id=? AND endpoint=?').run(uid, String(endpoint || '')).changes;

  // Send one notification to every device of a person, except the devices that are connected right now (skip = their ids).
  async function send(uid, payload, skip) {
    const subs = db.prepare('SELECT * FROM push_subs WHERE user_id=?').all(uid).filter((s) => !(skip && skip.has(s.id)));
    const text = JSON.stringify(payload).slice(0, 3000);
    await Promise.all(subs.map(async (s) => {
      try {
        if (!endpointOk(s.endpoint)) { db.prepare('DELETE FROM push_subs WHERE id=?').run(s.id); return; }
        const r = await fetch(s.endpoint, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(15000), body: encrypt(s.p256dh, s.auth, text),
          headers: { 'Content-Type': 'application/octet-stream', 'Content-Encoding': 'aes128gcm', TTL: '86400', Urgency: 'high', Authorization: vapid(s.endpoint) } });
        if (r.status === 404 || r.status === 410) db.prepare('DELETE FROM push_subs WHERE id=?').run(s.id);            // the browser dropped it
        else if (r.status >= 400) { db.prepare('UPDATE push_subs SET fails=fails+1 WHERE id=?').run(s.id); db.prepare('DELETE FROM push_subs WHERE id=? AND fails>=20').run(s.id); }
        else if (s.fails) db.prepare('UPDATE push_subs SET fails=0 WHERE id=?').run(s.id);
      } catch (e) { /* the service could not be reached: the next message tries again */ }
    }));
  }
  return { publicKey, endpointOk, keysOk, subscribe, unsubscribe, send, encrypt };
};
