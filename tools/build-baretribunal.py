#!/usr/bin/env python3
# Builds lib/baretribunal/index.json (Courts and Tribunals register) from tools/baretribunal-master.json.
# Run from the repo root: python3 tools/build-baretribunal.py
import json, re, hashlib, sys
M = json.load(open('tools/baretribunal-master.json'))
cen = json.load(open('lib/barecentral/index.json'))
CID = {r[0] for r in cen['rows']}
kids = json.load(open('lib/barecentral/kids.json'))
KID = {x[0] for g in kids.values() for lst in g.values() for x in lst}
tree = {a['id'] for a in json.load(open('lib/baretree.json'))['acts']}
ST = {'in_force': 'L', 'repealed': 'R', 'superseded': 'D', 'struck_down': 'K', 'partly': 'P'}
KIND = {'act': 'act', 'rules': 'rules', 'regulations': 'regs', 'notification': 'notif', 'practice_direction': 'pd', 'letters_patent': 'lp', 'fee_rules': 'fees'}
def slug(s):
    s = re.sub(r'\(.*?\)', '', s.lower()); s = re.sub(r'[^a-z0-9]+', '-', s).strip('-')
    return s[:36].strip('-') or 'x'
PFX = {'SC': 'sc', 'HC': 'hc', 'SUB': 'dc', 'TRI': 'tr', 'STT': 'st', 'CON': 'cn', 'REG': 'rg', 'ADR': 'ad', 'GEN': 'gn'}
bodies, bid_of, items, bad = {}, {}, [], []
for e in M:
    k = (e['cat'], e['body'])
    if k not in bid_of:
        b = PFX[e['cat']] + '-' + slug(e['body'])
        n = 2; b0 = b
        while b in bodies: b = b0 + str(n); n += 1
        bid_of[k] = b; bodies[b] = [b, e['cat'], e['sub'], e['body'], e.get('state') or '']
    b = bid_of[k]
    ref, rn = e.get('central_id'), e.get('central_kid')
    if ref and ref not in CID: bad.append(('central_id', ref, e['name'])); ref = None
    if rn and rn not in KID: bad.append(('central_kid', rn, e['name'])); rn = None
    if not ref and e.get('tree_id') in tree: ref = e['tree_id']
    kd = KIND.get(e['kind'], 'act')
    h = hashlib.sha1((b + '|' + e['name'] + '|' + str(e.get('year'))).encode()).hexdigest()[:6]
    items.append(['t-%s-%s%s-%s' % (b, kd[0], e.get('year') or '', h), b, kd, e['name'], e.get('year'), ST.get(e.get('status_hint'), 'U'), ref, rn, e.get('state') or '', e.get('priority') or 3, (e.get('note') or '')[:240]])
ids = [i[0] for i in items]
if len(ids) != len(set(ids)): sys.exit('id collision')
if bad: print('unresolved refs dropped:', bad[:5], len(bad))
cnt = {}
for i in items: cnt[i[1]] = cnt.get(i[1], 0) + 1
rows = [bodies[b] + [cnt[b]] for b in bodies]
out = {'cols': {'bodies': 'bid,cat,sub,name,state,n', 'items': 'id,bid,kind,name,year,st,ref,refnode,state,pri,note'}, 'bodies': rows, 'items': items}
json.dump(out, open('lib/baretribunal/index.json', 'w'), separators=(',', ':'), ensure_ascii=False)
print(len(rows), 'bodies', len(items), 'items')
