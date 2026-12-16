#!/usr/bin/env python3
"""Builds lib/barecentral/* (Central Acts index, relations, instruments) from the Act master (central_tree.json, kept in Drive, not in the repo).
Usage: python3 tools/build-barecentral.py <central_tree.json>   (run from the repo root)
Only whitelisted fields are written: no ministry, no source ids, no notes."""
import json, re, sys, hashlib, collections, os
src = sys.argv[1]
C = json.load(open(src)); T = json.load(open('lib/baretree.json'))
OV = json.load(open('tools/barecentral-overrides.json')) if os.path.exists('tools/barecentral-overrides.json') else {}
def norm(s):
    s = s.lower().replace('&apos;', "'").replace('’', "'"); s = re.sub(r'\b(the|act|acts|code)\b', ' ', s); s = re.sub(r'\(.*?\)', ' ', s); s = re.sub(r',?\s*\d{4}\s*$', '', s.strip())
    return re.sub(r'[^a-z0-9]+', '', s)
def clean(n):
    n = n.replace('&apos;', "'").replace('’', "'"); n = re.sub(r'\s+', ' ', n).strip(' .,'); n = re.sub(r'^the\s+', '', n, flags=re.I)
    return n[0].upper() + n[1:] if n else n
rows = []; review = collections.defaultdict(list); byk = {}; late = []
for d in C:
    k = d['key']; o = OV.get(k, {})
    if k.endswith('~a'): late.append(d); continue   # an Act whose own number is still held by a mis-filed record: added after the fixes step
    if o.get('drop'): review['dropped_override'].append(k); continue
    if '~r' in k and (d['name'].count('(') != d['name'].count(')') or 'Rep' in d['name'][-12:]): review['quarantined_collision'].append([k, d['name']]); continue
    if d.get('conflict'): st = 'U'
    else: st = {'in_force': 'L', 'repealed': 'R', 'spent': 'S', 'not_enforced': 'N', 'listed_only': 'U'}.get(d['status'], 'U')
    st = o.get('st', st)
    y, n = d['year'], d['no']
    if ':' in k or not n: cid = 'c%s-x%s' % (y or 0, norm(d['name'])[:20] or 'act')
    else: cid = 'c%s-%s%s' % (y, n, 'r' if k.endswith('~r') else '')
    name = o.get('name') or clean(d['name'])
    r = dict(cid=cid, key=k, name=name, year=y, no=n, st=st, wef=d.get('wef') or None, sub=d['sub'], d=d)
    rows.append(r); byk[k] = r
# unique ids
seen = set()
for r in rows:
    while r['cid'] in seen: r['cid'] += 'z'
    seen.add(r['cid'])
# reviewed duplicate/mislabel fixes (tools/barecentral-fixes.json)
FX = json.load(open('tools/barecentral-fixes.json')) if os.path.exists('tools/barecentral-fixes.json') else []
bycid = {r['cid']: r for r in rows}
def _rb(r, lst):
    if lst: r['d']['repealed_by'] = '; '.join('Act %d of %s' % (int(x.split('/')[1]), x.split('/')[0]) for x in lst)
for f in FX:
    r = bycid.get(f['drop_id'])
    if not r: review['fix_missing'].append(f['drop_id']); continue
    if f['action'] == 'merge':
        t = bycid.get(f['keep_id'])
        if not t or t is r: review['fix_missing'].append(f['drop_id']); continue
        c = f.get('carry') or {}
        if c.get('st'): t['st'] = c['st']
        if f.get('new_name'): t['name'] = clean(f['new_name'])
        _rb(t, c.get('repealed_by')) if c.get('repealed_by') else None
        for kd, its in r['d']['kids'].items(): t['d']['kids'].setdefault(kd, []).extend(its)
        byk[r['key']] = t; rows.remove(r); del bycid[r['cid']]
    else:
        s = f.get('set') or {}
        if f.get('new_name'): r['name'] = clean(f['new_name'])
        if s.get('st'): r['st'] = s['st']
        _rb(r, s.get('repealed_by'))
        if 'wef' in s: r['wef'] = s['wef']; r['d']['wef'] = s['wef']
        if 'sub' in s: r['sub'] = bool(s['sub'])
        if s.get('kind') == 'replaced': r['d']['replaced_by'] = [{'key': x} for x in (s.get('repealed_by') or [])]
        if f.get('new_year'): r['year'] = f['new_year']
        if f.get('new_no') and f.get('new_year'):
            nc = 'c%s-%s' % (f['new_year'], f['new_no'])
            if nc not in bycid or nc == r['cid']:
                del bycid[r['cid']]; r['cid'] = nc; r['no'] = f['new_no']; bycid[nc] = r
                byk['%s/%s' % (f['new_year'], f['new_no'])] = r
# late adds (master keys ending ~a): the fixes step has now moved the mis-filed record off this number
for d in late:
    k = d['key'][:-2]; cid = 'c%s-%s' % (d['year'], d['no'])
    if cid in bycid: review['late_add_collision'].append(k); continue
    r = dict(cid=cid, key=k, name=clean(d['name']), year=d['year'], no=d['no'], st={'in_force': 'L', 'repealed': 'R', 'spent': 'S', 'not_enforced': 'N'}.get(d['status'], 'U'), wef=d.get('wef') or None, sub=d['sub'], d=d)
    rows.append(r); bycid[cid] = r; byk[k] = r
# match to baretree (jur C)
alias = {}; tree_used = set()
manual = {'sarfaesi-2002': '2002/54', 'stamp-1899': '1899/2'}
cand = collections.defaultdict(list)
for r in rows:
    cand[(norm(r['name']), r['year'])].append(r)
    m = re.search(r'(\d{4})\s*$', r['d']['name'].strip(' .'))
    if m: cand[(norm(r['name']), int(m.group(1)))].append(r)
for a in T['acts']:
    if a['jur'] != 'C': continue
    hit = None
    if a['id'] in manual: hit = byk.get(manual[a['id']])
    else:
        c = {id(x): x for x in cand.get((norm(a['name']), a.get('year')), [])}
        live = [x for x in c.values()]
        if len(live) == 1: hit = live[0]
        elif len(live) > 1:
            lv = [x for x in live if '~r' not in x['key']]
            if len(lv) == 1: hit = lv[0]
            elif lv:
                lv.sort(key=lambda x: len(x['name']))
                if len(lv[0]['name']) < len(lv[1]['name']): hit = lv[0]
    if hit: alias[hit['cid']] = a['id']; hit['tree'] = a['id']; tree_used.add(a['id'])
    else: review['tree_unmatched'].append(a['id'])
for r in rows: r['id'] = r.get('tree') or r['cid']
ids = {r['id'] for r in rows}; assert len(ids) == len(rows)
# relations
def later(a, b): return (a['year'] or 0, a['no'] or 0) > (b['year'] or 0, b['no'] or 0)
rel = {}   # id -> [[byId, kind, wef]]
for r in rows:
    d = r['d']; rb = d.get('repealed_by_key') if False else None
    # repealed_by text "Act N of Y"
    rbtxt = d.get('repealed_by') or ''
    m = [] if '(see note)' in rbtxt else re.findall(r'Act\s+(\d+)\s+of\s+(\d{4})', rbtxt)
    if '(see note)' in rbtxt: review['provincial_repealer'].append(r['key'])
    tgts = []
    for no, yr in m:
        t = byk.get('%s/%d' % (yr, int(no)))
        if t and t is not r and later(t, r): tgts.append(t)
        elif t: review['backwards_or_self'].append([r['key'], t['key']])
    sub_rb = [byk.get(x['key']) for x in d.get('replaced_by', [])]
    out = []
    for t in tgts:
        kind = 'replaced' if (any(s is t for s in sub_rb) and not re.search(r'repeal', t['name'], re.I)) else 'repealed'
        out.append([t['id'], kind, d.get('wef') or None])
    for s in sub_rb:
        if s and not any(s['id'] == x[0] for x in out) and later(s, r): out.append([s['id'], 'replaced', d.get('wef') or None])
    for rk, kind in OV.get(r['key'], {}).get('rel', []):
        t = byk.get(rk)
        if t and t is not r and not any(t['id'] == x[0] for x in out): out.append([t['id'], kind, None])
    if out: rel[r['id']] = out
# index positions: rb = first 'replaced' target
order = sorted(rows, key=lambda r: re.sub(r'^the\s+', '', r['name'], flags=re.I).lower())
pos = {r['id']: i for i, r in enumerate(order)}
INV = collections.defaultdict(int)
for x, outs in rel.items():
    for o in outs: INV[o[0]] += 1
idx = []
for r in order:
    rbp = None; w = None
    for o in rel.get(r['id'], []):
        if o[1] == 'replaced': rbp = pos[o[0]]; w = o[2]; break
    nk = sum(len(v) for v in r['d']['kids'].values())
    fl = (1 if r['sub'] else 0) | (2 if r.get('tree') else 0) | (4 if INV.get(r['id']) else 0)
    idx.append([r['id'], r['name'], r['year'], r['no'], r['st'], rbp, w or r['wef'], nk, fl])
# instruments
KM = {'Rules': 'rules', 'Regulations': 'regs', 'Notifications': 'notif', 'Circulars': 'circ', 'Orders': 'order', 'Ordinances': 'ord', 'Amendments': 'amend'}
def dnorm(s):
    s = (s or '').strip()
    m = re.match(r'^(\d{2})-(\d{2})-(\d{4})$', s)
    if m: s = '%s-%s-%s' % (m.group(3), m.group(2), m.group(1))
    return s
kids = {}
for r in rows:
    g = {}
    for kind, items in r['d']['kids'].items():
        k = KM[kind]; seen = set(); L = []
        for it in items:
            title = re.sub(r'\s+', ' ', (it.get('t') or '').replace('&apos;', "'")).strip() or ''
            dt = dnorm(it.get('d')); dp = 'd' if re.match(r'^\d{4}-\d{2}-\d{2}$', dt) else ('y' if re.match(r'^\d{4}$', dt) else 'n')
            if not title: title = 'Untitled'
            sig = (title, dt)
            if sig in seen: continue
            seen.add(sig)
            h = hashlib.sha1((k + '|' + it.get('id', '') + '|' + title + '|' + dt).encode()).hexdigest()
            L.append([h, title, dt, dp])
        for n in (7, 9, 12, 16):
            hs = [x[0][:n] for x in L]
            if len(set(hs)) == len(hs): break
        for x, h in zip(L, hs): x[0] = k + '-' + h
        L.sort(key=lambda x: (x[2] or ''), reverse=True)
        if L: g[k] = L
    if g: kids[r['id']] = g
import datetime
meta = dict(v=datetime.datetime.now().strftime('%Y-%m-%dT%H:%M'), counts=dict(all=len(idx), live=sum(1 for x in idx if x[4] in 'LP'), repealed=sum(1 for x in idx if x[4] == 'R')))
os.makedirs('lib/barecentral', exist_ok=True)
J = lambda o: json.dumps(o, ensure_ascii=False, separators=(',', ':'))
open('lib/barecentral/index.json', 'w').write(J(dict(v=meta['v'], cols=['id', 'name', 'year', 'no', 'st', 'rb', 'wef', 'nk', 'fl'], rows=idx, alias=alias)))
open('lib/barecentral/rel.json', 'w').write(J(rel))
open('lib/barecentral/kids.json', 'w').write(J(kids))
open('lib/barecentral/meta.json', 'w').write(J(meta))
json.dump(review, open('lib/barecentral/review.json', 'w'), ensure_ascii=False, indent=0)
print(meta, 'rel', len(rel), 'kids acts', len(kids), 'alias', len(alias), {k: len(v) for k, v in review.items()})
