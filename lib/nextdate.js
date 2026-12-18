'use strict';
// Next-date resolver for the Case Diary (release 78a, Fable design 18.12.2026).
// Pure function: no database, no network. Every date carries where it came from and how far it can be trusted.
// Precedence: manual entry, then the published cause list, then the court status, then a date taken from an order.
// If another source gives a different future date, it is reported as a conflict and never silently dropped.
// All dates are YYYY-MM-DD in IST.

const LABEL = {
  manual: 'Manual',
  cause_list: 'Auto: cause list',
  court_status: 'Auto: court status',
  order: 'From order, confirm',
  none: 'Not listed',
};
const CONF = { manual: 'locked', cause_list: 'high', court_status: 'high', order: 'medium', none: 'none' };
const RANK = ['manual', 'cause_list', 'court_status', 'order'];

const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
const futureOrToday = (d, today) => isDate(d) && d >= today;

// hearing-row source -> our source key
const hearingSource = (s) => {
  const v = String(s || 'manual').toLowerCase();
  if (v === 'manual' || v === '') return 'manual';
  if (/cause/.test(v)) return 'cause_list';
  if (/order/.test(v)) return 'order';
  return 'court_status';
};

/**
 * @param {object} i
 * @param {string} i.today                      IST date
 * @param {Array}  i.hearings                   rows {id, hearing_date, next_date, purpose, source, created_at}
 * @param {object} [i.hit]                      latest cause-list hit {list_date, court_no, item_no, bench, list_type, stage, connected, created_at}
 * @param {object} [i.ecourt]                   matter_ecourt row {next_date, status, fetched_at}
 */
function resolve(i) {
  const today = i.today;
  const cands = [];
  const hs = (i.hearings || []).slice().sort((a, b) => String(b.hearing_date).localeCompare(String(a.hearing_date)) || (b.id || 0) - (a.id || 0));
  // only the newest hearing row of each source counts: a later row (even with no next date, e.g. disposed or sine die) replaces the earlier one
  const seen = new Set();
  for (const h of hs) {
    const src = hearingSource(h.source);
    if (seen.has(src)) continue;
    seen.add(src);
    if (!futureOrToday(h.next_date, today)) continue;
    cands.push({ date: h.next_date, source: src, purpose: h.purpose || null, verified_at: h.created_at || null });
  }
  const hit = i.hit;
  if (hit && futureOrToday(hit.list_date, today)) {
    cands.push({ date: hit.list_date, source: 'cause_list', purpose: hit.stage || null, verified_at: hit.created_at || null,
      listing: { date: hit.list_date, room: hit.court_no || null, item: hit.item_no || null, bench: hit.bench || null, list_type: hit.list_type || null, stage: hit.stage || null, connected: !!hit.connected } });
  }
  const ec = i.ecourt;
  if (ec && futureOrToday(ec.next_date, today)) cands.push({ date: ec.next_date, source: 'court_status', purpose: null, verified_at: ec.fetched_at || null });

  if (!cands.length) {
    return { date: null, source: 'none', label: LABEL.none, confidence: 'none', verified_at: null, purpose: null, conflict: null, listing: null, locked: false, state: 'none' };
  }
  // best candidate: highest-precedence source; among equals the earliest date (the one that will come first)
  cands.sort((a, b) => RANK.indexOf(a.source) - RANK.indexOf(b.source) || String(a.date).localeCompare(String(b.date)));
  const win = cands[0];
  const other = cands.find((c) => c.date !== win.date && c.source !== win.source);
  const listing = (cands.find((c) => c.listing) || {}).listing || null;   // the cause-list entry (own date), shown only when it matches the date
  return {
    date: win.date, source: win.source, label: LABEL[win.source], confidence: CONF[win.source], verified_at: win.verified_at, purpose: win.purpose,
    conflict: other ? { date: other.date, source: other.source, label: LABEL[other.source] } : null,
    listing, locked: win.source === 'manual', state: 'dated',
  };
}

module.exports = { resolve, LABEL, CONF, RANK, hearingSource };
