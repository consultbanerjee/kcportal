'use strict';
// ARTICLES (owner 22.12.2026): a public reading section of articles on judgments and law, in the style of a legal news site.
// Anyone can read published articles (no login). The Super Admin writes, edits, publishes and removes them.
// A daily Claude-written article is posted through the feed with a token (same pattern as the headnote worker token).
//   GET    /api/articles?cat=&q=&page=        published list, newest first (public)
//   GET    /api/articles/cats                 categories with counts (public)
//   GET    /api/articles/read/:slug           one published article (public); a Super Admin can open a draft
//   GET    /api/articles/admin/list           every article, drafts too (Super Admin)
//   POST   /api/articles                      create (Super Admin)          body {title,summary,body,category,tags,author,judgment_ref,publish}
//   PUT    /api/articles/:id                  edit (Super Admin)
//   POST   /api/articles/:id/publish          {on:true|false} (Super Admin)
//   DELETE /api/articles/:id                  remove (Super Admin)
//   GET    /api/articles/admin/token          the feed token (Super Admin)
//   POST   /api/articles/feed                 header X-Articles-Token: create and publish one article (the daily task)
// The text is stored as plain text: a blank line starts a paragraph, a line beginning "## " is a heading, a line beginning "- " is a bullet.
// It is escaped when shown, so nothing a writer types can run as a script.
const crypto = require('crypto');
const AI = require('../aicore');
const L = require('../lib');
const { db } = L;

db.exec(`CREATE TABLE IF NOT EXISTS articles(
  id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'General', tags TEXT NOT NULL DEFAULT '', author TEXT NOT NULL DEFAULT 'Vakpati Desk', source TEXT NOT NULL DEFAULT 'manual',
  judgment_ref TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'draft', published_at TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, views INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX IF NOT EXISTS articles_pub ON articles(status, published_at DESC);`);

const CATS = ['Supreme Court', 'High Courts', 'Tribunals', 'Tax', 'Criminal Law', 'Civil Law', 'Corporate and IBC', 'Arbitration', 'Labour and Service', 'Family Law', 'Constitutional Law', 'Property', 'Consumer', 'Bare Acts', 'Practice and Procedure', 'General'];
const clean = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/\r\n?/g, '\n').trim().slice(0, max);
const line = (v, max) => clean(v, max).replace(/\s+/g, ' ');
const slugify = (t) => String(t).toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 70).replace(/-+$/g, '') || 'article';
const istDate = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const nowSql = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
const uniqueSlug = (title, selfId) => {
  const base = slugify(title); let s = base, n = 2;
  while (db.prepare('SELECT id FROM articles WHERE slug=? AND id<>?').get(s, selfId || 0)) s = base + '-' + n++;
  return s;
};
const readTime = (b) => Math.max(1, Math.round(String(b || '').split(/\s+/).filter(Boolean).length / 200));
const card = (r) => ({ id: r.id, slug: r.slug, title: r.title, summary: r.summary, category: r.category, tags: r.tags ? r.tags.split(',').filter(Boolean) : [], author: r.author, source: r.source, judgment_ref: r.judgment_ref, status: r.status, published_at: r.published_at, minutes: readTime(r.body), views: r.views });
const fields = (b) => {
  const title = line(b.title, 200), body = clean(b.body, 60000);
  if (title.length < 5) return { error: 'Give the article a title of at least 5 characters.' };
  if (body.length < 200) return { error: 'The article text is too short (at least 200 characters).' };
  const cat = CATS.includes(b.category) ? b.category : 'General';
  const summary = line(b.summary, 400) || line(body.replace(/^##\s.*$/gm, '').replace(/\s+/g, ' '), 300);
  const tags = [...new Set(String(b.tags || '').split(',').map((t) => line(t, 30)).filter(Boolean))].slice(0, 8).join(',');
  return { title, body, summary, category: cat, tags, author: line(b.author, 80) || 'Vakpati Desk', judgment_ref: line(b.judgment_ref, 200) };
};
const token = () => { let t = AI.getS(0, 'articles_token', ''); if (!t) { t = crypto.randomBytes(18).toString('hex'); AI.setS(0, 'articles_token', t); } return t; };
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

module.exports = function (app) {
  const SA = L.need('superadmin');
  app.get('/api/articles/cats', (req, res) => {
    const rows = db.prepare("SELECT category, count(*) n FROM articles WHERE status='published' GROUP BY category").all();
    const have = Object.fromEntries(rows.map((r) => [r.category, r.n]));
    res.json({ cats: CATS.map((c) => ({ cat: c, n: have[c] || 0 })), all: CATS });
  });
  app.get('/api/articles', (req, res) => {
    const cat = line(req.query.cat, 60), q = line(req.query.q, 80), per = 12, page = Math.max(1, L.int(req.query.page) || 1);
    const w = ["status='published'"], p = [];
    if (cat) { w.push('category=?'); p.push(cat); }
    if (q) { w.push('(title LIKE ? OR summary LIKE ? OR tags LIKE ? OR judgment_ref LIKE ?)'); const k = '%' + q.replace(/[%_]/g, ' ') + '%'; p.push(k, k, k, k); }
    const total = db.prepare('SELECT count(*) n FROM articles WHERE ' + w.join(' AND ')).get(...p).n;
    const rows = db.prepare('SELECT * FROM articles WHERE ' + w.join(' AND ') + ' ORDER BY published_at DESC, id DESC LIMIT ? OFFSET ?').all(...p, per, (page - 1) * per);
    res.set('Cache-Control', 'no-cache');
    res.json({ total, page, per, pages: Math.max(1, Math.ceil(total / per)), items: rows.map(card) });
  });
  app.get('/api/articles/read/:slug', (req, res) => {
    const r = db.prepare('SELECT * FROM articles WHERE slug=?').get(line(req.params.slug, 100));
    const isSA = req.user && req.user.role === 'superadmin';
    if (!r || (r.status !== 'published' && !isSA)) return res.status(404).json({ error: 'This article was not found.' });
    if (r.status === 'published' && !isSA) db.prepare('UPDATE articles SET views=views+1 WHERE id=?').run(r.id);
    const more = db.prepare("SELECT * FROM articles WHERE status='published' AND id<>? AND category=? ORDER BY published_at DESC LIMIT 4").all(r.id, r.category);
    res.json({ article: Object.assign(card(r), { body: r.body }), more: more.map(card) });
  });
  app.get('/api/articles/admin/list', SA, (req, res) => {
    res.json({ items: db.prepare('SELECT * FROM articles ORDER BY COALESCE(published_at, created_at) DESC, id DESC LIMIT 500').all().map(card), cats: CATS });
  });
  app.get('/api/articles/admin/token', SA, (req, res) => res.json({ token: token() }));
  app.post('/api/articles', SA, (req, res) => {
    const f = fields(req.body || {}); if (f.error) return res.status(400).json({ error: f.error });
    const pub = !!(req.body && req.body.publish);
    const r = db.prepare("INSERT INTO articles(slug,title,summary,body,category,tags,author,source,judgment_ref,status,published_at) VALUES (?,?,?,?,?,?,?,'manual',?,?,?)")
      .run(uniqueSlug(f.title), f.title, f.summary, f.body, f.category, f.tags, f.author, f.judgment_ref, pub ? 'published' : 'draft', pub ? nowSql() : null);
    res.json({ ok: true, id: Number(r.lastInsertRowid) });
  });
  app.put('/api/articles/:id', SA, (req, res) => {
    const id = L.int(req.params.id), cur = db.prepare('SELECT * FROM articles WHERE id=?').get(id); if (!cur) return res.status(404).json({ error: 'Not found.' });
    const f = fields(req.body || {}); if (f.error) return res.status(400).json({ error: f.error });
    db.prepare("UPDATE articles SET title=?,summary=?,body=?,category=?,tags=?,author=?,judgment_ref=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").run(f.title, f.summary, f.body, f.category, f.tags, f.author, f.judgment_ref, id);
    res.json({ ok: true, slug: cur.slug });
  });
  app.post('/api/articles/:id/publish', SA, (req, res) => {
    const id = L.int(req.params.id), on = !!(req.body && req.body.on);
    const r = db.prepare("UPDATE articles SET status=?, published_at=CASE WHEN ?=1 THEN COALESCE(published_at, ?) ELSE published_at END, updated_at=CURRENT_TIMESTAMP WHERE id=?").run(on ? 'published' : 'draft', on ? 1 : 0, nowSql(), id);
    if (!r.changes) return res.status(404).json({ error: 'Not found.' });
    res.json({ ok: true });
  });
  app.delete('/api/articles/:id', SA, (req, res) => {
    const r = db.prepare('DELETE FROM articles WHERE id=?').run(L.int(req.params.id));
    if (!r.changes) return res.status(404).json({ error: 'Not found.' });
    res.json({ ok: true });
  });
  // the daily article: one per IST day from the feed token; a second post the same day is refused so a repeat run cannot flood the page
  app.post('/api/articles/feed', (req, res) => {
    if (!same(req.get('x-articles-token') || '', token())) return res.status(403).json({ error: 'Token not valid.' });
    const b = req.body || {}, f = fields(b); if (f.error) return res.status(400).json({ error: f.error });
    const src = b.source === 'manual' ? 'manual' : 'claude';
    const today = db.prepare("SELECT id FROM articles WHERE source='claude' AND date(datetime(published_at,'+330 minutes'))=? AND status='published'").get(istDate());
    if (src === 'claude' && today && !b.force) return res.status(409).json({ error: 'Today\'s article is already posted (id ' + today.id + ').', id: today.id });
    const r = db.prepare("INSERT INTO articles(slug,title,summary,body,category,tags,author,source,judgment_ref,status,published_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
      .run(uniqueSlug(f.title), f.title, f.summary, f.body, f.category, f.tags, f.author, src, f.judgment_ref, b.draft ? 'draft' : 'published', b.draft ? null : nowSql());
    res.json({ ok: true, id: Number(r.lastInsertRowid), slug: db.prepare('SELECT slug FROM articles WHERE id=?').get(r.lastInsertRowid).slug });
  });
};
