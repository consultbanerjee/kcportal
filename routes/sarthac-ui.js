(function(){
var H={'X-Requested-With':'kcportal','Content-Type':'application/json'};
function $(i){return document.getElementById(i)}
function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
function post(u,b){return fetch(u,{method:'POST',credentials:'same-origin',headers:H,body:JSON.stringify(b)}).then(function(r){return r.json()})}
function say(t){$('msg').textContent=t}
function load(){fetch('/api/superadmin/sarthac',{credentials:'same-origin',headers:H}).then(function(r){return r.json()}).then(function(d){
 var s=d.status||{},r=d.relay||{};var on=r.seen&&(d.now-r.seen)<90000;
 $('st').innerHTML='<b>Relay (Mac mini Chrome):</b> '+(on?'<span style="color:#1a7f37">online</span>':'<span style="color:#b42318">offline</span> - jobs wait until it is switched on')+
 '<br><b>Petitions indexed:</b> '+esc(s.indexed||0)+' &nbsp; <b>Text files:</b> '+esc(s.done||0)+' &nbsp; <b>Waiting for OCR:</b> '+esc(s.pending||0)+' &nbsp; <b>Worker:</b> '+esc(s.phase||'idle');
 var h='<table style="width:100%;border-collapse:collapse"><tr><th align=left>Job</th><th align=left>What</th><th align=left>Status</th><th align=left>Progress</th><th></th></tr>';
 (d.jobs||[]).forEach(function(j){var w=j.kind==='train'?('Training set, '+j.per_type+' per type'):(j.kind==='fetch'?'Fetch ':'OCR ')+(j.case||(j.cases&&j.cases.length?j.cases.join(', '):(j.from!=null&&j.to!=null?j.from+' to '+j.to:'')));
  h+='<tr><td>'+esc(j.id)+'</td><td>'+esc(w)+'</td><td>'+esc(j.status)+'</td><td>'+esc(j.done)+'/'+esc(j.total)+' '+esc(j.note||'')+'</td><td>'+((j.status==='queued'||j.status==='running')?'<a href="#" data-c="'+esc(j.id)+'">cancel</a>':'')+'</td></tr>'});
 $('jb').innerHTML=h+'</table>';
 Array.prototype.forEach.call($('jb').querySelectorAll('a[data-c]'),function(a){a.onclick=function(e){e.preventDefault();post('/api/superadmin/sarthac/cancel',{id:a.getAttribute('data-c')}).then(load)}});
 }).catch(function(){})}
function mk(kind,b){post('/api/superadmin/sarthac/job',Object.assign({kind:kind},b)).then(function(d){say(d.error||'Job queued.');load()})}
$('bf').onclick=function(){mk('fetch',{from:$('f1').value,to:$('f2').value,max:$('fm').value})};
$('bfc').onclick=function(){mk('fetch',{case:$('fc').value})};
$('bo').onclick=function(){mk('ocr',{from:$('o1').value,to:$('o2').value})};
$('boc').onclick=function(){mk('ocr',{case:$('oc').value})};
$('bt').onclick=function(){mk('train',{per_type:$('tp').value})};
load();setInterval(load,15000);
})();
