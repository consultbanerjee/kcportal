const fs=require('fs');
const F='/data/statute-updates.json';
function load(){let s={};try{s=JSON.parse(fs.readFileSync(F,'utf8'));}catch(e){}
  return Object.assign({enabled:true,interval_days:30,last_check:null,requested_at:null,last_result:null,history:[]},s);}
function save(s){fs.writeFileSync(F,JSON.stringify(s,null,1));}
function due(s){
  if(s.requested_at)return {due:true,reason:'manual'};
  const last=s.last_check?Date.parse(s.last_check):0;
  const next=last+s.interval_days*86400000;
  if(!s.enabled)return {due:false,reason:'off'};
  if(Date.now()>=next)return {due:true,reason:'scheduled'};
  return {due:false,reason:'wait',next_check:new Date(next).toISOString()};
}
module.exports={load,save,due};
