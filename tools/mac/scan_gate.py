#!/usr/bin/env python3
"""Scan lane gate (design 23.12.2026). Tesseract on every page; gemma4:e4b only on lines with a word under CONF; no model decides a word."""
import argparse, csv, io, json, os, re, subprocess, sys, tempfile, time, base64, urllib.request

CONF = 95            # a word under this confidence flags its whole line
OLLAMA = 'http://127.0.0.1:11434/api/chat'
PROMPT = 'Transcribe the text in this image exactly, word for word, preserving punctuation and numbers as printed. Do not correct or add anything. Output only the transcription.'

def run(cmd, **kw):
    return subprocess.run(cmd, capture_output=True, **kw)

def pages(pdf, tmp, dpi):
    run(['pdftoppm', '-r', str(dpi), '-gray', '-png', pdf, os.path.join(tmp, 'p')], check=True)
    return sorted(f for f in os.listdir(tmp) if f.startswith('p') and f.endswith('.png'))

def tess_lines(img):
    pr = run(['tesseract', img, '-', '-l', 'eng', '--psm', '3', 'tsv'], text=True)
    if pr.returncode != 0: raise RuntimeError('tesseract failed on ' + os.path.basename(img))
    out = pr.stdout
    rows = [r for r in csv.DictReader(io.StringIO(out), delimiter='\t', quoting=csv.QUOTE_NONE) if r.get('level') == '5' and (r.get('text') or '').strip()]
    lines = {}
    for r in rows:
        k = (r['block_num'], r['par_num'], r['line_num'])
        L = lines.setdefault(k, {'words': [], 'conf': [], 'x0': 10**9, 'y0': 10**9, 'x1': 0, 'y1': 0})
        L['words'].append(r['text'].strip()); L['conf'].append(float(r['conf']))
        x, y, w, h = int(r['left']), int(r['top']), int(r['width']), int(r['height'])
        L['x0'] = min(L['x0'], x); L['y0'] = min(L['y0'], y); L['x1'] = max(L['x1'], x + w); L['y1'] = max(L['y1'], y + h)
    return list(lines.values())

def ask_e4b(png_bytes, model):
    body = json.dumps({'model': model, 'stream': False, 'think': False, 'keep_alive': '10m',
                       'messages': [{'role': 'user', 'content': PROMPT, 'images': [base64.b64encode(png_bytes).decode()]}],
                       'options': {'num_ctx': 4096, 'num_predict': 300, 'temperature': 0}}).encode()
    req = urllib.request.Request(OLLAMA, body, {'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=180) as r:
        return json.load(r)['message']['content'].strip()

def norm(s):
    return re.sub(r'\s+', ' ', s).strip()

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('pdf'); ap.add_argument('--out', required=True); ap.add_argument('--dpi', type=int, default=200)
    ap.add_argument('--model', default='gemma4:e4b'); ap.add_argument('--no-llm', action='store_true')
    a = ap.parse_args()
    from PIL import Image
    res = {'conf_gate': CONF, 'model': None if a.no_llm else a.model, 'pages': [], 'seconds': 0}
    t0 = time.time()
    with tempfile.TemporaryDirectory() as tmp:
        for name in pages(a.pdf, tmp, a.dpi):
            path = os.path.join(tmp, name); im = Image.open(path)
            page = {'page': int(re.sub(r'\D', '', name) or 0), 'lines': [], 'flagged': 0, 'needs_review': 0}
            for L in tess_lines(path):
                text = ' '.join(L['words']); low = [w for w, c in zip(L['words'], L['conf']) if c < CONF]
                item = {'tesseract': text, 'min_conf': round(min(L['conf']), 1), 'status': 'CLEAR'}
                if low:
                    page['flagged'] += 1; item['low_words'] = low
                    if a.no_llm:
                        item['status'] = 'FLAGGED'
                    else:
                        pad = 6; crop = im.crop((max(0, L['x0'] - pad), max(0, L['y0'] - pad), min(im.width, L['x1'] + pad), min(im.height, L['y1'] + pad)))
                        buf = io.BytesIO(); crop.convert('L').save(buf, 'PNG')
                        try: reading = ask_e4b(buf.getvalue(), a.model)
                        except Exception as e: reading = None; item['error'] = str(e)[:80]
                        item['e4b'] = reading
                        item['status'] = 'AGREE' if reading and norm(reading) == norm(text) else 'NEEDS_REVIEW'
                    if item['status'] in ('NEEDS_REVIEW', 'FLAGGED'): page['needs_review'] += 1
                page['lines'].append(item)
            if not page['lines']: page['needs_review'] = 1; page['note'] = 'no text found on this page'   # a blank or failed page is never counted as clean
            res['pages'].append(page)
    res['seconds'] = round(time.time() - t0, 1)
    res['totals'] = {'pages': len(res['pages']), 'lines': sum(len(p['lines']) for p in res['pages']), 'flagged': sum(p['flagged'] for p in res['pages']), 'needs_review': sum(p['needs_review'] for p in res['pages'])}
    json.dump(res, open(a.out, 'x'), ensure_ascii=False, indent=1)   # 'x': never overwrite an existing file
    print(json.dumps(res['totals']), 'seconds', res['seconds'])

if __name__ == '__main__':
    main()
