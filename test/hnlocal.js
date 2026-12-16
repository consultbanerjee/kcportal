// Local model drafts, Gemini refines, finalised without Claude (owner 15.12.2026); Acts and sections list. No network.
process.env.DATA_DIR = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'kcl-'));
const assert = require('assert'); let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const L = require('../lib'); const { db } = L; const AI = require('../aicore'); const P = require('../aiproviders');
const HN = require('../lib/headnote'); const HD = require('../lib/hndraft'); const ST = require('../lib/statutes');

const body = 'IN THE SUPREME COURT OF INDIA\nJUDGMENT\nThe appellant was convicted under Sections 302 and 34 of the Indian Penal Code and Section 4(6) of the Payment of Gratuity Act, 1972. Article 226 of the Constitution of India was invoked.\n'
  + Array.from({ length: 20 }, (_, i) => `${i + 1}. ` + 'The appellant contends that the gratuity was wrongly withheld by the employer. '.repeat(4)).join('\n');
const doc = { title: 'A v. B', court: 'SC', decision_date: '2020-01-02', case_no: 'CA 1/2020', judge: 'X, J.', body };
const hn = (paras) => 'Payment of Gratuity Act, 1972 - s.4(6) - forfeiture - Held: ' + 'the employer could not forfeit gratuity without a finding of misconduct causing loss, and the order of forfeiture was set aside '.repeat(5) + paras;
const good = { headnote: hn('[12-14]'), bench: ['X, J.'], date_of_judgment: '2020-01-02', case_number: 'CA 1/2020', statutes: [{ name: 'Payment of Gratuity Act, 1972', sections: ['4(6)', '77'] }, { name: 'Hindu Marriage Act, 1955', sections: ['13'] }] };

// Acts and sections: the model's list is checked against the judgment text and completed from it
const m = ST.merge(good.statutes, body);
ok(m.some((x) => /Gratuity/.test(x.name) && x.sections.join() === '4(6)'), 'section the judgment never mentions (77) dropped, 4(6) kept');
ok(!m.some((x) => /Hindu Marriage/.test(x.name)), 'Act the judgment does not name dropped');
ok(m.some((x) => /Penal Code/.test(x.name) && x.sections.join() === '34,302'), 'IPC found from the text: 302 and 34');
ok(m[0].name === 'Constitution of India' && m[0].sections[0] === 'Art. 226', 'Constitution first');
ok(ST.merge([], '').length === 0, 'empty text, empty list');
const t2 = 'Section 151 of the Code of Civil Procedure and Order 39. Article 65 of the Schedule to the Limitation Act, Constitution Bench. Articles 14 and 21 of the Constitution. Article 226, 3 of which. Section 3 of the Impugned Order. Section 5 of the Limitation Act and Section 5 of the Limitation Act, 1963.';
const m2 = ST.merge([], t2).map((x) => x.name + ':' + x.sections.join('/')).join(' | ');
ok(m2 === 'Constitution of India:Art. 14/Art. 21 | Limitation Act, 1963:5 | Code of Civil Procedure, 1908:151', 'no invented Acts or Articles: ' + m2);
ok(ST.complete([{ name: 'Code of Criminal Procedure, 1973', sections: ['482', '4(6)(b)'] }], '').length === 1 && ST.complete([{ name: 'Code of Criminal Procedure, 1973', sections: ['482'] }], '').pop().sections[0] === '482', 'print time never drops a stored statute');

(async () => {
  const origCall = P.callGemini, origKey = P.keyOf; P.keyOf = () => 'k'; let calls = 0; let mode = 'good';
  P.callGemini = async () => { calls++; if (mode === '429') throw Object.assign(new Error('busy'), { httpStatus: 429, detail: 'Quota exceeded for metric requests per day' }); if (mode === 'boom') throw new Error('network down');
    const j = mode === 'bad' ? { ...good, headnote: hn('[99]') } : { ...good, headnote: hn('[12-14]') + ' ' };
    return { content: [{ type: 'text', text: JSON.stringify(j) }], usage: { input_tokens: 10, output_tokens: 5 } }; };
  HD.configure({ getDoc: async () => doc, parseHeadnote: () => '' });
  const put = (id, j, st) => { db.prepare("INSERT OR REPLACE INTO hn_drafts(folder,doc_id,data,model,checks,status) VALUES('SC',?,?,?,?,'draft-local')").run(String(id), JSON.stringify(j), 'local:test', 'passed'); HN.enqueue('SC', id, 5); db.prepare("UPDATE judgment_queue SET status=? WHERE doc_id=?").run(st || 'local-done', String(id)); };

  AI.setS(0, 'headnote_claude_fallback', '0');
  const prov = (id) => (db.prepare('SELECT provider FROM judgment_notes WHERE doc_id=?').get(String(id)) || {}).provider;
  const lane = (id) => db.prepare('SELECT lane, status FROM hn_refine WHERE doc_id=?').get(String(id));
  const st9 = (id) => db.prepare('SELECT status FROM judgment_queue WHERE doc_id=?').get(String(id)).status;
  const prio = (id, p) => db.prepare('UPDATE judgment_queue SET priority=? WHERE doc_id=?').run(p, String(id));
  // owner 16.12.2026: the local draft is published at once; Gemini refines the published note from its own list
  // 1. Gemini ready: local draft published, then refined and replaced
  put(1, good); let r = await HD.tick(); ok(r.drained >= 1 && calls === 1, 'local draft published, Gemini refined it');
  let saved = HN.get('SC', 1); ok(saved && /Held:/.test(saved.headnote), 'headnote saved and shown at once (no Claude approval)');
  ok(prov(1) === 'local+gemini', 'provider recorded after refinement'); ok(lane(1).status === 'done', 'Gemini list entry done');
  ok(saved.statutes.some((x) => /Penal Code/.test(x.name)), 'statutes list stored with the headnote, completed from the text');
  ok(st9(1) === 'done', 'queue done');
  // 2. Gemini out of quota: the local note stays published, waiting on Gemini's list
  mode = '429'; put(2, good); r = await HD.tick();
  ok(HN.get('SC', 2) && prov(2) === 'local' && lane(2).lane === 'gemini' && lane(2).status === 'pending', 'quota out: local note published, refinement waits');
  // 3. Gemini switched off: local drafts published without any call
  mode = 'good'; AI.setS(0, 'headnote_gemini', '0'); put(3, good); put(4, good); const c0 = calls; r = await HD.tick();
  ok(r.drained === 2 && calls === c0 && HN.get('SC', 3) && HN.get('SC', 4), 'Gemini off: local drafts published without any call');
  // 4. Gemini error: note stays local; later refined when Gemini works again
  AI.setS(0, 'headnote_gemini', '1'); AI.setS(0, 'headnote_gemini_next_at', '0'); AI.setS(0, 'headnote_gemini_out_' + P.modelOf('gemini', 'strong'), ''); AI.setS(0, 'headnote_gemini_out_' + P.modelOf('gemini', 'fast'), '');
  mode = 'boom'; put(5, good); await HD.tick(); ok(HN.get('SC', 5) && prov(5) === 'local', 'Gemini error: local note already published');
  for (let i = 0; i < 3; i++) { AI.setS(0, 'headnote_gemini_next_at', '0'); mode = 'good'; await HD.tick(); } ok(prov(5) === 'local+gemini', 'Gemini back: published note refined');
  // 5. Gemini cites a missing paragraph: repaired automatically
  AI.setS(0, 'headnote_gemini_next_at', '0'); mode = 'bad'; put(6, good); await HD.tick(); ok(HN.get('SC', 6) && prov(6) === 'local+gemini' && !/\[99\]/.test(JSON.stringify(HN.get('SC', 6))), 'Gemini cites a paragraph that does not exist: repaired automatically');
  // 6. weak local draft: parked, not published
  mode = 'good'; AI.setS(0, 'headnote_gemini', '0'); put(7, { ...good, headnote: 'too short Held: x' }); await HD.tick();
  ok(st9(7) === 'local-weak' && !HN.get('SC', 7), 'weak local draft parked, not published');
  // 7. the queued items are left for the Mac worker while it is active, taken by Gemini when it is not
  AI.setS(0, 'headnote_gemini', '1'); HN.enqueue('SC', 8, 5); AI.setS(0, 'hnlocal_seen', String(Date.now())); AI.setS(0, 'headnote_gemini_next_at', '0'); const c1 = calls; await HD.tick();
  ok(calls === c1 && st9(8) === 'queued', 'Mac worker active: Gemini leaves queued items to it');
  AI.setS(0, 'hnlocal_seen', '0'); await HD.tick(); ok(HN.get('SC', 8), 'Mac worker silent: Gemini drafts it itself');
  // 8. a draft that cannot be repaired goes to Claude to write
  AI.setS(0, 'headnote_claude_fallback', '1'); AI.setS(0, 'hnlocal_seen', String(Date.now())); AI.setS(0, 'headnote_gemini', '0'); HN.enqueue('SC', 9, 5); db.prepare("UPDATE judgment_queue SET status='ldrafting' WHERE doc_id='9'").run(); put(9, { ...good, headnote: 'short' }); await HD.tick();
  ok(!HN.get('SC', 9) && st9(9) === 'draft-gemini', 'draft that cannot be repaired goes to Claude');
  AI.setS(0, 'headnote_claude_fallback', '0');
  // 9. landmarks: published at once; Claude has them on his own list and Gemini never touches them
  put(33, good); prio(33, 12); const c2 = calls; await HD.tick();
  ok(HN.get('SC', 33) && prov(33) === 'local' && lane(33).lane === 'claude' && calls === c2, 'landmark published at once, on Claude\'s list, Gemini not asked');
  HD.leaseDraft(); const lease = HD.leaseDraft(); // the first is the parked draft 9 ok(lease && lease.doc_id === '33' && lease.model === 'local-live', 'Claude receives the published landmark to review');
  HD.review('SC', 33, 'approve', null, null, '', 'ok'); ok(prov(33) === 'local+claude-checked' && lane(33).status === 'done', 'Claude approval recorded, list entry done');
  // 10. a parked Gemini-written draft is uploaded without a Claude check
  db.prepare("INSERT OR REPLACE INTO hn_drafts(folder,doc_id,data,model,checks,status) VALUES('SC','50',?,?,?,'draft-gemini')").run(JSON.stringify(good), 'gemini-test', 'passed'); HN.enqueue('SC', 50, 12); db.prepare("UPDATE judgment_queue SET status='draft-gemini' WHERE doc_id='50'").run();
  await HD.tick(); ok(HN.get('SC', 50) && prov(50) === 'local+gemini', 'parked Gemini draft published, no Claude check');
  // 11. reports for Super Admin
  const rep = HD.engineReport(); ok(rep.engines.length >= 3 && rep.total > 5 && typeof rep.working === 'number', 'engine report lists the engines and the total');
  HD.hourlySnapshot(); ok(HD.hourly(5).length === 1, 'hourly snapshot stored once'); HD.hourlySnapshot(); ok(HD.hourly(5).length === 1, 'not stored twice in the same hour');
  P.callGemini = origCall; P.keyOf = origKey; console.log('hnlocal: ' + n + ' checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
