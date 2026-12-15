# Release 75a: Super Admin compact menu - browser check at 1280x800 and 380x800.
# Six sidebar groups, sub-tab pills, Classic menu link, every old screen still opens, no sideways scroll on a phone.
import subprocess, time, re, os, shutil, json, sys
from playwright.sync_api import sync_playwright
shutil.rmtree('/tmp/kcui75', ignore_errors=True)
if '--nobuild' not in sys.argv: subprocess.run(['node','build.js'], check=True)
env = dict(os.environ, DATA_DIR='/tmp/kcui75', PORT='3175', PUBLIC_URL='http://127.0.0.1:3175')
logf = open('/tmp/kcui75.log','w')
srv = subprocess.Popen(['node','server.js'], env=env, stdout=logf, stderr=subprocess.STDOUT); time.sleep(3)
toks = re.findall(r'/#/invite/(\w+)', open('/tmp/kcui75.log').read())
sa_tok, ad_tok = toks[0], toks[1]
errors = []; base = 'http://127.0.0.1:3175/'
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

    ad = None
    PILLS = {'#/board':2, '#/control':4, '#/firms?tab=firms':4, '#/firms?tab=services':4, '#/enquiries':4, '#/firms?tab=billing':2, '#/firms?tab=usage':2, '#/firms?tab=caselaw':5, '#/engine':5, '#/vk':5, '#/sarthac':5, '#/statutes':5, '#/firms?tab=settings':3, '#/firms?tab=server':3, '#/modules':3, '#/journal':3, '#/activity':3, '#/account':3}
    fails = []
    def chk(c, m):
        if not c: fails.append(m)
    for w, h in ((1280, 800), (380, 800)):
        pg = page(b, w, h); pg.goto(base+'#/login')
        api(pg, 'POST', '/api/login', {'email':'consultbanerjee@gmail.com','password':'StrongPass123','as':'superadmin'})
        pg.goto(base+'#/dashboard'); pg.reload(); pg.wait_for_selector('#view', timeout=8000); time.sleep(1.5)
        side = pg.evaluate("[...document.querySelectorAll('.side > a, .side a.on, .side nav a')].length")
        labels = pg.evaluate("[...document.querySelectorAll('nav.bottom a')].map(a=>a.textContent.trim())")
        chk(labels == ['Home','Firms','Money','Data','Platform','Records'], 'bottom/menu labels %s at %d' % (labels, w))
        for hsh, n in PILLS.items():
            pg.evaluate("h=>{location.hash=h}", hsh); time.sleep(1.6)
            cur = pg.evaluate("location.hash")
            chk(cur.split('?')[0] == hsh.split('?')[0], 'bounced %s -> %s at %d' % (hsh, cur, w))
            pills = pg.evaluate("[...document.querySelectorAll('.sapills a')].map(a=>a.textContent.trim())")
            chk(len(pills) == n, 'pills %s: %s at %d' % (hsh, pills, w))
            on = pg.evaluate("document.querySelectorAll('.sapills a.on').length")
            chk(on == 1, 'active pills %s: %d at %d' % (hsh, on, w))
            txt = pg.evaluate("document.querySelector('#view').innerText.length")
            chk(txt > 40, 'blank screen %s at %d' % (hsh, w))
            if w == 380:
                over = pg.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
                chk(over <= 2, 'sideways scroll %s: %d' % (hsh, over))
        pg.evaluate("location.hash='#/fcfg/1'"); time.sleep(1.5)
        chk(pg.evaluate("document.querySelector('.side a.on, nav.bottom a.on')?.textContent.trim()") == 'Firms', 'fcfg highlights Firms at %d' % w)
        if w == 1280:
            pg.evaluate("location.hash='#/dashboard'"); time.sleep(1)
            pg.click('[data-sa-toggle]'); time.sleep(1.5)
            cl = pg.evaluate("[...document.querySelectorAll('nav.bottom a')].map(a=>a.textContent.trim())")
            chk('Build Journal' in cl and 'Settings' in cl, 'classic menu list: %s' % cl)
            chk(pg.evaluate("document.querySelectorAll('.sapills').length") == 0, 'classic has no pills')
            pg.click('[data-sa-toggle]'); time.sleep(1.5)
            chk(pg.evaluate("[...document.querySelectorAll('nav.bottom a')].length") == 6, 'new menu restored')
    for f in fails: print('FAIL', f)
    errs = [e for e in errors if 'accounts.google.com' not in e]
    for e in errs[:6]: print('ERR', e)
    print('ui75 OK' if not fails and not errs else 'ui75 FAILED %d/%d' % (len(fails), len(errs)))
    b.close()
finally:
    srv.terminate()
