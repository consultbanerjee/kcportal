#!/usr/bin/env python3
"""Phase 0 measured test: Tesseract vs Apple Vision on the gold set (design 23.12.2026).
Gold folder: NAME.png (page image) + NAME.txt (hand-verified text). Output: CSV per page and a summary.
Usage: python3 gold_compare.py GOLD_DIR --csv result.csv [--engines tesseract,vision]"""
import argparse, csv, difflib, json, os, re, subprocess, sys, time

def toks(s):
    s = re.sub(r'(\w)-\s*\n\s*(\w)', r'\1\2', s)
    return [w for w in s.split() if not re.fullmatch(r'[A-H]', w)]

def tess(img):
    return subprocess.run(['tesseract', img, '-', '-l', 'eng', '--psm', '3'], capture_output=True, text=True).stdout

VBIN = None
def vision(img):
    global VBIN
    here = os.path.dirname(os.path.abspath(__file__))
    if VBIN is None:   # compile once so the seconds per page measure the OCR, not the compiler
        import tempfile; VBIN = os.path.join(tempfile.mkdtemp(), 'vision_ocr')
        subprocess.run(['swiftc', '-O', os.path.join(here, 'vision_ocr.swift'), '-o', VBIN], check=True)
    out = subprocess.run([VBIN, img], capture_output=True, text=True).stdout
    return '\n'.join(x['text'] for x in json.loads(out))

def per_ref(ref, hyp):
    sm = difflib.SequenceMatcher(None, ref, hyp, autojunk=False); out = [None] * len(ref)
    extra = 0
    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        for k in range(i1, i2): out[k] = hyp[j1 + (k - i1)] if tag == 'equal' else '\u00a7' + ' '.join(hyp[j1:j2])
        if tag == 'insert': extra += j2 - j1          # words an engine invents between reference words count as errors too
        elif tag == 'replace': extra += max(0, (j2 - j1) - (i2 - i1))
    return out, extra

ap = argparse.ArgumentParser(); ap.add_argument('gold'); ap.add_argument('--csv', required=True); ap.add_argument('--engines', default='tesseract,vision')
a = ap.parse_args(); engines = a.engines.split(',')
rows = []; tot = {'words': 0, 't_err': 0, 'v_err': 0, 'both_same_wrong': 0, 't_err_caught_by_v': 0, 't_sec': 0.0, 'v_sec': 0.0, 'pages': 0}
for f in sorted(os.listdir(a.gold)):
    if not f.endswith('.png'): continue
    base = os.path.join(a.gold, f[:-4]); ref = toks(open(base + '.txt').read())
    r = {'page': f[:-4], 'words': len(ref)}; outs = {}
    for e in engines:
        t = time.time(); txt = tess(base + '.png') if e == 'tesseract' else vision(base + '.png'); r[e + '_sec'] = round(time.time() - t, 2)
        outs[e], ins = per_ref(ref, toks(txt)); r[e + '_errors'] = sum(1 for x, y in zip(ref, outs[e]) if x != y) + ins
    if 'tesseract' in outs and 'vision' in outs:
        T, V = outs['tesseract'], outs['vision']; wrongT = [i for i in range(len(ref)) if T[i] != ref[i]]
        r['both_same_wrong'] = sum(1 for i in wrongT if T[i] == V[i]); r['t_err_caught_by_v'] = sum(1 for i in wrongT if T[i] != V[i])
        tot['both_same_wrong'] += r['both_same_wrong']; tot['t_err_caught_by_v'] += r['t_err_caught_by_v']
    tot['words'] += len(ref); tot['pages'] += 1; tot['t_err'] += r.get('tesseract_errors', 0); tot['v_err'] += r.get('vision_errors', 0)
    tot['t_sec'] += r.get('tesseract_sec', 0); tot['v_sec'] += r.get('vision_sec', 0); rows.append(r)
keys = sorted({k for r in rows for k in r}, key=lambda k: (k != 'page', k))
with open(a.csv, 'w', newline='') as fh:
    w = csv.DictWriter(fh, keys); w.writeheader(); w.writerows(rows)
n = max(1, tot['words'])
print(json.dumps({'pages': tot['pages'], 'words': tot['words'], 'tesseract_accuracy_pct': round(100 - 100 * tot['t_err'] / n, 2), 'vision_accuracy_pct': round(100 - 100 * tot['v_err'] / n, 2) if 'vision' in engines else None,
                  'tesseract_errors': tot['t_err'], 'caught_by_vision': tot['t_err_caught_by_v'], 'both_same_wrong': tot['both_same_wrong'], 'seconds_per_page_tesseract': round(tot['t_sec'] / max(1, tot['pages']), 2), 'seconds_per_page_vision': round(tot['v_sec'] / max(1, tot['pages']), 2)}, indent=1))
