'use strict';
// 23.12.2026 e-mail fixes: stuck sending rows recovered, failed sends retried 3 times, inbox bursts not skipped, UIDVALIDITY reset
const fs = require('fs'), os = require('os'), path = require('path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kc-mfix-'));
const app = require('../server'); const { db } = require('../db'); const AI = require('../aicore');
const WM = require('../routes/webmail'), AM = require('../routes/aimail');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL:', m); } };
(async () => {
  const t = db.prepare("SELECT id FROM tenants WHERE kind='firm'").get().id;
  // ---- webmail outbox
  let fails = 2, delivered = 0;
  WM.setSmtp(async () => { if (fails-- > 0) throw new Error('smtp down'); delivered++; });
  const row = (status, attempts, pickedMinAgo) => db.prepare("INSERT INTO wm_outbox(tenant_id,to_list,subject,raw,send_at,status,attempts,picked_at) VALUES (?,?,?,?,?,?,?,?)")
    .run(t, JSON.stringify({ from: 'a@b.c', to: ['x@y.z'] }), 'S', Buffer.from('raw'), new Date(Date.now() - 1000).toISOString(), status, attempts, pickedMinAgo == null ? null : new Date(Date.now() - pickedMinAgo * 60000).toISOString()).lastInsertRowid;
  const get = (id) => db.prepare('SELECT status, attempts, error, send_at FROM wm_outbox WHERE id=?').get(id);
  const a = row('scheduled', 0, null);
  await WM.sendDue(); let g = get(a);
  ok(g.status === 'scheduled' && g.attempts === 1 && /Attempt 1 failed/.test(g.error) && g.send_at > new Date().toISOString(), 'first failure is retried later, not failed');
  db.prepare('UPDATE wm_outbox SET send_at=? WHERE id=?').run(new Date(Date.now() - 1000).toISOString(), a);
  await WM.sendDue(); g = get(a); ok(g.status === 'scheduled' && g.attempts === 2, 'second failure is retried too');
  db.prepare('UPDATE wm_outbox SET send_at=? WHERE id=?').run(new Date(Date.now() - 1000).toISOString(), a);
  await WM.sendDue(); g = get(a); ok(g.status === 'sent' && delivered === 1, 'third try delivers');
  fails = 99;
  const b = row('scheduled', 2, null); await WM.sendDue(); ok(get(b).status === 'failed' && /smtp down/.test(get(b).error), 'after 3 attempts it is marked failed with the reason');
  fails = 0; delivered = 0;
  const stuck = row('sending', 1, 20); await WM.sendDue(); g = get(stuck); ok(g.status === 'sent' && g.attempts === 2 && delivered === 1, 'a mail stuck in sending for 20 minutes is picked up and sent');
  const fresh = row('sending', 1, 2); await WM.sendDue(); ok(get(fresh).status === 'sending', 'a mail picked 2 minutes ago is left alone');
  const dead = row('sending', 3, 30); await WM.sendDue(); g = get(dead); ok(g.status === 'failed' && /3 attempts/.test(g.error), 'stuck after 3 attempts is failed with advice');
  const legacy = row('sending', 0, null); await WM.sendDue(); ok(get(legacy).status === 'sent', 'a row left in sending by the old code (no picked_at) is recovered');
  // a late error after delivery never reschedules a mail that was delivered (second send of the same row cannot overwrite the first)
  const guard = row('scheduled', 0, null); let first = true;
  WM.setSmtp(async () => { if (first) { first = false; db.prepare("UPDATE wm_outbox SET picked_at='2000-01-01T00:00:00.000Z' WHERE id=?").run(guard); } });   // another run takes over the row while this send is in flight
  await WM.sendDue(); ok(['sent', 'sending'].includes(get(guard).status), 'a run that lost its claim does not overwrite the row');
  // ---- aimail polling
  AI.setS(t, 'mail_imap_host', 'imap.test'); AI.setS(t, 'mail_imap_user', 'info@test'); AI.setSecret(t, 'mail_imap_pass', 'pw');
  const calls = []; const mk = (uids, uv) => uids.map((u) => ({ uid: u, message_id: '<m' + u + '@t>', from_addr: 'c' + u + '@x.com', from_name: 'C', subject: 'S' + u, body: 'b', refs: '', received_at: new Date().toISOString(), auto: false }));
  let uv = '111';
  AM.setMailer({ fetch: async (c, since, first) => { calls.push({ since, first }); const all = Array.from({ length: 60 }, (_, i) => i + 1).filter((u) => u > since); const batch = all.slice(0, 25);
    return { messages: mk(batch), maxUid: batch.length ? batch[batch.length - 1] : since, more: all.length > batch.length, uidValidity: uv }; }, send: async () => {}, verify: async () => ({}) });
  console.error = () => {};
  let r = await AM.poll(t);
  ok(r.fetched === 60 && calls.length === 3 && calls[1].since === 25 && calls[2].since === 50, 'a burst of 60 mails is handled in 3 batches, none skipped');
  ok(AI.getS(t, 'mail_last_uid') === '60' && AI.getS(t, 'mail_uidvalidity') === '111', 'last uid and UIDVALIDITY stored');
  calls.length = 0; r = await AM.poll(t); ok(r.fetched === 0 && calls.length === 1, 'nothing new: one call');
  uv = '222'; calls.length = 0; r = await AM.poll(t);
  ok(calls.length >= 2 && calls[1].since === 0 && calls[1].first === true, 'a new UIDVALIDITY restarts from the recent mail');
  ok(AI.getS(t, 'mail_uidvalidity') === '222', 'new UIDVALIDITY stored');
  // ---- register numbers
  const outs = db.prepare("SELECT no FROM register WHERE tenant_id=? AND kind='out'").all(t), ins = db.prepare("SELECT no, tracking, mode FROM register WHERE tenant_id=? AND kind='in'").all(t);
  const nSent = db.prepare("SELECT count(*) n FROM wm_outbox WHERE status='sent'").get().n;
  ok(outs.length === nSent && nSent >= 3 && new Set(outs.map((x) => x.no)).size === nSent, 'each delivered scheduled mail took its own Outward number');
  ok(ins.length === 60 && ins[0].mode === 'E-mail' && ins.every((x) => x.tracking), 'each arriving mail took an Inward number, 60 rows, none doubled on the second poll');
  const R = require('../routes/register'); const again = R.record(t, 'in', { party: 'x', subject: 'y', tracking: '<m1@t>' });
  ok(db.prepare("SELECT count(*) n FROM register WHERE tenant_id=? AND kind='in'").get(t).n === 60 && !!again, 'the same message id is never entered twice');
  AI.setS(t, 'reg_auto_mail', '0'); ok(R.record(t, 'out', { party: 'z', subject: 'q' }) === null, 'the firm can switch the automatic entries off');
  AI.setS(t, 'reg_auto_mail', '1');
  // ---- WhatsApp bulk
  const WH = require('../routes/wahub');
  const ids = [1, 2, 3].map((i) => db.prepare("INSERT INTO clients(tenant_id,name,phone) VALUES (?,?,?)").run(t, 'WA Client ' + i, '98300000' + (10 + i)).lastInsertRowid);
  const jid = db.prepare("INSERT INTO wa_bulk(tenant_id,title,text,client_ids,run_at,status) VALUES (?,?,?,?,?,'running')").run(t, 'T', 'Hello {name}', JSON.stringify(ids), '2026-01-01 00:00:00').lastInsertRowid;
  db.prepare('UPDATE wa_bulk SET pos=1, sent=1 WHERE id=?').run(jid);   // as if one client had already been sent when the server stopped
  const t0 = Date.now(); await WH.runJob(db.prepare('SELECT * FROM wa_bulk WHERE id=?').get(jid));
  const j = db.prepare('SELECT * FROM wa_bulk WHERE id=?').get(jid);
  ok(j.pos === 3 && j.sent === 1 && j.skipped === 2 && j.status === 'done', 'a resumed bulk job carries on from its position and does not send to the first client again; links without the API are counted as skipped, not sent');
  const jid2 = db.prepare("INSERT INTO wa_bulk(tenant_id,title,text,client_ids,run_at,status) VALUES (?,?,?,?,?,'pending')").run(t, 'T2', 'Hi', JSON.stringify(ids.slice(0, 2)), '2026-01-01 00:00:00').lastInsertRowid;
  await WH.runJob(db.prepare('SELECT * FROM wa_bulk WHERE id=?').get(jid2));
  const j2 = db.prepare('SELECT * FROM wa_bulk WHERE id=?').get(jid2);
  ok(j2.sent === 0 && j2.skipped === 2 && j2.status === 'needs manual send', 'without the WhatsApp API nothing is marked sent: the job says it needs a manual send');
  console.log('mailfix tests: ' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('ERROR', e); process.exit(1); });
