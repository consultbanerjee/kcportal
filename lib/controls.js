'use strict';
// Control Centre (release 75b): one list of the sections and features the Super Admin can switch on or off,
// for all firms (default) and for one firm (override). Pure data and rules, no database access here, so tests can load it.
//
// Rule for one firm and one key, first match wins:
//   1. the firm's own setting (on or off)
//   2. the platform default (off if the key is in the default-off list)
//   3. on
// Nothing is stored until the Super Admin switches something, so every firm behaves exactly as before.
// Role "client" and role "superadmin" are never gated, and the core screens (Home, Search, Cases, Hearings, Clients, sign-in) have no switch.

const G = ['Judgment', 'Bare Act', 'Case Diary', 'Documents', 'Communication', 'Accounts'];

// kind 'module': enforced by this file's gate and hidden from the menus through the off-list (key = the menu key the menus already test)
// paths are matched against req.path inside /api
const REG = [
  { key: 'landmarks', label: 'Landmark judgments', group: 'Judgment', paths: [/^\/landmarks(\/|$)/] },
  { key: 'legalai', label: 'Vakpati AI (legal questions)', group: 'Judgment', paths: [/^\/legalai(\/|$)/] },
  { key: 'library', label: 'Bare Act library (Central Acts, Law Sets, Subject map)', group: 'Bare Act', paths: [/^\/(acts|lawsets|lawmap)(\/|$)/] },
  { key: 'moves', label: 'File movement', group: 'Case Diary', paths: [/^\/moves(\/|$)/, /^\/matters\/\d+\/moves?(\/|$)/] },
  { key: 'draft', label: 'Drafting', group: 'Documents', paths: [/^\/ai\/(draft|drafts|formats|kinds|client-docs)(\/|$)/] },
  { key: 'letters', label: 'Letters', group: 'Documents', paths: [/^\/letters(\/|$)/] },
  { key: 'register', label: 'In-Out Register', group: 'Documents', paths: [/^\/(register|dak)(\/|$)/] },
  { key: 'mail', label: 'Mail', group: 'Communication', paths: [/^\/(mail|wm)(\/|$)/] },
  { key: 'chats', label: 'Chats', group: 'Communication', paths: [/^\/(chats|chatfaq)(\/|$)/] },
  { key: 'voice', label: 'Voice notes and voice commands', group: 'Communication', paths: [/^\/(voice|voice-notes)(\/|$)/] },
  { key: 'meet', label: 'Video consultations (Meet link, join, recording)', group: 'Communication', paths: [/^\/appointments\/\d+\/(meeting|join|recording)(\/|$)/] },
  { key: 'consents', label: 'Consents', group: 'Communication', paths: [/^\/consents(\/|$)/] },
  { key: 'invsend', label: 'Invoice PDF, sending and pay link', group: 'Accounts', paths: [/^\/invoices\/\d+\/(pdf|send|send-info|pay-link)(\/|$)/] },
  { key: 'pay', label: 'UPI and payment gateway settings', group: 'Accounts', paths: [/^\/(upi|pay-gateway)(\/|$)/] },
];
const KEYS = REG.map((r) => r.key);
const byKey = (k) => REG.find((r) => r.key === k) || null;

// stored text -> data
const parseDefaults = (s) => String(s || '').split(',').map((x) => x.trim()).filter((x) => KEYS.includes(x));
function parseSet(s) {
  let o = {};
  try { o = JSON.parse(String(s || '{}')) || {}; } catch (e) { o = {}; }
  const out = {};
  for (const k of Object.keys(o)) if (KEYS.includes(k) && (o[k] === 'on' || o[k] === 'off')) out[k] = o[k];
  return out;
}

// getS(tenantId, key, fallback) reads one stored setting (tenant 0 = platform)
function state(getS, tid, key) {
  const set = parseSet(getS(tid, 'ctl_set', '')), def = parseDefaults(getS(0, 'ctl_off', ''));
  const firm = set[key] || 'inherit', glob = def.includes(key) ? 'off' : 'on';
  const effective = firm === 'inherit' ? glob : firm;
  return { key, firm, global: glob, effective, reason: firm !== 'inherit' ? 'this firm: ' + firm : glob === 'off' ? 'platform default: off' : 'on' };
}
function offKeys(getS, tid) {
  if (!tid) return [];
  const set = parseSet(getS(tid, 'ctl_set', '')), def = parseDefaults(getS(0, 'ctl_off', ''));
  return KEYS.filter((k) => (set[k] || (def.includes(k) ? 'off' : 'on')) === 'off');
}
// the key a request path belongs to, or null
function keyOfPath(path) {
  for (const r of REG) for (const rx of r.paths) if (rx.test(path)) return r.key;
  return null;
}
// the request is never gated for these roles
const exempt = (u) => !u || !u.tenant_id || u.role === 'superadmin' || u.role === 'client';

module.exports = { REG, KEYS, GROUPS: G, byKey, parseDefaults, parseSet, state, offKeys, keyOfPath, exempt };
