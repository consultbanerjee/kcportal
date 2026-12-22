const fs=require('fs'),path=require('path'),crypto=require('crypto');
const S=require('./ssu');
const DD=process.env.DATA_DIR||'/data'; // 23.12.2026: follows DATA_DIR (production sets /data, so nothing changes there)
const DIR=DD+'/statutes/inbox';
const TOKF=process.env.INGEST_TOKEN_FILE||DD+'/ingest.token';
const ORIGINS=['https://www.indiacode.nic.in','https://indiacode.nic.in'];
function tokOk(req){
  let tok='';try{tok=fs.readFileSync(TOKF,'utf8').trim();}catch(e){}
  const given=String(req.headers['x-ingest-token']||'');
  const a=Buffer.from(given),b=Buffer.from(tok);return tok.length>=16&&a.length===b.length&&crypto.timingSafeEqual(a,b);
}
module.exports=function(app){
  app.use('/ingest-statute',(req,res,next)=>{
    const o=req.headers.origin;
    if(ORIGINS.includes(o)){res.set('Access-Control-Allow-Origin',o);res.set('Access-Control-Allow-Headers','x-ingest-token,x-name,content-type');res.set('Access-Control-Allow-Methods','GET,POST,OPTIONS');res.set('Vary','Origin');}
    if(req.method==='OPTIONS')return res.sendStatus(204);
    next();
  });
  app.get('/internal/drive-token',(req,res)=>{
    if(req.headers['x-forwarded-for']||!tokOk(req))return res.status(403).json({error:'no'});
    require('./drive').accessToken(1).then(t=>res.json({token:t})).catch(e=>res.status(500).json({error:String(e.message).slice(0,200)}));
  });
  app.get('/ingest-statute/job',(req,res)=>{
    if(!tokOk(req))return res.status(403).json({error:'no'});
    const s=S.load();
    res.json(Object.assign({interval_days:s.interval_days},S.due(s)));
  });
  app.post('/ingest-statute/report',(req,res)=>{
    if(!tokOk(req))return res.status(403).json({error:'no'});
    let n=0;const ch=[];
    req.on('data',c=>{n+=c.length;if(n<100000)ch.push(c);});
    req.on('end',()=>{
      let r={};try{r=JSON.parse(Buffer.concat(ch).toString('utf8'));}catch(e){}
      const s=S.load();const now=new Date().toISOString();
      const row={at:now,by:s.requested_at?'manual':'scheduled',checked:+r.checked||0,new:+r.new||0,updated:+r.updated||0,failed:+r.failed||0,note:String(r.note||'').slice(0,300)};
      s.last_check=now;s.requested_at=null;s.last_result=row;s.history=[row].concat(s.history||[]).slice(0,40);
      S.save(s);res.json({ok:1});
    });
  });
  app.post('/ingest-statute',(req,res)=>{
    if(!tokOk(req))return res.status(403).json({error:'no'});
    const name=String(req.headers['x-name']||'').replace(/[^A-Za-z0-9._-]/g,'_').slice(0,120)||('f'+Date.now());
    fs.mkdirSync(DIR,{recursive:true});
    const chunks=[];let n=0,dead=false;
    req.on('data',c=>{n+=c.length;if(n>62914560){dead=true;res.status(413).end();req.destroy();return;}chunks.push(c);});
    req.on('end',()=>{if(dead)return;const b=Buffer.concat(chunks);if(b.slice(0,5).toString()!=='%PDF-')return res.status(400).json({error:'notpdf'});fs.writeFileSync(path.join(DIR,name.replace(/\.pdf$/i,'')+'.pdf'),b);res.json({ok:1,bytes:b.length});});
  });
};
