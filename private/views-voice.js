'use strict';
/* ===== Voice: dictate into any field, and run the portal by voice (hands free). Uses the browser's own speech recognition (Chrome / Edge).
   While a text box is active, what you say is typed into it. When no box is active, what you say is a command: open a screen, search, click a button,
   add a task, take a note. Say "command ..." to give a command while a box is active. ===== */
(function () {
  const LS = (k, v) => { try { if (v === undefined) return localStorage.getItem('kc-voice-' + k); localStorage.setItem('kc-voice-' + k, v); } catch (e) {} return null; };
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const LANGS = [['en-IN', 'English (India)'], ['hi-IN', 'Hindi'], ['bn-IN', 'Bengali']];
  const V = { on: false, rec: null, lang: LS('lang') || 'en-IN', last: null, pending: null, ui: null, timer: null, busy: false };

  /* ---------- dictation text helpers ---------- */
  const PUNCT = [
    [/\s*\b(full stop|period)\b\s*/gi, '. '], [/\s*\bcomma\b\s*/gi, ', '], [/\s*\bquestion mark\b\s*/gi, '? '], [/\s*\b(exclamation mark|exclamation point)\b\s*/gi, '! '],
    [/\s*\bsemi ?colon\b\s*/gi, '; '], [/\s*\bcolon\b\s*/gi, ': '], [/\s*\bnew paragraph\b\s*/gi, '\n\n'], [/\s*\bnew line\b\s*/gi, '\n'],
    [/\s*\bopen (bracket|parenthesis)\b\s*/gi, ' ('], [/\s*\bclose (bracket|parenthesis)\b\s*/gi, ') '], [/\s*\b(hyphen|dash)\b\s*/gi, '-'],
    [/\s*पूर्ण विराम\s*/g, '। '], [/\s*अल्पविराम\s*/g, ', '], [/\s*प्रश्नवाचक चिह्न\s*/g, '? '], [/\s*नई पंक्ति\s*/g, '\n'], [/\s*नया अनुच्छेद\s*/g, '\n\n'],
    [/\s*দাঁড়ি\s*/g, '। '], [/\s*কমা\s*/g, ', '], [/\s*প্রশ্নচিহ্ন\s*/g, '? '], [/\s*নতুন লাইন\s*/g, '\n'], [/\s*নতুন অনুচ্ছেদ\s*/g, '\n\n'],
  ];
  function dictText(raw, type, before) {
    let t = String(raw || '').trim();
    if (type === 'email') return t.replace(/\s*\bat the rate( of)?\b\s*/gi, '@').replace(/\s*\bdot\b\s*/gi, '.').replace(/\s+/g, '').toLowerCase();
    if (type === 'tel' || type === 'number') return t.replace(/[^\d+]/g, '');
    if (type === 'url') return t.replace(/\s*\bdot\b\s*/gi, '.').replace(/\s*\bslash\b\s*/gi, '/').replace(/\s+/g, '').toLowerCase();
    PUNCT.forEach(([re, to]) => (t = t.replace(re, to)));
    t = t.replace(/\s+([.,;:?!।])/g, '$1').replace(/[ \t]+\n/g, '\n').trim();
    const b = before || '';
    if ((!b || /(^|[.?!।]\s|\n)$/.test(b)) && /^[a-z]/.test(t)) t = t[0].toUpperCase() + t.slice(1);
    if (b && !/[\s(\n]$/.test(b) && !/^[.,;:?!।)]/.test(t) && !/^\n/.test(t)) t = ' ' + t;
    return t;
  }
  const isText = (el) => el && ((el.tagName === 'TEXTAREA') || (el.tagName === 'INPUT' && /^(text|search|email|tel|url|number|)$/i.test(el.getAttribute('type') || 'text')) || el.isContentEditable) && !el.readOnly && !el.disabled;
  function insertAt(el, text) {
    if (el.isContentEditable) { el.focus(); document.execCommand('insertText', false, text); V.last = { el, ce: true, len: text.length }; return; }
    const s = el.selectionStart == null ? el.value.length : el.selectionStart, e = el.selectionEnd == null ? s : el.selectionEnd;
    if (el.setRangeText && el.selectionStart != null) el.setRangeText(text, s, e, 'end'); else el.value += text;
    el.dispatchEvent(new Event('input', { bubbles: true })); V.last = { el, start: s, len: text.length };
  }
  function undoLast() {
    const l = V.last; if (!l || !l.el || !document.contains(l.el)) return false;
    if (l.ce) { for (let i = 0; i < l.len; i++) document.execCommand('delete'); V.last = null; return true; }
    const v = l.el.value; l.el.value = v.slice(0, l.start) + v.slice(l.start + l.len); l.el.selectionStart = l.el.selectionEnd = l.start; l.el.dispatchEvent(new Event('input', { bubbles: true })); V.last = null; return true;
  }
  function dictate(el, raw) {
    const type = (el.getAttribute && el.getAttribute('type') || 'text').toLowerCase();
    const before = el.isContentEditable ? (el.innerText || '') : (el.value || '').slice(0, el.selectionStart == null ? (el.value || '').length : el.selectionStart);
    const t = dictText(raw, type, before); if (t) insertAt(el, t);
  }

  /* ---------- dates for "new task" ---------- */
  const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'], DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const ist = () => new Date(Date.now() + 5.5 * 3600000), ymd = (d) => d.toISOString().slice(0, 10), addD = (d, n) => new Date(d.getTime() + n * 864e5);
  function takeDate(s) {
    const now = ist(); let m, d = null, rest = s;
    const cut = (re) => { rest = rest.replace(re, ' ').replace(/\s+/g, ' ').trim(); };
    if ((m = /\b(?:on |by |before )?day after tomorrow\b/.exec(s))) { d = addD(now, 2); cut(m[0]); }
    else if ((m = /\b(?:on |by |before )?tomorrow\b/.exec(s))) { d = addD(now, 1); cut(m[0]); }
    else if ((m = /\b(?:on |by |before )?today\b/.exec(s))) { d = now; cut(m[0]); }
    else if ((m = /\bin (\d{1,3}) days?\b/.exec(s))) { d = addD(now, +m[1]); cut(m[0]); }
    else if ((m = /\b(?:on |by |before )?(next )?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/.exec(s))) { const w = DAYS.indexOf(m[2]); let n = (w - now.getUTCDay() + 7) % 7; if (n === 0 || m[1]) n = n || 7; d = addD(now, n); cut(m[0]); }
    else if ((m = new RegExp('\\b(?:on |by |before )?(\\d{1,2})(?:st|nd|rd|th)?(?: of)? (' + MONTHS.join('|') + '|' + MONTHS.map((x) => x.slice(0, 3)).join('|') + ')\\w*(?: (\\d{4}))?\\b').exec(s))) { d = mk(+m[1], m[2], m[3]); cut(m[0]); }
    else if ((m = new RegExp('\\b(?:on |by |before )?(' + MONTHS.join('|') + ')\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,? (\\d{4}))?\\b').exec(s))) { d = mk(+m[2], m[1], m[3]); cut(m[0]); }
    function mk(day, mon, yr) { const mi = MONTHS.findIndex((x) => x.startsWith(mon.slice(0, 3))); let y = yr ? +yr : now.getUTCFullYear(); let dt = new Date(Date.UTC(y, mi, day)); if (!yr && dt < addD(now, -1)) dt = new Date(Date.UTC(y + 1, mi, day)); return dt; }
    let time = ''; if ((m = /\bat (\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?/.exec(rest))) { let h = +m[1]; const mm = m[2] || '00', ap = (m[3] || '').replace(/\./g, ''); if (ap === 'pm' && h < 12) h += 12; if (ap === 'am' && h === 12) h = 0; if (h <= 23) { time = String(h).padStart(2, '0') + ':' + mm; cut(new RegExp(m[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))); } }
    return { date: d ? ymd(d) : '', time, rest };
  }

  /* ---------- helpers to act on the page ---------- */
  const visible = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9ऀ-ॿঀ-৿ ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const say = (msg, bad) => { setStatus(msg, bad); if (window.toast) toast(msg, !!bad); };
  function clickByLabel(label, scope) {
    const want = norm(label); if (!want) return false;
    const ov = $$('.overlay'), roots = scope ? [scope] : [...(ov.length ? [ov[ov.length - 1]] : []), document.body];
    for (const root of roots) {
      let best = null, bs = 0;
      $$('button, a, [role=button], input[type=submit], input[type=button], label.btn, .btn, summary', root).forEach((el) => {
        if (el.closest('#kcvoice') || !visible(el)) return;
        const t = norm(el.innerText || el.value || el.getAttribute('aria-label') || el.title || ''); if (!t) return;
        const sc = t === want ? 4 : t.startsWith(want) ? 3 : t.split(' ').includes(want) ? 2 : t.includes(want) ? 1 : 0;
        if (sc > bs || (sc === bs && sc && t.length < (best ? norm(best.innerText || best.value || '').length : 1e9))) { best = el; bs = sc; }
      });
      if (best) { best.scrollIntoView({ block: 'center' }); best.click(); return true; }
    }
    return false;
  }
  const DANGER = /\b(delete|remove|erase|discard|sign out|log ?out|cancel (invoice|case|matter)|clear all|empty)\b/;
  function fields() { const ov = $$('.overlay'); const root = ov.length ? ov[ov.length - 1] : $('#view') || document.body; return $$('input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]), textarea, select, [contenteditable=true]', root).filter((el) => !el.disabled && !el.readOnly && visible(el)); }
  function stepField(dir) { const f = fields(); if (!f.length) return false; const i = f.indexOf(document.activeElement); const n = f[(i + dir + f.length) % f.length]; n.focus(); n.scrollIntoView({ block: 'center' }); return true; }
  function focusField(label) {
    const want = norm(label); if (!want) return false; const f = fields();
    const lab = (el) => { const id = el.id; const l = (id && document.querySelector('label[for="' + id + '"]')) || el.closest('label'); return norm((l && l.innerText) || el.getAttribute('aria-label') || el.placeholder || el.name || ''); };
    const hit = f.find((el) => lab(el) === want) || f.find((el) => lab(el).includes(want)); if (hit) { hit.focus(); hit.scrollIntoView({ block: 'center' }); return true; } return false;
  }
  function scrollMain(dir) { const h = window.innerHeight * 0.8; if (dir === 'top') window.scrollTo({ top: 0, behavior: 'smooth' }); else if (dir === 'bottom') window.scrollTo({ top: 1e7, behavior: 'smooth' }); else window.scrollBy({ top: dir === 'down' ? h : -h, behavior: 'smooth' }); }
  function speak(text) { try { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text.slice(0, 6000)); u.lang = V.lang; speechSynthesis.speak(u); } catch (e) {} }

  /* ---------- navigation by name ---------- */
  const ALIAS = { dashboard: '#/', home: '#/', 'home page': '#/', citations: '#/judgments', citation: '#/judgments', 'case law': '#/judgments', drafting: '#/draft', draft: '#/draft', 'ai draft': '#/draft', folders: '#/files', folder: '#/files', email: '#/mail', mail: '#/mail', inbox: '#/mail', cases: '#/matters', case: '#/matters', matters: '#/matters', crm: '#/leads', calls: '#/appointments', appointments: '#/appointments', 'follow ups': '#/followups', followups: '#/followups', 'cause list': '#/causelist', 'court search': '#/ecourts', 'court data': '#/ecourts', land: '#/land', 'land record': '#/land', scheduled: '#/scheduled', 'scheduled message': '#/scheduled', 'scheduled messages': '#/scheduled', notes: '#/voicenotes', note: '#/voicenotes', 'voice notes': '#/voicenotes', search: '#/find', register: '#/register', 'in out register': '#/register', pipeline: '#/pipeline', time: '#/time', 'time sheet': '#/time', 'my account': '#/account', account: '#/accounts', invoices: '#/invoices', reports: '#/accounts/reports', team: '#/team', settings: '#/settings', 'firm settings': '#/settings', activity: '#/activity', 'activity log': '#/activity', plan: '#/plan', design: '#/template', alerts: '#/alerts', 'conflict check': '#/conflicts', conflicts: '#/conflicts', 'file movement': '#/moves', 'my files': '#/myfiles', 'live chat': '#/livechat', 'filing forums': '#/forums', forums: '#/forums', limitation: '#/limitation' };
  function navTargets() { const m = {}; try { allNavItems().forEach(([h, l]) => { m[norm(String(l).replace(/<[^>]*>/g, ''))] = h; }); } catch (e) {} return m; }
  function goTo(name) {
    const w = norm(name.replace(/\b(the|page|screen|section|tab|please|my)\b/g, ' ')); if (!w) return false;
    const T = navTargets(); let h = T[w] || ALIAS[w];
    if (!h) { const k = Object.keys(T).find((x) => x.startsWith(w)) || Object.keys(T).find((x) => x.includes(w)); if (k) h = T[k]; }
    if (!h) return false;
    if (ALIAS[w] === '#/account' ) h = '#/account';
    if (h === '#/accounts' && w === 'account') h = '#/account';
    location.hash = h; return true;
  }

  /* ---------- actions that create things ---------- */
  async function newTask(text) {
    const p = takeDate(text), prio = /\b(high priority|urgent|important)\b/.test(p.rest) ? 'high' : 'normal';
    let title = p.rest.replace(/\b(high priority|urgent|important)\b/g, ' ').replace(/\s+/g, ' ').replace(/^(to|for me to|that)\s+/, '').trim();
    if (!title) { say('Say what the task is.', true); return; }
    title = title[0].toUpperCase() + title.slice(1);
    const body = { title, priority: prio, due_date: p.date || undefined, details: p.time ? 'Time: ' + p.time : undefined };
    try { await POST('/api/tasks', body); say('Task added: ' + title + (p.date ? ' — ' + p.date.split('-').reverse().join('-') + (p.time ? ' ' + p.time : '') : '')); if (/^#\/tasks/.test(location.hash)) location.reload(); }
    catch (e) { say(e.message, true); }
  }
  async function saveNote(text) { try { await POST('/api/voice-notes', { body: text[0].toUpperCase() + text.slice(1), lang: V.lang }); say('Note saved.'); if (/^#\/voicenotes/.test(location.hash)) voiceNotesDraw(); } catch (e) { say(e.message, true); } }
  async function noteModal(prefill) {
    let ms = []; try { ms = await GET('/api/matters'); if (!Array.isArray(ms)) ms = ms.rows || ms.matters || []; } catch (e) { ms = []; }
    ask('Take a note', [{ name: 'body', label: 'Note (speak or type)', type: 'textarea', required: true, value: prefill || '' },
      ...(ms.length ? [{ name: 'matter_id', label: 'Case (optional)', type: 'select', options: [['', '— none —'], ...ms.slice(0, 300).map((m) => [m.id, m.title || m.file_no || ('Case ' + m.id)])] }] : [])], 'Save', async (v) => {
      await POST('/api/voice-notes', { body: v.body, matter_id: v.matter_id || null, lang: V.lang }); toast('Note saved.'); if (/^#\/voicenotes/.test(location.hash)) voiceNotesDraw(); }, true);
    setTimeout(() => { const t = $('.overlay textarea'); if (t) t.focus(); }, 60);
  }

  /* ---------- the command table ---------- */
  const CMDS = [
    [/^(check |read |tell me |read out |what is on |what's on |open )?(my |the |today's |todays )?(cause list|causelist|hearings today|today's hearings)( for today| today)?$/, () => voiceAsk('/api/voice/causelist')],
    [/^(give me |tell me |read |read out )?(a |the )?(summary|summarise|summarize|status|next date|next hearing)( of| for| on)? (the )?(case of |case |client |matter )?(.+)$/, (m) => voiceAsk('/api/voice/summary?q=' + encodeURIComponent(m[m.length - 1]))],
    [/^(stop listening|voice off|switch off voice|turn off voice|stop voice|बंद करो|বন্ধ করো)$/, () => { voiceSet(false); return 'Voice is off.'; }],
    [/^(help|what can i say|voice help|show commands)$/, () => { voiceHelp(); return 'Commands shown.'; }],
    [/^(switch to |speak |use )?(english|अंग्रेज़ी|अंग्रेजी|इंग्लिश|ইংরেজি)( language)?$/, () => { setLang('en-IN'); return 'English.'; }],
    [/^(switch to |speak |use )?(hindi|हिंदी|हिन्दी|হিন্দি)( language)?$/, () => { setLang('hi-IN'); return 'Hindi.'; }],
    [/^(switch to |speak |use )?(bengali|bangla|বাংলা|बंगाली)( language)?$/, () => { setLang('bn-IN'); return 'Bengali.'; }],
    [/^(go back|back)$/, () => { history.back(); return 'Back.'; }],
    [/^(go forward|forward)$/, () => { history.forward(); return 'Forward.'; }],
    [/^(refresh|reload)( page)?$/, () => { location.reload(); return 'Refreshing.'; }],
    [/^scroll down|page down$/, () => { scrollMain('down'); return 'Down.'; }],
    [/^scroll up|page up$/, () => { scrollMain('up'); return 'Up.'; }],
    [/^(scroll to |go to )?(the )?top$/, () => { scrollMain('top'); return 'Top.'; }],
    [/^(scroll to |go to )?(the )?(bottom|end)$/, () => { scrollMain('bottom'); return 'Bottom.'; }],
    [/^(read aloud|read this|read the page|read it)$/, () => { const t = ($('.overlay .modal') || $('#view') || document.body).innerText; speak(t); return 'Reading.'; }],
    [/^(stop reading|be quiet|quiet)$/, () => { try { speechSynthesis.cancel(); } catch (e) {} return 'Stopped.'; }],
    [/^(next field|next box|next)$/, () => (stepField(1) ? 'Next field.' : null)],
    [/^(previous field|previous box|previous|back field)$/, () => (stepField(-1) ? 'Previous field.' : null)],
    [/^(stop typing|done typing|done|finish typing)$/, () => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); return 'Done typing.'; }],
    [/^(delete that|scratch that|undo that|undo)$/, () => (undoLast() ? 'Removed.' : 'Nothing to remove.')],
    [/^(new task|add (a )?task|create (a )?task|schedule (a )?task|task|remind me( to)?)\s+(.+)$/, (m) => { newTask(m[m.length - 1]); return null; }],
    [/^(take (a )?note|new note|add (a )?note|write (a )?note|note this|make (a )?note)$/, () => { noteModal(''); return 'Note: speak now.'; }],
    [/^(take (a )?note|note|new note|add (a )?note|save (a )?note|make (a )?note)\s+(.+)$/, (m) => { saveNote(m[m.length - 1]); return null; }],
    [/^(add|new|create) (a )?client$/, () => { if (typeof addClient === 'function') { addClient(); return 'New client: speak the name.'; } return null; }],
    [/^(schedule (a )?(message|email|whatsapp)|new scheduled message)$/, () => { location.hash = '#/scheduled'; setTimeout(() => clickByLabel('schedule a message'), 900); return 'Schedule a message.'; }],
    [/^(search for|search|find|look up|look for)\s+(.+)$/, (m) => { location.hash = (window.__TABS7 ? '#/?q=' : '#/find?q=') + encodeURIComponent(m[2]); return 'Searching: ' + m[2]; }],
    [/^(focus|go to|select|jump to)\s+(.+?)\s+(field|box)$/, (m) => (focusField(m[2]) ? 'Field: ' + m[2] : null)],
    [/^(go to|open|show|take me to|switch to|goto)\s+(.+)$/, (m) => (goTo(m[2]) ? 'Opening ' + m[2] : null)],
    [/^(click|press|tap|hit|choose|push)\s+(.+)$/, (m) => doClick(m[2])],
    [/^(save|save it|save this|submit|send|send it|ok|okay|confirm|apply|search it)$/, (m) => doClick(m[1].replace(/ (it|this)$/, '').replace(/^okay$/, 'ok'))],
    [/^(cancel|close|close this|dismiss|exit|never mind)$/, () => doClick(document.querySelector('.overlay') ? 'cancel' : 'close') || (document.querySelector('.overlay [data-x]') && (document.querySelector('.overlay [data-x]').click(), 'Closed.'))],
  ];
  function voiceAsk(url) { GET(url).then((r) => { toast(r.text); speak(r.text); }).catch((e) => speak('Sorry. ' + e.message)); return 'Checking…'; }
  function doClick(label) {
    const l = norm(label);
    if (DANGER.test(l) && !(V.pending && V.pending.label === l)) { V.pending = { label: l, until: Date.now() + 10000 }; return 'Say "yes" to confirm: ' + label; }
    V.pending = null; return clickByLabel(label) ? 'Clicked ' + label : null;
  }

  /* ---------- handling one finished utterance ---------- */
  function handle(raw) {
    let said = String(raw || '').trim(); if (!said) return;
    const low = norm(said);
    if (V.pending && Date.now() < V.pending.until && /^(yes|yeah|confirm|do it|haan|हाँ|हां|হ্যাঁ)$/.test(low)) { const l = V.pending.label; V.pending = null; const ok = clickByLabel(l); say(ok ? 'Done: ' + l : 'Could not find: ' + l, !ok); return; }
    if (V.pending && /^(no|nope|cancel|stop|नहीं|না)$/.test(low)) { V.pending = null; say('Cancelled.'); return; }
    const el = document.activeElement, inField = isText(el);
    let cmd = null;
    if (/^command\s+/.test(low)) cmd = low.replace(/^command\s+/, '');
    else if (!inField) cmd = low;
    else if (/^(stop listening|voice off|stop typing|done typing|delete that|scratch that|undo that|undo|next field|next box|previous field|previous box|save|save it|save this|cancel|close|close this|submit|send it|take a note)$/.test(low)) cmd = low;
    if (cmd !== null) {
      for (const [re, fn] of CMDS) { const m = re.exec(cmd); if (m) { const r = fn(m); if (r) say(r); else if (r === undefined) say('Could not do: ' + cmd, true); else if (r === null && !/^(new task|add|create|schedule|task|remind|take|note|new note|save a note|make)/.test(cmd)) say('Could not do: ' + cmd, true); return; } }
      say('Not understood: ' + cmd + '. Say "help" for the list.', true); return;
    }
    dictate(el, said); setStatus('Typed: ' + said.slice(0, 80));
  }

  /* ---------- recognition ---------- */
  function startRec() {
    if (!SR) return;
    const r = new SR(); r.lang = V.lang; r.continuous = true; r.interimResults = true; r.maxAlternatives = 1;
    r.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) { const x = e.results[i]; if (x.isFinal) handle(x[0].transcript); else interim += x[0].transcript; }
      if (interim) setStatus('… ' + interim);
    };
    r.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { voiceSet(false); say('The microphone is blocked. Allow it for this site in the browser, then switch Voice on again.', true); }
      else if (e.error === 'audio-capture') { voiceSet(false); say('No microphone found.', true); }
      else if (e.error === 'network') say('Speech service not reachable. Check the internet.', true);
    };
    r.onend = () => { if (V.on) { clearTimeout(V.timer); V.timer = setTimeout(() => { if (V.on) { try { startRec(); } catch (e) {} } }, 350); } };
    V.rec = r; try { r.start(); } catch (e) {}
  }
  function setLang(l) { V.lang = l; LS('lang', l); if (V.ui) { const s = V.ui.querySelector('select'); if (s) s.value = l; } if (V.on) { try { V.rec && V.rec.stop(); } catch (e) {} } setStatus('Language: ' + (LANGS.find((x) => x[0] === l) || [])[1]); }
  function voiceSet(on) {
    if (on && !SR) { say('Voice needs Chrome or Edge. This browser does not support it.', true); return; }
    V.on = !!on; if (!V.on) { try { V.rec && V.rec.abort(); } catch (e) {} V.rec = null; clearTimeout(V.timer); } else startRec();
    paint();
  }
  function setStatus(t, bad) { if (!V.ui) return; const s = V.ui.querySelector('.vs'); if (s) { s.textContent = t; s.style.color = bad ? '#b3261e' : ''; } }
  function paint() {
    if (!V.ui) return; V.ui.classList.toggle('on', V.on);
    const b = V.ui.querySelector('.vb'); b.setAttribute('aria-pressed', V.on); b.title = V.on ? 'Voice is on. Click or press Alt+M to switch off' : 'Switch Voice on (Alt+M)';
    V.ui.querySelector('.vp').hidden = !V.on; setStatus(V.on ? 'Listening… say "help" for commands' : '');
  }
  function voiceHelp() {
    show('Voice commands', `<p class="mute">Switch Voice on with the mic button (or Alt+M). Click into a box and speak to type. When no box is active, what you say is a command. Say <b>command</b> first to give a command while a box is active.</p>
    <div class="grid2" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:.8rem">
    <div><h4>Typing</h4><ul class="list"><li>Click a box, then speak</li><li>"comma", "full stop", "question mark", "new line", "new paragraph"</li><li>E-mail box: "name at the rate gmail dot com"</li><li>"delete that" removes the last thing typed</li><li>"stop typing" or "done" leaves the box</li><li>"next field", "previous field"</li></ul></div>
    <div><h4>Go and find</h4><ul class="list"><li>"open clients", "go to accounts", "open drafting", "open folders", "open email"</li><li>"search for Sharma"</li><li>"go back", "scroll down", "scroll to top"</li></ul></div>
    <div><h4>Do</h4><ul class="list"><li>"click save", "press send", or just "save", "cancel"</li><li>"focus subject field"</li><li>"new task call Mr Das tomorrow at 10 am high priority"</li><li>"take a note" (then speak) or "note check the order of 12 March"</li><li>"schedule a message"</li><li>"add client"</li></ul></div>
    <div><h4>Control</h4><ul class="list"><li>"switch to Hindi", "switch to Bengali", "switch to English"</li><li>"read aloud", "stop reading"</li><li>"stop listening"</li><li>Delete, remove and sign out ask you to say "yes"</li></ul></div></div>
    <p class="mute" style="margin-top:.6rem">Commands are in English. Typing works in English, Hindi and Bengali.</p>`, true);
  }

  /* ---------- the button and panel ---------- */
  window.voiceInit = function () {
    if (typeof ME === 'undefined' || !ME || ME.role === 'superadmin' || (typeof isClient === 'function' && isClient())) { const o = document.getElementById('kcvoice'); if (o) o.remove(); return; }
    if (document.getElementById('kcvoice')) return;
    const st = document.createElement('style'); st.textContent = `#kcvoice{position:fixed;right:14px;bottom:14px;z-index:900;display:flex;flex-direction:column;align-items:flex-end;gap:6px;font:13px Arial,sans-serif}
      #kcvoice .vb{display:none;width:46px;height:46px;border-radius:50%;border:0;background:#1f2a44;color:#fff;font-size:20px;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.3)}
      #kcvoice.on .vb{background:#c0392b;animation:kcvp 1.4s infinite}@keyframes kcvp{0%{box-shadow:0 0 0 0 rgba(192,57,43,.5)}70%{box-shadow:0 0 0 12px rgba(192,57,43,0)}100%{box-shadow:0 0 0 0 rgba(192,57,43,0)}}
      #kcvoice .vp{background:#fff;border:1px solid #d9d4c5;border-radius:10px;padding:.5rem .6rem;max-width:min(340px,86vw);box-shadow:0 2px 10px rgba(0,0,0,.18)}
      #kcvoice .vp .vs{min-height:1.2em;margin:.3rem 0;word-break:break-word}#kcvoice .vp select{font-size:12px;padding:.15rem}#kcvoice .vp button{font-size:12px;padding:.15rem .5rem}
      @media print{#kcvoice{display:none}}`;
    document.head.appendChild(st);
    const d = document.createElement('div'); d.id = 'kcvoice'; d.className = 'noprint';
    d.innerHTML = `<div class="vp" hidden><div style="display:flex;gap:.4rem;align-items:center;justify-content:space-between"><select aria-label="Voice language">${LANGS.map(([c, n]) => `<option value="${c}" ${c === V.lang ? 'selected' : ''}>${n}</option>`).join('')}</select><span><button type="button" class="vh">Help</button> <button type="button" class="vx">Off</button></span></div><div class="vs" aria-live="polite"></div></div>
      <button type="button" class="vb" aria-label="Voice" aria-pressed="false">&#127908;</button>`;
    document.body.appendChild(d); V.ui = d;
    d.querySelector('.vb').onclick = () => voiceSet(!V.on); d.querySelector('.vx').onclick = () => voiceSet(false); d.querySelector('.vh').onclick = voiceHelp;
    d.querySelector('select').onchange = (e) => setLang(e.target.value);
    d.querySelector('.vb').addEventListener('mousedown', (e) => e.preventDefault());   // keep the active box while switching on
    document.addEventListener('keydown', (e) => { if (e.altKey && e.code === 'KeyM' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); voiceSet(!V.on); } });
    paint();
  };
  window.voiceHelp = voiceHelp;

  /* ---------- Voice Notes page ---------- */
  async function vnDownload(url, name) {
    const r = await fetch(url, { credentials: 'same-origin', headers: { 'X-Requested-With': 'kcportal' } });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Could not make the file.');
    const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob()); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  }
  window.voiceNotesDraw = async function () {
    const box = $('#vnlist'); if (!box) return; const q = $('#vnq') ? $('#vnq').value.trim() : '';
    let r; try { r = await GET('/api/voice-notes' + (q ? '?q=' + encodeURIComponent(q) : '')); } catch (e) { box.innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
    box.innerHTML = r.rows.length ? r.rows.map((n) => `<div class="card" style="margin:.5rem 0"><div class="row sp"><b>${esc(n.title || 'Note')}</b><span class="mute">${esc(dtm(n.created_at))}${n.matter_title ? ' · ' + esc(n.matter_title) : ''}</span></div>
      <div style="white-space:pre-wrap;margin:.4rem 0">${esc(n.body)}</div>
      <div class="row" style="gap:.4rem;flex-wrap:wrap"><button class="btn sm" data-w="${n.id}">Word</button><button class="btn sm" data-p="${n.id}">PDF</button><button class="btn sm ghost" data-t="${n.id}">Make a task</button><button class="btn sm ghost" data-d="${n.id}">Add to case diary</button><button class="btn sm ghost" data-e="${n.id}">Edit</button><button class="btn sm ghost" data-x="${n.id}">Remove</button></div></div>`).join('')
      : `<p class="mute">${q ? 'No note matches.' : 'No notes yet. Press the mic, say "take a note", then speak.'}</p>`;
    const by = (id) => r.rows.find((x) => String(x.id) === String(id));
    $$('[data-w]', box).forEach((b) => (b.onclick = () => vnDownload(`/api/voice-notes/${b.dataset.w}/export/docx`, 'Note.docx').catch((e) => toast(e.message, true))));
    $$('[data-p]', box).forEach((b) => (b.onclick = () => vnDownload(`/api/voice-notes/${b.dataset.p}/export/pdf`, 'Note.pdf').catch((e) => toast(e.message, true))));
    $$('[data-t]', box).forEach((b) => (b.onclick = async () => { const n = by(b.dataset.t); try { await POST('/api/tasks', { title: (n.title || n.body).slice(0, 240), details: n.body.slice(0, 1900) }); toast('Task added.'); } catch (e) { toast(e.message, true); } }));
    $$('[data-d]', box).forEach((b) => (b.onclick = async () => { const n = by(b.dataset.d); let ms = []; try { ms = await GET('/api/matters'); if (!Array.isArray(ms)) ms = ms.rows || ms.matters || []; } catch (e) {} if (!ms.length) { toast('No case to add it to.', true); return; }
      ask('Add to case diary', [{ name: 'matter_id', label: 'Case', type: 'select', options: ms.slice(0, 300).map((m) => [m.id, m.title || m.file_no || ('Case ' + m.id)]), value: n.matter_id || '' }], 'Add', async (v) => { await POST(`/api/voice-notes/${n.id}/to-diary`, { matter_id: v.matter_id }); toast('Added to the case diary.'); voiceNotesDraw(); }); }));
    $$('[data-e]', box).forEach((b) => (b.onclick = () => { const n = by(b.dataset.e); ask('Edit note', [{ name: 'title', label: 'Title', value: n.title || '' }, { name: 'body', label: 'Note', type: 'textarea', required: true, value: n.body }], 'Save', async (v) => { await PUT('/api/voice-notes/' + n.id, v); toast('Saved.'); voiceNotesDraw(); }, true); }));
    $$('[data-x]', box).forEach((b) => (b.onclick = async () => { if (!sure('Remove this note?')) return; try { await DEL('/api/voice-notes/' + b.dataset.x); } catch (e) { toast(e.message, true); } voiceNotesDraw(); }));
  };
  route(/^\/voicenotes$/, async () => {
    view(`<div class="row sp"><h1>Voice Notes</h1><span class="row" style="gap:.4rem"><button class="btn" id="vnnew">New note</button><button class="btn ghost" id="vnmic">Switch Voice on</button></span></div>
      <div class="card"><p class="mute">Say "take a note" (or "note" followed by the words) with Voice on. Notes are private to you. Download as Word or PDF, make a task, or add to a case diary.</p>
      <input id="vnq" placeholder="Search your notes" style="width:100%;max-width:360px"><div id="vnlist" style="margin-top:.6rem"></div></div>`);
    $('#vnnew').onclick = () => noteModal(''); $('#vnmic').onclick = () => voiceSet(true); let t; $('#vnq').oninput = () => { clearTimeout(t); t = setTimeout(voiceNotesDraw, 250); }; voiceNotesDraw();
  });
})();
