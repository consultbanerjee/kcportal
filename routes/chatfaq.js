'use strict';
// Website chatbot that answers ONLY from the firm's own question-and-answer list.
// No AI tokens, no client documents, no judgments from the database, no internet.
const L = require('../lib');
const db = L.db;
const AI = require('../aicore');
db.exec("CREATE TABLE IF NOT EXISTS chat_faq (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, q TEXT NOT NULL, a TEXT NOT NULL, keywords TEXT, topic TEXT, active INTEGER NOT NULL DEFAULT 1, hits INTEGER NOT NULL DEFAULT 0, source TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')))");
db.exec("CREATE TABLE IF NOT EXISTS chat_faq_miss (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, text TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 1, last_at TEXT NOT NULL DEFAULT (datetime('now')), done INTEGER NOT NULL DEFAULT 0)");
const STOP = new Set('a an the is are was were be to of in on at for and or do does did can could i my me we you your our it this that what how when where which who why will would should shall with about from by as if any there have has had please tell want need know'.split(' '));
const norm = (s) => ' ' + String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(' ').filter(Boolean).join(' ') + ' ';
const tok = (s) => norm(s).split(' ').filter((w) => w.length > 1 && !STOP.has(w)).map((w) => (w.length > 3 && w.slice(-1) === 's') ? w.slice(0, -1) : w);

const SEED = [
['book', "Hello", "hello, hi, hey, namaste, good morning, good evening", "Hello! I am the virtual assistant of {firm}. I can answer common questions about our services, fees and the usual court process. What would you like to know?"],
['', "Thank you", "thanks, thank you, thankyou", "You are welcome! If you would like an advocate to look at your matter, you can book an online consultation."],
['', "What services do you offer?", "services, practice areas, what do you do, areas of practice", "{firm} advises and appears in civil, criminal, commercial, constitutional, labour, arbitration and other matters before courts and tribunals, and drafts notices, replies, agreements and petitions. Tell me your issue in a line or two, or book an online consultation to discuss it with an advocate."],
['book', "What are your consultation fees?", "fees, fee, consultation fee, charges, how much, cost, price", "Our online consultation fees: {fees}. You can book a time and pay online; the meeting link and a receipt are emailed after payment."],
['book', "How do I book an appointment?", "book appointment, appointment, schedule, book consultation, meet lawyer", "Choose a consultation type, pick a time that suits you, enter your details and pay the fee online. Your booking is confirmed and the video-meeting link is emailed after payment."],
['', "How does the online consultation work?", "online consultation, video call, google meet, zoom, how consultation works", "After payment you receive an email with the meeting link. Join at the booked time from your phone or computer; the advocate will discuss your matter with you on video."],
['', "How can I pay?", "payment, pay online, upi, card, net banking, payment methods", "You can pay through the secure payment page using UPI, cards or net banking. A receipt is emailed to you automatically after payment."],
['', "Will I get a receipt?", "receipt, invoice, payment proof", "Yes. A receipt is emailed to you automatically as a PDF after your payment is received."],
['', "Can I reschedule or cancel my appointment?", "reschedule, cancel, change time, postpone appointment", "Please contact the office as early as you can and we will try to reschedule your consultation."],
['', "What should I bring or share for the consultation?", "documents needed, what to bring, papers, documents for consultation", "Keep ready your identity details, the notice, order, agreement or papers connected with your problem, and a short timeline of events. This helps the advocate advise you properly in the time available."],
['', "Is my consultation confidential?", "confidential, privacy, privileged, secret", "Yes. Communications between you and your advocate are confidential and protected by law."],
['', "Is this legal advice?", "legal advice, advice, is this advice", "The answers in this chat are general information only and are not legal advice for your particular situation. For advice on your matter, please book an online consultation."],
['', "How much will the case cost? What are your legal fees?", "legal fees, professional fees, lawyer fees, case cost, how much will it cost", "Professional fees depend on the nature of the matter, the court or forum and the stage of the case. We give you an estimate after the consultation, before you decide to engage us."],
['', "How long will my case take?", "how long, duration, time taken, how many years, how many months, case take", "It depends on the type of case and the court. A bail application can be decided in days, while a civil suit or a contested divorce can take years. An advocate can give you a realistic estimate after seeing your papers."],
['', "Are there time limits to file a case?", "limitation, time limit, too late, deadline, limitation period", "Yes. Most claims must be filed within a fixed period called limitation, and some remedies must be used within days or weeks. Please consult an advocate early so that your right is not lost."],
['', "Which courts do you appear in?", "which courts, courts, city, jurisdiction, outside, appear", "Please tell us the court or city where your matter is pending or will be filed, and we will confirm whether we can appear. You can also raise it in an online consultation."],
['', "What is a legal notice and why send one?", "legal notice, send notice, notice", "A legal notice is a formal written demand sent through an advocate. It records your claim, gives the other side a chance to settle, and is a required first step before some cases, such as certain suits against the government or a cheque dishonour complaint."],
['', "What is a vakalatnama?", "vakalatnama, vakalat, authority to advocate", "A vakalatnama is the document by which you authorise an advocate to appear and act for you in a case."],
['', "How do I file an FIR?", "fir, file fir, police complaint, police refuse, zero fir", "You can report a cognisable offence at any police station, and a Zero FIR can be registered even if the offence happened elsewhere. If the police refuse, you can send the complaint in writing to the Superintendent of Police and then approach the Magistrate. An advocate can help draft it."],
['', "What are my rights if I am arrested?", "arrest, arrested, rights on arrest, detained, police custody", "You have the right to be told the grounds of arrest, to inform a relative or friend, to consult an advocate, and to be produced before a Magistrate within 24 hours. Call an advocate immediately."],
['', "What is bail and anticipatory bail?", "bail, anticipatory bail, regular bail, apply for bail", "Bail is release from custody while the case is pending. Anticipatory bail is sought in advance when you fear arrest. Whether bail is available depends on the offence and the facts, so please speak to an advocate quickly."],
['', "How does mutual consent divorce work?", "mutual divorce, mutual consent, divorce by consent, 13b", "Both spouses agree to divorce and to the terms on money, property and children, and have usually lived apart for at least a year. The court records both statements and passes the decree, usually after a waiting period that the court can sometimes waive."],
['', "What is a contested divorce?", "contested divorce, one spouse not agree, grounds of divorce, file divorce", "It is filed when one spouse does not agree. The petitioner must prove a legal ground such as cruelty or desertion. It takes much longer than a mutual consent divorce."],
['', "Who gets child custody?", "child custody, custody, visitation, guardianship", "The court decides on the welfare of the child, not the wish of either parent. Custody can be sole, joint or shared, and the other parent is usually given visitation."],
['', "Can I claim maintenance or alimony?", "maintenance, alimony, spouse support, wife maintenance, child maintenance", "Yes. A spouse who cannot support herself or himself, and children, can claim interim and final maintenance. The amount depends on income, needs and circumstances."],
['', "I am facing domestic violence. What can I do?", "domestic violence, cruelty, harassment by husband, 498a, abuse", "If you are in danger call 112, and the Women Helpline 181. The law gives protection orders, residence and monetary relief. Please book a consultation so an advocate can guide you confidentially."],
['', "My cheque has bounced. What should I do?", "cheque bounce, cheque dishonour, 138, check bounce, dishonoured cheque", "Send a written demand notice to the person who issued the cheque within 30 days of the bank memo. If he does not pay within 15 days of receiving it, a complaint can be filed within one month after that. Time limits are strict, so act quickly."],
['', "What should I check before buying property?", "buy property, property purchase, title verification, due diligence, buying flat, buying land", "Check the chain of title deeds, an encumbrance certificate, mutation and tax receipts, approved plan and permissions, possession and any pending litigation. Have an advocate verify the documents before you pay."],
['', "How do I make a will?", "will, make a will, testament, probate", "A will is written, signed by you and attested by two witnesses. Registration is optional but useful. After death, a probate may be needed to prove it in court."],
['', "How do I get a succession certificate or legal heir certificate?", "succession certificate, legal heir, heirship, legal heir certificate, inheritance", "A succession certificate is obtained from the civil court to collect the debts and securities of a deceased person. A legal heir certificate is a revenue record issued by the local authority. Which one you need depends on the purpose."],
['', "How do I file a consumer complaint?", "consumer complaint, consumer court, defective product, deficiency in service, consumer forum", "You can file a complaint before the Consumer Commission, even online, generally within two years of the cause of action. Keep the bill, communication and proof of the defect or deficiency."],
['', "How do I file an RTI application?", "rti, right to information, information application", "Write an application to the Public Information Officer of the department, pay the prescribed fee and ask clearly for the information you need. A reply is due within 30 days."],
['', "I have not been paid my salary, or I was terminated. What can I do?", "salary not paid, unpaid wages, termination, dismissed, labour dispute, retrenchment, gratuity", "Employees can approach the labour authorities and, in some cases, the labour court or tribunal. Keep your appointment letter, payslips and termination letter. An advocate can tell you the right forum and time limit."],
['', "What is arbitration?", "arbitration, arbitrator, arbitration clause, mediation", "Arbitration is a private way of settling a dispute through an arbitrator chosen by the parties, usually because the contract says so. The award is binding and enforceable like a court decree."],
['', "Can you draft agreements, notices and replies?", "draft, drafting, agreement, reply to notice, affidavit, deed", "Yes. We draft and vet agreements, deeds, notices, replies, affidavits and petitions. Please book a consultation or tell us what you need."],
['book', "I want to talk to a lawyer", "talk to lawyer, speak to advocate, human, call me, contact lawyer, representative", "The best way is an online consultation: choose a time, pay the fee and meet an advocate on video. Use the Book button below."],
['', "I am an existing client. Can I see my case details?", "existing client, my case status, client login, client portal, case details, case update", "Existing clients can log in to the client portal for their case dates, documents and messages. For privacy I cannot share any case details in this chat."],
['', "Where is your office and what are your timings?", "office, address, timings, working hours, location, phone number, contact", "Please see the Contact page of our website for the office address, phone number and working hours."]
];
function seed(tid) {
  if (db.prepare('SELECT COUNT(*) n FROM chat_faq WHERE tenant_id=?').get(tid).n) return;
  const ins = db.prepare("INSERT INTO chat_faq(tenant_id,q,a,keywords,topic,source) VALUES (?,?,?,?,?,'starter')");
  db.exec('BEGIN');
  try { SEED.forEach((r) => ins.run(tid, r[1], r[3], r[2], r[0])); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
}
function fill(tid, a) {
  const t = db.prepare('SELECT name FROM tenants WHERE id=?').get(tid);
  let s = String(a).split('{firm}').join(t ? t.name : 'our firm');
  if (s.indexOf('{fees}') >= 0) {
    const r = db.prepare('SELECT name,minutes,fee_paise FROM consult_types WHERE tenant_id=? AND active=1 ORDER BY fee_paise').all(tid);
    s = s.split('{fees}').join(r.length ? r.map((x) => x.name + ' (' + x.minutes + ' min): Rs. ' + (x.fee_paise / 100).toLocaleString('en-IN')).join('; ') : 'the fees are shown on the booking page');
  }
  return s;
}
const GUARD = /case status|case number|case no|cnr|judg|verdict|ruling|other client|someone else|search the web|search the internet|google it/;
function reply(tid, text) {
  if (AI.getS(tid, 'chat_mode', 'faq') === 'ai') return null;
  seed(tid);
  const n = norm(text), qt = tok(text);
  if (GUARD.test(n)) return { guard: true, booking: true, answer: 'I cannot discuss any client\'s case, or search judgments or case records, in this chat. For your own matter, please book an online consultation. Existing clients can log in to the client portal.' };
  let best = null, bestRaw = 0;
  db.prepare('SELECT id,q,a,keywords,topic FROM chat_faq WHERE tenant_id=? AND active=1').all(tid).forEach((f) => {
    const ft = new Set(tok(f.q + ' ' + (f.keywords || '')));
    const m = qt.filter((w) => ft.has(w)).length;
    const bonus = String(f.keywords || '').split(',').map((k) => norm(k)).filter((k) => k.trim().length > 2 && n.indexOf(k) >= 0).length;
    if (!(bonus > 0 || (m >= 2 && m >= qt.length * 0.5))) return;
    const raw = m + 3 * bonus - ft.size / 100;
    if (raw > bestRaw) { bestRaw = raw; best = f; }
  });
  if (best) {
    db.prepare('UPDATE chat_faq SET hits=hits+1 WHERE id=?').run(best.id);
    return { answer: fill(tid, best.a), booking: best.topic === 'book' };
  }
  const tx = String(text || '').trim().slice(0, 300), low = tx.toLowerCase();
  const old = db.prepare('SELECT id FROM chat_faq_miss WHERE tenant_id=? AND lower(text)=? AND done=0').get(tid, low);
  if (old) db.prepare("UPDATE chat_faq_miss SET n=n+1, last_at=datetime('now') WHERE id=?").run(old.id);
  else if (tx) db.prepare('INSERT INTO chat_faq_miss(tenant_id,text) VALUES (?,?)').run(tid, tx);
  return { miss: true, booking: true, answer: 'I can answer common questions about our services, fees and the usual court process, but I could not find an answer to that. For your own matter, please book an online consultation so that an advocate can advise you.' };
}

module.exports = function (app) {
  const staff = L.need('admin', 'advocate', 'staff');
  const T = (req) => req.user.tenant_id;
  app.get('/api/chatfaq', staff, (req, res) => {
    seed(T(req));
    res.json({ mode: AI.getS(T(req), 'chat_mode', 'faq'), faqs: db.prepare('SELECT id,q,a,keywords,topic,active,hits,source FROM chat_faq WHERE tenant_id=? ORDER BY id DESC').all(T(req)), misses: db.prepare('SELECT id,text,n,last_at FROM chat_faq_miss WHERE tenant_id=? AND done=0 ORDER BY n DESC, last_at DESC LIMIT 50').all(T(req)) });
  });
  app.post('/api/chatfaq', staff, (req, res) => {
    const q = L.str(req.body.q, 300), a = L.str(req.body.a, 3000);
    if (!L.must(res, q, 'Write the question.') || !L.must(res, a, 'Write the answer.')) return;
    db.prepare("INSERT INTO chat_faq(tenant_id,q,a,keywords,topic,source) VALUES (?,?,?,?,?,'added')").run(T(req), q, a, L.str(req.body.keywords, 500) || '', req.body.book ? 'book' : '');
    db.prepare('UPDATE chat_faq_miss SET done=1 WHERE tenant_id=? AND lower(text)=?').run(T(req), q.toLowerCase());
    res.json({ ok: true });
  });
  app.post('/api/chatfaq/import', staff, (req, res) => {
    const lines = String(req.body.text || '').split(String.fromCharCode(10));
    const ins = db.prepare("INSERT INTO chat_faq(tenant_id,q,a,keywords,topic,source) VALUES (?,?,?,?, '', 'import')");
    let n = 0;
    lines.forEach((ln) => { const p = ln.split('|').map((x) => x.trim()); if (p.length >= 2 && p[0] && p[1]) { ins.run(T(req), p[0].slice(0, 300), p[1].slice(0, 3000), (p[2] || '').slice(0, 500)); n++; } });
    res.json({ ok: true, added: n });
  });
  app.post('/api/chatfaq/:id/toggle', staff, (req, res) => {
    db.prepare('UPDATE chat_faq SET active=1-active WHERE id=? AND tenant_id=?').run(L.int(req.params.id), T(req));
    res.json({ ok: true });
  });
  app.post('/api/chatfaq/:id/delete', staff, (req, res) => {
    db.prepare('DELETE FROM chat_faq WHERE id=? AND tenant_id=?').run(L.int(req.params.id), T(req));
    res.json({ ok: true });
  });
  app.post('/api/chatfaq/miss/:id/dismiss', staff, (req, res) => {
    db.prepare('UPDATE chat_faq_miss SET done=1 WHERE id=? AND tenant_id=?').run(L.int(req.params.id), T(req));
    res.json({ ok: true });
  });
  app.get('/api/grievance-web', staff, (req, res) => {
    res.json(db.prepare("SELECT id,name,phone,email,msg_count,updated_at FROM chat_sessions WHERE tenant_id=? AND IFNULL(kind,'')<>'client' AND (needs_human=1 OR IFNULL(unresolved,0)=1) ORDER BY updated_at DESC LIMIT 30").all(T(req)));
  });
  app.post('/api/chatfaq/test', staff, (req, res) => {
    const r = reply(T(req), L.str(req.body.text, 500) || '');
    res.json(r ? { answer: r.answer, matched: !r.miss && !r.guard } : { answer: 'Chat is set to AI mode.', matched: false });
  });
};
module.exports.reply = reply;
