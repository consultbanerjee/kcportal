// Mac-side local OCR / paragraph-number worker (owner 16.12.2026). Paste into the console of a Chrome tab opened on http://127.0.0.1:11434/
// (the same tab family as tools/hnlocal-worker.js; it reuses the token that worker saved in this tab's storage, or set window.HN_PAIR first).
// It pulls ONE chunk at a time from /api/textfix/next, asks the local model for small OCR fixes and paragraph starts, posts the answer back.
// The server checks every fix and never lets numbers, dates or names change. Stop: window.TF_STOP = true.  Progress: window.TF_LOG, window.TF_DONE.
(() => {
  try { if (!window.HN_TOKEN && localStorage.getItem('HN_TOKEN')) { window.HN_TOKEN = localStorage.getItem('HN_TOKEN'); window.HN_BASE = window.HN_BASE || localStorage.getItem('HN_BASE'); } } catch (e) { /* storage not available */ }
  if (window.TF_RUNNING) return; window.TF_RUNNING = true; window.TF_STOP = false; window.TF_DONE = 0; window.TF_RUN = 0; try { const dy = new Date(Date.now() + 19800000).toISOString().slice(0, 10); const sv = JSON.parse(localStorage.getItem('TF_CNT') || '{}'); if (sv.d === dy) window.TF_DONE = sv.n || 0; } catch (e) { /* storage not available */ } // TF_DONE = today's total (IST), kept across restarts; TF_RUN = since this start
  const bump = () => { window.TF_DONE++; window.TF_RUN++; try { localStorage.setItem('TF_CNT', JSON.stringify({ d: new Date(Date.now() + 19800000).toISOString().slice(0, 10), n: window.TF_DONE })); } catch (e) { /* storage not available */ } }; window.TF_LOG = [];
  const MODEL = window.HN_MODEL || 'gemma4:e4b'; const log = (m) => { window.TF_BEAT = Date.now(); window.TF_LOG.push(new Date().toISOString().slice(11, 19) + ' ' + m); if (window.TF_LOG.length > 20) window.TF_LOG.shift(); };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // every network call has a time limit (owner order 17.12.2026, stall fix): a hung request is aborted, becomes an error and the loop carries on
  const jf = async (url, opts, ms) => { const ac = new AbortController(); const tm = setTimeout(() => ac.abort(), ms); try { const r = await fetch(url, Object.assign({}, opts, { signal: ac.signal })); let j = {}; try { j = await r.json(); } catch (e) { j = {}; } return { ok: r.ok, status: r.status, j }; } finally { clearTimeout(tm); } };
  (async () => {
    if (!window.HN_TOKEN) { log('no token: run the headnote worker pairing first (window.HN_PAIR)'); window.TF_RUNNING = false; return; }
    const base = window.HN_BASE || 'https://app.vakpatilabs.com'; const H = { 'X-HN-Token': window.HN_TOKEN };
    while (!window.TF_STOP) {
      try {
        window.TF_BEAT = Date.now(); const r = await jf(base + '/api/textfix/next', { headers: H }, 60000); const job = r.j;
        if (!r.ok) { log('next: ' + (job.error || r.status)); await sleep(60000); continue; }
        if (job.empty || !job.court || !job.id) { await sleep(60000); continue; }
        const t0 = Date.now(); let out = null; let tmo = false;
        for (let k = 0; k < 2 && !out; k++) {
          try {
            const gen = (opt) => jf('/api/generate', { method: 'POST', body: JSON.stringify({ model: MODEL, system: job.system, prompt: 'need_num: ' + job.need_num + '\n\nPIECE:\n' + job.text, stream: false, format: 'json', options: opt }) }, 300000);
            let g = await gen({ temperature: 0, num_ctx: 8000, num_predict: 1500 });
            if (g.j.done_reason === 'length') g = await gen({ temperature: 0.3, repeat_penalty: 1.1, num_ctx: 8000, num_predict: 1500 }); // runaway output: one varied retry
            const o = JSON.parse(String(g.j.response).replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '')); if (o && typeof o === 'object') out = o;
          } catch (e) { out = null; if (e && e.name === 'AbortError') { tmo = true; break; } }
        }
        if (tmo) { log(`${job.court}/${job.id} generate timed out, left for requeue`); await sleep(5000); continue; }
        const body = out ? { i: job.i, fixes: Array.isArray(out.fixes) ? out.fixes : [], starts: job.need_num && Array.isArray(out.starts) ? out.starts : [] } : { i: job.i, skip: 'no usable JSON' };
        const p = await jf(base + '/api/textfix/part/' + job.court + '/' + job.id, { method: 'POST', headers: { ...H, 'Content-Type': 'text/plain' }, body: JSON.stringify(body) }, 60000);
        const pj = p.j; bump();
        log(`${job.court}/${job.id} ${job.i + 1}/${job.total} ${Math.round((Date.now() - t0) / 1000)}s ${p.status}${pj.done ? ' DONE paras=' + (pj.paras || 0) + ' fixes=' + (pj.fixes || 0) : ''}`);
        if (p.status === 409) await sleep(5000);
      } catch (e) { log('error ' + String(e.message || e).slice(0, 80)); await sleep(30000); }
    }
    window.TF_RUNNING = false; log('stopped');
  })();
})();
