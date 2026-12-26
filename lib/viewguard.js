'use strict';
// VIEW AS FIRM, the guard (79zd, owner order 26.12.2026). No AI, plain code.
// While a Super Admin looks at the portal "as a firm" (routes/viewas.js), the request runs inside a marked context.
// Inside that context nothing may change:
//   - every database statement that would change data is skipped (it answers "0 rows changed"); reading is untouched;
//   - the audit line is the only write let through, and it is written against the Super Admin, never against the firm user;
//   - mail, WhatsApp and number series call refuse() and stop with an error.
// The mark is lifted when the answer has gone out, so background work that a request started is never left read-only.
// Code that a file runs while it is being loaded (table set-up) is always run outside the mark.
const { AsyncLocalStorage } = require('async_hooks');
const als = new AsyncLocalStorage();

const MSG = 'Read only: you are viewing this firm as Super Admin. Nothing was changed. Tap "Back to Super Admin" to work normally.';
const cur = () => { const s = als.getStore(); return s && !s.done && !s.pass ? s : null; };
const viewing = () => !!cur();
// the one write that is allowed (the audit line); synchronous only
function bypass(fn) { const s = als.getStore(); if (!s) return fn(); const p = s.pass; s.pass = true; try { return fn(); } finally { s.pass = p; } }
function refuse() { if (cur()) { const e = new Error(MSG); e.viewAs = true; throw e; } }
const run = (store, fn) => als.run(store, fn);

const SETUP = /^\s*(CREATE|ALTER)\b/i;      // table set-up is not data
const WRITES = /\b(INSERT|UPDATE|DELETE|REPLACE|DROP)\b/i;
let installed = false;
function install(db) {
  if (installed) return; installed = true;
  const P = Object.getPrototypeOf(db.prepare('SELECT 1'));
  const skip = (st) => cur() && !st.readonly && !SETUP.test(st.source || '');
  const oRun = P.run, oGet = P.get, oAll = P.all, oIter = P.iterate;
  P.run = function (...a) { return skip(this) ? { changes: 0, lastInsertRowid: 0 } : oRun.apply(this, a); };
  P.get = function (...a) { return skip(this) ? undefined : oGet.apply(this, a); };
  P.all = function (...a) { return skip(this) ? [] : oAll.apply(this, a); };
  P.iterate = function (...a) { return skip(this) ? [][Symbol.iterator]() : oIter.apply(this, a); };
  const oExec = db.exec.bind(db);
  db.exec = (sql) => (cur() && WRITES.test(String(sql)) ? db : oExec(sql));
  // a file loaded for the first time during a viewed request sets itself up outside the mark
  const M = require('module'), oReq = M.prototype.require;
  M.prototype.require = function (id) { return als.getStore() ? als.exit(() => oReq.call(this, id)) : oReq.call(this, id); };
}

module.exports = { install, run, cur, viewing, bypass, refuse, MSG };
