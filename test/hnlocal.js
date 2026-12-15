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

  AI.setS(0, 'hn_policy_claude_review', '1'); AI.setS(0, 'headnote_claude_fallback', '0'); // the old local-alone behaviour is tested first
  // 1. Gemini ready: local draft refined and saved, no Claude step
  put(1, good); let r = await HD.tick(); ok(r.drained === 1 && calls === 1, 'Gemini refined the local draft');
  let saved = HN.get('SC', 1); ok(saved && /Held:/.test(saved.headnote), 'headnote saved and shown at once (no Claude approval)');
  ok(db.prepare("SELECT provider FROM judgment_notes WHERE doc_id='1'").get().provider === 'local+gemini', 'provider recorded');
  ok(saved.statutes.some((x) => /Penal Code/.test(x.name)), 'statutes list stored with the headnote, completed from the text');
  ok(db.prepare("SELECT status FROM judgment_queue WHERE doc_id='1'").get().status === 'done', 'queue done');

  // 2. Gemini out of quota: local draft alone is finalised
  mode = '429'; put(2, good); r = await HD.tick();
  ok(HN.get('SC', 2) && db.prepare("SELECT provider FROM judgment_notes WHERE doc_id='2'").get().provider === 'local', 'quota out: local alone finalised');
  // 3. Gemini switched off / no key: all waiting local drafts finalised in one go
  mode = 'good'; AI.setS(0, 'headnote_gemini', '0'); put(3, good); put(4, good); const c0 = calls; r = await HD.tick();
  ok(r.drained === 2 && calls === c0 && HN.get('SC', 3) && HN.get('SC', 4), 'Gemini off: local drafts finalised without any call');
  // 4. Gemini error: local alone
  AI.setS(0, 'headnote_gemini', '1'); AI.setS(0, 'headnote_gemini_next_at', '0'); AI.setS(0, 'headnote_gemini_out_' + P.modelOf('gemini', 'strong'), ''); AI.setS(0, 'headnote_gemini_out_' + P.modelOf('gemini', 'fast'), '');
  mode = 'boom'; put(5, good); await HD.tick(); ok(!HN.get('SC', 5) && db.prepare("SELECT status FROM judgment_queue WHERE doc_id='5'").get().status === 'local-done', 'one Gemini error: retried later, not published unrefined');
  for (let i = 0; i < 2; i++) { AI.setS(0, 'headnote_gemini_next_at', '0'); await HD.tick(); } ok(HN.get('SC', 5), 'Gemini keeps failing: local alone finalised');
  // 5. Gemini answers badly twice -> local alone
  AI.setS(0, 'headnote_gemini_next_at', '0'); mode = 'bad'; put(6, good); await HD.tick(); ok(HN.get('SC', 6) && db.prepare("SELECT provider FROM judgment_notes WHERE doc_id='6'").get().provider === 'local+gemini' && !/\[99\]/.test(JSON.stringify(HN.get('SC', 6))), 'Gemini cites a paragraph that does not exist: repaired automatically, not rejected');
  // 6. weak local draft and no Gemini: parked as local-weak, picked up when Gemini is back
  AI.setS(0, 'headnote_gemini', '0'); put(7, { ...good, headnote: 'too short Held: x' }); await HD.tick();
  ok(db.prepare("SELECT status FROM judgment_queue WHERE doc_id='7'").get().status === 'local-weak', 'weak local draft parked, not published');
  AI.setS(0, 'headnote_gemini', '1'); AI.setS(0, 'headnote_gemini_next_at', '0'); mode = 'good'; await HD.tick();
  ok(HN.get('SC', 7), 'parked item refined once Gemini is back');
  // 7. the queued items are left for the Mac worker while it is active, taken by Gemini when it is not
  HN.enqueue('SC', 8, 5); AI.setS(0, 'hnlocal_seen', String(Date.now())); AI.setS(0, 'headnote_gemini_next_at', '0'); const c1 = calls; await HD.tick();
  ok(calls === c1 && db.prepare("SELECT status FROM judgment_queue WHERE doc_id='8'").get().status === 'queued', 'Mac worker active: Gemini leaves queued items to it');
  AI.setS(0, 'hnlocal_seen', '0'); await HD.tick(); ok(HN.get('SC', 8), 'Mac worker silent: Gemini drafts it itself');
  // 8. Claude fallback (owner 15.12.2026): Gemini failing -> the local draft waits for Claude's check instead of being published alone
  AI.setS(0, 'headnote_claude_fallback', '1'); AI.setS(0, 'hnlocal_seen', String(Date.now())); AI.setS(0, 'headnote_gemini', '0'); HN.enqueue('SC', 9, 5); db.prepare("UPDATE judgment_queue SET status='ldrafting' WHERE doc_id='9'").run(); put(9, { ...good, headnote: 'short' }); await HD.tick();
  ok(!HN.get('SC', 9) && db.prepare("SELECT status FROM judgment_queue WHERE doc_id='9'").get().status === 'draft-gemini', 'draft that cannot be repaired goes to Claude for check');
  // 9. tiered Claude check (owner 15.12.2026): one or two judges publish after the server checks; landmarks, three or more judges and one in twenty wait for Claude
  AI.setS(0, 'headnote_claude_fallback', '0'); AI.setS(0, 'headnote_claude_review', '1'); AI.setS(0, 'headnote_gemini', '0');
  const st9 = (id) => db.prepare('SELECT status FROM judgment_queue WHERE doc_id=?').get(String(id)).status;
  HN.enqueue('SC', 31, 10); put(31, good); await HD.tick(); ok(HN.get('SC', 31), 'one judge: published after the server checks');
  HN.enqueue('SC', 32, 10); put(32, { ...good, bench: ['A, J.', 'B, J.', 'C, J.'] }); await HD.tick(); ok(!HN.get('SC', 32) && st9(32) === 'draft-gemini', 'three judges: waits for the Claude check');
  HN.enqueue('SC', 33, 12); put(33, good); await HD.tick(); ok(!HN.get('SC', 33) && st9(33) === 'draft-gemini', 'landmark: waits for the Claude check');
  HN.enqueue('SC', 40, 10); put(40, good); await HD.tick(); ok(!HN.get('SC', 40) && st9(40) === 'draft-gemini', 'one in twenty is sampled for the Claude check');
  P.callGemini = origCall; P.keyOf = origKey; console.log('hnlocal: ' + n + ' checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
