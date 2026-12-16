// Gemini drafts, Claude checks (owner 11.12.2026): automatic checks, drafting worker with a fake Gemini, quota handling,
// review actions and the rule that nothing is shown before Claude approves. No network.
process.env.DATA_DIR = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'kct-'));
const assert = require('assert'); let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const L = require('../lib'); const { db } = L; const AI = require('../aicore'); const P = require('../aiproviders');
const HN = require('../lib/headnote'); const HD = require('../lib/hndraft');

const body = 'IN THE SUPREME COURT OF INDIA\nJUDGMENT\n' + Array.from({ length: 20 }, (_, i) => `${i + 1}. ` + 'The appellant contends that the gratuity was wrongly withheld by the employer. '.repeat(4)).join('\n');
const doc = { title: 'A v. B', court: 'SC', decision_date: '2020-01-02', case_no: 'CA 1/2020', judge: 'X, J.', body };
const hn = (paras) => 'Payment of Gratuity Act, 1972 - s.4(6) - forfeiture - Held: ' + 'the employer could not forfeit gratuity without a finding of misconduct causing loss, and the order of forfeiture was set aside '.repeat(5) + paras;
const good = { headnote: hn('[12-14]'), bench: ['X, J.'], date_of_judgment: '2020-01-02', case_number: 'CA 1/2020' };

ok(HD.paraNumbers(body).size === 20, 'judgment paragraphs found');
ok(HD.check(good, { ...doc, folder: 'SC', doc_id: '1' }, '').length === 0, 'good draft passes');
ok(HD.check({ ...good, headnote: hn('[168]') }, doc, '').some((e) => /168/.test(e)), 'invented paragraph number caught');
ok(HD.check({ ...good, headnote: hn('[12-14]') }, { ...doc, body: 'no numbers here '.repeat(100) }, '').some((e) => /no numbered paragraphs/.test(e)), 'para refs where the judgment has none caught');
ok(HD.check({ ...good, headnote: 'Short. Held: no. [1]' }, doc, '').some((e) => /words/.test(e)), 'length checked');
ok(HD.check({ ...good, bench: [] }, doc, '').some((e) => /bench/.test(e)), 'empty bench caught');
ok(HD.check({ ...good, date_of_judgment: '' }, doc, '').some((e) => /date_of_judgment/.test(e)), 'empty date caught');
ok(HD.check({ ...good, case_number: '' }, doc, '').some((e) => /case_number/.test(e)), 'empty case number caught');
ok(HD.check(good, doc, good.headnote).some((e) => /repeats/.test(e)), 'copy check');
ok(HD.check(null, doc, '').length === 1, 'unparseable answer caught');

(async () => {
  AI.setS(0, 'hn_policy_claude_review', '1'); AI.setS(0, 'hn_policy_publish_first', '1'); AI.setS(0, 'headnote_claude_check', '1'); // the older Gemini-drafts-Claude-checks flow (the default since 15.12.2026 is local + Gemini, see test/hnlocal.js)
  // fake Gemini: first answer has a wrong paragraph, the retry is right
  const origCall = P.callGemini, origKey = P.keyOf; let calls = 0; let mode = 'fix';
  P.keyOf = () => 'k';
  P.callGemini = async (b) => { calls++; if (mode === '429') throw Object.assign(new Error('busy'), { httpStatus: 429, detail: 'Quota exceeded for metric requests per day' });
    const j = mode === 'bad' || (mode === 'fix' && !/failed these checks/.test(b.messages[0].content)) ? { ...good, headnote: hn('[99]') } : good;
    return { content: [{ type: 'text', text: JSON.stringify(j) }], usage: { input_tokens: 10, output_tokens: 5 } }; };
  HD.configure({ getDoc: async () => doc, parseHeadnote: () => '' });
  HN.enqueue('SC', 1, 15); HN.enqueue('SC', 2, 10);
  let r = await HD.tick(); ok(r.drafted && calls === 2, 'draft fixed on retry with the errors fed back');
  ok(db.prepare("SELECT status FROM judgment_queue WHERE doc_id='1'").get().status === 'draft-gemini', 'queue shows draft-gemini');
  ok(HN.get('SC', 1) === null, 'draft not shown before Claude approves ("Creating headnote . . .")');
  mode = 'bad'; r = await HD.tick(); ok(r.handed, 'failing twice hands the judgment to Claude');
  ok(db.prepare("SELECT status FROM judgment_queue WHERE doc_id='2'").get().status === 'claude', 'status claude');
  ok(HN.lease().doc_id === '2', 'the Claude editor takes the failed one first');
  // quota: a daily refusal parks that model for the day and puts the item back
  HN.enqueue('SC', 3, 5); mode = '429'; AI.setS(0, 'headnote_gemini_fallback', '0'); r = await HD.tick();
  ok(r.error && db.prepare("SELECT status FROM judgment_queue WHERE doc_id='3'").get().status === 'queued', 'quota refusal returns the item to the queue');
  ok(HD.status().models[0].out_today === true, 'model marked as used up for today');
  AI.setS(0, 'headnote_gemini_next_at', '0'); const c0 = calls; r = await HD.tick(); ok(r.quota && calls === c0, 'no more calls once the quota is used');
  ok(HD.status().today[0].ok === 1 && HD.status().today[0].limited === 1, 'daily usage logged');
  // review
  const lz = HD.leaseDraft(); ok(lz && lz.doc_id === '1', 'checker gets the draft');
  try { HD.review('SC', 1, 'correct', { ...good, headnote: hn('[77]') }, { ...doc }, '', ''); ok(false, 'x'); } catch (e) { ok(e.status === 422, 'a correction with a wrong paragraph is refused'); }
  HD.review('SC', 1, 'approve', null, { ...doc }, '', 'checked');
  ok(HN.get('SC', 1) && HN.get('SC', 1).headnote === good.headnote, 'approved draft now shown');
  ok(db.prepare("SELECT provider FROM judgment_notes WHERE doc_id='1'").get().provider === 'gemini+claude-checked', 'recorded as checked by Claude');
  ok(HD.status().drafts.approved === 1, 'admin counts');
  db.prepare("INSERT INTO hn_drafts(folder,doc_id,data,model) VALUES('SC','4',?, 'm')").run(JSON.stringify(good)); HN.enqueue('SC', 4, 1);
  HD.review('SC', 4, 'reject', null, null, '', 'wrong holding');
  ok(db.prepare("SELECT status FROM judgment_queue WHERE doc_id='4'").get().status === 'claude', 'rejected draft goes to Claude');
  P.callGemini = origCall; P.keyOf = origKey;
  console.log('hndraft: ' + n + ' checks passed'); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
