'use strict';
// Super Admin layer: plans and module switches per firm, Claude on/off, token and cost meter, subscription invoices,
// dues handling, and the onboarding checklist each firm's Admin sees.
const L = require('../lib');
const AI = require('../aicore');
const { db, audit } = L;
const C = require('../lib/controls');

// Modules a firm can be given. Switching one off hides it from the menu and closes its API.
const MODULES = [
  ['accounts', 'Accounts and reports'], ['crm', 'CRM (leads, tickets, calls)'], ['calendar', 'Calendar and birthdays'],
  ['repository', 'Repository (court and library links)'], ['judgments', 'Judgments'], ['ai', 'AI drafting, email and chat (Claude)'], ['research', 'Research Desk (law search and AI questions)'], ['land', 'Land Records (Banglar Bhumi records library)'], ['time', 'Time and billing (hours, timer, bill time)'], ['efiling', 'Filing forums (e-filing guide)'],
  ['compliance', 'Compliance (compliance areas and client register)'],   // 79s, 79t English name: on for every firm until the Super Admin unticks it for a firm
  ['mailbox', 'Firm mailbox (the firm sends and reads its own e-mail address in the portal)'],   // 79w: on for every firm until unticked; off = the firm's mail goes from the portal default sender and the Mail screen is closed
];
const PLANS = {
  starter: { label: 'Starter', off: ['ai', 'crm', 'research', 'time'] },
  standard: { label: 'Standard', off: ['ai'] },
  premium: { label: 'Premium (everything)', off: [] },
};
const GATES = [
  [/^\/(invoices|payments|cash|bank|reports|ledger|payees|payee-payments|recurring|expenses|books)(\/|$)/, 'accounts'],
  [/^\/(leads|tickets|appointments|consult-types)(\/|$)/, 'crm'],
  [/^\/calendar(\/|$)/, 'calendar'],
  [/^\/repository(\/|$)/, 'repository'],
  [/^\/(followups)(\/|$)/, 'crm'],
  [/^\/judgments(\/|$)/, 'judgments'],
  [/^\/research(\/|$)/, 'research'],
  [/^\/land(\/|$)/, 'land'],
  [/^\/(filing-forums|filing-prep)(\/|$)/, 'efiling'],
  [/^\/time(\/|$)/, 'time'],
  [/^\/compliance(\/|$)/, 'compliance'],
  [/^\/wm(\/|$)/, 'mailbox'],   // 79w: the firm's own mailbox screen (routes/webmail.js)
];
const todayStr = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const offList = (tid) => AI.getS(tid, 'sa_off', '').split(',').filter(Boolean);
// everything switched off for a firm: the plan modules above plus the Control Centre switches (75b)
const offAll = (tid) => offList(tid).concat(C.offKeys(AI.getS, tid));
const monthOf = (d) => d.slice(0, 7);
const RATE = () => ({
  rin: parseFloat(AI.getS(0, 'sa_rate_in', '3')) || 0, rout: parseFloat(AI.getS(0, 'sa_rate_out', '15')) || 0, fx: parseFloat(AI.getS(0, 'sa_usd_inr', '88')) || 0,
});
// usage cost in paise for one firm and one month (YYYY-MM); markup is the firm's own percentage
function usageOf(tid, month) {
  const R = RATE(), mk = parseFloat(AI.getS(tid, 'sa_markup', '0')) || 0;
  const r = db.prepare("SELECT COUNT(*) calls, COALESCE(SUM(in_tok),0) i, COALESCE(SUM(out_tok),0) o, COALESCE(SUM(COALESCE(cost_usd, in_tok/1e6*?+out_tok/1e6*?)),0) usd FROM ai_usage WHERE tenant_id=? AND substr(created_at,1,7)=?").get(R.rin, R.rout, tid, month);
  const usd = r.usd;
  const raw = Math.round(usd * R.fx * 100);
  return { calls: r.calls, in_tok: r.i, out_tok: r.o, usd: +usd.toFixed(4), cost_paise: raw, bill_paise: Math.round(raw * (1 + mk / 100)), markup: mk };
}
const prevMonth = (d) => { const [y, m] = d.slice(0, 7).split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`; };

function generate(period, byUser) {
  const out = [];
  for (const f of db.prepare("SELECT id,name FROM tenants WHERE kind='firm' AND active=1").all()) {
    if (db.prepare("SELECT 1 FROM sub_invoices WHERE tenant_id=? AND kind='monthly' AND period=?").get(f.id, period)) continue;
    const fee = L.int(AI.getS(f.id, 'sa_fee', '0')) || 0;
    const ai = AI.getS(f.id, 'sa_ai_bill', '1') === '1' ? usageOf(f.id, period).bill_paise : 0;
    if (fee + ai <= 0) continue;
    const grace = L.int(AI.getS(f.id, 'sa_net', '10')) || 10;
    const due = new Date(Date.now() + 19800000 + grace * 86400000).toISOString().slice(0, 10);
    const id = db.prepare("INSERT INTO sub_invoices(tenant_id,kind,period,plan_paise,ai_paise,total_paise,note,due_date) VALUES (?,?,?,?,?,?,?,?)").run(f.id, 'monthly', period, fee, ai, fee + ai, 'Portal subscription and AI usage for ' + period, due).lastInsertRowid;
    out.push({ id, firm: f.name, total_paise: fee + ai });
  }
  audit(null, byUser || null, 'sub_generated', 'platform', 0, period + ' x' + out.length, '');
  return out;
}
// dues: firms with an invoice overdue beyond their grace days are disabled when auto-suspend is on (never an exempt firm)
function enforceDues() {
  const sus = [];
  for (const f of db.prepare("SELECT id,name FROM tenants WHERE kind='firm' AND active=1").all()) {
    if (AI.getS(f.id, 'sa_exempt', '0') === '1' || AI.getS(f.id, 'sa_autosuspend', '0') !== '1') continue;
    const g = L.int(AI.getS(f.id, 'sa_grace', '15')) || 15, lim = new Date(Date.now() + 19800000 - g * 86400000).toISOString().slice(0, 10);
    if (db.prepare("SELECT 1 FROM sub_invoices WHERE tenant_id=? AND status='due' AND due_date<?").get(f.id, lim)) {
      db.prepare('UPDATE tenants SET active=0 WHERE id=?').run(f.id);
      db.prepare('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE tenant_id=?)').run(f.id);
      audit(null, null, 'firm_suspended_dues', 'tenant', f.id, f.name, ''); sus.push(f.name);
    }
  }
  return sus;
}

module.exports = (app) => {
  const SA = L.need('superadmin');
  const T = (req) => req.user.tenant_id;

  // ---- module gate (runs before every route below it) ----
  app.use('/api', (req, res, next) => {
    if (!req.user || !req.user.tenant_id || req.user.role === 'superadmin') return next();
    for (const [re, mod] of GATES) if (re.test(req.path)) {
      if (offList(req.user.tenant_id).includes(mod)) return res.status(403).json({ error: 'This part is not included in your plan. Please contact the portal provider.' });
      break;
    }
    // Control Centre (75b): sections and features the Super Admin has switched off for all firms or for this firm
    const ck = C.keyOfPath(req.path);
    if (ck && !C.exempt(req.user) && C.offKeys(AI.getS, req.user.tenant_id).includes(ck)) return res.status(403).json({ error: 'This part has been switched off for your firm. Please contact the portal provider.' });
    next();
  });
  // 7-tab release (14.12.2026): Super Admin switches for the office menu, the Home search scopes, the AI hook and the Home mic.
  // Default 'sections' = the old menu, so deploying changes nothing until the Super Admin switches it on (and switching back is the rollback).
  const SCOPES = ['mine', 'library', 'web'];
  // 79k one-time migration (Fable decision 23.12.2026): every firm gets the 7-tab office menu. It runs once, guarded by a marker, so the Super Admin can still switch back to the old sections and it stays that way.
  if (AI.getS(0, 'mig_shell_79k', '') !== '1') { AI.setS(0, 'ui_shell', 'tabs7'); AI.setS(0, 'mig_shell_79k', '1'); }
  const shellFirms = () => String(AI.getS(0, 'ui_shell_firms', '')).split(',').map((x) => L.int(x)).filter(Boolean);
  const uiFlags = (t) => ({
    shell: AI.getS(0, 'ui_shell', 'sections') === 'tabs7' || shellFirms().includes(t) ? 'tabs7' : 'sections',
    scopes: String(AI.getS(0, 'search_scopes', 'mine')).split(',').filter((x) => SCOPES.includes(x)),
    search_ai: AI.getS(0, 'search_ai', '0') === '1',
    search_mic: AI.getS(0, 'search_mic', '1') === '1',
    // step 2 (14.12.2026): Judgment tab question search + structured note; default off, and only with the 7-tab shell
    judg_search: AI.getS(0, 'judg_search', '0') === '1' && (AI.getS(0, 'ui_shell', 'sections') === 'tabs7' || shellFirms().includes(t)),
  });
  app.locals.uiFlags = uiFlags;
  app.get('/api/modules', L.requireLogin, (req, res) => {
    const t = req.user.tenant_id, off = req.user.role === 'superadmin' ? [] : (C.exempt(req.user) ? offList(t) : offAll(t)).concat(require('./research').firmOn(t) ? [] : ['research']);
    const advOff = require('./team').offList(t, req.user.role);
    const powered = AI.getS(t, 'sa_powered', '');
    res.json({ off, advOff, claude: AI.allowed(t), powered, product: AI.getS(0, 'sa_product', ''), ...uiFlags(t) });
  });

  // ---- Control Centre (75b): switch sections and features for all firms or for one firm ----
  db.exec('CREATE TABLE IF NOT EXISTS ctl_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT DEFAULT CURRENT_TIMESTAMP, user_id INTEGER, firm_id INTEGER, ckey TEXT, old_state TEXT, new_state TEXT)');
  const ctlView = (firmId) => C.REG.map((r) => {
    const st = C.state(AI.getS, firmId || 0, r.key), def = C.parseDefaults(AI.getS(0, 'ctl_off', '')).includes(r.key) ? 'off' : 'on';
    return { key: r.key, label: r.label, group: r.group, global: def, firm: firmId ? st.firm : 'inherit', effective: firmId ? st.effective : def, reason: firmId ? st.reason : (def === 'off' ? 'platform default: off' : 'on') };
  });
  app.get('/api/platform/controls', SA, (req, res) => {
    const firmId = L.int(req.query.firm) || 0;
    if (firmId && !db.prepare("SELECT 1 FROM tenants WHERE id=? AND kind='firm'").get(firmId)) return res.status(404).json({ error: 'Firm not found.' });
    const firms = db.prepare("SELECT id,name,active FROM tenants WHERE kind='firm' ORDER BY id").all().map((f) => ({ ...f, overrides: Object.keys(C.parseSet(AI.getS(f.id, 'ctl_set', ''))).length }));
    res.json({ firm: firmId, groups: C.GROUPS, items: ctlView(firmId), firms, defaults_off: C.parseDefaults(AI.getS(0, 'ctl_off', '')).length });
  });
  app.put('/api/platform/controls', SA, (req, res) => {
    const b = req.body || {}; if (b.firm !== undefined && b.firm !== null && b.firm !== 0 && !(Number.isInteger(b.firm) && b.firm > 0)) return res.status(400).json({ error: 'Choose a valid firm.' });
    const firmId = b.firm || 0, key = String(b.key || ''), st = String(b.state || '');
    if (!C.byKey(key)) return res.status(400).json({ error: 'Unknown switch.' });
    if (!['on', 'off', 'inherit'].includes(st)) return res.status(400).json({ error: 'Choose on, off or inherit.' });
    if (firmId && !db.prepare("SELECT 1 FROM tenants WHERE id=? AND kind='firm'").get(firmId)) return res.status(404).json({ error: 'Firm not found.' });
    let before, after;
    if (!firmId) {                                   // platform default: only on or off
      if (st === 'inherit') return res.status(400).json({ error: 'The platform default is on or off.' });
      const cur = C.parseDefaults(AI.getS(0, 'ctl_off', ''));
      before = cur.includes(key) ? 'off' : 'on';
      const next = st === 'off' ? Array.from(new Set(cur.concat(key))) : cur.filter((x) => x !== key);
      AI.setS(0, 'ctl_off', next.join(',')); after = st;
    } else {
      const cur = C.parseSet(AI.getS(firmId, 'ctl_set', ''));
      before = cur[key] || 'inherit';
      if (st === 'inherit') delete cur[key]; else cur[key] = st;
      AI.setS(firmId, 'ctl_set', Object.keys(cur).length ? JSON.stringify(cur) : ''); after = st;
    }
    if (before !== after) {
      db.prepare('INSERT INTO ctl_log(user_id,firm_id,ckey,old_state,new_state) VALUES (?,?,?,?,?)').run(req.user.id, firmId, key, before, after);
      audit(null, req.user.id, 'control_changed', 'tenant', firmId, key + ': ' + before + ' to ' + after, L.ip(req));
    }
    res.json({ ok: true, items: ctlView(firmId) });
  });

  // 75d: history, one-click rollback, reset a firm to the platform default
  const ctlSet = (firmId, key, st) => {
    if (!firmId) { const cur = C.parseDefaults(AI.getS(0, 'ctl_off', '')); AI.setS(0, 'ctl_off', (st === 'off' ? Array.from(new Set(cur.concat(key))) : cur.filter((x) => x !== key)).join(',')); }
    else { const cur = C.parseSet(AI.getS(firmId, 'ctl_set', '')); if (st === 'inherit') delete cur[key]; else cur[key] = st; AI.setS(firmId, 'ctl_set', Object.keys(cur).length ? JSON.stringify(cur) : ''); }
  };
  app.get('/api/platform/controls/history', SA, (req, res) => {
    const f = req.query.firm === undefined || req.query.firm === '' ? null : (L.int(req.query.firm) || 0);
    const rows = db.prepare(`SELECT l.id,l.at,l.firm_id,l.ckey,l.old_state,l.new_state,u.name by_name, t.name firm_name FROM ctl_log l LEFT JOIN users u ON u.id=l.user_id LEFT JOIN tenants t ON t.id=l.firm_id ${f === null ? '' : 'WHERE l.firm_id=?'} ORDER BY l.id DESC LIMIT 60`).all(...(f === null ? [] : [f]));
    res.json({ rows: rows.map((r) => ({ ...r, label: (C.byKey(r.ckey) || {}).label || r.ckey })) });
  });
  app.post('/api/platform/controls/rollback/:id', SA, (req, res) => {
    const r = db.prepare('SELECT * FROM ctl_log WHERE id=?').get(L.int(req.params.id) || 0);
    if (!r || !C.byKey(r.ckey)) return res.status(404).json({ error: 'Change not found.' });
    const firmId = r.firm_id || 0, now = firmId ? C.parseSet(AI.getS(firmId, 'ctl_set', ''))[r.ckey] || 'inherit' : (C.parseDefaults(AI.getS(0, 'ctl_off', '')).includes(r.ckey) ? 'off' : 'on');
    ctlSet(firmId, r.ckey, r.old_state);
    db.prepare('INSERT INTO ctl_log(user_id,firm_id,ckey,old_state,new_state) VALUES (?,?,?,?,?)').run(req.user.id, firmId, r.ckey, now, r.old_state);
    audit(null, req.user.id, 'control_rollback', 'tenant', firmId, r.ckey + ': back to ' + r.old_state, L.ip(req));
    res.json({ ok: true, items: ctlView(firmId) });
  });
  app.post('/api/platform/controls/reset', SA, (req, res) => {
    const firmId = L.int((req.body || {}).firm) || 0;
    if (!firmId || !db.prepare("SELECT 1 FROM tenants WHERE id=? AND kind='firm'").get(firmId)) return res.status(400).json({ error: 'Choose a firm.' });
    const cur = C.parseSet(AI.getS(firmId, 'ctl_set', ''));
    for (const k of Object.keys(cur)) db.prepare('INSERT INTO ctl_log(user_id,firm_id,ckey,old_state,new_state) VALUES (?,?,?,?,?)').run(req.user.id, firmId, k, cur[k], 'inherit');
    AI.setS(firmId, 'ctl_set', '');
    audit(null, req.user.id, 'control_reset', 'tenant', firmId, Object.keys(cur).length + ' switches cleared', L.ip(req));
    res.json({ ok: true, cleared: Object.keys(cur).length, items: ctlView(firmId) });
  });

  // ---- firms: plan, modules, Claude switch ----
  app.get('/api/platform/overview', SA, (req, res) => {
    const month = monthOf(todayStr()), R = RATE();
    const firms = db.prepare("SELECT id,name,slug,active FROM tenants WHERE kind='firm' ORDER BY id").all().map((f) => {
      const u = usageOf(f.id, month), g = (k, d) => AI.getS(f.id, k, d);
      const due = db.prepare("SELECT COALESCE(SUM(total_paise),0) v, COUNT(*) n FROM sub_invoices WHERE tenant_id=? AND status='due'").get(f.id);
      return { ...f, max_users: L.int(g('sa_max_users', '0')) || 0, max_clients: L.int(g('sa_max_clients', '0')) || 0, users_n: db.prepare("SELECT COUNT(*) n FROM users WHERE tenant_id=? AND role<>'client' AND active=1").get(f.id).n, clients_n: db.prepare('SELECT COUNT(*) n FROM clients WHERE tenant_id=?').get(f.id).n, plan: g('sa_plan', 'premium'), fee_paise: L.int(g('sa_fee', '0')) || 0, off: offList(f.id), claude: AI.svcFirm(f.id, 'claude'), ecourts: AI.svcFirm(f.id, 'courtdata'), markup: u.markup, ai_bill: g('sa_ai_bill', '1') === '1',
        autosuspend: g('sa_autosuspend', '0') === '1', exempt: g('sa_exempt', '0') === '1', grace: L.int(g('sa_grace', '15')) || 15, net: L.int(g('sa_net', '10')) || 10, powered: g('sa_powered', ''), usage: u, due_paise: due.v, due_n: due.n,
        drive: !!AI.dec(g('drive_refresh', '')),
        users: db.prepare("SELECT COUNT(*) n FROM users WHERE tenant_id=? AND role<>'client' AND active=1").get(f.id).n };
    });
    res.json({ month, firms, modules: MODULES, plans: Object.fromEntries(Object.entries(PLANS).map(([k, v]) => [k, v.label])),
      claude_all: AI.getS(0, 'sa_claude_all', '1') === '1', ecourts_all: AI.getS(0, 'sa_ecourts_all', '1') === '1', courtdata_mode: AI.getS(0, 'courtdata_mode', 'free'), ecourts_key_set: !!AI.secret(0, 'platform_ecourts_key'), rates: { in: R.rin, out: R.rout, fx: R.fx }, key_set: !!AI.secret(0, 'platform_key'), key_env: !!process.env.ANTHROPIC_API_KEY,
      product: AI.getS(0, 'sa_product', ''), auto_bill: AI.getS(0, 'sa_auto', '0') === '1',
      ui_shell: AI.getS(0, 'ui_shell', 'sections'), ui_shell_firms: shellFirms().join(','), search_scopes: String(AI.getS(0, 'search_scopes', 'mine')), search_ai: AI.getS(0, 'search_ai', '0') === '1', search_mic: AI.getS(0, 'search_mic', '1') === '1', judg_search: AI.getS(0, 'judg_search', '0') === '1' });
  });
  app.put('/api/platform/firms/:id/plan', SA, (req, res) => {
    const f = db.prepare("SELECT * FROM tenants WHERE id=? AND kind='firm'").get(req.params.id);
    if (!f) return res.status(404).json({ error: 'Not found.' });
    const b = req.body || {}, S = (k, v) => AI.setS(f.id, k, v);
    const offWas = offList(f.id).slice().sort().join(',');
    if (b.plan && PLANS[b.plan]) { S('sa_plan', b.plan); if (b.apply_preset) S('sa_off', PLANS[b.plan].off.join(',')); }
    if (Array.isArray(b.off)) S('sa_off', b.off.filter((m) => MODULES.some((x) => x[0] === m)).join(','));
    if (b.fee !== undefined) { const n = Math.round(Number(b.fee) * 100); if (!(n >= 0 && n < 1e10)) return res.status(400).json({ error: 'Enter a valid monthly fee.' }); S('sa_fee', String(n)); }
    if (b.claude !== undefined) S('sa_claude', b.claude ? '1' : '0');
    if (b.ecourts !== undefined) S('sa_ecourts', b.ecourts ? '1' : '0');
    if (b.markup !== undefined) { const n = Number(b.markup); if (!(n >= 0 && n <= 1000)) return res.status(400).json({ error: 'Markup must be between 0 and 1000 percent.' }); S('sa_markup', String(n)); }
    for (const [k, key] of [['ai_bill', 'sa_ai_bill'], ['autosuspend', 'sa_autosuspend'], ['exempt', 'sa_exempt']]) if (b[k] !== undefined) S(key, b[k] ? '1' : '0');
    for (const [k, key, lo, hi] of [['grace', 'sa_grace', 1, 120], ['net', 'sa_net', 1, 90]]) if (b[k] !== undefined) { const n = L.int(b[k]); if (!(n >= lo && n <= hi)) return res.status(400).json({ error: `${k} days must be ${lo}–${hi}.` }); S(key, String(n)); }
    for (const [k, key] of [['max_users', 'sa_max_users'], ['max_clients', 'sa_max_clients']]) if (b[k] !== undefined) { const n = L.int(b[k], 0); if (!(n >= 0 && n <= 100000)) return res.status(400).json({ error: 'Limits must be 0 (no limit) or a positive number.' }); S(key, String(n)); }
    if (b.powered !== undefined) S('sa_powered', L.str(b.powered, 120));
    audit(null, req.user.id, 'firm_plan_changed', 'tenant', f.id, Object.keys(b).join(','), L.ip(req));
    const offNow = offList(f.id).slice().sort().join(',');   // 79s: every module switch is written to the audit log with before and after
    if (offNow !== offWas) audit(null, req.user.id, 'firm_modules_changed', 'tenant', f.id, 'off before: ' + (offWas || 'none') + '; off now: ' + (offNow || 'none'), L.ip(req));
    res.json({ ok: true });
  });
  app.put('/api/platform/settings', SA, async (req, res) => {
    const b = req.body || {};
    // 79r: the Judgment "Ask" switch goes from off to on only when the engine token is set and a probe of the engine succeeds now (checked first, so nothing is half saved)
    if (b.judg_search && AI.getS(0, 'judg_search', '0') !== '1') { let good = false; try { good = await require('./judgsearch').probe(); } catch (e) { good = false; } if (!good) return res.status(409).json({ error: 'The search engine is not ready, so "Ask" was left off. ' + (AI.getS(0, 'judg_probe_note', '') || '') }); }
    if (b.claude_all !== undefined) AI.setS(0, 'sa_claude_all', b.claude_all ? '1' : '0');
    if (b.ecourts_all !== undefined) AI.setS(0, 'sa_ecourts_all', b.ecourts_all ? '1' : '0');
    if (b.courtdata_mode !== undefined) { if (!['free', 'paid', 'both'].includes(b.courtdata_mode)) return res.status(400).json({ error: 'Choose free, paid or both.' }); AI.setS(0, 'courtdata_mode', b.courtdata_mode); }
    if (typeof b.ecourts_key === 'string' && b.ecourts_key !== '') AI.setSecret(0, 'platform_ecourts_key', b.ecourts_key === '__clear__' ? '' : L.str(b.ecourts_key, 200));
    for (const [k, key] of [['rate_in', 'sa_rate_in'], ['rate_out', 'sa_rate_out'], ['usd_inr', 'sa_usd_inr']]) if (b[k] !== undefined) { const n = Number(b[k]); if (!(n >= 0 && n < 100000)) return res.status(400).json({ error: 'Enter valid rates.' }); AI.setS(0, key, String(n)); }
    if (typeof b.platform_key === 'string' && b.platform_key !== '') AI.setSecret(0, 'platform_key', b.platform_key === '__clear__' ? '' : L.str(b.platform_key, 300));
    if (b.product !== undefined) AI.setS(0, 'sa_product', L.str(b.product, 80));
    if (b.auto_bill !== undefined) AI.setS(0, 'sa_auto', b.auto_bill ? '1' : '0');
    if (b.ui_shell !== undefined) { if (!['tabs7', 'sections'].includes(b.ui_shell)) return res.status(400).json({ error: 'Choose 7 tabs or the old sections.' }); AI.setS(0, 'ui_shell', b.ui_shell); }
    if (b.ui_shell_firms !== undefined) AI.setS(0, 'ui_shell_firms', [...new Set(String(b.ui_shell_firms).split(/[\s,]+/).map((x) => L.int(x)).filter(Boolean))].join(','));
    if (b.search_scopes !== undefined) { const xs = (Array.isArray(b.search_scopes) ? b.search_scopes : String(b.search_scopes).split(',')).filter((x) => SCOPES.includes(x)); AI.setS(0, 'search_scopes', ['mine', ...xs.filter((x) => x !== 'mine')].join(',')); }
    if (b.search_ai !== undefined) AI.setS(0, 'search_ai', b.search_ai ? '1' : '0');
    if (b.search_mic !== undefined) AI.setS(0, 'search_mic', b.search_mic ? '1' : '0');
    if (b.judg_search !== undefined) AI.setS(0, 'judg_search', b.judg_search ? '1' : '0');
    audit(null, req.user.id, 'platform_settings', 'platform', 0, Object.keys(b).join(','), L.ip(req));
    res.json({ ok: true });
  });

  // ---- AI provider switch: which company's model does which job (10.12.2026) ----
  app.get('/api/platform/ai', SA, (req, res) => {
    const P = AI.P; const month = monthOf(todayStr());
    const used = db.prepare("SELECT COALESCE(provider,'anthropic') provider, COUNT(*) calls, COALESCE(SUM(in_tok),0) in_tok, COALESCE(SUM(out_tok),0) out_tok, COALESCE(SUM(cost_usd),0) usd FROM ai_usage WHERE substr(created_at,1,7)=? GROUP BY 1").all(month);
    res.json({ auto: P.autoOn(), auto_fails: AI.getS(0, 'ai_auto_fails', '3'), auto_rest: AI.getS(0, 'ai_auto_rest_min', '30'), live: P.status(), switches: P.switches.slice(0, 10), final: P.finalProvider(), order: P.order(), bulk_paid_fallback: AI.getS(0, 'ai_bulk_paid_fallback', '1') === '1', local_url: P.localUrl(), month,
      providers: Object.entries(P.PROVIDERS).map(([id, d]) => ({ id, label: d.label, paid: d.paid, enabled: P.enabled(id), ready: P.ready(id), key_set: id === 'local' ? !!AI.secret(0, d.key) : !!P.keyOf(id), strong: P.modelOf(id, 'strong'), fast: P.modelOf(id, 'fast'), strong_default: d.strong, fast_default: d.fast, rates: P.rates(id), usage: used.find((u) => u.provider === id) || null })),
      features: P.FEATURES.map(([id, label, def]) => ({ id, label, def, tier: P.tierOf(id) })) });
  });
  app.put('/api/platform/ai', SA, (req, res) => {
    const P = AI.P; const b = req.body || {};
    if (b.final !== undefined) { if (!P.PROVIDERS[b.final] || !P.PROVIDERS[b.final].paid) return res.status(400).json({ error: 'Choose Claude, Gemini or ChatGPT.' }); AI.setS(0, 'ai_prov_final', b.final); }
    if (Array.isArray(b.order)) AI.setS(0, 'ai_prov_order', b.order.filter((x) => P.PROVIDERS[x] && P.PROVIDERS[x].paid).join(','));
    if (b.bulk_paid_fallback !== undefined) AI.setS(0, 'ai_bulk_paid_fallback', b.bulk_paid_fallback ? '1' : '0');
    if (b.auto !== undefined) AI.setS(0, 'ai_auto', b.auto ? '1' : '0');
    for (const [k, key, lo, hi] of [['auto_fails', 'ai_auto_fails', 1, 20], ['auto_rest', 'ai_auto_rest_min', 5, 1440]]) if (b[k] !== undefined && b[k] !== '') { const n = parseInt(b[k], 10); if (!(n >= lo && n <= hi)) return res.status(400).json({ error: 'Enter valid change-over values.' }); AI.setS(0, key, String(n)); }
    if (typeof b.local_url === 'string') { const u = b.local_url.trim(); if (u && !/^https:\/\/[^\s]+$/.test(u)) return res.status(400).json({ error: 'The local model address must start with https://' }); AI.setS(0, 'ai_local_url', u); }
    for (const pr of b.providers || []) {
      const d = P.PROVIDERS[pr.id]; if (!d) continue;
      if (pr.enabled !== undefined) AI.setS(0, 'ai_on_' + pr.id, pr.enabled ? '1' : '0');
      if (typeof pr.key === 'string' && pr.key !== '') AI.setSecret(0, d.key, pr.key === '__clear__' ? '' : L.str(pr.key, 400));
      for (const size of ['strong', 'fast']) if (typeof pr[size] === 'string') AI.setS(0, `ai_m_${pr.id}_${size}`, L.str(pr[size].trim(), 80));
      if (pr.budget !== undefined && pr.budget !== '') { const n = Number(pr.budget); if (!(n >= 0 && n < 1e6)) return res.status(400).json({ error: 'Enter a valid budget.' }); AI.setS(0, 'ai_budget_' + pr.id, String(n)); }
      for (const k of ['rate_in', 'rate_out']) if (pr[k] !== undefined && pr[k] !== '') { const n = Number(pr[k]); if (!(n >= 0 && n < 1000)) return res.status(400).json({ error: 'Enter valid prices.' }); AI.setS(0, `ai_${k}_${pr.id}`, String(n)); }
    }
    for (const f of b.features || []) if (P.FEATURES.some((x) => x[0] === f.id) && (P.TIERS.includes(f.tier) || f.tier === '')) AI.setS(0, 'ai_tier_' + f.id, f.tier);
    if (b.final !== undefined && !P.ready(P.finalProvider())) { audit(null, req.user.id, 'ai_provider', 'platform', 0, JSON.stringify({ final: b.final }), L.ip(req)); return res.json({ ok: true, warning: 'Saved, but ' + P.PROVIDERS[P.finalProvider()].label + ' is not ready (switched off or no key). Jobs will go to the next ready provider.' }); }
    audit(null, req.user.id, 'ai_provider', 'platform', 0, Object.keys(b).join(','), L.ip(req));
    res.json({ ok: true });
  });
  // one tiny request to a provider, so the Super Admin can see the key and address work
  // models the provider's key can use, for the model drop-downs
  app.get('/api/platform/ai/models', SA, async (req, res) => {
    const P = AI.P; const id = String(req.query.provider || ''); if (!P.PROVIDERS[id]) return res.status(400).json({ error: 'Unknown provider.' });
    try { res.json({ models: await P.listModels(id) }); } catch (e) { res.json({ models: [], error: String(e.detail || e.message).slice(0, 160) }); }
  });
  app.post('/api/platform/ai/test', SA, async (req, res) => {
    const P = AI.P; const id = (req.body || {}).provider; if (!P.PROVIDERS[id]) return res.status(400).json({ error: 'Unknown provider.' });
    const body = { system: 'Reply with the single word OK.', messages: [{ role: 'user', content: 'Test' }], max_tokens: 20 }; const m = P.modelOf(id, 'fast'); const t0 = Date.now();
    try {
      const r = id === 'gemini' ? await P.callGemini(body, m, { timeoutMs: 30000 }) : id === 'anthropic' ? await fetch((process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com') + '/v1/messages', { method: 'POST', headers: { 'x-api-key': P.keyOf('anthropic'), 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, body: JSON.stringify({ ...body, model: m }) }).then(async (x) => { const j = await x.json().catch(() => ({})); if (!x.ok) throw Object.assign(new Error('HTTP ' + x.status), { detail: j.error && j.error.message }); return j; }) : await P.callOpenAICompat(id, body, m, { timeoutMs: 60000 });
      res.json({ ok: true, model: m, ms: Date.now() - t0, reply: AI.textOf(r).slice(0, 40) });
    } catch (e) {
      let error = String(e.detail || e.httpStatus || e.message).slice(0, 200);
      // a model this key may not use (e.g. Gemini 2.5 for new keys): show which models the key can use
      if (id === 'gemini') { try { const ms = await P.listGemini(); if (ms.length) error += ' | Models this key can use: ' + ms.slice(0, 15).join(', '); } catch (e2) { /* key itself failed */ } }
      return res.json({ ok: false, model: m, ms: Date.now() - t0, error });
    }
  });

  // ---- token and cost meter ----
  app.get('/api/platform/usage', SA, (req, res) => {
    const month = /^\d{4}-\d{2}$/.test(req.query.month || '') ? req.query.month : monthOf(todayStr());
    const firms = db.prepare("SELECT id,name FROM tenants WHERE kind='firm' ORDER BY id").all().map((f) => ({
      id: f.id, name: f.name, ...usageOf(f.id, month),
      by_feature: db.prepare("SELECT feature, COUNT(*) calls, SUM(in_tok) in_tok, SUM(out_tok) out_tok FROM ai_usage WHERE tenant_id=? AND substr(created_at,1,7)=? GROUP BY feature ORDER BY 2 DESC").all(f.id, month) }));
    const months = db.prepare('SELECT DISTINCT substr(created_at,1,7) m FROM ai_usage ORDER BY 1 DESC LIMIT 18').all().map((x) => x.m);
    res.json({ month, months, firms, rates: RATE(), total_cost_paise: firms.reduce((s, f) => s + f.cost_paise, 0), total_bill_paise: firms.reduce((s, f) => s + f.bill_paise, 0) });
  });

  // ---- subscription invoices ----
  app.get('/api/platform/billing', SA, (req, res) => {
    const today = todayStr();
    res.json(db.prepare('SELECT s.*, t.name firm FROM sub_invoices s JOIN tenants t ON t.id=s.tenant_id ORDER BY s.id DESC LIMIT 300').all()
      .map((r) => ({ ...r, overdue: r.status === 'due' && r.due_date && r.due_date < today })));
  });
  app.post('/api/platform/billing/generate', SA, (req, res) => {
    const period = /^\d{4}-\d{2}$/.test(req.body.period || '') ? req.body.period : prevMonth(todayStr());
    res.json({ period, created: generate(period, req.user.id) });
  });
  app.post('/api/platform/billing', SA, (req, res) => {
    const f = db.prepare("SELECT id FROM tenants WHERE id=? AND kind='firm'").get(L.int(req.body.tenant_id)), amt = L.paise(req.body.amount), note = L.str(req.body.note, 300);
    if (!L.must(res, f && amt > 0 && note, 'Choose a firm and enter an amount and a note.')) return;
    const id = db.prepare("INSERT INTO sub_invoices(tenant_id,kind,period,other_paise,total_paise,note,due_date) VALUES (?,?,?,?,?,?,?)").run(f.id, 'manual', todayStr(), amt, amt, note, L.isDate(req.body.due_date) ? req.body.due_date : todayStr()).lastInsertRowid;
    res.json({ id });
  });
  app.post('/api/platform/billing/:id/paid', SA, (req, res) => {
    const r = db.prepare("UPDATE sub_invoices SET status='paid', paid_on=?, paid_ref=? WHERE id=? AND status='due'").run(L.isDate(req.body.paid_on) ? req.body.paid_on : todayStr(), L.str(req.body.ref, 80), req.params.id);
    if (!r.changes) return res.status(404).json({ error: 'Not found or already settled.' });
    res.json({ ok: true });
  });
  app.post('/api/platform/billing/:id/cancel', SA, (req, res) => {
    const r = db.prepare("UPDATE sub_invoices SET status='cancelled' WHERE id=? AND status='due'").run(req.params.id);
    if (!r.changes) return res.status(404).json({ error: 'Not found or already settled.' });
    res.json({ ok: true });
  });
  app.post('/api/platform/enforce', SA, (req, res) => res.json({ suspended: enforceDues() }));

  // ---- what a firm's Admin sees about its own plan (never other firms) ----
  app.get('/api/my-plan', L.need('admin'), (req, res) => {
    const t = T(req), month = monthOf(todayStr()), g = (k, d) => AI.getS(t, k, d), u = usageOf(t, month);
    res.json({ plan: PLANS[g('sa_plan', 'premium')] ? PLANS[g('sa_plan', 'premium')].label : 'Custom', fee_paise: L.int(g('sa_fee', '0')) || 0, off: offList(t), claude: AI.allowed(t), month,
      usage: { calls: u.calls, in_tok: u.in_tok, out_tok: u.out_tok, bill_paise: g('sa_ai_bill', '1') === '1' ? u.bill_paise : 0 }, modules: MODULES,
      invoices: db.prepare('SELECT id,period,kind,total_paise,note,status,due_date,paid_on FROM sub_invoices WHERE tenant_id=? ORDER BY id DESC LIMIT 24').all(t) });
  });

  // ---- onboarding checklist for a firm's Admin ----
  app.get('/api/onboarding', L.need('admin'), (req, res) => {
    const t = T(req), c = (sql, ...a) => db.prepare(sql).get(t, ...a).n;
    let s = {}; try { s = JSON.parse((db.prepare('SELECT settings FROM tenant_templates WHERE tenant_id=?').get(t) || {}).settings || '{}'); } catch (e) {}
    const tpl = require('./template').tplInfo ? require('./template').tplInfo(t) : {};
    const steps = [
      ['Firm name, address, phone and email', !!(s.address && s.phone && s.email), '#/template'],
      ['Logo and letterhead', !!(tpl.has_logo || tpl.has_letterhead), '#/template'],
      ['Bank details and PAN for invoices', !!(s.payment_details || s.pan), '#/template'],
      ['Add your team', c("SELECT COUNT(*) n FROM users WHERE tenant_id=? AND role NOT IN ('admin','client')") > 0, '#/team'],
      ['Add your first client', c('SELECT COUNT(*) n FROM clients WHERE tenant_id=?') > 0, '#/clients'],
      ['Open your first case', c('SELECT COUNT(*) n FROM matters WHERE tenant_id=?') > 0, '#/matters'],
      ['Raise your first invoice', c('SELECT COUNT(*) n FROM invoices WHERE tenant_id=?') > 0, '#/accounts'],
    ];
    res.json({ steps: steps.map(([label, done, href]) => ({ label, done, href })), done: steps.filter((x) => x[1]).length, total: steps.length });
  });
};

let timer;
module.exports.startWorker = () => {
  const run = () => {
    try {
      const d = new Date(Date.now() + 19800000), day = d.getUTCDate(), hr = d.getUTCHours();
      if (AI.getS(0, 'sa_auto', '0') === '1' && day <= 3 && hr >= 9) generate(prevMonth(d.toISOString().slice(0, 10)), null);
      if (hr >= 9 && hr < 20) enforceDues();
    } catch (e) { console.error('superadmin worker', e.message); }
  };
  timer = setInterval(run, 30 * 60 * 1000); timer.unref && timer.unref();
};
Object.assign(module.exports, { generate, enforceDues, usageOf, MODULES, PLANS });
