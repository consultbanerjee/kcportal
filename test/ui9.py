# 7-tab shell and search-first Home (14.12.2026): browser check at 380x800 and 1280x800.
# Default (old sections) must be unchanged; after the Super Admin switch: 7 tabs, Home search, tab first screens without sideways scroll, tap targets.
import subprocess, time, re, os, shutil, json, sys
from playwright.sync_api import sync_playwright
shutil.rmtree('/tmp/kcui9', ignore_errors=True)
if '--nobuild' not in sys.argv: subprocess.run(['node','build.js'], check=True)
env = dict(os.environ, DATA_DIR='/tmp/kcui9', PORT='3119', PUBLIC_URL='http://127.0.0.1:3119')
logf = open('/tmp/kcui9.log','w')
srv = subprocess.Popen(['node','server.js'], env=env, stdout=logf, stderr=subprocess.STDOUT); time.sleep(3)
toks = re.findall(r'/#/invite/(\w+)', open('/tmp/kcui9.log').read())
sa_tok, ad_tok = toks[0], toks[1]
errors = []; base = 'http://127.0.0.1:3119/'
H = "{'Content-Type':'application/json','X-Requested-With':'kcportal'}"
def api(pg, method, url, body=None):
    return pg.evaluate("([m,u,b])=>fetch(u,{method:m,headers:%s,body:b?JSON.stringify(b):undefined}).then(r=>r.json().then(j=>[r.status,j]))" % H, [method, url, body])
def page(b, w, h):
    pg = b.new_page(viewport={'width':w,'height':h}); pg.set_default_timeout(8000)
    pg.on('pageerror', lambda e: errors.append('PAGEERR '+str(e)))
    pg.on('console', lambda m: errors.append('CONSOLE '+pg.url+' '+m.text[:90]) if m.type=='error' and 'Failed to load resource' not in m.text else None)
    return pg
def shell(sa, v):
    s, j = api(sa, 'PUT', '/api/platform/settings', {'ui_shell': v}); assert s == 200, j
try:
  with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox','--headless=new'], timeout=30000)
    sa = page(b, 1280, 800); sa.goto(base+'#/login')
    api(sa, 'POST', '/api/invite/'+sa_tok, {'password':'StrongPass123'}); s, j = api(sa, 'POST', '/api/login', {'email':'consultbanerjee@gmail.com','password':'StrongPass123','as':'superadmin'}); assert s == 200, j
    ad = page(b, 1280, 800); ad.goto(base+'#/invite/'+ad_tok); ad.wait_for_selector('#pf'); ad.fill('[name=p1]','StrongPass123'); ad.fill('[name=p2]','StrongPass123'); ad.click('#pf button')
    ad.wait_for_selector('#lf'); ad.fill('[name=email]','kclegal.in@gmail.com'); ad.fill('[name=password]','StrongPass123'); ad.click('#lf button'); ad.wait_for_selector('.side')
    # default = old sections: nothing changed
    ad.goto(base+'#/'); ad.wait_for_selector('.hero-hi'); assert not ad.query_selector('.shell.t7') and ad.query_selector('#gs'), 'default menu is the old one'
    c = api(ad, 'POST', '/api/clients', {'name':'Ramesh Sharma','phone':'9830012345'})[1]['id']
    m = api(ad, 'POST', '/api/matters', {'client_id':c,'title':'Sharma v. State','case_no':'WPA 1234 of 2025'})[1]['id']
    tmr = ad.evaluate("new Date(Date.now()+19800000+86400000).toISOString().slice(0,10)")
    api(ad, 'POST', '/api/matters/%d/hearings' % m, {'hearing_date':'2026-01-02','next_date':tmr})
    # switch on
    shell(sa, 'tabs7'); ad.goto(base+'#/'); ad.reload(); ad.wait_for_selector('.shell.t7 #hq')
    assert len(ad.query_selector_all('.shell.t7 .side a.t7row')) == 7, '7 tabs in the panel'
    assert ad.is_visible('.shell.t7 .top #qf'), 'desktop top bar with search (S1)'
    for q, want in [('hearings tomorrow', 'Sharma v. State'), ('WPA 1234 of 2025', 'Sharma v. State'), ('next date of Sharma', 'Next date'), ('Ramesh details', 'Ramesh Sharma'), ('9830012345', 'records')]:
        ad.fill('#hq', q); ad.press('#hq', 'Enter'); ad.wait_for_function("(w)=>document.querySelector('#hout') && document.querySelector('#hout').innerText.includes(w)", arg=want, timeout=8000)
    ad.screenshot(path='/tmp/ui9_home.png')
    ad.goto(base+'#/register'); ad.wait_for_timeout(700); assert 'In-Out Register' in ad.inner_text('#view'), 'register opens (B2 / E1.d)'
    ad.goto(base+'#/statutes'); ad.wait_for_timeout(700); assert not ad.query_selector('#view .emb'), 'statutes by subject for a firm user, not the Super Admin page'
    ad.goto(base+'#/?view=classic'); ad.wait_for_selector('.hero-hi')
    tabs = ad.evaluate("window.__TABS7.map(t=>[t.id,t.first,t.subs.map(s=>s.h)])")
    for w in (380, 1280):
        ad.set_viewport_size({'width':w,'height':800})
        for tid, first, subs in tabs:
            for h in [first] + subs:
                ad.goto(base+h); ad.wait_for_timeout(250)
                over = ad.evaluate("document.documentElement.scrollWidth - innerWidth")
                if over > 2: errors.append('sideways scroll %dpx at %d on %s' % (over, w, h))
                if w == 380:
                    small = ad.evaluate("[...document.querySelectorAll('#subnav a, #subnav button, .bottom.t7 a')].filter(e=>e.offsetParent).map(e=>[e.textContent.trim().slice(0,20), Math.round(e.getBoundingClientRect().height)]).filter(x=>x[1]<44)")
                    if small: errors.append('tap targets under 44px on %s: %s' % (h, small))
        ad.screenshot(path='/tmp/ui9_%d.png' % w)
    ad.set_viewport_size({'width':380,'height':800}); ad.goto(base+'#/'); ad.wait_for_selector('#hq')
    ad.goto(base+'#/?q=Sharma'); ad.wait_for_function("()=>document.querySelector('#hout') && document.querySelector('#hout').innerText.length > 10")
    over = ad.evaluate("document.documentElement.scrollWidth - innerWidth"); assert over <= 2, 'Home sideways scroll at 380px'
    small = ad.evaluate("[...document.querySelectorAll('.hs button, .hs .btn, .hs-chip, .hs-recfab, .bottom.t7 a')].filter(e=>e.offsetParent || getComputedStyle(e).position==='fixed').map(e=>[e.textContent.trim().slice(0,20), Math.round(e.getBoundingClientRect().height)]).filter(x=>x[1]>0 && x[1]<44)")
    assert not small, ('Home tap targets under 44px', small)
    ad.screenshot(path='/tmp/ui9_home380.png')
    ad.set_viewport_size({'width':360,'height':800}); ad.wait_for_timeout(200); assert ad.is_visible('.bottom.t7.b5') and not ad.is_visible('.bottom.t7.b7'), '5-slot bar below 400px'
    ad.set_viewport_size({'width':420,'height':800}); ad.wait_for_timeout(200); assert ad.is_visible('.bottom.t7.b7'), '7-slot bar at 400px and above'
    # roll back
    shell(sa, 'sections'); ad.set_viewport_size({'width':1280,'height':800}); ad.goto(base+'#/'); ad.reload(); ad.wait_for_selector('.hero-hi'); assert not ad.query_selector('.shell.t7'), 'switch back = old menu'
    errors = [e for e in errors if not ('#/workspace' in e and 'inline event handler' in e)]   # pre-existing: views-workspace.js print button uses onclick=
    assert not errors, errors
    print('ui9 OK')
finally:
    srv.kill()
