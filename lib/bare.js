'use strict';
// BARE ACT LIBRARY (owner 15.12.2026): Central / State -> A to Z -> Act -> rules, regulations, notifications, circulars, bye-laws ... -> reader.
// The tree (lib/baretree.json, built by tools/build-baretree.js) says what WILL exist. Text exists only when the factory publishes it
// through /api/bare/feed. Until then every item shows "Coming soon". Nothing here calls an AI or a paid service.
const fs = require('fs'), path = require('path'), zlib = require('zlib'), crypto = require('crypto');
const { DATA_DIR, db } = require('../db');
const TREE = require('./baretree.json');

const ROOT = path.join(DATA_DIR, 'bare');
const ID = /^[a-z0-9][a-z0-9._-]{0,80}$/;
const KINDS = { rules: 'Rules', regs: 'Regulations', notif: 'Notifications', circ: 'Circulars', bye: 'Bye-laws', order: 'Orders', ord: 'Ordinances', amend: 'Amendments and related Acts', sched: 'Schedules', table: 'Tables' };
const KIND_ORDER = ['rules', 'regs', 'notif', 'circ', 'bye', 'order', 'ord', 'amend', 'sched', 'table'];
const STALE_DAYS = 45; // the factory re-confirms "verified through" regularly; older than this shows an amber note

const getS = (k, d) => { try { const r = db.prepare('SELECT value FROM firm_settings WHERE tenant_id=0 AND key=?').get(k); return r && r.value != null ? r.value : d; } catch (e) { return d; } };
const setS = (k, v) => db.prepare('INSERT INTO firm_settings(tenant_id,key,value) VALUES (0,?,?) ON CONFLICT(tenant_id,key) DO UPDATE SET value=excluded.value').run(k, String(v));

const byId = Object.fromEntries(TREE.acts.map((a) => [a.id, a]));
// ---- CENTRAL ACT REGISTER (75p): every Central Act, live and repealed, with repeal links and instrument lists (built by tools/build-barecentral.py)
let CEN = null, KIDS = null, KIDIX = {};
try {
  const ix = require('./barecentral/index.json'), rel = require('./barecentral/rel.json');
  const rows = ix.rows.map((r) => ({ id: r[0], name: r[1], year: r[2], no: r[3], st: r[4], rb: r[5], wef: r[6], nk: r[7], fl: r[8] }));
  const cb = Object.fromEntries(rows.map((r) => [r.id, r])), inv = {};
  Object.keys(rel).forEach((x) => rel[x].forEach((o) => { if (cb[o[0]] && cb[x]) (inv[o[0]] = inv[o[0]] || []).push({ id: x, kind: o[1], wef: o[2] }); }));
  Object.values(inv).forEach((l) => l.sort((p, q) => (cb[p.id].year || 0) - (cb[q.id].year || 0) || (cb[p.id].no || 0) - (cb[q.id].no || 0)));
  const extra = TREE.acts.filter((a) => a.jur === 'C' && !cb[a.id]).map((a) => ({ id: a.id, name: a.name, year: a.year || null, no: null, st: a.tag === 'repealed' ? 'R' : 'L', rb: null, wef: null, nk: a.children.length, fl: 2 }));
  const all = rows.concat(extra); extra.forEach((r) => { cb[r.id] = r; });
  const body = Buffer.from(JSON.stringify({ v: ix.v, cols: ix.cols, rows: all.map((r) => [r.id, r.name, r.year, r.no, r.st, r.rb, r.wef, r.nk, r.fl]) }));
  CEN = { v: ix.v, rows: all, byId: cb, alias: ix.alias || {}, rel, inv, gz: zlib.gzipSync(body), json: body, etag: '"bc-' + require('crypto').createHash('sha1').update(body).digest('hex').slice(0, 16) + '"' };
} catch (e) { CEN = null; }
function kids() { if (!KIDS) { try { KIDS = require('./barecentral/kids.json'); } catch (e) { KIDS = {}; } } return KIDS; }
function resolveId(id) { id = String(id || ''); if (byId[id]) return id; if (CEN && CEN.alias[id]) return CEN.alias[id]; return CEN && CEN.byId[id] ? id : null; }
function kidIndex(id) {
  if (KIDIX[id]) return KIDIX[id];
  const m = {}, g = kids()[id] || {};
  Object.keys(g).forEach((k) => g[k].forEach((x) => { m[x[0]] = { id: x[0], kind: k, title: x[1] }; }));
  const keys = Object.keys(KIDIX); if (keys.length > 50) delete KIDIX[keys[0]];
  return (KIDIX[id] = m);
}
function findChild(id, nodeId) {
  if (nodeId === 'act') { const a = byId[id], c = CEN && CEN.byId[id]; return a || c ? { id: 'act', kind: 'act', title: (a || c).name } : null; }
  const a = byId[id], h = a && a.children.find((x) => x.id === nodeId); if (h) return h;
  return kidIndex(id)[nodeId] || null;
}

// ---- COURTS AND TRIBUNALS (76a): bodies (Supreme Court, High Courts, Tribunals, Commissions ...) and the laws that govern each; built by tools/build-baretribunal.py
let TRB = null;
function tribunalIndex() {
  if (TRB) return TRB;
  try {
    const t = require('./baretribunal/index.json');
    const items = t.items.map((r) => {
      const c = r[6] && CEN && CEN.byId[r[6]] ? CEN.byId[r[6]] : null;
      const st = c ? effSt(c) : r[5];
      return [r[0], r[1], r[2], c && !r[7] ? c.name : r[3], c && !r[7] ? c.year : r[4], st, r[6] && (c || byId[r[6]]) ? r[6] : '', r[7] || '', r[8], r[9], r[10]];
    });
    const json = JSON.stringify({ bodies: t.bodies, items, total: items.length });
    const etag = '"' + crypto.createHash('sha1').update(json).digest('hex').slice(0, 20) + '"';
    TRB = { json, gz: zlib.gzipSync(json), etag };
  } catch (e) { TRB = null; }
  return TRB;
}
const today = () => new Date().toISOString().slice(0, 10);
const actNo = (r) => r.no ? 'Act ' + r.no + ' of ' + r.year : (r.year ? String(r.year) : '');
const TAGS = { L: 'in_force', R: 'repealed', S: 'spent', N: 'not_enforced', P: 'partly', U: 'listed', K: 'struck_down', D: 'superseded' };
function effSt(r) { return r.st === 'R' && r.wef && r.wef > today() ? 'L' : r.st; }
const brief = (t, kind, wef) => ({ id: t.id, name: t.name, year: t.year, no: t.no, act_no: actNo(t), kind: kind || null, wef: wef || null });
function chainOf(id) {
  if (!CEN) return [];
  const seen = new Set([id]), fwd = [], back = [];
  let cur = id;
  for (let i = 0; i < 6; i++) { const nx = (CEN.rel[cur] || []).find((o) => o[1] === 'replaced' && CEN.byId[o[0]]); if (!nx || seen.has(nx[0])) break; seen.add(nx[0]); fwd.push({ id: nx[0], wef: nx[2] }); cur = nx[0]; }
  cur = id;
  for (let i = 0; i < 6; i++) {
    const me = CEN.byId[cur]; if (!me || /repealing|amending/i.test(me.name)) break;
    const pv = (CEN.inv[cur] || []).filter((x) => !seen.has(x.id) && !/\(amend|amending|repealing/i.test(CEN.byId[x.id].name));
    if (pv.length !== 1) break; seen.add(pv[0].id); back.unshift({ id: pv[0].id, wef: pv[0].wef }); cur = pv[0].id;
  }
  if (!fwd.length && !back.length) return [];
  const mk = (x, rel) => ({ id: x.id, name: CEN.byId[x.id].name, year: CEN.byId[x.id].year, rel, wef: x.wef || null });
  return back.map((x) => mk(x, 'earlier')).concat([{ id, name: CEN.byId[id].name, year: CEN.byId[id].year, rel: 'this', wef: null }], fwd.map((x) => mk(x, 'later')));
}
function groupsFor(id, rm) {
  const a = byId[id], kd = kids()[id] || {};
  return KIND_ORDER.map((k) => {
    const hand = a ? a.children.filter((c) => c.kind === k).map((c) => ({ id: c.id, title: c.title, date: null, dp: 'n', ready: !!rm[c.id], text: rm[c.id] || null })) : [];
    const ks = kd[k] || [], total = hand.length + ks.length; if (!total) return null;
    const yrs = {}; ks.forEach((x) => { const y = (x[2] || '').slice(0, 4) || 'n'; yrs[y] = (yrs[y] || 0) + 1; });
    return { kind: k, label: KINDS[k], count: total, years: Object.entries(yrs).sort((p, q) => q[0].localeCompare(p[0])), ready_count: hand.filter((x) => x.ready).length + ks.filter((x) => rm[x[0]]).length,
      items: hand.concat(ks.slice(0, Math.max(0, 100 - hand.length)).map((x) => ({ id: x[0], title: x[1], date: x[2], dp: x[3], ready: !!rm[x[0]] }))) };
  }).filter(Boolean);
}
function centralIndex() { return CEN ? { v: CEN.v, etag: CEN.etag, gz: CEN.gz, json: CEN.json, total: CEN.rows.length } : null; }
function list(id, kind, year, page, q) {
  id = resolveId(id); if (!id || !KINDS[kind]) return null;
  const a = byId[id], rm = (readyMap()[id]) || {};
  const hand = a ? a.children.filter((c) => c.kind === kind).map((c) => [c.id, c.title, '', 'n']) : [];
  let L = hand.concat((kids()[id] || {})[kind] || []);
  if (year) L = L.filter((x) => (String(year) === 'n' ? !x[2] : String(x[2] || '').slice(0, 4) === String(year)));
  if (q) { const w = String(q).toLowerCase(); L = L.filter((x) => x[1].toLowerCase().includes(w)); }
  const per = 100, pages = Math.max(1, Math.ceil(L.length / per)), p = Math.min(Math.max(1, +page || 1), pages);
  return { kind, total: L.length, page: p, pages, per, items: L.slice((p - 1) * per, p * per).map((x) => ({ id: x[0], title: x[1], date: x[2], dp: x[3], ready: !!rm[x[0]] })) };
}
function repeals(id, page) {
  id = resolveId(id); if (!id || !CEN) return null;
  const L = CEN.inv[id] || [], per = 50, pages = Math.max(1, Math.ceil(L.length / per)), p = Math.min(Math.max(1, +page || 1), pages);
  return { total: L.length, page: p, pages, per, items: L.slice((p - 1) * per, p * per).map((x) => brief(CEN.byId[x.id], x.kind, x.wef)) };
}

const norm = (n) => String(n || '').toLowerCase().replace(/\b(the|act|acts|code)\b/g, ' ').replace(/[^a-z0-9]+/g, '');
const sortKey = (n) => String(n || '').replace(/^the\s+/i, '').toLowerCase();

function file(actId, nodeId) { return path.join(ROOT, actId, nodeId + '.json'); }
function read(actId, nodeId) {
  if (!ID.test(actId) || !ID.test(nodeId)) return null;
  try { return JSON.parse(fs.readFileSync(file(actId, nodeId), 'utf8')); } catch (e) { return null; }
}
const days = (d) => { const t = Date.parse(d); return isNaN(t) ? 9999 : Math.floor((Date.now() - t) / 864e5); };
const ready = (j) => !!(j && j.status === 'published' && Array.isArray(j.sections) && j.sections.length);
const meta = (j) => ({ title: j.title, as_on: j.as_on || null, verified_through: j.verified_through || null, stale: days(j.verified_through) > STALE_DAYS, count: j.sections.length, edition: j.edition || null, lang: j.lang || 'en' });

// which Acts and items are ready (a directory listing; cheap)
function readyMap() {
  const m = {};
  try {
    for (const a of fs.readdirSync(ROOT)) {
      if (!ID.test(a)) continue;
      for (const f of fs.readdirSync(path.join(ROOT, a))) if (/\.json$/.test(f)) {
        const j = read(a, f.slice(0, -5)); if (ready(j)) (m[a] = m[a] || {})[f.slice(0, -5)] = meta(j);
      }
    }
  } catch (e) { /* no folder yet */ }
  return m;
}

// ---- master switch: auto (open when at least one Act is ready) / on / off
function mode() { const v = getS('bare_mode', 'auto'); return ['auto', 'on', 'off'].includes(v) ? v : 'auto'; }
function setMode(v) { if (!['auto', 'on', 'off'].includes(v)) return false; setS('bare_mode', v); return true; }
function state() {
  const rm = readyMap(), n = Object.keys(rm).filter((a) => rm[a].act).length, m = mode();
  return { mode: m, live: m === 'on' || (m === 'auto' && n > 0), ready_acts: n, ready_items: Object.values(rm).reduce((s, x) => s + Object.keys(x).length, 0), ready_list: Object.keys(rm).filter((a) => rm[a].act), central_acts: CEN ? CEN.rows.length : 0, planned_acts: TREE.acts.length, planned_items: TREE.acts.reduce((s, a) => s + a.children.length, 0) };
}

// ---- A to Z index: the tree merged with the engine's list of Acts (names only) by name + year
function index(jur, engineActs) {
  const rm = readyMap(), seen = new Set(), out = [];
  const want = jur === 'WB' ? 'WB' : 'C';
  for (const a of TREE.acts) {
    if (a.jur !== want) continue;
    seen.add(norm(a.name) + '|' + (a.year || 0));
    const rb = a.replaced_by[0];
    out.push({ id: a.id, name: a.name, year: a.year, tag: a.tag, ready: !!(rm[a.id] && rm[a.id].act), items: a.children.length, ready_items: Object.keys(rm[a.id] || {}).filter((k) => k !== 'act').length, replaced_by: rb ? { id: rb.id, name: rb.name } : null });
  }
  for (const e of engineActs || []) {
    const k = norm(e.name) + '|' + (e.year || 0); if (seen.has(k)) continue; seen.add(k);
    out.push({ id: null, eid: e.id, name: e.name, year: e.year, tag: e.status === 'repealed' || e.status === 'struck_down' ? 'repealed' : 'in_force', ready: false, items: 0, ready_items: 0, replaced_by: e.replaced_by || null });
  }
  const cmp = (x, y) => sortKey(x.name).localeCompare(sortKey(y.name));
  const gone = (a) => a.tag === 'repealed';
  return out.filter((a) => !gone(a)).sort(cmp).concat(out.filter(gone).sort(cmp)); // repealed Acts at the end (owner 14.12.2026)
}

// ---- one Act with its instruments grouped by kind
function act(id0) {
  const id = resolveId(id0); if (!id) return null;
  const a = byId[id], c = CEN && CEN.byId[id], rm = readyMap()[id] || {};
  if (c) {
    const st = effSt(c), by = (CEN.rel[id] || []).filter((o) => CEN.byId[o[0]]).map((o) => brief(CEN.byId[o[0]], o[1], o[2])), invL = CEN.inv[id] || [];
    const lk = (x) => ({ name: CEN.byId[x.id].name || x.name, id: x.id, wef: x.wef || null });
    return { id, name: c.name, year: c.year, no: c.no, act_no: actNo(c), tag: TAGS[st] || 'listed', jur: 'C', ready: !!rm.act, text: rm.act || null,
      repeal: c.st === 'R' ? { wef: c.wef || null, future: st !== 'R', by } : null,
      replaced_by: by.filter((x) => x.kind === 'replaced').map((x) => ({ name: x.name, id: x.id, wef: x.wef })),
      replaces: invL.filter((x) => x.kind === 'replaced').map(lk), repeals: [], repeals_count: invL.length, chain: chainOf(id), groups: groupsFor(id, rm) };
  }
  const link = (r) => ({ name: r.name, id: r.id && byId[r.id] ? r.id : null, wef: r.wef || null });
  return {
    id: a.id, name: a.name, year: a.year, tag: a.tag, jur: a.jur, ready: !!rm.act, text: rm.act || null,
    replaces: a.replaces.map(link), replaced_by: a.replaced_by.map(link), repeals: a.repeals.map(link), repeals_count: a.repeals.length, repeal: null, chain: [],
    groups: KIND_ORDER.map((k) => ({ kind: k, label: KINDS[k], count: a.children.filter((c2) => c2.kind === k).length, years: [], ready_count: 0, items: a.children.filter((c2) => c2.kind === k).map((c2) => ({ id: c2.id, title: c2.title, ready: !!rm[c2.id], text: rm[c2.id] || null })) })).filter((g) => g.items.length),
  };
}

// ---- reading: contents list, one section, or everything (for printing)
function node(actId0, nodeId) {
  const actId = resolveId(actId0); if (!actId) return null;
  const a = byId[actId] || (CEN && CEN.byId[actId]); if (!a) return null;
  const c = findChild(actId, nodeId); if (!c) return null;
  const j = read(actId, nodeId);
  if (!ready(j)) return { act: { id: a.id, name: a.name }, node: c, soon: true };
  return { act: { id: a.id, name: a.name }, node: c, soon: false, meta: meta(j), toc: j.sections.map((s) => ({ num: s.num, heading: s.heading || '', part: s.part || '' })) };
}
function section(actId0, nodeId, num) {
  const actId = resolveId(actId0) || ''; const j = read(actId, nodeId); if (!ready(j)) return null;
  const s = j.sections.find((x) => String(x.num) === String(num)); return s ? { num: s.num, heading: s.heading || '', part: s.part || '', text: s.text, notes: s.notes || [], in_force_from: s.in_force_from || null, status: s.status || 'in_force' } : null;
}
function all(actId0, nodeId) { const actId = resolveId(actId0) || ''; const j = read(actId, nodeId); return ready(j) ? { meta: meta(j), title: j.title, sections: j.sections } : null; }

// ---- the factory's feed. Strict: nothing becomes visible unless it passes every check.
function feed(b) {
  const err = (m) => { const e = new Error(m); e.status = 400; throw e; };
  b = b || {};
  const nodeId = String(b.node_id || 'act'), actId = resolveId(String(b.act_id || '')) || '';
  if (!ID.test(actId) || !(byId[actId] || (CEN && CEN.byId[actId]))) err('Unknown act_id.');
  if (nodeId !== 'act' && !findChild(actId, nodeId)) err('Unknown node_id for this Act.');
  if (b.status !== 'published') err('Only status "published" is accepted; send drafts to Drive, not here.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(b.verified_through || '')) || isNaN(Date.parse(b.verified_through))) err('verified_through must be a date YYYY-MM-DD.');
  if (Date.parse(b.verified_through) > Date.now() + 864e5) err('verified_through is in the future.');
  if (!Array.isArray(b.sections) || !b.sections.length) err('sections must be a non-empty list.');
  if (b.sections.length > 5000) err('Too many sections.');
  if (b.expected_sections != null && Number(b.expected_sections) !== b.sections.length) err('expected_sections does not match the number of sections sent.');
  const seen = new Set(), secs = [];
  for (const s of b.sections) {
    const num = String((s && s.num) == null ? '' : s.num).trim().slice(0, 24);
    const text = String((s && s.text) || '').trim();
    if (!num || !text) err('Every section needs a num and text.');
    if (seen.has(num)) err('Duplicate section number ' + num + '.'); seen.add(num);
    secs.push({ num, heading: String(s.heading || '').slice(0, 300), part: String(s.part || '').slice(0, 200), text: text.slice(0, 200000),
      in_force_from: /^\d{4}-\d{2}-\d{2}$/.test(String(s.in_force_from || '')) ? s.in_force_from : null, status: ['in_force', 'not_yet_in_force', 'omitted', 'substituted'].includes(s.status) ? s.status : 'in_force',
      notes: (Array.isArray(s.notes) ? s.notes : []).slice(0, 80).map((n) => ({ n: String(n.n || '').slice(0, 12), text: String(n.text || '').slice(0, 4000), status: n.status === 'not_yet_in_force' ? 'not_yet_in_force' : 'in_force', in_force_from: n.in_force_from || null })) });
  }
  const doc = { status: 'published', act_id: actId, node_id: nodeId, title: String(b.title || (byId[actId] || CEN.byId[actId]).name).slice(0, 300), as_on: String(b.as_on || b.verified_through).slice(0, 10), verified_through: b.verified_through,
    edition: String(b.edition || '').slice(0, 60) || null, lang: /^[a-z]{2}$/.test(String(b.lang || 'en')) ? String(b.lang || 'en') : 'en', sections: secs, fed_at: new Date().toISOString() };
  const body = JSON.stringify(doc);
  if (body.length > 6 * 1024 * 1024) err('Too large (6 MB limit); split it into its parts.');
  fs.mkdirSync(path.join(ROOT, actId), { recursive: true });
  const f = file(actId, nodeId), tmp = f + '.tmp';
  fs.writeFileSync(tmp, body);
  if (fs.existsSync(f)) { try { fs.copyFileSync(f, f.replace(/\.json$/, '.prev')); } catch (e) { /* keep going */ } } // one earlier edition kept for rollback
  fs.renameSync(tmp, f);
  return { ok: true, sections: secs.length };
}

module.exports = { tribunalIndex, TREE, KINDS, KIND_ORDER, centralIndex, list, repeals, resolveId, chainOf, CEN_ROWS: () => (CEN ? CEN.rows : []), mode, setMode, state, index, act, node, section, all, feed, readyMap };
