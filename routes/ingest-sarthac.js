const express=require('express');const fs=require('fs');const path=require('path');const crypto=require('crypto');
const DD=process.env.DATA_DIR||'/data'; // 23.12.2026: follows DATA_DIR (production sets /data, so nothing changes there)
const DIR=DD+'/sarthac-inbox';
const ORIGINS=['https://sarthac.gov.in','https://www.sarthac.gov.in'];
// 23.12.2026: an empty or short token file used to let any empty header in; now at least 16 characters are required, like routes/ingest.js
function tokOk(req){try{const t=fs.readFileSync(process.env.INGEST_TOKEN_FILE||DD+'/ingest.token','utf8').trim();if(t.length<16)return false;const h=String(req.headers['x-ingest-token']||'');const a=Buffer.from(t),b=Buffer.from(h);return a.length===b.length&&crypto.timingSafeEqual(a,b);}catch(e){return false;}}
module.exports=function(app){
  try{fs.mkdirSync(DIR,{recursive:true});}catch(e){}
  app.use('/ingest-sarthac',(req,res,next)=>{
    const o=req.headers.origin;
    if(o&&ORIGINS.includes(o)){res.setHeader('Access-Control-Allow-Origin',o);res.setHeader('Vary','Origin');res.setHeader('Access-Control-Allow-Headers','x-ingest-token,x-name,content-type');res.setHeader('Access-Control-Allow-Methods','GET,POST,OPTIONS');res.setHeader('Access-Control-Allow-Private-Network','true');}
    if(req.method==='OPTIONS')return res.sendStatus(204);
    next();
  });
  app.get('/ingest-sarthac/have',(req,res)=>{
    if(!tokOk(req))return res.status(403).json({error:'no'});
    res.json({inbox:fs.readdirSync(DIR).length});
  });
  app.post('/ingest-sarthac',express.raw({type:()=>true,limit:'60mb'}),(req,res)=>{
    if(!tokOk(req))return res.status(403).json({error:'no'});
    const name=String(req.headers['x-name']||'').replace(/[^A-Za-z0-9 ._()\-]/g,'_').replace(/\.pdf$/i,'').slice(0,120);
    const b=req.body;
    if(!name||!Buffer.isBuffer(b)||b.length<100||b.slice(0,5).toString()!=='%PDF-')return res.status(400).json({error:'bad'});
    fs.writeFileSync(path.join(DIR,name+'.pdf'),b);
    res.json({ok:1,bytes:b.length});
  });
  const JF=DD+'/sarthac-jobs.json',HB=DD+'/sarthac-relay.json';
  const rj=(f,d)=>{try{return JSON.parse(fs.readFileSync(f,'utf8'))}catch(e){return d}};
  const wj=(f,o)=>{const t=f+'.tmp';fs.writeFileSync(t,JSON.stringify(o));fs.renameSync(t,f)};
  app.get('/ingest-sarthac/job',(req,res)=>{
    if(!tokOk(req))return res.status(403).json({error:'no'});
    wj(HB,{seen:Date.now()});
    const j=rj(JF,[]).find(x=>x.kind==='fetch'&&x.status==='running'&&x.cases&&x.cases.length>(x.fetched||[]).length+(x.failed||[]).length);
    if(!j)return res.json({job:null});
    const dn=(j.fetched||[]).concat(j.failed||[]);
    res.json({job:{id:j.id,cases:j.cases.filter(c=>dn.indexOf(c)<0).slice(0,20),maxmb:7}});
  });
  app.post('/ingest-sarthac/progress',express.json({limit:'100kb'}),(req,res)=>{
    if(!tokOk(req))return res.status(403).json({error:'no'});
    const b=req.body||{};const a=rj(JF,[]);const j=a.find(x=>x.id===b.id);
    if(j){j.fetched=j.fetched||[];j.failed=j.failed||[];
      if(b.ok){if(j.fetched.indexOf(b.case)<0)j.fetched.push(b.case)}else{if(j.failed.indexOf(b.case)<0)j.failed.push(b.case);j.note='last problem: '+String(b.note||'').slice(0,80)}
      j.done=j.fetched.length+j.failed.length;wj(JF,a);}
    res.json({ok:1});
  });
};
