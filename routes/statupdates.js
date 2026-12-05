const L=require('../lib');
const S=require('./ssu');
module.exports=function(app){
  const SA=L.need('superadmin');
  const fs=require('fs'),path=require('path');
  const rd=(f)=>fs.readFileSync(path.join(__dirname,f),'utf8');
  app.get('/statute-updates',SA,(req,res)=>res.type('html').send(rd('statute-ui.html')));
  app.get('/statute-updates.js',(req,res)=>res.type('js').send(rd('statute-ui.js')));
  app.get('/api/superadmin/statute-updates',SA,(req,res)=>{const s=S.load();res.json(Object.assign({},s,{status:S.due(s)}));});
  app.post('/api/superadmin/statute-updates/settings',SA,(req,res)=>{
    const b=req.body||{};const s=S.load();
    const d=Number(b.interval_days);
    if(!Number.isInteger(d)||d<1||d>365)return res.status(400).json({error:'Interval must be 1 to 365 days.'});
    s.enabled=b.enabled===true||b.enabled==='true';s.interval_days=d;S.save(s);
    res.json(Object.assign({},s,{status:S.due(s)}));
  });
  app.post('/api/superadmin/statute-updates/check',SA,(req,res)=>{
    const s=S.load();s.requested_at=new Date().toISOString();S.save(s);
    res.json(Object.assign({},s,{status:S.due(s)}));
  });
};
