'use strict';
// BARE ACT LIBRARY (owner 15.12.2026): Central / State -> A to Z -> Act -> rules, regulations, notifications, circulars, bye-laws ... -> reader.
// The tree (lib/baretree.json, built by tools/build-baretree.js) says what WILL exist. Text exists only when the factory publishes it
// through /api/bare/feed. Until then every item shows "Coming soon". Nothing here calls an AI or a paid service.
const fs = require('fs'), path = require('path');
const { DATA_DIR, db } = require('../db');
const TREE = require('./baretree.json');

const ROOT = path.join(DATA_DIR, 'bare');
const ID = /^[a-z0-9][a-z0-9._-]{0,80}$/;
const KINDS = { rules: 'Rules', regs: 'Regulations', notif: 'Notifications', circ: 'Circulars', bye: 'Bye-laws', order: 'Orders', amend: 'Amendments and related Acts', sched: 'Schedules', table: 'Tables' };
const KIND_ORDER = ['rules', 'regs', 'notif', 'circ', 'bye', 'order', 'amend', 'sched', 'table'];
const STALE_DAYS = 45; // the factory re-confirms "verified through" regularly; older than this shows an amber note

const getS = (k, d) => { try { const r = db.prepare('SELECT value FROM firm_settings WHERE tenant_id=0 AND key=?').get(k); return r && r.value != null ? r.value : d; } catch (e) { return d; } };
const setS = (k, v) => db.prepare('INSERT INTO firm_settings(tenant_id,key,value) VALUES (0,?,?) ON CONFLICT(tenant_id,key) DO UPDATE SET value=excluded.value').run(k, String(v));

const byId = Object.fromEntries(TREE.acts.map((a) => [a.id, a]));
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
  return { mode: m, live: m === 'on' || (m === 'auto' && n > 0), ready_acts: n, ready_items: Object.values(rm).reduce((s, x) => s + Object.keys(x).length, 0), planned_acts: TREE.acts.length, planned_items: TREE.acts.reduce((s, a) => s + a.children.length, 0) };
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
function act(id) {
  const a = byId[id]; if (!a) return null;
  const rm = readyMap()[id] || {};
  const link = (r) => ({ name: r.name, id: r.id && byId[r.id] ? r.id : null, wef: r.wef || null });
  return {
    id: a.id, name: a.name, year: a.year, tag: a.tag, jur: a.jur, ready: !!rm.act, text: rm.act || null,
    replaces: a.replaces.map(link), replaced_by: a.replaced_by.map(link), repeals: a.repeals.map(link),
    groups: KIND_ORDER.map((k) => ({ kind: k, label: KINDS[k], items: a.children.filter((c) => c.kind === k).map((c) => ({ id: c.id, title: c.title, ready: !!rm[c.id], text: rm[c.id] || null })) })).filter((g) => g.items.length),
  };
}

// ---- reading: contents list, one section, or everything (for printing)
function node(actId, nodeId) {
  const a = byId[actId]; if (!a) return null;
  const c = nodeId === 'act' ? { id: 'act', kind: 'act', title: a.name } : a.children.find((x) => x.id === nodeId); if (!c) return null;
  const j = read(actId, nodeId);
  if (!ready(j)) return { act: { id: a.id, name: a.name }, node: c, soon: true };
  return { act: { id: a.id, name: a.name }, node: c, soon: false, meta: meta(j), toc: j.sections.map((s) => ({ num: s.num, heading: s.heading || '', part: s.part || '' })) };
}
function section(actId, nodeId, num) {
  const j = read(actId, nodeId); if (!ready(j)) return null;
  const s = j.sections.find((x) => String(x.num) === String(num)); return s ? { num: s.num, heading: s.heading || '', part: s.part || '', text: s.text, notes: s.notes || [], in_force_from: s.in_force_from || null, status: s.status || 'in_force' } : null;
}
function all(actId, nodeId) { const j = read(actId, nodeId); return ready(j) ? { meta: meta(j), title: j.title, sections: j.sections } : null; }

// ---- the factory's feed. Strict: nothing becomes visible unless it passes every check.
function feed(b) {
  const err = (m) => { const e = new Error(m); e.status = 400; throw e; };
  b = b || {};
  const actId = String(b.act_id || ''), nodeId = String(b.node_id || 'act');
  if (!ID.test(actId) || !byId[actId]) err('Unknown act_id.');
  if (nodeId !== 'act' && !byId[actId].children.some((c) => c.id === nodeId)) err('Unknown node_id for this Act.');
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
  const doc = { status: 'published', act_id: actId, node_id: nodeId, title: String(b.title || byId[actId].name).slice(0, 300), as_on: String(b.as_on || b.verified_through).slice(0, 10), verified_through: b.verified_through,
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

module.exports = { TREE, KINDS, mode, setMode, state, index, act, node, section, all, feed, readyMap };
