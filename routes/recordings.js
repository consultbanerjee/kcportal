'use strict';
// Recordings: upload voice or video, keep a copy in Google Drive (KcLegal_Recording) and convert to text in the background.
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const multer = require('multer');
const L = require('../lib');
const AI = require('../aicore');
const Drive = require('./drive');
const db = L.db;
const T = (req) => req.user.tenant_id;
let SPOOL = path.join(process.env.DATA_DIR || '/data', 'rec-spool');
try { fs.mkdirSync(SPOOL, { recursive: true }); } catch (e) { SPOOL = require('os').tmpdir(); }
const upload = multer({ storage: multer.diskStorage({ destination: SPOOL, filename: (q, f, cb) => cb(null, Date.now() + '-' + L.rand(6) + '.bin') }), limits: { fileSize: 120 * 1024 * 1024, files: 1 } });
db.exec("CREATE TABLE IF NOT EXISTS recordings (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, user_id INTEGER, title TEXT, filename TEXT, mime TEXT, size INTEGER, spool TEXT, status TEXT NOT NULL DEFAULT 'queued', drive_id TEXT, drive_txt_id TEXT, drive_err TEXT, text TEXT, error TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), done_at TEXT)");
db.prepare("UPDATE recordings SET status='queued' WHERE status='working'").run();
const key = (t) => (AI.secret && AI.secret(t, 'stt_key')) || AI.getS(t, 'stt_key', '') || '';
const hasFF = () => { try { cp.execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch (e) { return false; } };

async function sttOne(k, file, name) {
  const fd = new FormData();
  fd.append('model', 'whisper-1'); fd.append('response_format', 'text');
  fd.append('file', new Blob([fs.readFileSync(file)]), name);
  const r = await fetch('https://api.openai.com/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: 'Bearer ' + k }, body: fd });
  const txt = await r.text();
  if (!r.ok) throw new Error('Speech service said: ' + txt.slice(0, 200));
  return txt.trim();
}
async function transcribe(t, file, name) {
  const k = key(t);
  if (!k) { const e = new Error('NOKEY'); e.nokey = true; throw e; }
  if (!hasFF()) {
    if (fs.statSync(file).size > 24 * 1024 * 1024) throw new Error('This file is over 24 MB. Large files need the audio converter (ffmpeg) installed on the server.');
    return sttOne(k, file, name);
  }
  const dir = file + '.parts'; fs.mkdirSync(dir, { recursive: true });
  try {
    cp.execFileSync('ffmpeg', ['-y', '-i', file, '-vn', '-ac', '1', '-ar', '16000', '-b:a', '32k', '-f', 'segment', '-segment_time', '600', '-reset_timestamps', '1', path.join(dir, 'p%03d.mp3')], { stdio: 'ignore', timeout: 30 * 60000 });
    const out = [];
    for (const f of fs.readdirSync(dir).sort()) out.push(await sttOne(k, path.join(dir, f), f));
    return out.join(String.fromCharCode(10) + String.fromCharCode(10));
  } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* ignore */ } }
}
async function toDrive(r) {
  const folder = await Drive.recordingFolder(r.tenant_id);
  const file = path.join(SPOOL, r.spool);
  const up = await Drive.uploadFile(r.tenant_id, r.filename, r.mime, folder, fs.readFileSync(file));
  db.prepare('UPDATE recordings SET drive_id=?, drive_err=NULL WHERE id=?').run(up.id, r.id);
  return folder;
}
let busy = false;
async function pass() {
  if (busy) return; busy = true;
  try {
    // 1. new recordings: copy to Drive, then convert to text
    const q = db.prepare("SELECT * FROM recordings WHERE status='queued' AND spool IS NOT NULL ORDER BY id LIMIT 1").get();
    if (q) {
      db.prepare("UPDATE recordings SET status='working' WHERE id=?").run(q.id);
      const file = path.join(SPOOL, q.spool);
      let folder = null;
      if (!q.drive_id) { try { folder = await toDrive(q); } catch (e) { db.prepare('UPDATE recordings SET drive_err=? WHERE id=?').run(String(e.message).slice(0, 200), q.id); } }
      try {
        const text = await transcribe(q.tenant_id, file, q.filename);
        db.prepare("UPDATE recordings SET status='done', text=?, error=NULL, done_at=datetime('now') WHERE id=?").run(text, q.id);
        try {
          folder = folder || await Drive.recordingFolder(q.tenant_id);
          const up = await Drive.uploadFile(q.tenant_id, q.title.replace(/[^A-Za-z0-9 _-]/g, '') + '.txt', 'text/plain', folder, Buffer.from(text, 'utf8'));
          db.prepare('UPDATE recordings SET drive_txt_id=? WHERE id=?').run(up.id, q.id);
        } catch (e) { /* text stays in the portal */ }
      } catch (e) {
        if (e.nokey) db.prepare("UPDATE recordings SET status='waiting_key', error='Waiting for the speech-to-text key (Admin: add it on this page).' WHERE id=?").run(q.id);
        else db.prepare("UPDATE recordings SET status='error', error=? WHERE id=?").run(String(e.message).slice(0, 300), q.id);
      }
    }
    // 2. free server disk once the Drive copy exists
    for (const r of db.prepare("SELECT * FROM recordings WHERE spool IS NOT NULL AND status IN ('done','error')").all()) {
      try {
        if (!r.drive_id) await toDrive(r);
        fs.unlinkSync(path.join(SPOOL, r.spool));
        db.prepare('UPDATE recordings SET spool=NULL WHERE id=?').run(r.id);
      } catch (e) { db.prepare('UPDATE recordings SET drive_err=? WHERE id=?').run(String(e.message).slice(0, 200), r.id); }
    }
  } catch (e) { /* next round */ } finally { busy = false; }
}
setInterval(pass, 15000).unref();

module.exports = function (app) {
  app.get('/api/recordings', L.office, (req, res) => {
    const rows = db.prepare('SELECT id,title,filename,size,status,error,drive_id,drive_err,created_at,done_at,(text IS NOT NULL) has_text,substr(text,1,300) snippet FROM recordings WHERE tenant_id=? ORDER BY id DESC LIMIT 200').all(T(req));
    res.json({ rows: rows, key_set: !!key(T(req)), ffmpeg: hasFF() });
  });
  app.post('/api/recordings', L.office, upload.single('file'), (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'Choose an audio or video file.' });
    const name = L.str(req.file.originalname, 150) || 'recording';
    const r = db.prepare('INSERT INTO recordings(tenant_id,user_id,title,filename,mime,size,spool) VALUES (?,?,?,?,?,?,?)').run(T(req), req.user.id, L.str(req.body.title, 150) || name, name, req.file.mimetype, req.file.size, path.basename(req.file.path));
    setTimeout(pass, 500);
    res.json({ ok: true, id: r.lastInsertRowid });
  });
  app.get('/api/recordings/:id', L.office, (req, res) => {
    const r = db.prepare('SELECT id,title,filename,status,error,text,created_at,done_at FROM recordings WHERE id=? AND tenant_id=?').get(L.int(req.params.id), T(req));
    if (!r) return res.status(404).json({ error: 'Not found.' });
    res.json(r);
  });
  app.get('/api/recordings/:id/download', L.office, (req, res) => {
    const r = db.prepare('SELECT title,text FROM recordings WHERE id=? AND tenant_id=?').get(L.int(req.params.id), T(req));
    if (!r || !r.text) return res.status(404).json({ error: 'No text yet.' });
    res.setHeader('Content-Disposition', 'attachment; filename="' + r.title.replace(/[^A-Za-z0-9 _-]/g, '') + '.txt"');
    res.type('text/plain').send(r.text);
  });
  app.post('/api/recordings/:id/retry', L.office, (req, res) => {
    db.prepare("UPDATE recordings SET status='queued', error=NULL WHERE id=? AND tenant_id=? AND spool IS NOT NULL").run(L.int(req.params.id), T(req));
    setTimeout(pass, 300); res.json({ ok: true });
  });
  app.post('/api/recordings/:id/delete', L.need('admin', 'advocate'), (req, res) => {
    const r = db.prepare('SELECT * FROM recordings WHERE id=? AND tenant_id=?').get(L.int(req.params.id), T(req));
    if (!r) return res.status(404).json({ error: 'Not found.' });
    if (r.spool) { try { fs.unlinkSync(path.join(SPOOL, r.spool)); } catch (e) { /* gone */ } }
    db.prepare('DELETE FROM recordings WHERE id=?').run(r.id);
    res.json({ ok: true });
  });
  app.put('/api/recordings/key', L.need('admin'), (req, res) => {
    const v = L.str(req.body.key, 300).trim();
    if (!L.must(res, v.length > 10, 'Paste the full key.')) return;
    if (AI.setSecret) AI.setSecret(T(req), 'stt_key', v); else AI.setS(T(req), 'stt_key', v);
    db.prepare("UPDATE recordings SET status='queued', error=NULL WHERE tenant_id=? AND status='waiting_key'").run(T(req));
    setTimeout(pass, 300); res.json({ ok: true });
  });
};
