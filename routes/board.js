'use strict';
// Engines Board (release 75f): one read-only page for the Super Admin that shows how every engine and automation is doing.
// Most figures come from the screens that already exist (case law engine, SARTHAC, Claude reading, AI providers, server).
// This file adds only: the things the portal database knows (queues, failed work, links), a small place where outside workers
// (the Bare Acts factory, SARTHAC worker) can report their own figures, and the owner's plan note.
const L = require('../lib');
const { db, audit } = L;
const AI = require('../aicore');
const fs = require('fs'), crypto = require('crypto');

const FEEDS = ['acts', 'sarthac', 'judgments', 'ai', 'notes'];
const rj = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return d; } };
const one = (sql, ...a) => { try { return db.prepare(sql).get(...a); } catch (e) { return null; } };
const all = (sql, ...a) => { try { return db.prepare(sql).all(...a); } catch (e) { return []; } };

const DEFAULT_PLAN = [
  'Judgments: Supreme Court first, then Calcutta High Court, then the other High Courts; collectors run by themselves on the schedule; scanned or unreadable files go to the reading engine; junk orders are filtered by rule.',
  'SARTHAC: the relay fetches petitions, text is read from the PDFs, then they are indexed for search; anything unreadable is retried by another reader.',
  'Bare Acts: most-used Acts first, one Act at a time; an Act is published only when it is fully up to date and amended; the nightly statute desk watches for new amendments.',
  'AI: the local model and Gemini prepare headnotes; Claude is used only for checking and for special cases.'
].join('\n');

module.exports = (app) => {
  const SA = L.need('superadmin');
  const KEYF = '/data/relay.key';
  const relayKey = () => { try { return fs.readFileSync(KEYF, 'utf8').trim(); } catch (e) { return ''; } };
  // a worker may report with the relay key, the Super Admin with a normal sign-in
  const FEEDAUTH = (req, res, next) => { const k = String(req.headers['x-relay-key'] || ''); const rk = relayKey(); if (k && rk.length >= 20 && k.length === rk.length && crypto.timingSafeEqual(Buffer.from(k), Buffer.from(rk))) return next(); return SA(req, res, next); };

  const feed = (e) => { const j = rj_str(AI.getS(0, 'board_feed_' + e, '')); return j && j.at ? j : null; };
  function rj_str(s) { try { return JSON.parse(s); } catch (e) { return null; } }

  app.get('/api/platform/board', SA, (req, res) => {
    const now = Date.now();
    const desk = {};
    for (const r of all('SELECT kind, status, count(*) n FROM desk_items GROUP BY kind, status')) (desk[r.kind] = desk[r.kind] || {})[r.status] = r.n;
    const hn = {}; for (const r of all('SELECT status, count(*) n FROM judgment_queue GROUP BY status')) hn[r.status] = r.n;
    const links = {}; for (const r of all('SELECT link_state s, count(*) n FROM vk_sources WHERE active=1 GROUP BY link_state')) links[r.s || 'new'] = r.n;
    const sf = {}; for (const r of all('SELECT status, count(*) n FROM sarthac_fetch GROUP BY status')) sf[r.status] = r.n;
    const relay = rj('/data/sarthac-relay.json', {}) || {}, sstat = rj('/data/sarthac-status.json', {}) || {};
    const jobsRaw = rj('/data/sarthac-jobs.json', []), jobs = Array.isArray(jobsRaw) ? jobsRaw : [];
    const jc = { queued: 0, running: 0, done: 0, cancelled: 0 }; for (const j of jobs) if (jc[j.status] !== undefined) jc[j.status]++;
    const lastJob = jobs.length ? jobs[jobs.length - 1] : null;
    const vc = one("SELECT count(*) n FROM vc_runs WHERE status='blocked' AND created_at > datetime('now','-7 day')") || {};
    // things that need a person
    const attention = [];
    const add = (where, text, href) => attention.push({ where, text, href: href || null });
    const failedDesk = Object.entries(desk).map(([k, v]) => [k, (v.error || 0) + (v.failed || 0)]).filter((x) => x[1]);
    for (const [k, n] of failedDesk) add('Fetch desk', n + ' ' + k + ' item' + (n === 1 ? '' : 's') + ' failed after retries', '#/vk');
    if ((links.blocked || 0) + (links.broken || 0)) add('Source links', ((links.blocked || 0) + (links.broken || 0)) + ' source link(s) blocked or broken', '#/vk');
    if ((hn.failed || 0) + (hn.localfail || 0)) add('Headnotes', ((hn.failed || 0) + (hn.localfail || 0)) + ' headnote job(s) failed', '#/vk');
    if (sf.failed) add('SARTHAC', sf.failed + ' petition fetch(es) failed', '#/sarthac');
    if (relay.seen && now - relay.seen > 10 * 60 * 1000) add('SARTHAC relay', 'The SARTHAC relay has not reported for over 10 minutes', '#/sarthac');
    if (vc.n) add('VC links', vc.n + ' court VC link check(s) blocked this week');
    res.json({
      now, attention, desk, headnotes: hn, links, sarthac: { status: sstat, relay, jobs: jc, last_job: lastJob, fetch: sf, now },
      times: { vc_last_ok: AI.getS(0, 'vc_last_ok', ''), vc_last_try: AI.getS(0, 'vc_last_try', ''), links_checked: AI.getS(0, 'links_checked_at', '') },
      feeds: Object.fromEntries(FEEDS.map((e) => [e, feed(e)])),
      plan: AI.getS(0, 'board_plan', '') || DEFAULT_PLAN, plan_custom: !!AI.getS(0, 'board_plan', '')
    });
  });

  app.put('/api/platform/board/plan', SA, (req, res) => {
    const t = String((req.body || {}).text || '').slice(0, 4000);
    AI.setS(0, 'board_plan', t.trim() === DEFAULT_PLAN.trim() ? '' : t);
    audit(null, req.user.id, 'board_plan', 'board', 0, String(t.length), L.ip(req));
    res.json({ ok: true });
  });

  // outside workers report their own figures here: { engine: 'acts', data: { total, done, running, pending, ... } }
  app.post('/api/platform/board/feed', FEEDAUTH, (req, res) => {
    const b = req.body || {}, e = String(b.engine || '');
    if (!FEEDS.includes(e)) return res.status(400).json({ error: 'Unknown engine.' });
    if (!b.data || typeof b.data !== 'object' || Array.isArray(b.data)) return res.status(400).json({ error: 'Send the figures as an object.' });
    const s = JSON.stringify({ at: new Date().toISOString(), data: b.data });
    if (s.length > 20000) return res.status(400).json({ error: 'Too large.' });
    AI.setS(0, 'board_feed_' + e, s);
    res.json({ ok: true });
  });
};
