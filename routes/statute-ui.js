(function(){
var H={'X-Requested-With':'kcportal','Content-Type':'application/json'};
function q(i){return document.getElementById(i);}
function when(x){return x?new Date(x).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})+' IST':'never';}
function render(s){
  q('en').checked=!!s.enabled;
  var sel=q('iv');var has=false;for(var i=0;i<sel.options.length;i++){if(+sel.options[i].value===s.interval_days)has=true;}
  if(!has){var o=document.createElement('option');o.value=s.interval_days;o.textContent=s.interval_days+' days';sel.appendChild(o);}
  sel.value=String(s.interval_days);
  var st=q('st');st.textContent='';
  var lines=['Last check: '+when(s.last_check)];
  if(s.requested_at)lines.push('Check requested '+when(s.requested_at)+' - waiting for the office computer to pick it up.');
  else if(s.status&&s.status.next_check)lines.push('Next automatic check: '+when(s.status.next_check));
  else if(s.status&&s.status.reason==='off')lines.push('Automatic checks are off.');
  else lines.push('A check is due.');
  if(s.last_result)lines.push('Last result: '+s.last_result.checked+' checked, '+s.last_result.new+' new, '+s.last_result.updated+' updated, '+s.last_result.failed+' failed.');
  lines.forEach(function(t){var p=document.createElement('p');p.textContent=t;st.appendChild(p);});
  var hi=q('hi');hi.textContent='';
  var tb=document.createElement('table');tb.style.width='100%';
  var hd=document.createElement('tr');['When','Type','Checked','New','Updated','Failed','Note'].forEach(function(t){var th=document.createElement('th');th.textContent=t;th.style.textAlign='left';hd.appendChild(th);});tb.appendChild(hd);
  (s.history||[]).forEach(function(r){var tr=document.createElement('tr');[when(r.at),r.by,r.checked,r.new,r.updated,r.failed,r.note].forEach(function(t){var td=document.createElement('td');td.textContent=t;tr.appendChild(td);});tb.appendChild(tr);});
  hi.appendChild(tb);
}
function call(m,u,b){return fetch(u,{method:m,headers:H,credentials:'same-origin',body:b?JSON.stringify(b):undefined}).then(function(r){return r.json().then(function(j){if(!r.ok)throw new Error(j.error||'Failed');return j;});});}
function load(){call('GET','/api/superadmin/statute-updates').then(render).catch(function(e){q('msg').textContent=e.message;});}
q('sv').onclick=function(){call('POST','/api/superadmin/statute-updates/settings',{enabled:q('en').checked,interval_days:+q('iv').value}).then(function(s){render(s);q('msg').textContent=' Saved.';}).catch(function(e){q('msg').textContent=' '+e.message;});};
q('ck').onclick=function(){call('POST','/api/superadmin/statute-updates/check',{}).then(function(s){render(s);q('msg').textContent=' Check requested.';}).catch(function(e){q('msg').textContent=' '+e.message;});};
load();setInterval(load,60000);
})();
