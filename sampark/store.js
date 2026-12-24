'use strict';
// Google Drive storage for Sampark. Files and old chats live in the firm's Drive folder "Vakpati_Sampark_Chat"
// (Files/YYYY-MM, Chats/YYYY-MM). The portal hands us a short-lived access key through its internal bridge;
// Google secrets never leave the portal.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const API = process.env.DRIVE_API || 'https://www.googleapis.com/drive/v3';
const UP = process.env.DRIVE_UP || 'https://www.googleapis.com/upload/drive/v3';
const PIECE = 32 * 1024 * 1024; // Drive upload piece (multiple of 256 KB)

module.exports = function store(db, { DATA, PORTAL, FIRM, KEYFILE }) {
  db.exec(`CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);`);
  const kvGet = (k) => { const r = db.prepare('SELECT v FROM kv WHERE k=?').get(k); return r && r.v; };
  const kvSet = (k, v) => db.prepare('INSERT OR REPLACE INTO kv(k,v) VALUES (?,?)').run(k, v);
  const key = () => { try { return fs.readFileSync(KEYFILE, 'utf8').trim(); } catch (e) { return process.env.SAMPARK_KEY || ''; } };
  const TMP = path.join(DATA, 'tmp'); fs.mkdirSync(TMP, { recursive: true });

  let cred = null;
  async function auth() {
    if (cred && cred.exp > Date.now() + 60000) return cred;
    const r = await fetch(PORTAL + '/api/sampark-bridge/drive', { method: 'POST', signal: AbortSignal.timeout(30000),
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'kcportal', 'X-Sampark-Key': key(), 'User-Agent': 'Sampark/1.0' }, body: JSON.stringify({ firm: FIRM }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.token) throw new Error(j.error || 'Google Drive is not reachable (' + r.status + ')');
    cred = j; return cred;
  }
  async function g(method, url, opts = {}) {
    const a = await auth();
    const r = await fetch(url, { method, ...opts, headers: { Authorization: 'Bearer ' + a.token, ...(opts.headers || {}) } });
    if (r.status === 401) cred = null;
    return r;
  }
  async function gj(method, url, body) {
    const r = await g(method, url, { headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error((j.error && j.error.message) || 'Google Drive error ' + r.status);
    return j;
  }
  // Folder under Vakpati_Sampark_Chat, e.g. ['Files', '2026-12']; found or made once, then remembered.
  async function folder(parts) {
    const a = await auth(); let parent = a.folder, k = 'f:' + a.folder;
    for (const name of parts) {
      k += '/' + name; let id = kvGet(k);
      if (!id) {
        const q = `'${parent}' in parents and trashed=false and mimeType='application/vnd.google-apps.folder' and name='${name.replace(/'/g, "\\'")}'`;
        const j = await gj('GET', API + '/files?' + new URLSearchParams({ q, fields: 'files(id)', pageSize: '1' }));
        id = j.files && j.files[0] ? j.files[0].id : (await gj('POST', API + '/files?fields=id', { name, mimeType: 'application/vnd.google-apps.folder', parents: [parent] })).id;
        kvSet(k, id);
      }
      parent = id;
    }
    return parent;
  }
  // Send a file from disk to Drive in pieces (resumable), so even 1 GB never sits in memory.
  async function putFile(localPath, name, mime, parts) {
    const parent = await folder(parts), size = fs.statSync(localPath).size;
    const start = await g('POST', UP + '/files?uploadType=resumable&fields=id,md5Checksum', { body: JSON.stringify({ name, parents: [parent] }),
      headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': mime || 'application/octet-stream', 'X-Upload-Content-Length': String(size) } });
    if (!start.ok) throw new Error('Google Drive did not accept the file (' + start.status + ')');
    const loc = start.headers.get('location');
    const fd = fs.openSync(localPath, 'r');
    try {
      let off = 0;
      for (let guard = 0; guard < 100000; guard++) {
        const len = Math.min(PIECE, size - off), buf = Buffer.alloc(len);
        if (len) fs.readSync(fd, buf, 0, len, off);
        const a = await auth();
        const r = await fetch(loc, { method: 'PUT', body: buf, headers: { Authorization: 'Bearer ' + a.token, 'Content-Length': String(len), ...(size ? { 'Content-Range': `bytes ${off}-${off + len - 1}/${size}` } : {}) } });
        if (r.status === 308) { const rg = r.headers.get('range'); off = rg ? +rg.split('-')[1] + 1 : off + len; continue; }
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.id) throw new Error('Google Drive upload failed (' + r.status + ')');
        return j.id;
      }
      throw new Error('Google Drive upload did not finish');
    } finally { fs.closeSync(fd); }
  }
  async function putBuffer(buf, name, mime, parts) {
    const p = path.join(TMP, 'b' + crypto.randomBytes(8).toString('hex'));
    fs.writeFileSync(p, buf);
    try { return await putFile(p, name, mime, parts); } finally { fs.rmSync(p, { force: true }); }
  }
  const get = (id, range) => g('GET', API + '/files/' + encodeURIComponent(id) + '?alt=media', { headers: range ? { Range: range } : {} });
  async function getBuffer(id) { const r = await get(id); if (!r.ok) throw new Error('Could not read from Google Drive (' + r.status + ')'); return Buffer.from(await r.arrayBuffer()); }
  // "Delete for everyone": the file goes to the storage bin (kept there about 30 days by the storage itself, then gone).
  async function trash(id) { const r = await g('PATCH', API + '/files/' + encodeURIComponent(id), { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) }); if (!r.ok) throw new Error('could not remove the file (' + r.status + ')'); }
  const month = () => new Date().toISOString().slice(0, 7);
  return { auth, folder, putFile, putBuffer, get, getBuffer, trash, month, TMP };
};
