(function(){
var OR='https://sarthac.gov.in',H={'X-Requested-With':'kcportal'};try{var _k=localStorage.getItem('rk');if(_k)H['X-Relay-Key']=_k}catch(e){}
fetch('/api/superadmin/sarthac/relay/key',{credentials:'same-origin',headers:H}).then(function(x){return x.ok?x.json():null}).then(function(x){if(x&&x.k){try{localStorage.setItem('rk',x.k)}catch(e){}H['X-Relay-Key']=x.k}}).catch(function(){});
function jf(u,o){return fetch(u,Object.assign({credentials:'same-origin'},o||{}))}
function say(t){var e=document.getElementById('s');if(e)e.textContent=t}
function prog(job,c,ok,note){
  jf('/api/superadmin/sarthac/relay/progress',{method:'POST',headers:Object.assign({'Content-Type':'application/json'},H),body:JSON.stringify({id:job,case:c,ok:ok,note:note})}).catch(function(){});
}
window.addEventListener('message',function(e){
  if(e.origin!==OR)return;var d=e.data||{};
  if(d.want){
    jf('/api/superadmin/sarthac/relay/job',{headers:H}).then(function(r){return r.json()}).then(function(x){e.source.postMessage({job:x.job||null},OR);say(x.job?('working on job '+x.job.id):'online, no job waiting')}).catch(function(){say('server not reachable')});
  }else if(d.blob&&d.name){
    jf('/api/superadmin/sarthac/relay/upload',{method:'POST',headers:Object.assign({'x-name':d.name,'Content-Type':'application/pdf'},H),body:d.blob}).then(function(r){return r.json()}).then(function(x){prog(d.job,d.case,!!x.ok,x.error||'')}).catch(function(){prog(d.job,d.case,false,'upload failed')});
  }else if(d.fail){prog(d.fail.job,d.fail.case,false,d.fail.note)}
});
setInterval(function(){jf('/api/superadmin/sarthac/relay/job',{headers:H}).catch(function(){})},25000);
})();
