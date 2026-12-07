const L=require('../lib');
const fs=require('fs'),path=require('path');
const JF='/data/sarthac-jobs.json',SF='/data/sarthac-status.json',HB='/data/sarthac-relay.json';
const rj=(f,d)=>{try{return JSON.parse(fs.readFileSync(f,'utf8'))}catch(e){return d}};
const wj=(f,o)=>{const t=f+'.tmp';fs.writeFileSync(t,JSON.stringify(o));fs.renameSync(t,f)};
module.exports=function(app){
  const SA=L.need('superadmin');
  const KF='/data/relay.key';let RKEY='';try{RKEY=fs.readFileSync(KF,'utf8').trim()}catch(e){}
  if(RKEY.length<20){RKEY=require('crypto').randomBytes(24).toString('hex');fs.writeFileSync(KF,RKEY,{mode:0o600})}
  const RK=(req,res,next)=>String(req.headers['x-relay-key']||'')===RKEY?next():SA(req,res,next);
  app.get('/api/superadmin/sarthac/relay/key',SA,(req,res)=>res.json({k:RKEY}));
  const rd=(f)=>fs.readFileSync(path.join(__dirname,f),'utf8');
  app.get('/sarthac-admin',SA,(req,res)=>res.type('html').send(rd('sarthac-ui.html')));
  app.get('/sarthac-admin.js',SA,(req,res)=>res.type('js').send(rd('sarthac-ui.js')));
  app.get('/api/superadmin/sarthac',SA,(req,res)=>{
    const jobs=rj(JF,[]).slice(-40).reverse();
    res.json({jobs:jobs,status:rj(SF,{}),relay:rj(HB,{}),now:Date.now()});
  });
  app.post('/api/superadmin/sarthac/job',SA,(req,res)=>{
    const b=req.body||{};const k=String(b.kind||'');
    if(['fetch','ocr','train'].indexOf(k)<0)return res.status(400).json({error:'Unknown job type.'});
    const dre=/^\d{4}-\d{2}-\d{2}$/;
    const j={id:'j'+Date.now().toString(36),kind:k,status:'queued',created:new Date().toISOString(),done:0,total:0,note:''};
    if(k!=='train'){
      const c=String(b.case||'').trim().slice(0,60);
      if(c)j.case=c;
      else{
        if(!dre.test(b.from||'')||!dre.test(b.to||''))return res.status(400).json({error:'Give a from-date and a to-date, or a case number.'});
        if(b.from>b.to)return res.status(400).json({error:'From-date is after to-date.'});
        j.from=b.from;j.to=b.to;
      }
      j.max=Math.max(1,Math.min(2000,parseInt(b.max,10)||300));
    }else{j.per_type=Math.max(1,Math.min(50,parseInt(b.per_type,10)||10));}
    const a=rj(JF,[]);a.push(j);wj(JF,a);res.json({ok:true,job:j});
  });
  app.post('/api/superadmin/sarthac/cancel',SA,(req,res)=>{
    const a=rj(JF,[]);const id=String((req.body||{}).id||'');
    a.forEach(j=>{if(j.id===id&&(j.status==='queued'||j.status==='running')){j.status='cancelled';j.note='Cancelled by Super Admin'}});
    wj(JF,a);res.json({ok:true});
  });
  const express=require('express');const DIR='/data/sarthac-inbox';
  app.get('/sarthac-relay',(req,res)=>{res.setHeader('Cross-Origin-Opener-Policy','unsafe-none');res.type('html').send('<!doctype html><title>relay</title><body style="font:14px sans-serif;padding:1rem">SARTHAC relay is running. Keep this window open.<p id="s"></p><script src="/sarthac-relay.js"></script>');});
  app.get('/sarthac-relay.js',(req,res)=>res.type('js').send(rd('sarthac-relay.js')));
  app.get('/api/superadmin/sarthac/relay/job',RK,(req,res)=>{
    wj(HB,{seen:Date.now()});
    const j=rj(JF,[]).find(x=>x.kind==='fetch'&&x.status==='running'&&x.cases&&x.cases.length>(x.fetched||[]).length+(x.failed||[]).length);
    if(!j)return res.json({job:null});
    const dn=(j.fetched||[]).concat(j.failed||[]);
    res.json({job:{id:j.id,cases:j.cases.filter(c=>dn.indexOf(c)<0).slice(0,20)}});
  });
  app.post('/api/superadmin/sarthac/relay/progress',RK,(req,res)=>{
    const b=req.body||{};const a=rj(JF,[]);const j=a.find(x=>x.id===b.id);
    if(j){j.fetched=j.fetched||[];j.failed=j.failed||[];
      if(b.ok){if(j.fetched.indexOf(b.case)<0)j.fetched.push(b.case)}else{if(j.failed.indexOf(b.case)<0)j.failed.push(b.case);j.note='last problem: '+String(b.note||'').slice(0,80)}
      j.done=j.fetched.length+j.failed.length;wj(JF,a);}
    res.json({ok:1});
  });
  app.post('/api/superadmin/sarthac/relay/upload',RK,express.raw({type:()=>true,limit:'60mb'}),(req,res)=>{
    const name=String(req.headers['x-name']||'').replace(/[^A-Za-z0-9 ._()\-]/g,'_').replace(/\.pdf$/i,'').slice(0,120);
    const b=req.body;
    if(!name||!Buffer.isBuffer(b)||b.length<100||b.slice(0,5).toString()!=='%PDF-')return res.status(400).json({error:'not a pdf'});
    if(/^ODM_/.test(name)&&app.locals.sarthacDeliver)return app.locals.sarthacDeliver(name,b).then(r=>res.json({ok:1,bytes:b.length,delivered:r}),e=>res.status(500).json({error:String(e.message||e).slice(0,100)}));
    try{fs.mkdirSync(DIR,{recursive:true})}catch(e){}
    fs.writeFileSync(path.join(DIR,name+'.pdf'),b);res.json({ok:1,bytes:b.length});
  });
};
