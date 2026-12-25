'use strict';
/* ===== Home search (7-tab release, 14.12.2026). Loaded on demand by views-tabs.js (it is not in the start-up bundle, to keep sign-in fast).
   Search time uses no AI, no paid service and no outside request: the query is understood here in the browser (HomeQ.classify, pure rules)
   and answered from the firm's own data through existing endpoints (/api/find, /api/hearings/board, /api/clients, /api/acts ...), which the
   server scopes by role, module switch and case allotment. The AI hook (SearchAI) exists but is off and is never called by itself. ===== */
const HomeQ = (function () {
  // ---- normalisation: Indian digits, Hindi / Bengali command words, Devanagari Act names (split on spaces: \b is ASCII-only) ----
  const DIGITS = (s) => s.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966)).replace(/[০-৯]/g, (d) => String(d.charCodeAt(0) - 0x09E6));
  const PHRASES = [['अगली तारीख', 'next date'], ['अगली तिथि', 'next date'], ['পরবর্তী তারিখ', 'next date'], ['পরের তারিখ', 'next date'], ['एनआई एक्ट', 'ni act'], ['day after tomorrow', 'dayaftertomorrow']];
  const WORDS = { 'आज': 'today', 'আজ': 'today', 'कल': 'tomorrow', 'আগামীকাল': 'tomorrow', 'परसों': 'dayaftertomorrow', 'পরশু': 'dayaftertomorrow', 'सुनवाई': 'hearings', 'शुनवाई': 'hearings', 'শুনানি': 'hearings',
    'तारीख': 'date', 'তারিখ': 'date', 'मामला': 'case', 'मामले': 'case', 'केस': 'case', 'मुकदमा': 'case', 'মামলা': 'case', 'কেস': 'case', 'फाइल': 'file', 'फ़ाइल': 'file', 'ফাইল': 'file', 'फ़ोल्डर': 'folder', 'फोल्डर': 'folder', 'ফোল্ডার': 'folder',
    'दस्तावेज़': 'documents', 'दस्तावेज': 'documents', 'कागज़ात': 'documents', 'কাগজপত্র': 'documents', 'নথি': 'documents', 'দলিল': 'documents', 'बिल': 'bill', 'বিল': 'bill', 'चालान': 'invoice', 'रसीद': 'receipt', 'রসিদ': 'receipt',
    'धारा': 'section', 'ধারা': 'section', 'अनुच्छेद': 'article', 'অনুচ্ছেদ': 'article', 'अधिनियम': 'act', 'कानून': 'act', 'আইন': 'act', 'एक्ट': 'act', 'विवरण': 'details', 'जानकारी': 'details', 'বিবরণ': 'details', 'তথ্য': 'details',
    'फ़ोन': 'phone', 'फोन': 'phone', 'ফোন': 'phone', 'फैसला': 'judgment', 'निर्णय': 'judgment', 'রায়': 'judgment', 'खोलो': 'open', 'খোলো': 'open', 'दिखाओ': 'show', 'দেখাও': 'show',
    'आईपीसी': 'ipc', 'सीआरपीसी': 'crpc', 'सीपीसी': 'cpc', 'बीएनएस': 'bns', 'बीएनएसएस': 'bnss', 'का': '', 'की': '', 'के': '', 'এর': '' };
  function norm(q) {
    let s = ' ' + DIGITS(String(q || '').normalize('NFC')).replace(/\s+/g, ' ').trim().replace(/[?？।]+$/, '') + ' ';
    for (const [a, b] of PHRASES) s = s.split(' ' + a + ' ').join(' ' + b + ' ');
    s = s.trim().split(' ').map((w) => (Object.prototype.hasOwnProperty.call(WORDS, w) ? WORDS[w] : w)).filter(Boolean).join(' ');
    return s.toLowerCase().replace(/dayaftertomorrow/g, 'day after tomorrow');
  }
  // ---- Act aliases (data only; no firm data) ----
  const ACTS = [[['ni act', 'n.i. act', 'n i act', 'negotiable instruments act'], 'Negotiable Instruments Act, 1881'], [['ipc', 'i.p.c.', 'indian penal code'], 'Indian Penal Code, 1860'], [['crpc', 'cr.p.c.', 'cr pc', 'code of criminal procedure'], 'Code of Criminal Procedure, 1973'],
    [['cpc', 'c.p.c.', 'code of civil procedure'], 'Code of Civil Procedure, 1908'], [['bns', 'bharatiya nyaya sanhita'], 'Bharatiya Nyaya Sanhita, 2023'], [['bnss', 'bharatiya nagarik suraksha sanhita'], 'Bharatiya Nagarik Suraksha Sanhita, 2023'], [['bsa', 'bharatiya sakshya adhiniyam'], 'Bharatiya Sakshya Adhiniyam, 2023'],
    [['evidence act', 'indian evidence act'], 'Indian Evidence Act, 1872'], [['income tax act', 'income-tax act'], 'Income-tax Act, 1961'], [['information technology act'], 'Information Technology Act, 2000'], [['cgst act', 'gst act'], 'Central Goods and Services Tax Act, 2017'], [['tpa', 'transfer of property act'], 'Transfer of Property Act, 1882'],
    [['contract act', 'indian contract act'], 'Indian Contract Act, 1872'], [['sarfaesi', 'sarfaesi act'], 'Securitisation and Reconstruction of Financial Assets and Enforcement of Security Interest Act, 2002'], [['ibc', 'insolvency and bankruptcy code'], 'Insolvency and Bankruptcy Code, 2016'],
    [['arbitration act'], 'Arbitration and Conciliation Act, 1996'], [['limitation act'], 'Limitation Act, 1963'], [['companies act'], 'Companies Act, 2013'], [['rti act'], 'Right to Information Act, 2005'], [['cpa', 'consumer protection act'], 'Consumer Protection Act, 2019'],
    [['dv act'], 'Protection of Women from Domestic Violence Act, 2005'], [['hma', 'hindu marriage act'], 'Hindu Marriage Act, 1955'], [['id act', 'industrial disputes act'], 'Industrial Disputes Act, 1947'], [['specific relief act'], 'Specific Relief Act, 1963'],
    [['ndps', 'ndps act'], 'Narcotic Drugs and Psychotropic Substances Act, 1985'], [['pocso', 'pocso act'], 'Protection of Children from Sexual Offences Act, 2012'], [['constitution', 'constitution of india'], 'Constitution of India']];
  const AMBIG = { 'it act': ['Information Technology Act, 2000', 'Income-tax Act, 1961'] };
  function actOf(text) {
    const t = String(text || '').toLowerCase().replace(/^the\s+/, '').replace(/,?\s*(19|20)\d{2}$/, '').replace(/\s+/g, ' ').trim();
    if (!t) return null;
    if (AMBIG[t]) return { name: AMBIG[t][0], text: t, alts: AMBIG[t] };
    for (const [al, name] of ACTS) if (al.includes(t)) return { name, text: t, alts: [] };
    return { name: String(text).trim(), text: t, alts: [] };
  }
  // ---- dates in India time ----
  const iso = (d) => d.toISOString().slice(0, 10);
  const istToday = (now) => new Date(Date.UTC(...(() => { const x = new Date((now ? +now : Date.now()) + 19800000); return [x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate()]; })()));
  const addD = (d, n) => new Date(+d + n * 86400000);
  const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'], WD = ['sun', 'mon', 'tues', 'wednes', 'thurs', 'fri', 'satur'];
  function dateOf(word, now) {
    const w = String(word || '').toLowerCase().replace(/^on\s+/, '').trim(), t = istToday(now), one = (d) => ({ from: iso(d), to: iso(d) });
    if (w === 'today') return one(t);
    if (w === 'tomorrow') return one(addD(t, 1));
    if (w === 'day after tomorrow') return one(addD(t, 2));
    if (w === 'yesterday') return one(addD(t, -1));
    const dow = t.getUTCDay(), toSun = (7 - dow) % 7;
    if (w === 'this week') return { from: iso(t), to: iso(addD(t, toSun)) };
    if (w === 'next week') { const mon = addD(t, toSun + 1); return { from: iso(mon), to: iso(addD(mon, 6)) }; }
    let m = w.match(/^(mon|tues|wednes|thurs|fri|satur|sun)day$/); if (m) return one(addD(t, (WD.indexOf(m[1]) - dow + 7) % 7));
    const mk = (dd, mm, yy) => {
      let y = yy ? (+yy < 100 ? 2000 + +yy : +yy) : t.getUTCFullYear(); let d = new Date(Date.UTC(y, mm - 1, dd));
      if (d.getUTCMonth() !== mm - 1) return null;
      if (!yy && (+t - +d) > 180 * 86400000) d = new Date(Date.UTC(y + 1, mm - 1, dd));   // "2 Jan" typed in December means next January
      return one(d);
    };
    m = w.match(/^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/); if (m) return mk(+m[1], +m[2], m[3]);
    m = w.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3})[a-z]*(?:\s+(\d{4}))?$/); if (m && MON.includes(m[2])) return mk(+m[1], MON.indexOf(m[2]) + 1, m[3]);
    return null;
  }
  // ---- rules (first match wins) ----
  const HEAR = '(?:hearings?|cases?|matters?|listed|listing|cause\\s*list|court\\s+dates?|dates?)';
  const WHEN = '(today|tomorrow|day after tomorrow|yesterday|this week|next week|(?:on\\s+)?(?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:on\\s+)?\\d{1,2}[/.-]\\d{1,2}(?:[/.-]\\d{2,4})?|(?:on\\s+)?\\d{1,2}(?:st|nd|rd|th)?\\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*(?:\\s+\\d{4})?)';
  const R_HEAR = [new RegExp('^(?:my\\s+|our\\s+|all\\s+|show\\s+)?' + HEAR + '\\s+(?:for\\s+|on\\s+)?' + WHEN + '$'), new RegExp('^' + WHEN + "(?:'s)?\\s+" + HEAR + '$'), new RegExp('^(?:what|which)\\b.*\\b' + HEAR + '\\b.*?\\b' + WHEN + '$')];
  const CASE_RE = /(?:^|\s)([a-z][a-z.&/-]{0,12}(?:\s*\([a-z.\s]{1,8}\))?)\s*(?:no\.?|nos?\.?|number)?\s*[:#]?\s*(\d{1,7})\s*(?:of|\/|-|\s)\s*((?:19|20)?\d{2})(?!\d)/g;
  const NOT_TYPE = new Set(['section', 'sec', 's', 'us', 'u/s', 'article', 'art', 'rule', 'order', 'act', 'inv', 'invoice', 'bill', 'receipt', 'rcpt', 'rec', 'on', 'of', 'dated', 'date', 'hearing', 'hearings', 'listed', 'dates', 'phone', 'mobile', 'reg', 'regulation']);
  const ctype = (x) => String(x || '').toUpperCase().replace(/[^A-Z&]/g, '');
  function caseNo(t) {
    for (const m of t.matchAll(CASE_RE)) {
      const raw = m[1].trim(), k = raw.replace(/[.()\s]/g, '').replace(/\/$/, '');
      if (NOT_TYPE.has(k) || NOT_TYPE.has(raw)) continue;
      const y = m[3].length === 2 ? '20' + m[3] : m[3];
      return { type: ['case', 'no', 'number', 'file'].includes(k) ? '' : ctype(raw), num: m[2], year: y };
    }
    let m = t.match(/^(\d{1,7})\s*(?:\/|of)\s*((?:19|20)\d{2})$/); if (m) return { type: '', num: m[1], year: m[2] };
    m = t.match(/^file\s*(?:no\.?|number)?\s*[:#]?\s*((?=\S*\d)[a-z0-9][\w/-]*)$/); if (m) return { file_no: m[1].toUpperCase() };
    return null;
  }
  const SEC1 = /^(?:what\s+is\s+|show\s+)?(section|sec\.?|s\.|u\/s|article|art\.?|rule|order|regulation|reg\.?)\s*(\d+[a-z]{0,3})((?:\s*\(\s*[0-9a-z]{1,4}\s*\))*)\s*(?:of\s+(?:the\s+)?)?(.+?)?$/;
  const SEC2 = /^(\d+[a-z]{0,3})\s+((?:the\s+)?[a-z .&()-]*?\b(?:act|code|ipc|crpc|cpc|bns|bnss|bsa|constitution|sarfaesi|ndps|pocso|ibc))$/;
  const SEC3 = /^((?:the\s+)?[a-z .&()-]*?\b(?:act|code|ipc|crpc|cpc|bns|bnss|bsa|constitution|sarfaesi|ndps|pocso|ibc))\s+(section|sec\.?|s\.|article|art\.?|rule)\s*(\d+[a-z]{0,3})$/;
  const KIND = (w) => (/^(article|art)/.test(w) ? 'a' : /^rule/.test(w) ? 'r' : /^order/.test(w) ? 'o' : /^reg/.test(w) ? 'reg' : 's');
  const LEGAL = /\b(bail|anticipatory|quash|maintainab\w*|limitation|condonation|injunction|writ|mandamus|certiorari|appeal|revision|review|precedent|ratio|held|doctrine|res judicata|estoppel|jurisdiction|arbitra\w*|cheque|dishonour|eviction|tenan\w*|divorce|maintenance|custody|dowry|498a|fir|charge ?sheet|acquittal|conviction|sentence|compensation|negligence|specific performance|partition|succession|probate|mortgage|sarfaesi|insolvency|gst|gratuity|industrial dispute|fundamental right|natural justice|land acquisition|consumer|deficiency)\b/;
  const QWORD = /^(what|whether|can|could|is|are|when|how|which|does|do|may|should|will|why|kya|क्या|কি|কী)(\s|$)/;
  const STOP = new Set(['the', 'a', 'an', 'of', 'in', 'on', 'for', 'to', 'and', 'or', 'is', 'are', 'what', 'whether', 'can', 'could', 'when', 'how', 'which', 'does', 'do', 'may', 'should', 'will', 'why', 'be', 'by', 'under', 'with', 'after', 'before', 'kya', 'lies', 'any']);
  const words = (t) => t.split(' ').filter(Boolean);
  const out = (intent, slots, alts) => ({ intent, slots: slots || {}, alts: alts || [] });

  function classify(q, ctx) {
    ctx = ctx || {}; const t = norm(q), W = words(t);
    if (!t) return out('empty');
    let m;
    if ((m = t.match(/^(?:add|new|create)\s+client$/))) return out('action', { kind: 'client' });
    if ((m = t.match(/^(?:add|new|create)\s+task(?:\s+(.+))?$/))) return out('action', { kind: 'task', rest: m[1] || '' });
    const sq = t.replace(/\s/g, '');
    if (W.length === 1 && /^[a-z]{4}[a-z0-9]{12}$/.test(sq) && (sq.match(/\d/g) || []).length >= 8) return out('cnr', { cnr: sq.toUpperCase() });
    if ((m = t.match(/(?:^|\D)(?:\+?91[\s-]?|0)?([6-9]\d{4}[\s-]?\d{5})(?:\D|$)/)) || ((m = t.match(/(?:^|\D)(0\d{2,4}[\s-]?\d{3,4}[\s-]?\d{3,4})(?:\D|$)/)) && m[1].replace(/\D/g, '').length >= 10)) {
      const d = m[1].replace(/\D/g, ''); if (W.length <= 4) return out('phone', { digits: d.slice(-10) });
    }
    if ((m = t.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/))) return out('email', { email: m[0] });
    for (const re of R_HEAR) if ((m = t.match(re))) { const d = dateOf(m[1]); if (d) return out('hearings_on', { ...d, when: m[1].replace(/^on\s+/, '') }); }
    if (/^(?:hearings|cause list|my hearings)$/.test(t)) return out('hearings_on', { ...dateOf('today'), when: 'today' });
    let kind = null, num, actText;
    if ((m = t.match(SEC1))) { kind = KIND(m[1]); num = m[2]; actText = (m[4] || '').trim().replace(/^(?:rule|r\.)\s*\d+[a-z]?\s+(?:of\s+(?:the\s+)?)?/, ''); }
    else if ((m = t.match(SEC3))) { kind = KIND(m[2]); num = m[3]; actText = m[1]; }
    else if ((m = t.match(SEC2))) { kind = 's'; num = m[1]; actText = m[2]; }
    if (kind) {
      if (!actText && kind === 'a') actText = 'constitution';
      const a = actText ? actOf(actText) : null;
      return out('section', { kind, num, act: a ? a.name : '', act_text: actText }, a && a.alts.length ? a.alts.map((x) => ({ intent: 'section', label: x, slots: { kind, num, act: x } })) : []);
    }
    const c = caseNo(t);
    if (c && !/^(?:invoice|bill|receipt|inv)\b/.test(t)) return out('case_no', c);
    if ((m = t.match(/^(?:what(?:'s| is)\s+(?:the\s+)?)?next\s+(?:date|hearing(?:\s+date)?)\s+(?:of|for|in)\s+(.+)$/)) || (m = t.match(/^(.+?)(?:'s)?\s+next\s+(?:date|hearing(?:\s+date)?)$/)) || (m = t.match(/^when\s+is\s+(?:the\s+)?(?:next\s+)?(?:hearing|date)\s+(?:of|for|in)\s+(.+)$/))) return out('next_date', { x: m[1].trim() });
    if ((m = t.match(/\b(?:inv|bill|rcpt|rec)[/-]?\s*\d{1,8}\b/)) || (m = t.match(/\b(?:invoice|bill|receipt)\s*(?:no\.?|number|#)?\s*[:#]?\s*([a-z]{0,5}[/-]?\d{2,8}(?:[/-]\d{2,4})?)\b/))) return out('invoice', { inv_no: (m[1] || m[0]).toUpperCase().replace(/\s/g, '') });
    if ((m = t.match(/\b(invoices?|bills?|receipts?|fees?|dues?|unpaid|outstanding|payments?)\b/)) && !LEGAL.test(t)) {
      const unpaid = /\b(unpaid|outstanding|dues?|pending)\b/.test(t), name = t.replace(/\b(invoices?|bills?|receipts?|fees?|dues?|unpaid|outstanding|pending|payments?|of|for|from|show|all|my)\b/g, ' ').replace(/\s+/g, ' ').trim();
      return out('invoice', { name, unpaid, receipts: /receipt|payment/.test(t) });
    }
    // exact screen names before the docs / client rules (S5): "open files" is the Folders screen, not a client named "open"
    const go = ctx.go || {}; m = t.match(/^(?:open|go to|goto|show)?\s*(.+)$/);
    if (m && Object.prototype.hasOwnProperty.call(go, m[1].trim()) && go[m[1].trim()]) return out('go', { href: go[m[1].trim()], label: m[1].trim() });
    if ((m = t.match(/^(?:(?:open|show|find)\s+)?(.+?)(?:'s)?\s+(?:documents?|docs?|files?|folders?|papers?|drive)$/)) || (m = t.match(/^(?:documents?|docs?|files?|folders?|papers?)\s+(?:of|for)\s+(.+)$/))) return out('docs', { x: m[1].trim() });
    if ((m = t.match(/^(?:what\s+is\s+)?(?:the\s+)?(?:phone|mobile|email|address|contact)(?:\s+(?:number|no\.?|id))?\s+(?:of|for)\s+(.+)$/)) || (m = t.match(/^(?:(?:client\s+)?details?\s+(?:of|for)\s+|who\s+is\s+|client\s+)(.+)$/)) || (m = t.match(/^(.+?)(?:'s)?\s+(?:details?|info(?:rmation)?|profile|contact|phone(?:\s+number)?|mobile|address|email)$/))) return out('client', { x: m[1].trim() });
    const topic = W.filter((w) => !STOP.has(w)).join(' ');
    const vs = /\s(?:v\.?|vs\.?|versus)\s/.test(' ' + t + ' ');
    if (vs) return out('legal', { topic: t }, [{ intent: 'generic', label: 'A case of your firm', slots: { q: t } }]);
    if ((QWORD.test(t) && W.length >= 4) || (LEGAL.test(t) && W.length >= 4)) return out('legal', { topic: topic || t });
    if (LEGAL.test(t)) return out('generic', { q: t }, [{ intent: 'legal', label: 'Search judgments for "' + t + '"', slots: { topic: topic || t } }]);
    return out('generic', { q: t });
  }
  // role gating (mirrors the server guards; the server still checks every call). ctx: { role, mod(k), vis(h) = is that screen in this person's tabs }
  function allowed(intent, ctx) {
    const r = ctx.role, pro = ['admin', 'advocate', 'staff'].includes(r), vis = ctx.vis || (() => false);
    switch (intent) {
      case 'section': return pro;
      case 'legal': return pro && ctx.mod('research');
      case 'invoice': return ctx.mod('accounts') && ['admin', 'advocate', 'accounts'].includes(r);
      case 'docs': return vis('#/files') || vis('#/clients');
      case 'cnr': return true;
      case 'action': return true;
      default: return ['admin', 'advocate', 'staff', 'accounts', 'telecaller'].includes(r);
    }
  }
  // ---- Judgment tab (step 2): sections named inside a question, and which search a query + chip takes (pure; node-tested) ----
  const SEC_IN = /(?:^|\s)(section|sec\.?|s\.|u\/s|article|art\.?|rule|order)\s*(\d+[a-z]{0,3})(?:\s*\(\s*[0-9a-z]{1,4}\s*\))*\s*(?:of\s+(?:the\s+)?)?((?:[a-z.&-]+\s+){0,5}?(?:act|code|ipc|crpc|cpc|bns|bnss|bsa|constitution|sarfaesi|ndps|pocso|ibc))?(?=\s|,|$)/g;
  function secsIn(q) {
    const t = norm(q), out = [];
    for (const m of t.matchAll(SEC_IN)) { const k = KIND(m[1]), a = m[3] ? actOf(m[3]) : (k === 'a' ? actOf('constitution') : null); out.push({ kind: k, num: m[2], act: a ? a.name : '' }); }
    for (const m of t.matchAll(/(?:^|\s)(\d{2,4}[a-z]?)\s+(ipc|crpc|cpc|bns|bnss|bsa|ni act)(?=\s|,|$)/g)) if (!out.some((x) => x.num === m[1])) out.push({ kind: 's', num: m[1], act: actOf(m[2]).name });
    return out.slice(0, 3);
  }
  const JCHIPS = [['question', 'Question'], ['section', 'Section'], ['caseno', 'Case no.'], ['citation', 'Citation'], ['party', 'Party'], ['judge', 'Judge'], ['act', 'Act']];
  function judgRoute(q, chip, ctx) {
    const t = String(q || '').trim(); if (!t) return { go: 'empty' };
    if (chip === 'act') return { go: 'act', q: t };
    if (chip === 'section' || !chip) {
      let c = classify(t, ctx || {});
      if (c.intent !== 'section' && chip === 'section' && !/^(?:section|sec|s\.|article|art|rule|order)\b/i.test(t)) c = classify('section ' + t, ctx || {});
      if (c.intent === 'section') return { go: 'section', slots: c.slots, alts: c.alts };
      if (chip === 'section') return { go: 'note', kind: 'question', sec: secsIn(t) };
    }
    const kind = ['question', 'caseno', 'citation', 'party', 'judge'].includes(chip) ? chip : 'auto';
    return { go: 'note', kind, sec: kind === 'auto' || kind === 'question' ? secsIn(t) : [] };
  }
  return { norm, classify, allowed, dateOf, actOf, caseNo, ACTS, istToday, iso, secsIn, judgRoute, JCHIPS };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = HomeQ;

/* ---------- browser part ---------- */
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  window.HomeQ = HomeQ;
  // AI hook: switched off. Super Admin flag MODS.search_ai (default off) AND an adapter registered later by the AI chat. Only a tap ever calls it.
  const SearchAI = { enabled: () => !!(typeof MODS !== 'undefined' && MODS && MODS.search_ai), adapter: null, register(fn) { this.adapter = fn; }, usable() { return this.enabled() && typeof this.adapter === 'function'; } };
  window.VakpatiSearchAI = SearchAI;
  window.HomeUI = (function () {
    const enc = encodeURIComponent, PRO = () => ['admin', 'advocate', 'staff'].includes(ME.role);
    const todayIso = () => HomeQ.iso(HomeQ.istToday());
    const fmtD = (d) => (d ? new Date(d.slice(0, 10) + 'T00:00:00Z').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');
    const inDays = (d) => { const n = Math.round((Date.parse(d.slice(0, 10)) - Date.parse(todayIso())) / 86400000); return n === 0 ? 'today' : n === 1 ? 'tomorrow' : n > 1 ? 'in ' + n + ' days' : -n + ' days ago'; };
    const near = (d) => { const n = Math.round((Date.parse(d.slice(0, 10)) - Date.parse(todayIso())) / 86400000); return n >= 0 && n <= 2; };
    const mod = (k) => !(MODS.off || []).includes(k) && !(MODS.advOff || []).includes(k);
    const tabs = () => window.__TABS7 || [];
    const vis = (h) => tabs().some((t) => t.subs.some((s) => s.h === h || s.also.some((a) => a[0] === h)));
    // screen names this person can open (tab, sub-tab and pill labels, plus a few everyday words), for "open calendar", "files" ...
    const ALIAS = { files: '#/files', folder: '#/files', 'my files': '#/files', cases: '#/matters', matters: '#/matters', diary: '#/workspace', email: '#/mail', inbox: '#/mail', 'hearing board': '#/hearings', acts: '#/acts', 'bare acts': '#/acts', 'central acts': '#/acts', invoices: '#/accounts', 'judgments search': '#/research?mode=caselaw', 'voice notes': '#/voicenotes', 'follow ups': '#/followups', 'follow-ups': '#/followups', followups: '#/followups', calls: '#/appointments', consultations: '#/appointments', contacts: '#/addressbook', 'register': '#/register', 'in out register': '#/register', 'court desk': '#/courtdesk', 'cause list': '#/causelist', limitation: '#/limitation', 'settings': '#/settings', compliance: '#/compliance', compliances: '#/compliance', 'compliance register': '#/compliance/register', 'client register': '#/compliance/register', parartha: '#/compliance', sampark: '#/sampark', chat: '#/sampark', 'sampark chat': '#/sampark', messenger: '#/sampark', 'chat with staff': '#/sampark', 'send file': '#/sampark' };
    const ctx = () => { const go = {}; for (const t of tabs()) { go[t.en.toLowerCase()] = t.first; go[t.short.toLowerCase()] = t.first; for (const s of t.subs) { go[s.l.toLowerCase()] = s.h; for (const a of s.also) go[a[1].toLowerCase()] = a[0]; } } for (const [k, h] of Object.entries(ALIAS)) if (!go[k] && vis(h)) go[k] = h; go.home = '#/'; return { role: ME.role, mod, vis, go }; };
    const hl = (s, toks) => (typeof findHl === 'function' ? findHl(s, toks) : esc(s));
    const toksOf = (q) => String(q || '').toLowerCase().split(/\s+/).filter((w) => w.length > 1).slice(0, 6);
    // recent searches: the same per-person list as #/find and Ctrl+K
    const recent = () => (typeof findRecent === 'function' ? findRecent() : []);
    const remember = (q) => { if (typeof findRemember === 'function') findRemember(q); };
    let SEQ = 0, BOARD = null, BOARD_AT = 0;
    const board = async () => { if (!BOARD || Date.now() - BOARD_AT > 60000) { BOARD = await GET('/api/hearings/board'); BOARD_AT = Date.now(); } return BOARD; };

    // one card style for every answer
    const row = (href, title, sub, meta, ext) => `<li class="hs-li"><span style="min-width:0"><a href="${esc(href)}"${ext ? ' target="_blank" rel="noopener noreferrer"' : ''}><b>${title}</b></a>${sub ? `<div class="mute">${sub}</div>` : ''}</span>${meta ? `<span class="hs-meta">${meta}</span>` : ''}</li>`;
    const card = (answer, rows, foot) => `<div class="card hs-card"><p class="hs-ans">${answer}</p>${rows && rows.length ? `<ul class="list">${rows.slice(0, 5).join('')}</ul>` : ''}${foot ? `<div class="hs-foot">${foot}</div>` : ''}</div>`;
    const link = (h, l, ghost) => `<a class="${ghost ? 'btn sm ghost' : 'hs-open'}" href="${esc(h)}">${esc(l)}</a>`;
    const errCard = (what, id) => `<div class="card hs-card"><p class="err">Could not load ${esc(what)}.</p><button class="btn sm ghost" type="button" data-retry="${id || ''}">Retry</button></div>`;
    const nothing = (q) => card(`Nothing found for <i>${esc(q)}</i> in your firm's data.`, [], [PRO() && mod('research') ? link('#/research?mode=caselaw&q=' + enc(q), 'Search judgments for "' + q + '"', 1) : '', PRO() ? link('#/acts?q=' + enc(q), 'Search Acts', 1) : '', link('#/find?q=' + enc(q), 'Search everything')].join(' '));
    const find = (q, types, per) => GET('/api/find?' + qs({ q, types: types || '', per: per || 6 }));

    // ---- the intents ----
    const I = {};
    I.cnr = async (s) => card(`CNR <b>${esc(s.cnr)}</b>`, [], vis('#/causelist') ? link('#/ecourt/' + s.cnr, 'Open the court record') : link('#/find?q=' + enc(s.cnr), 'Search everything'));
    I.phone = async (s) => {
      let d = await find(s.digits, 'clients,leads,appointments', 5); const digits = (x) => String(x || '').replace(/\D/g, '');
      if (!d.total) { d = await find(s.digits.slice(-4), 'clients,leads,appointments', 20); d.groups.forEach((g) => { g.items = g.items.filter((it) => digits(it.sub).endsWith(s.digits) || digits(it.sub).includes(s.digits)); }); }
      const people = []; d.groups.forEach((g) => g.items.forEach((it) => people.push(row(it.href, esc(it.title), esc(it.sub), pill(g.label)))));
      if (vis('#/addressbook')) { try { const ab = await GET('/api/addressbook?q=' + enc(s.digits.slice(-4))); (ab.rows || []).filter((c) => digits(c.phone + ' ' + c.phone2).includes(s.digits)).slice(0, 3).forEach((c) => people.push(row('#/addressbook', esc(c.name), esc([c.org, c.phone].filter(Boolean).join(' · ')), pill('contact')))); } catch (e) { /* address book unavailable */ } }
      return people.length ? card(`This number is in your records (${people.length}).`, people, link('#/find?q=' + enc(s.digits), 'Search everything')) : card('No one in your records has this number.', [], link('#/find?q=' + enc(s.digits), 'Search everything'));
    };
    I.email = async (s) => I.generic({ q: s.email });
    // court dates: the same rule and IST dates as the Hearings tab (latest hearing's next date, open cases, allotment-scoped; B4)
    I.hearings_on = async (s) => {
      const lab = s.from === s.to ? fmtD(s.from) : fmtD(s.from) + ' to ' + fmtD(s.to), when = s.when.charAt(0).toUpperCase() + s.when.slice(1);
      const foot = [link('#/hearings', 'Open in Case Diary › Hearings'), vis('#/calendar') ? link('#/calendar', 'Calendar', 1) : '', vis('#/causelist') ? link('#/causelist', 'Cause list', 1) : ''].join(' ');
      if (s.to < todayIso()) {
        const d = await find(s.from, 'hearings', 40), rows = [];
        d.groups.forEach((g) => g.items.forEach((it) => rows.push(row(it.href, esc(it.title), esc(it.sub)))));
        return card(rows.length ? `${esc(when)}, ${lab}: ${rows.length} hearing${rows.length > 1 ? 's' : ''} recorded.` : `No hearings are recorded for ${lab}.`, rows, foot);
      }
      const from = s.from < todayIso() ? todayIso() : s.from, all = await board(), xs = all.filter((r) => r.next_date && r.next_date >= from && r.next_date <= s.to).sort((a, b) => a.next_date.localeCompare(b.next_date));
      const rows = xs.map((r) => row('#/matter/' + r.id, esc(r.title), esc([r.forum, r.case_no, r.client].filter(Boolean).join(' · ')), s.from === s.to ? '' : esc(fmtD(r.next_date))));
      const more = xs.length > 5 ? `<p class="mute">${xs.length - 5} more in Hearings.</p>` : '', cap = all.length >= 3000 ? '<p class="mute">The list may be incomplete: open Hearings.</p>' : '';
      return card(xs.length ? `${esc(when)}, ${lab}: ${xs.length} case${xs.length > 1 ? 's' : ''}.` : `No cases are listed for ${esc(s.when)} (${lab}).`, rows, more + cap + foot);
    };
    const caseCard = async (m, b) => {
      const r = b.find((x) => x.id === m.id), nd = r && r.next_date;
      const nl = nd ? `Next date: <b class="${near(nd) ? 'hs-red' : ''}">${esc(fmtD(nd))}</b> (${inDays(nd)})${r.purpose ? ', ' + esc(r.purpose) : ''}.` : 'No next date recorded.';
      return { nl, row: row('#/matter/' + m.id, esc(m.title), esc(m.sub), nd ? esc(fmtD(nd)) : '') };
    };
    I.case_no = async (s) => {
      if (s.file_no) { const d = await find(s.file_no, 'matters', 5), g = d.groups[0]; if (!g) return nothing(s.file_no); const b = await board().catch(() => []), c = await caseCard(g.items[0], b); return card(`File ${esc(s.file_no)} is <b>${esc(g.items[0].title)}</b>. ${c.nl}`, g.items.slice(0, 5).map((it) => row(it.href, esc(it.title), esc(it.sub))), link('#/matter/' + g.items[0].id, 'Open case') + ' ' + link('#/workspace/' + g.items[0].id, 'Case Diary', 1)); }
      const d = await find(s.num, 'matters', 30), flat = d.groups.flatMap((g) => g.items), ny = (x) => String(x).toUpperCase().replace(/[^A-Z0-9]/g, ' ');
      let hits = flat.filter((it) => { const t = ny(it.sub + ' ' + it.title); return t.includes(s.num) && (t.includes(s.year) || t.includes(' ' + s.year.slice(2))); });
      if (s.type) { const best = hits.filter((it) => String(it.sub).toUpperCase().replace(/[^A-Z&]/g, '').includes(s.type)); if (best.length) hits = best; }
      const label = `${s.type ? s.type + ' ' : ''}${s.num} of ${s.year}`;
      if (!hits.length) return card(`No case numbered <b>${esc(label)}</b> was found in your firm's data.`, [], link('#/matters?q=' + enc(s.num), 'Search Cases') + ' ' + link('#/find?q=' + enc(s.num + ' ' + s.year), 'Search everything', 1));
      const b = await board().catch(() => []), c = await caseCard(hits[0], b);
      return card(`${esc(label)} is <b>${esc(hits[0].title)}</b>. ${c.nl}`, (await Promise.all(hits.slice(0, 5).map((h) => caseCard(h, b)))).map((x) => x.row), link('#/matter/' + hits[0].id, 'Open in Case Diary › Cases') + ' ' + link('#/workspace/' + hits[0].id, 'Case Diary', 1) + ' ' + link('#/matters?q=' + enc(s.num), 'All cases', 1));
    };
    I.next_date = async (s) => {
      const d = await find(s.x, 'matters', 10), ms = d.groups.flatMap((g) => g.items);
      if (!ms.length) return card(`No case of <i>${esc(s.x)}</i> was found.`, [], link('#/matters?q=' + enc(s.x), 'Search Cases') + ' ' + link('#/find?q=' + enc(s.x), 'Search everything', 1));
      const b = await board(), cs = await Promise.all(ms.slice(0, 5).map((m) => caseCard(m, b)));
      const first = cs[0];
      return card(ms.length === 1 ? `Next date of <b>${esc(ms[0].title)}</b>: ${first.nl.replace(/^Next date: /, '')}` : `${ms.length}${d.groups[0] && d.groups[0].capped ? '+' : ''} cases match <i>${esc(s.x)}</i>.`, cs.map((c) => c.row), link('#/matter/' + ms[0].id, 'Open case') + ' ' + link('#/matters?q=' + enc(s.x), 'All matching cases', 1));
    };
    I.invoice = async (s) => {
      const foot = link('#/accounts/invoices', 'Open in Accounts') + (s.receipts ? ' ' + link('#/accounts/payments', 'Payments', 1) : '');
      const q = s.inv_no || s.name; if (!q || q.length < 2) return card(s.unpaid ? 'Unpaid invoices are listed in Accounts.' : 'Invoices are in Accounts.', [], foot);
      const d = await find(q, 'invoices', 8); let items = d.groups.flatMap((g) => g.items);
      if (s.unpaid) items = items.filter((it) => !/(^|·\s)(paid|cancelled|draft)(\s·|$)/.test(it.sub));
      return items.length ? card(`${items.length} invoice${items.length > 1 ? 's' : ''}${s.unpaid ? ' not fully paid' : ''} for <i>${esc(q)}</i>.`, items.map((it) => row(it.href, esc(it.title), esc(it.sub))), foot) : card(`No ${s.unpaid ? 'unpaid ' : ''}invoice found for <i>${esc(q)}</i>.`, [], foot);
    };
    I.docs = async (s) => {
      const [cl, fd] = await Promise.all([vis('#/clients') ? GET('/api/clients?q=' + enc(s.x)).catch(() => []) : Promise.resolve([]), find(s.x, 'files,documents', 6).catch(() => ({ groups: [] }))]);
      const rows = []; const c = cl[0];
      fd.groups.forEach((g) => g.items.forEach((it) => rows.push(row(it.href, esc(it.title), esc(it.sub), it.drive ? `<a href="https://drive.google.com/open?id=${enc(it.drive)}" target="_blank" rel="noopener noreferrer" title="Open in Google Drive">↗</a>` : ''))));
      if (!c && !rows.length) return nothing(s.x);
      return card(c ? `Folder of <b>${esc(c.name)}</b>.` : `${rows.length} file${rows.length > 1 ? 's' : ''} match <i>${esc(s.x)}</i>.`, rows, (c && vis('#/files') ? link('#/files/' + c.id, 'Open folder') + ' ' : '') + (c ? link('#/client/' + c.id, 'Client page', 1) + ' ' : '') + link('#/find?q=' + enc(s.x) + '&types=files,documents', 'All files', 1));
    };
    I.client = async (s) => {
      // the direct client list only when this person has the Clients screen (B3); otherwise the finder, which applies the module switch
      let cs = vis('#/clients') ? await GET('/api/clients?q=' + enc(s.x)) : [];
      if (!cs.length) { const d = await find(s.x, 'clients,leads', 5); const rows = d.groups.flatMap((g) => g.items.map((it) => row(it.href, esc(it.title), esc(it.sub), pill(g.label)))); return rows.length ? card(`${rows.length} match${rows.length > 1 ? 'es' : ''} for <i>${esc(s.x)}</i>.`, rows, link('#/find?q=' + enc(s.x), 'Search everything')) : nothing(s.x); }
      const c = cs[0], ph = String(c.phone || '').replace(/\D/g, '').slice(-10), bill = ['admin', 'advocate', 'accounts'].includes(ME.role) && mod('accounts');
      const tel = c.phone ? ` · <a href="tel:${esc(c.phone)}">${esc(c.phone)}</a>${ph.length === 10 ? ` <a href="https://wa.me/91${ph}" target="_blank" rel="noopener noreferrer">WhatsApp</a>` : ''}` : '';
      return card(`<b>${esc(c.name)}</b>${tel}${c.email ? ' · ' + esc(c.email) : ''} · ${c.matters} case${c.matters === 1 ? '' : 's'}.`, cs.slice(1).map((x) => row('#/client/' + x.id, esc(x.name), esc([x.phone, x.reference].filter(Boolean).join(' · ')))),
        [link('#/client/' + c.id, 'Open in Communication › Clients'), link('#/client/' + c.id + '?tab=cases', 'Cases', 1), vis('#/files') ? link('#/files/' + c.id, 'Folder', 1) : '', bill ? link('#/client/' + c.id + '?tab=invoices', 'Invoices', 1) : '', cs.length > 1 ? link('#/clients?q=' + enc(s.x), 'All matching clients', 1) : ''].join(' '));
    };
    I.section = async (s) => {
      if ((MODS.off || []).includes('library')) return card('The Bare Act library is switched off for your firm.', [], '');
      const kl = { s: 'Section', a: 'Article', r: 'Rule', o: 'Order', reg: 'Regulation' }[s.kind] || 'Section';
      if (!s.act) return card(`${kl} ${esc(s.num)}: which Act?`, [], link('#/acts', 'Open the Acts list'));
      const nm = s.act.replace(/,?\s*(19|20)\d{2}$/, ''), yr = (s.act.match(/(19|20)\d{2}$/) || [])[0];
      const L = await GET('/api/acts?q=' + enc(nm)); const acts = L.acts || [];
      const a = acts.find((x) => x.name.toLowerCase() === nm.toLowerCase() && (!yr || String(x.year) === yr)) || acts.find((x) => x.name.toLowerCase() === nm.toLowerCase()) || (yr && acts.find((x) => String(x.year) === yr)) || acts[0];
      if (!a) return card(`No Act named <i>${esc(s.act)}</i> is in the Bare Act library.`, [], link('#/acts?q=' + enc(nm), 'Search the Acts list'));
      const [sec, lm] = await Promise.all([GET(`/api/acts/${a.id}/section?kind=${enc(s.kind)}&num=${enc(s.num)}`).catch(() => null), GET(`/api/lawmap/act/${a.id}/section?kind=${enc(s.kind)}&num=${enc(s.num)}`).catch(() => null)]);
      const p = (sec && sec.section) || {}, txt = String(p.text || ''), head = p.heading || '';
      const st = a.status ? ' ' + pill(a.status === 'repealed' ? 'Repealed' : 'In force', a.status === 'repealed' ? 'bad' : 'ok') : '';
      const rows = ((sec && sec.judgments) || []).slice(0, 3).map((j) => row('#/judgment/' + j.id + (j.paras && j.paras[0] ? '?p=' + j.paras[0] : ''), esc(j.title) + (JON() && j.overruled ? ' ' + pill('Overruled', 'bad') : ''), esc([j.court, j.date, cshow(j.citation)].filter(Boolean).join(' · ')) + (JON() && j.paras && j.paras[0] ? ' · para ' + esc(j.paras[0]) : '')));
      const hist = JON() ? await secHistory(a, p) : '';
      const notes = lm && lm.notes && lm.notes.length ? `<p class="mute">Commentary: ${lm.notes.length} note${lm.notes.length > 1 ? 's' : ''}. ${esc(String(lm.notes[0].body || '').slice(0, 160))}</p>` : '';
      const body = txt ? `<details class="hs-sec"${txt.length < 600 ? ' open' : ''}><summary>${esc(txt.slice(0, 600))}${txt.length > 600 ? '… <b>Show more</b>' : ''}</summary>${txt.length > 600 ? `<pre>${esc(txt)}</pre>` : ''}</details>` : '<p class="mute">The text of this provision is not in the library yet.</p>';
      return card(`${kl} ${esc(s.num)}, <b>${esc(a.name)}${a.year && !new RegExp('\\b' + String(a.year) + '\\s*$').test(String(a.name)) ? ', ' + esc(String(a.year)) : ''}</b>${st}${head ? ': ' + esc(head) : ''}.`, [], body + (sec ? `<p><b>${sec.total || 0} judgment${sec.total === 1 ? '' : 's'} cite this ${kl.toLowerCase()}</b></p>` : '') + (rows.length ? `<ul class="list">${rows.join('')}</ul>` : '') + notes + hist
        + [link(`#/acts/${a.id}?s=${enc(s.num)}&k=${enc(s.kind)}`, 'Open the Act in Bare Act'), JON() ? link('#/jsearch?' + qs({ q: kl.toLowerCase() + ' ' + s.num + ' ' + nm, chip: 'question' }), 'Judgments on this ' + kl.toLowerCase() + ' (note)', 1) : '', PRO() && mod('research') ? link('#/research?mode=caselaw&q=' + enc(kl.toLowerCase() + ' ' + s.num + ' ' + nm), 'Judgments on this ' + kl.toLowerCase(), 1) : '', vis('#/subjects') ? link('#/subjects', 'Subjects', 1) : '', JON() && lm && lm.notes && lm.notes.length ? link(`#/acts/${a.id}?s=${enc(s.num)}&k=${enc(s.kind)}`, 'Commentary', 1) : ''].join(' '));
    };
    I.legal = async (s) => {
      if (JON()) return I.note({ q: s.topic, kind: 'auto', sec: HomeQ.secsIn(s.topic) });   // step 2: same engine and note as Judgment › Ask
      const q = s.topic, lmOk = vis('#/landmarks');
      const [cl, lm] = await Promise.all([GET('/api/research/caselaw/search?' + qs({ q, limit: 5 })).catch(() => null), lmOk ? GET('/api/landmarks?q=' + enc(q)).catch(() => null) : Promise.resolve(null)]);
      const toks = toksOf(q), rows = [];
      ((cl && cl.results) || []).slice(0, 5).forEach((j) => rows.push(row('#/research?mode=caselaw&q=' + enc(cshow(j.citation) || j.title || q), hl(j.title || 'Judgment', toks), esc([j.court, j.decision_date, cshow(j.citation)].filter(Boolean).join(' · ')) + (j.snip ? `<div class="fsn">${hl(String(j.snip).replace(/<[^>]*>/g, ''), toks)}</div>` : ''))));
      const lrows = ((lm && lm.items) || []).slice(0, 3).map((j) => row('#/judgment/' + j.id, esc(j.title), esc([j.court, j.year, cshow(j.citation)].filter(Boolean).join(' · ')), pill('landmark')));
      if (!cl && !lm) return errCard('the judgment database', 'legal');
      const all = rows.concat(lrows);
      return card(all.length ? `Judgments on <i>${esc(q)}</i>: ${all.length} shown from the judgment database.` : `No judgment found for <i>${esc(q)}</i>.`, all, link('#/research?mode=caselaw&q=' + enc(q), 'Open in Judgment › Search') + (lmOk ? ' ' + link('#/landmarks?q=' + enc(q), 'Landmarks', 1) : '') + aiBtn(q, 'legal'));
    };
    I.generic = async (s) => {
      const q = s.q, d = await find(q, '', 4); if (!d.total) return nothing(q);
      if (d.total) remember(q);
      const W = q.split(' ').length, by = (k) => (d.groups.find((g) => g.key === k) || { count: 0 }).count, pc = { c: by('clients'), m: by('matters'), f: by('files') + by('documents'), l: by('leads') };
      let pre = '';
      if (W <= 3 && !/\d/.test(q) && [pc.c, pc.m, pc.f, pc.l].filter(Boolean).length >= 2) {
        pre = `<div class="card hs-card hs-prev"><p class="hs-ans"><b>${esc(q)}</b>: ${[pc.c ? `<a href="#/?q=${enc(q + ' details')}">Client ${pc.c}</a>` : '', pc.m ? `<a href="#/?q=${enc('next date of ' + q)}">Cases ${pc.m}</a>` : '', pc.f ? `<a href="#/?q=${enc(q + ' documents')}">Docs ${pc.f}</a>` : '', pc.l ? `<a href="#/find?q=${enc(q)}&types=leads">Leads ${pc.l}</a>` : ''].filter(Boolean).join(' | ')}</p>
          <div class="hs-dym" role="group" aria-label="Did you mean">${pc.c ? `<a class="btn sm ghost" href="#/?q=${enc(q + ' details')}">${esc(q)} details</a>` : ''}${pc.m ? `<a class="btn sm ghost" href="#/?q=${enc('next date of ' + q)}">next date of ${esc(q)}</a>` : ''}${pc.f ? `<a class="btn sm ghost" href="#/?q=${enc(q + ' documents')}">${esc(q)} documents</a>` : ''}</div></div>`;
      }
      const groups = d.groups.map((g) => `<div class="card hs-card"><div class="row sp"><b>${esc(g.label)}</b> <a href="#/find?q=${enc(q)}&types=${enc(g.key)}" class="mute">${g.count}${g.capped ? '+' : ''} ›</a></div><ul class="list">${g.items.map((it) => (typeof findItem === 'function' ? findItem(it, d.tokens) : row(it.href, esc(it.title), esc(it.sub)))).join('')}</ul></div>`).join('');
      return pre + `<p class="hs-ans">${d.total}${d.groups.some((g) => g.capped) ? '+' : ''} results in your firm's data. <a href="#/find?q=${enc(q)}">See all results</a>${aiBtn(q, 'generic')}</p>` + groups;
    };
    // ---------- step 2: Judgment tab "Ask" (switch MODS.judg_search; same code serves Home's legal questions) ----------
    const JON = () => !!(MODS && MODS.judg_search) && PRO() && mod('research');
    // what the library holds about a section's history (no section-level amendment table exists: say so)
    async function secHistory(a, p) {
      const bills = await GET('/api/bills?' + qs({ act: a.id, limit: 5 })).catch(() => null), B = (bills && bills.bills) || [];
      const eq = (p.equivalents || []).map((x) => esc(x.act + ', ' + ({ a: 'Article ', r: 'Rule ', o: 'Order ' }[x.kind] || 'Section ') + String(x.num).toUpperCase()));
      const li = [a.text_as_on ? 'Text as on <b>' + esc(a.text_as_on) + '</b>.' : '', a.replaced_by ? `Act repealed; now <a href="#/acts/${esc(a.replaced_by.id)}">${esc(a.replaced_by.name)}</a>.` : '', eq.length ? 'Corresponding: ' + eq.join('; ') + '.' : '',
        B.length ? 'Bills on this Act: ' + B.slice(0, 5).map((b) => `<a href="#/bills?act=${esc(a.id)}">${esc(b.title)}${b.assented ? ' (assent ' + esc(b.assented) + ')' : b.status ? ' (' + esc(b.status) + ')' : ''}</a>`).join('; ') + '.' : ''].filter(Boolean);
      return `<details class="hs-sec jn-hist"><summary><b>Amendment history</b></summary><ul class="jn-ul">${li.map((x) => '<li>' + x + '</li>').join('')}<li class="mute">Dates of amendment of each section are not in the library yet; open the Act and its Bills for the full record.</li></ul></details>`;
    }
    const jRef = (f) => (f ? ` <a class="jn-ref" href="${esc(f.view)}">${esc(f.title)}${f.court ? ', ' + esc(f.court) : ''}${f.para ? ', para ' + esc(f.para) : ''}</a>` : '');
    const jFlag = (j) => (j && j.flagged ? ' <span class="pill warn" title="This text is being checked again against the court copy.">Under review</span>' : '');   // 79q: flagged, never hidden
    const jCard = (j, toks) => `<li class="jn-j${j.overruled ? ' jn-ovr' : ''}"><div><b>${hl(j.title, toks)}</b> ${j.overruled ? pill('Overruled', 'bad') : ''}${j.landmark ? ' ' + pill('Landmark') : ''}${jFlag(j)}</div>
      <div class="mute">${esc([j.court_name || j.court, j.date, cshow(j.citation), j.case_no].filter(Boolean).join(' · '))}</div>
      ${j.overruled && j.status_ref ? `<p class="jn-warn">Overruled${' by ' + esc(j.status_ref)}. Do not rely on it.</p>` : ''}
      ${(j.paras || []).filter((p) => p.text).slice(0, 2).map((p) => `<p class="jn-para"><b>${p.n ? 'Para ' + esc(p.n) : 'Extract'}:</b> ${hl(String(p.text).slice(0, 300), toks)}${String(p.text).length > 300 ? '…' : ''}</p>`).join('')}
      <div class="jn-links"><a class="btn sm" href="${esc(j.report)}" target="_blank" rel="noopener">Vakpati Law Report</a><a class="btn sm ghost" href="${esc(j.view)}">${j.paras && j.paras[0] && j.paras[0].n ? 'Read at para ' + esc(j.paras[0].n) : 'Read'}</a></div></li>`;
    const jRow = (j) => `<li class="jn-j${j.overruled ? ' jn-ovr' : ''}"><div><b>${esc(j.title)}</b> ${j.overruled ? pill('Overruled', 'bad') : ''}${j.landmark ? ' ' + pill('Landmark') : ''}</div><div class="mute">${esc([j.court, j.date, cshow(j.citation), j.case_no].filter(Boolean).join(' · '))}</div>${j.snip ? `<p class="jn-para">${esc(j.snip)}</p>` : ''}<div class="jn-links"><a class="btn sm" href="${esc(j.report)}" target="_blank" rel="noopener">Vakpati Law Report</a><a class="btn sm ghost" href="${esc(j.view)}">Read</a></div></li>`;
    I.note = async (s) => {
      const q = s.q || s.topic, sec = (s.sec || [])[0];
      const r = await GET('/api/research/judgnote?' + qs({ q, kind: s.kind || 'auto', sec: (s.sec || []).map((x) => x.kind + ':' + x.num).join(','), act: sec ? sec.act : '' }));
      const toks = toksOf(q).filter((w) => w.length > 2 && !/^(the|and|how|what|who|when|which|whether|can|could|under|with|for|from|that|this|possible|condition|conditions)$/.test(w)), foot = link('#/research?mode=caselaw&q=' + enc(q), 'Open in Judgment › Search') + (vis('#/landmarks') ? ' ' + link('#/landmarks?q=' + enc(q), 'Landmarks', 1) : '') + (r.mode === 'quotes' ? '' : aiBtn(q, 'note'));
      if (r.ready === false) return `<div class="card hs-card jn"><p class="hs-ans">${esc(r.message || 'The search engine is not ready. Please try again in a few minutes.')}</p></div>`;   // 79r: plain "not ready" state
      if (r.engine === false && !(r.judgments || []).length && !(r.quotes || []).length) return errCard('the judgment database', 'legal');
      if (r.kind !== 'question') {   // Case no. / Citation / Party / Judge: ranked list, firm library below
        const fr = (r.firm || []).map((x) => row('#/judgments', esc(x.title), esc([x.court, x.case_no, x.decided_on, cshow(x.citation)].filter(Boolean).join(' · ')), pill('firm library')));
        const lab = { caseno: 'case number', citation: 'citation', party: 'party', judge: 'judge' }[r.kind] || 'search';
        return `<div class="card hs-card jn"><p class="hs-ans">${(r.judgments || []).length ? (r.judgments.length + ' judgment' + (r.judgments.length > 1 ? 's' : '') + ' for ' + lab + ' <i>' + esc(q) + '</i>, best first.') : 'No judgment in the library for ' + lab + ' <i>' + esc(q) + '</i>.'}</p>
          ${(r.judgments || []).length ? `<ul class="jn-list">${r.judgments.slice(0, 10).map(jRow).join('')}</ul><p class="mute jn-note">Overruled marks appear only where the judgment database supplies them. No mark does not prove a judgment is still good law; check before relying on it.</p>` : ''}${fr.length ? `<p><b>Your firm's library</b></p><ul class="list">${fr.join('')}</ul>` : ''}<div class="hs-foot">${foot}</div></div>`;
      }
      const quotesOnly = r.mode === 'quotes';   // 79q (owner 23.12.2026): passages only, each with its case name and paragraph number
      const iss = r.issue || {}, byId = new Map((r.judgments || []).map((j) => [String(j.id), j]));
      const secLinks = (iss.sections || []).map((x) => { const kl = { a: 'Article', r: 'Rule', o: 'Order' }[x.kind] || 'Section'; return link('#/jsearch?' + qs({ q: kl.toLowerCase() + ' ' + x.num + (x.act ? ' ' + x.act.replace(/,?\s*(19|20)\d{2}$/, '') : ''), chip: 'section' }), kl + ' ' + x.num + (x.act ? ', ' + x.act : '') + ': text and history', 1) + (x.act ? ' ' + link('#/acts?q=' + enc(x.act.replace(/,?\s*(19|20)\d{2}$/, '')), 'Bare Act', 1) : ''); }).join(' ');
      if (!r.found && !(quotesOnly && (r.more || []).length)) {
        const near = (r.nearest || []).map((j) => `<li class="jn-j"><a href="${esc(j.view)}"><b>${esc(j.title)}</b></a> ${j.overruled ? pill('Overruled', 'bad') : ''}<div class="mute">${esc([j.court, j.date, cshow(j.citation)].filter(Boolean).join(' · '))}</div></li>`).join('');
        const wide = (iss.topics || [])[0] ? link('#/jsearch?' + qs({ q: iss.topics[0], chip: 'question' }), 'Search the topic only: ' + iss.topics[0], 1) : '';
        return `<div class="card hs-card jn"><p class="hs-ans">No paragraph in the judgment library answers <i>${esc(q)}</i> closely.</p>${near ? `<p><b>Nearest judgments</b></p><ul class="jn-list">${near}</ul>` : '<p class="mute">Try fewer words, a section number, or the topic alone.</p>'}<div class="hs-foot">${[wide, secLinks, foot].filter(Boolean).join(' ')}</div></div>`;
      }
      if (quotesOnly) {
        const qs2 = (r.quotes || []).map((x) => `<li class="jn-j${x.overruled ? ' jn-ovr' : ''}"><blockquote class="jn-q">${hl(x.text, toks)}${x.cut ? '…' : ''}</blockquote>
          <p class="jn-src"><a class="jn-ref" href="${esc(x.view)}"><b>${esc(x.title)}</b>, para ${esc(x.para)}</a> ${x.overruled ? pill('Overruled', 'bad') : ''}${x.landmark ? ' ' + pill('Landmark') : ''}${jFlag(x)}</p>
          <div class="mute">${esc([x.court, x.date, cshow(x.citation), x.case_no].filter(Boolean).join(' · '))}</div></li>`).join('');
        const more = (r.more || []).map((j) => `<li class="jn-j"><a href="${esc(j.view)}"><b>${esc(j.title)}</b></a> ${j.overruled ? pill('Overruled', 'bad') : ''}${jFlag(j)}<div class="mute">${esc([j.court, j.date].filter(Boolean).join(' · '))}</div></li>`).join('');
        return `<div class="card hs-card jn">
          <p class="hs-ans">${(r.quotes || []).length ? (r.quotes.length + ' passage' + (r.quotes.length > 1 ? 's' : '') + ' for <i>' + esc(q) + '</i>') : 'No numbered passage for <i>' + esc(q) + '</i>'}${r.widened ? ' <span class="mute">(searched the topic more widely)</span>' : ''}</p>
          ${qs2 ? `<ul class="jn-list">${qs2}</ul>` : ''}
          ${more ? `<p><b>Judgments that match, without a numbered passage</b></p><ul class="jn-list">${more}</ul>` : ''}
          <p class="mute jn-note">Passages are shown in the words of the judgment, with the case name and the paragraph number. Nothing here is a summary or an opinion. Open the paragraph and read it in full before relying on it.</p>
          <div class="hs-foot">${[secLinks, foot].filter(Boolean).join(' ')}</div></div>`;
      }
      const groups = (r.groups || []).map((g) => `<div class="jn-g${g.overruled ? ' jn-govr' : ''}"><p class="jn-prop">${esc(g.proposition)}</p><ul class="jn-list">${g.items.map((id) => byId.get(String(id))).filter(Boolean).map((j) => jCard(j, toks)).join('')}</ul></div>`).join('');
      return `<div class="card hs-card jn">
        <p class="hs-ans">Issue: <b>${esc(iss.label || q)}</b>${r.widened ? ' <span class="mute">(searched the topic more widely)</span>' : ''}</p>
        ${(r.warnings || []).map((w) => `<p class="jn-warn" role="alert">${esc(w)}</p>`).join('')}
        ${r.rule ? `<h3 class="jn-h">${r.rule.from && r.rule.from.src === 'headnote' ? 'Rule (Vakpati headnote, not the court\'s own words)' : 'Rule / ratio (from the judgment)'}</h3><blockquote class="jn-q">${hl(r.rule.text, toks)}</blockquote><p class="jn-src">${jRef(r.rule.from)}</p>` : ''}
        ${(r.conditions || []).length ? `<h3 class="jn-h">Conditions</h3><ol class="jn-ol">${r.conditions.map((c) => `<li>${hl(c.text, toks)}${c.from && c.from.src === 'headnote' ? ' <span class="mute">(Vakpati headnote)</span>' : ''}${jRef(c.from)}</li>`).join('')}</ol>` : ''}
        <h3 class="jn-h">Best judgments, by proposition</h3>${groups}
        ${(r.practical || []).length ? `<h3 class="jn-h">How it can be done</h3><ol class="jn-ol">${r.practical.map((p) => `<li${p.warn ? ' class="jn-warnli"' : ''}>${esc(p.text)}${p.view ? ` <a class="jn-ref" href="${esc(p.view)}">Read</a>` : ''}</li>`).join('')}</ol>` : ''}
        <p class="mute jn-note">Built from the judgment library and Vakpati headnotes by fixed rules; no AI. Every sentence above is from a judgment or its headnote. Verify in the Vakpati Law Report before relying on it.</p>
        <div class="hs-foot">${[secLinks, foot].filter(Boolean).join(' ')}</div></div>`;
    };
    // Act chip: Acts by name, each with its Bare Act page and its judgments
    I.actList = async (s) => {
      if ((MODS.off || []).includes('library')) return card('The Bare Act library is switched off for your firm.', [], '');
      const r = await GET('/api/acts?q=' + enc(s.q)), A = (r.acts || []).slice(0, 8);
      if (!A.length) return card(`No Act named <i>${esc(s.q)}</i> is in the Bare Act library.`, [], link('#/acts?q=' + enc(s.q), 'Search the Acts list'));
      return card(`${A.length} Act${A.length > 1 ? 's' : ''} for <i>${esc(s.q)}</i>.`, A.map((a) => row('#/acts/' + a.id, esc(a.name) + (a.status === 'repealed' ? ' ' + pill('Repealed', 'bad') : ''), esc([a.act_no ? 'Act No. ' + a.act_no : '', a.sections ? a.sections + ' sections' : '', a.judgments ? a.judgments + ' judgments' : ''].filter(Boolean).join(' · ')), `<a href="#/jsearch?${qs({ q: a.name.replace(/,?\s*(19|20)\d{2}$/, ''), chip: 'question' })}">Judgments</a>`)), link('#/acts?q=' + enc(s.q), 'Open in Bare Act'));
    };
    async function runJudg(q, chip) {
      const out = $('#jout'); if (!out) return; const my = ++SEQ, r = HomeQ.judgRoute(q, chip, ctx());
      if (r.go === 'empty') { out.innerHTML = ''; return; }
      out.innerHTML = '<div class="card hs-card"><p class="hs-ans">Searching the judgment library…</p><div class="hs-skel"></div><div class="hs-skel"></div></div>';
      let html;
      try { html = r.go === 'section' ? await I.section(r.slots) : r.go === 'act' ? await I.actList({ q }) : await I.note({ q, kind: r.kind, sec: r.sec }); }
      catch (e) { html = errCard(r.go === 'section' || r.go === 'act' ? 'the Bare Act library' : 'the judgment database', 'judg'); }
      if (my !== SEQ || !$('#jout')) return;
      const alts = (r.alts || []).map((a) => `<a class="btn sm ghost" href="#/jsearch?${qs({ q: (({ a: 'article ', r: 'rule ', o: 'order ' }[a.slots.kind]) || 'section ') + a.slots.num + ' ' + a.slots.act, chip: 'section' })}">${esc(a.label)}</a>`).join('');
      out.innerHTML = (alts ? `<div class="hs-dym" role="group" aria-label="Which Act">${alts}</div>` : '') + html;
      if (!/No paragraph|No judgment|No Act/.test(html)) remember(q);
    }
    // Judgment › Ask: one box + chips (Question | Section | Case no. | Citation | Party | Judge | Act); no chip = understood from the words
    function mountJudg(p) {
      const inp = $('#jq'), f = $('#jform'), chips = $('.jn-chips'); if (!inp || !f) return;
      let chip = HomeQ.JCHIPS.some((c) => c[0] === p.get('chip')) ? p.get('chip') : '';
      const PH = { '': 'Ask in plain words: under section 437 CrPC, on what conditions is bail granted?', question: 'A legal question in plain words', section: 'Section 138 NI Act · Article 21 · Order 39 Rule 1 CPC', caseno: 'Civil Appeal 1234 of 2020', citation: '2024 INSC 12 · 2024:CHC-AS:123 · or any citation you hold', party: 'Name of a party', judge: 'Name of a judge', act: 'Name of an Act' };
      const draw = () => { chips.innerHTML = HomeQ.JCHIPS.map(([k, l]) => `<button type="button" role="radio" class="jn-chip${chip === k ? ' on' : ''}" aria-checked="${chip === k}" data-chip="${k}">${esc(l)}</button>`).join(''); inp.placeholder = PH[chip] || PH['']; };
      draw();
      chips.onclick = (e) => { const b = e.target.closest('[data-chip]'); if (!b) return; chip = chip === b.dataset.chip ? '' : b.dataset.chip; draw(); inp.focus(); };
      const go2 = () => { const v = inp.value.trim(); if (!v) return; const h = '#/jsearch?' + qs({ q: v, chip }); if (location.hash === h) runJudg(v, chip); else location.hash = h; };
      f.onsubmit = (e) => { e.preventDefault(); go2(); };
      inp.addEventListener('input', () => { const h = $('#jhint'); if (!h) return; const r = inp.value.trim().length > 2 ? HomeQ.judgRoute(inp.value, chip, ctx()) : null; h.textContent = r ? 'Looks like: ' + (r.go === 'section' ? 'a section: its text, history and judgments' : r.go === 'act' ? 'an Act' : { caseno: 'a case number', citation: 'a citation', party: 'a party', judge: 'a judge' }[r.kind] || 'a legal question: answered from the judgments, with paragraph numbers') : ''; });
      on($('#jout'), 'click', '[data-retry]', () => runJudg(inp.value.trim(), chip));
      on($('#jout'), 'click', '[data-ai]', (e, b) => { if (SearchAI.usable()) SearchAI.adapter({ q: b.dataset.q, intent: b.dataset.ai, cards: $('#jout').innerText.slice(0, 6000) }); });
      const q = p.get('q'); if (q) { inp.value = q; runJudg(q, chip); } else if (window.matchMedia && window.matchMedia('(min-width:821px)').matches) inp.focus();
    }
    const aiBtn = (q, intent) => (SearchAI.usable() ? ` <button class="btn sm ghost" type="button" data-ai="${esc(intent)}" data-q="${esc(q)}">Ask ${esc(typeof AINAME !== 'undefined' ? AINAME : 'Vakpati')} AI</button>` : '');

    async function run(q) {
      const out = $('#hout'); if (!out) return; const my = ++SEQ, cx = ctx(), c = HomeQ.classify(q, cx);
      const sec = $('.hs'); if (sec) sec.classList.add('hs-has');
      if (c.intent === 'empty') { out.innerHTML = ''; return; }
      if (c.intent === 'action') { if (c.slots.kind === 'client') { if (vis('#/clients') && typeof addClient === 'function') addClient(); else out.innerHTML = card('Not available for your login.'); } else if (vis('#/tasks')) location.hash = '#/tasks?new=1' + (c.slots.rest ? '&title=' + enc(c.slots.rest) : ''); else out.innerHTML = card('Not available for your login.'); return; }
      if (c.intent === 'go') { location.hash = c.slots.href; return; }
      let intent = c.intent, slots = c.slots;
      if (!HomeQ.allowed(intent, cx)) { intent = 'generic'; slots = { q: HomeQ.norm(q) }; }   // blocked silently: never says that data exists
      const keep = out.innerHTML; out.innerHTML = '<div class="card hs-card"><p class="hs-ans">Searching…</p><div class="hs-skel"></div><div class="hs-skel"></div></div>' + keep;
      let html;
      try { html = await I[intent](slots); }
      catch (e) { html = errCard(intent === 'section' ? 'the Bare Act library' : intent === 'legal' ? 'the judgment database' : 'the results', intent); }
      if (my !== SEQ || !$('#hout')) return;
      const alts = (c.alts || []).filter((a) => HomeQ.allowed(a.intent, cx));
      const dym = alts.length ? `<div class="hs-dym" role="group" aria-label="Did you mean">${alts.slice(0, 3).map((a) => `<button type="button" class="btn sm ghost" data-alt="${esc(JSON.stringify({ i: a.intent, s: a.slots }))}">${esc(a.label)}</button>`).join('')}</div>` : '';
      out.innerHTML = dym + html;
      if (intent !== 'generic' && !/Nothing found|No one|No case|No Act|No judgment|No invoice/.test(html)) remember(q);
    }
    async function runAlt(a) {
      const out = $('#hout'); const my = ++SEQ; out.insertAdjacentHTML('afterbegin', '<div class="card hs-card"><p class="hs-ans">Searching…</p></div>');
      let html; try { html = await I[a.i](a.s); } catch (e) { html = errCard('the results', a.i); }
      if (my === SEQ && $('#hout')) out.innerHTML = html;
    }

    // mic = voice search only (auto-submits when speech ends). Speech goes to the browser maker's service: a one-time notice, and a Super Admin switch.
    function micWire(inp, submit) {
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition, b = $('#hmic'); if (!b || !SR || MODS.search_mic === false) return;
      b.hidden = false; let rec = null, typed = false;
      const lang = () => { try { return localStorage.getItem('kc-voice-lang') || (typeof uiLang === 'function' && uiLang() === 'bh' ? 'hi-IN' : 'en-IN'); } catch (e) { return 'en-IN'; } };
      const stop = () => { if (rec) { try { rec.stop(); } catch (e) { /* stopped */ } } };
      const start = () => {
        const kv = document.querySelector('#kcvoice.on .vb'); if (kv) kv.click();   // never two recognisers at once
        rec = new SR(); rec.lang = lang(); rec.continuous = false; rec.interimResults = true; typed = false;
        rec.onresult = (e) => { let s = ''; for (const r of e.results) s += r[0].transcript; inp.value = s; inp.classList.toggle('hs-interim', !e.results[e.results.length - 1].isFinal); if (e.results[e.results.length - 1].isFinal) { inp.classList.remove('hs-interim'); setTimeout(() => { if (!typed && inp.value.trim()) submit(); }, 600); } };
        rec.onerror = (e) => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') toast('The microphone is blocked. Allow it for this site in the browser, then try again.', true); };
        rec.onend = () => { b.setAttribute('aria-pressed', 'false'); b.classList.remove('hs-live'); rec = null; };
        b.setAttribute('aria-pressed', 'true'); b.classList.add('hs-live'); rec.start();
      };
      inp.addEventListener('keydown', () => { typed = true; });
      b.onclick = () => {
        if (rec) { stop(); return; }
        let okd = false; try { okd = localStorage.getItem('kc-mic-ok') === '1'; } catch (e) { /* private mode */ }
        if (okd) { start(); return; }
        const m = show('Voice search', '<p>Your browser turns speech into text using its maker\'s speech service (Google in Chrome, Apple in Safari). What you say, including any client name, is sent there. Vakpati itself sends nothing out.</p><p class="mute">Type instead if a name must not leave the office.</p><div class="row end"><button class="btn" type="button" id="micok">Use the microphone</button></div>');
        $('#micok', m.el).onclick = () => { try { localStorage.setItem('kc-mic-ok', '1'); } catch (e) { /* private mode */ } m.close(); start(); };
      };
      b.oncontextmenu = (e) => { e.preventDefault(); const m = show('Speech language', '<div class="row">' + [['en-IN', 'English'], ['hi-IN', 'हिन्दी'], ['bn-IN', 'বাংলা']].map(([v, l]) => `<button class="btn ${lang() === v ? '' : 'ghost'}" type="button" data-lg="${v}">${l}</button>`).join('') + '</div>'); $$('[data-lg]', m.el).forEach((x) => { x.onclick = () => { try { localStorage.setItem('kc-voice-lang', x.dataset.lg); } catch (er) { /* private mode */ } m.close(); }; }); };
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape') stop(); });
    }
    // scope pills: My data (on). Legal library / Web are drawn but off unless the Super Admin shows them; even then they say "not connected yet".
    function scopeWire(inp) {
      const box = $('.hs-scope'); if (!box) return; const on = MODS.scopes || ['mine'];
      box.innerHTML = [['mine', 'My data'], ['library', 'Legal library'], ['web', 'Web']].map(([k, l]) => `<button type="button" role="radio" data-sc="${k}" aria-checked="${k === 'mine'}"${k === 'mine' || on.includes(k) ? '' : ' aria-disabled="true" title="Switched off by the Vakpati administrator"'}>${l}</button>`).join('');
      box.onclick = (e) => { const b = e.target.closest('[data-sc]'); if (!b || b.dataset.sc === 'mine') return; toast(b.getAttribute('aria-disabled') ? 'Switched off by the Vakpati administrator.' : 'Not connected yet. Searching your firm\'s data.'); };
      // the active pill follows the query: statute and judgment questions search the library (the firm's own stored Bare Act and judgment data)
      const follow = () => { const c = HomeQ.classify(inp.value, ctx()), lib = c.intent === 'section' || c.intent === 'legal'; $$('[data-sc]', box).forEach((x) => { const a = lib ? x.dataset.sc === 'library' : x.dataset.sc === 'mine'; x.setAttribute('aria-checked', String(a)); x.classList.toggle('on', a); }); return c; };
      follow(); return follow;
    }
    const HINT = { phone: 'phone number', email: 'e-mail', case_no: 'case number', section: 'section of an Act', hearings_on: 'court dates', next_date: 'next date of a case', invoice: 'invoices', docs: 'documents and folder', client: 'client details', legal: 'judgments (judgment database)', go: 'open a screen', cnr: 'CNR number', action: 'add', generic: 'everything in your firm\'s data' };
    function recentDraw(inp) {
      const el = $('#hrecent'); if (!el) return; const r = recent(), pro = PRO();
      const ex = [['hearings tomorrow', 1], ['next date of …', 1], ['section 138 NI Act', pro], ['invoice INV/…', ['admin', 'advocate', 'accounts'].includes(ME.role) && mod('accounts')]].filter((x) => x[1]).map((x) => x[0]);
      el.innerHTML = `<div class="hs-chips">${r.map((x) => `<button type="button" class="hs-chip" data-q="${esc(x)}">${esc(x)}</button>`).join('')}${r.length ? '<button type="button" class="hs-chip hs-clr" id="hclr">Clear</button>' : ex.map((x) => `<button type="button" class="hs-chip hs-ex" data-q="${esc(x.replace(' …', ' ').replace('INV/…', 'INV/'))}">${esc(x)}</button>`).join('')}<a class="hs-chip" href="#/find">Saved searches ›</a></div>`;
      el.onclick = (e) => { const b = e.target.closest('[data-q]'); if (b) { inp.value = b.dataset.q; if (b.classList.contains('hs-ex') && /\s$/.test(b.dataset.q)) { inp.focus(); return; } go(b.dataset.q); } if (e.target.closest('#hclr')) { if (typeof findForget === 'function') findForget(); recentDraw(inp); } };
    }
    function go(q) { const h = '#/?q=' + enc(q); if (location.hash === h) run(q); else location.hash = h; }

    function mount(p) {
      const inp = $('#hq'), f = $('#hform'); if (!inp || !f) return;
      const submit = () => { const v = inp.value.trim(); if (v) go(v); };
      f.onsubmit = (e) => { e.preventDefault(); submit(); };
      const follow = scopeWire(inp);
      inp.addEventListener('input', () => { const c = follow(), h = $('#hhint'); if (h) h.textContent = inp.value.trim().length > 1 && HINT[c.intent] ? 'Looks like: ' + HINT[c.intent] : ''; });
      micWire(inp, submit);
      on($('#hout'), 'click', '[data-retry]', () => run(inp.value.trim() || p.get('q') || ''));
      on($('#hout'), 'click', '[data-alt]', (e, b) => { try { runAlt(JSON.parse(b.dataset.alt)); } catch (x) { /* bad button */ } });
      on($('#hout'), 'click', '[data-ai]', (e, b) => { if (SearchAI.usable()) SearchAI.adapter({ q: b.dataset.q, intent: b.dataset.ai, cards: $('#hout').innerText.slice(0, 4000) }); });
      if (typeof findWire === 'function') findWire($('#hout'));
      const q = p.get('q'); if (q) run(q); else if (window.matchMedia && window.matchMedia('(min-width:821px)').matches) inp.focus();
    }

    // "Today": expanded by default under the box (Home) and on Case Diary › Diary; at most 5 items (hearings today, tasks due); the open/closed choice is kept per person
    function today(host) {
      if (!host) return; const key = 'kc-today-open:' + ME.id; let open = true; try { open = localStorage.getItem(key) !== '0'; } catch (e) { /* private mode */ }
      host.innerHTML = `<details class="hs-today card"${open ? ' open' : ''}><summary>Today</summary><div class="hs-tb"><p class="mute">Loading…</p></div></details>`;
      const det = $('details', host); det.addEventListener('toggle', () => { try { localStorage.setItem(key, det.open ? '1' : '0'); } catch (e) { /* private mode */ } });
      const load = async () => {
        const t0 = todayIso(), [d, tk] = await Promise.all([GET('/api/dashboard').catch(() => null), GET('/api/tasks?view=mine').catch(() => [])]);
        const hs = ((d && d.dates) || []).filter((x) => x.date === t0), up = ((d && d.dates) || []).filter((x) => x.date > t0);
        const due = (tk || []).filter((x) => x.status !== 'done' && x.due_date && x.due_date <= t0);
        const items = hs.map((x) => row('#/matter/' + x.matter_id, esc(x.title), esc([x.file_no, x.forum].filter(Boolean).join(' · ')), 'hearing today'))
          .concat(due.map((x) => row('#/tasks', esc(x.title), esc(x.file_no || ''), `<span class="${x.due_date < t0 ? 'hs-red' : ''}">${x.due_date < t0 ? 'overdue' : 'due today'}</span>`))).slice(0, 5);
        const nUp = up.length, sum = [hs.length ? hs.length + ' hearing' + (hs.length > 1 ? 's' : '') + ' today' : '', nUp ? (nUp >= 14 ? '15+' : nUp) + ' more in 7 days' : '', due.length ? due.length + ' task' + (due.length > 1 ? 's' : '') + ' due' : ''].filter(Boolean).join(' · ');
        const sm = $('summary', host); if (sm) sm.textContent = 'Today' + (sum ? ' · ' + sum : '');
        const b = $('.hs-tb', host); if (b) b.innerHTML = (items.length ? `<ul class="list">${items.join('')}</ul>` : '<p class="mute">Nothing listed for today.</p>') + '<p><a href="#/workspace">View full diary</a>' + (vis('#/hearings') ? ' · <a href="#/hearings">Hearings</a>' : '') + '</p>';
      };
      (window.requestIdleCallback || ((fn) => setTimeout(fn, 200)))(() => load().catch(() => {}), { timeout: 1500 });
    }
    // 79m: slim count row on Home (hearings today, tasks due, unread messages). Read from the two existing answers the Today card uses; a count whose screen the person cannot open is left out.
    async function todayRow(host) {
      if (!host) return;
      const t0 = todayIso(), [d, tk] = await Promise.all([GET('/api/dashboard').catch(() => null), vis('#/tasks') ? GET('/api/tasks?view=mine').catch(() => null) : Promise.resolve(null)]);
      const hs = ((d && d.dates) || []).filter((x) => x.date === t0).length, due = (Array.isArray(tk) ? tk : []).filter((x) => x.status !== 'done' && x.due_date && x.due_date <= t0).length;
      const chip = (n, l, h) => `<a class="hs-tc${n ? '' : ' z'}" href="${h}"><b>${n > 99 ? '99+' : n}</b><span>${l}</span></a>`;
      const chips = [d ? chip(hs >= 15 ? '15+' : hs, 'Hearings today', vis('#/hearings') ? '#/hearings' : '#/workspace') : '', Array.isArray(tk) ? chip(due, 'Tasks due', '#/tasks') : '', d && vis('#/messages') ? chip(+d.unread_messages || 0, 'Unread messages', '#/messages') : ''].filter(Boolean);
      if (chips.length && document.body.contains(host)) host.innerHTML = `<nav class="hs-trow" aria-label="Today">${chips.join('')}</nav>`;
    }
    return { mount, today, todayRow, run, SearchAI, mountJudg, runJudg };
  })();
}
