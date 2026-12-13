'use strict';
// Case flow: cases by client, a case file for every client (switch + back-fill), and the New entry form.
const fs=require('fs'),os=require('os'),path=require('path');process.env.DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'cf-'));
process.env.DIARY_AUTO_FROM='2000-01-01';
const app=require('../server');const {db}=require('../db');const AI=require('../aicore');
let pass=0,fail=0;const ok=(c,m)=>{if(c)pass++;else{fail++;console.log('  FAIL:',m)}};
const srv=app.listen(0),base='http://127.0.0.1:'+srv.address().port;
function client(){let cookie='';const f=async(m,u,b)=>{const r=await fetch(base+u,{method:m,headers:{'X-Requested-With':'kcportal','Content-Type':'application/json',cookie},body:b?JSON.stringify(b):undefined});const sc=r.headers.get('set-cookie');if(sc)cookie=sc.split(';')[0];let j=null;try{j=await r.json()}catch(e){};return{s:r.status,j}};f.cookie=()=>cookie;return f}
(async()=>{const A=client();const tok=db.prepare("SELECT invite_token t,email e FROM users WHERE role='admin'").get();
await A('POST','/api/invite/'+tok.t,{password:'StrongPass123'});let r=await A('POST','/api/login',{email:tok.e,password:'StrongPass123'});ok(r.s===200,'login '+r.s);
const t=db.prepare("SELECT id FROM tenants WHERE kind='firm'").get().id;/* consent is not needed to open a file (13.12.2026): left ON to prove it */
r=await A('POST','/api/clients',{name:'Old Client One',phone:'9000000001'});ok(r.s===200,'client1');const c1=r.j.id;
r=await A('POST','/api/clients',{name:'Old Client Two',phone:'9000000002'});const c2=r.j.id;
r=await A('GET','/api/caseflow/settings');ok(r.s===200&&r.j.auto===false&&r.j.without_file===2,'settings '+JSON.stringify(r.j));
r=await A('GET','/api/caseflow/clients');ok(r.s===200&&r.j.clients.length===2&&r.j.clients[0].cases===0,'list '+JSON.stringify(r.j).slice(0,200));
ok(db.prepare('SELECT COUNT(*) n FROM matters').get().n===0,'no auto file while switch off');
r=await A('POST','/api/caseflow/entry',{client:{name:'old client one',phone:'+91 90000 00001'},kind:'notice'});ok(r.s===409,'dup '+r.s+JSON.stringify(r.j).slice(0,120));
r=await A('POST','/api/caseflow/entry',{client_id:c1,kind:'notice',opposite_party:'XYZ Builders',note:'Notice for refund',grievance:'Earlier lawyer did not reply',fee:25000});
console.log(JSON.stringify(r.j));ok(r.s===200&&r.j.matter_id,'entry existing client without consent');
if(r.j.needs_consent){console.log('consent required by default');}
else{const m=db.prepare('SELECT * FROM matters WHERE id=?').get(r.j.matter_id);ok(m.stage==='Notice'&&/Notice to XYZ Builders/.test(m.title),'matter '+m.title);
 ok(db.prepare('SELECT COUNT(*) n FROM matter_diary WHERE matter_id=?').get(m.id).n===2,'diary 2 entries');ok(!!r.j.invoice,'invoice drafted');}
r=await A('POST','/api/caseflow/entry',{client:{name:'Brand New',phone:'9000000003',email:'bn@example.com'},kind:'case',opposite_party:'State',forum:'Calcutta High Court',case_no:'WPA 1 of 2026',next_date:'2027-01-10',purpose:'Hearing'});
console.log(JSON.stringify(r.j));ok(r.s===200&&r.j.client_id,'entry new client');
r=await A('GET','/api/caseflow/kinds');ok(r.s===200&&r.j.kinds.length>=9,'kinds seeded');
r=await A('POST','/api/caseflow/kinds',{name:'Trademark opposition'});ok(r.s===200&&r.j.kind.name==='Trademark opposition','kind added');
r=await A('POST','/api/caseflow/kinds',{name:'trademark  opposition!'});ok(r.s===200&&r.j.existed,'same kind not doubled');
r=await A('POST','/api/caseflow/entry',{client_id:c2,work:'Lease deed for shop',kind:'consultation',note:'Draft lease'});ok(r.s===200&&r.j.matter_id&&r.j.work==='Lease deed for shop','entry with typed kind, no consent');
r=await A('GET','/api/caseflow/kinds');ok(r.j.kinds.some(k=>k.name==='Lease deed for shop'),'typed kind saved');
r=await A('GET','/api/matters/1/diary');const inv=(r.j.entries||[]).find(e=>e.title==='Invoice raised');ok(r.s===200&&!!inv,'invoice line written by itself');
if(inv){r=await A('PUT','/api/diary/'+inv.id,{date:'2026-12-01',kind:'note',note:'Invoice edited by the office'});ok(r.s===200,'automatic line edited');
 r=await A('GET','/api/matters/1/diary');const same=r.j.entries.filter(e=>e.title==='Invoice raised');ok(same.length===1&&same[0].date==='2026-12-01'&&same[0].edited,'edited line kept, not rewritten');
 r=await A('DELETE','/api/diary/'+inv.id);ok(r.s===200,'automatic line deleted');
 r=await A('GET','/api/matters/1/diary');ok(!r.j.entries.some(e=>e.title==='Invoice raised'),'deleted automatic line not brought back');}
{const mid=db.prepare("SELECT id FROM matters WHERE case_no=''").get().id;
 r=await A('POST','/api/caseflow/registered/'+mid,{court:'Calcutta High Court',case_no:'WPA 3269 of 2026',date:'2026-12-11',next_date:'2026-12-13',purpose:'Hearing',appeared:['Raja Satyajit Banerjee']});ok(r.s===200&&r.j.steps.length>=4,'registered '+JSON.stringify(r.j).slice(0,150));
 const mm=db.prepare('SELECT * FROM matters WHERE id=?').get(mid);ok(mm.case_no==='WPA 3269 of 2026'&&mm.stage==='Court case','matter now a court case');
 r=await A('GET','/api/matters/'+mid+'/diary');ok(r.j.entries.some(e=>e.title==='Registered')&&r.j.entries.some(e=>e.title==='Appeared'),'diary has registered and appeared');
 const mid2=db.prepare("SELECT id FROM matters WHERE case_no='' LIMIT 1").get();
 if(mid2){r=await A('POST','/api/caseflow/registered/'+mid2.id,{court:'Calcutta High Court',case_no:'wpa 3269 of 2026'});ok(r.s===409&&r.j.choices,'same number on another file is asked about');}
 r=await A('POST','/api/caseflow/registered/'+mid,{court:'Calcutta High Court',case_no:'WPA 3269 of 2026',date:'2026-12-12'});ok(r.s===200,'registered again corrects, no double');
 r=await A('GET','/api/matters/'+mid+'/diary');ok(r.j.entries.filter(e=>e.title==='Registered').length===1,'one Registered line only');}
r=await A('POST','/api/caseflow/backfill',{});console.log('backfill',JSON.stringify(r.j));ok(r.s===200,'backfill');
r=await A('GET','/api/caseflow/clients');console.log(r.j.clients.map(c=>c.name+':'+c.cases+':'+(c.next_date||'')).join(' | '));
r=await A('PUT','/api/caseflow/settings',{auto:true});ok(r.j.auto===true,'switch on');
r=await A('POST','/api/clients',{name:'Auto File Person',phone:'9000000009'});await new Promise(x=>setTimeout(x,2200));
const n=db.prepare("SELECT COUNT(*) n FROM matters m JOIN clients c ON c.id=m.client_id WHERE c.name='Auto File Person'").get().n;ok(n===1,'auto file after new client: '+n);
r=await A('GET','/api/caseflow/conflict?party='+encodeURIComponent('Old Client One'));ok(r.s===200&&r.j.clients.length===1,'conflict: other side is our client');
r=await A('GET','/api/caseflow/conflict?party=Nobody%20Known%20Ltd');ok(r.j.clients.length===0&&r.j.files.length===0,'no conflict for unknown party');
// Fetch (13.12.2026): settings, manual upload with source, duplicates, nothing hardcoded
r=await A('GET','/api/fetch/settings');ok(r.s===200&&r.j.whatsapp.length===0&&r.j.emails.length===0,'fetch settings empty by default');
r=await A('POST','/api/fetch/client/'+c1,{});ok(r.s===200&&r.j.total===0&&/No firm/.test(JSON.stringify(r.j)),'fetch with empty settings does nothing and says so: '+JSON.stringify(r.j).slice(0,160));
r=await A('PUT','/api/fetch/settings',{whatsapp:'9831190819\n12',emails:'Firm@Example.com, bad'});ok(r.s===200&&r.j.whatsapp.length===1&&r.j.emails[0]==='firm@example.com','settings saved and cleaned '+JSON.stringify(r.j));
{const FD=()=>{const f=new FormData();f.append('client_id',c1);f.append('file',new Blob(['hello pdf'],{type:'application/pdf'}),'Notice 1.pdf');f.append('file',new Blob(['x'],{type:'text/plain'}),'run.exe');return f};
 const up=async()=>{const rr=await fetch(base+'/api/fetch/upload',{method:'POST',headers:{'X-Requested-With':'kcportal',cookie:A.cookie?A.cookie():''},body:FD()});return {s:rr.status,j:await rr.json().catch(()=>({}))}};
 if(A.cookie){let u=await up();ok(u.s===200&&u.j.added.length===1&&u.j.not_allowed.length===1,'upload one allowed, one refused '+JSON.stringify(u.j));u=await up();ok(u.j.duplicates===1&&u.j.added.length===0,'same file not kept twice');
  r=await A('GET','/api/fetch/client/'+c1+'/log');ok(r.j.items.length===1&&r.j.items[0].source==='upload'&&r.j.items[0].to_name===1&&r.j.items[0].original_name==='Notice 1.pdf','intake row has source, name, to-be-named');
  r=await A('GET','/api/fetch/to-name');ok(r.j.items.length===1,'to-name list');}}
console.log(pass+' passed, '+fail+' failed');srv.close();process.exit(fail?1:0)})().catch(e=>{console.error(e);process.exit(1)});
