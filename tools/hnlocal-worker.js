// Mac-side local headnote worker (owner 15.12.2026). Paste into the console of a Chrome tab opened on http://127.0.0.1:11434/
// (the Ollama page; same origin as Ollama, so no CORS to Ollama). It pulls queued judgments from the portal, runs the local model, posts the draft back.
// Set before running:  window.HN_BASE = 'https://app.vakpatilabs.com'; window.HN_TOKEN = '<token from /api/research/headnote-queue/local-token>';
// Stop: window.HN_STOP = true.  Progress: window.HN_LOG (last 20 lines), window.HN_DONE (count).
(() => {
  try { if (!window.HN_TOKEN && localStorage.getItem('HN_TOKEN')) { window.HN_TOKEN = localStorage.getItem('HN_TOKEN'); window.HN_BASE = window.HN_BASE || localStorage.getItem('HN_BASE'); } } catch (e) { /* storage not available */ }
  if (window.HN_RUNNING) return; window.HN_RUNNING = true; window.HN_STOP = false; window.HN_DONE = 0; window.HN_RUN = 0; try { const dy = new Date(Date.now() + 19800000).toISOString().slice(0, 10); const sv = JSON.parse(localStorage.getItem('HN_CNT') || '{}'); if (sv.d === dy) window.HN_DONE = sv.n || 0; } catch (e) { /* storage not available */ } // HN_DONE = today's total (IST), kept across restarts; HN_RUN = since this start
  const bump = () => { window.HN_DONE++; window.HN_RUN++; try { localStorage.setItem('HN_CNT', JSON.stringify({ d: new Date(Date.now() + 19800000).toISOString().slice(0, 10), n: window.HN_DONE })); } catch (e) { /* storage not available */ } }; window.HN_LOG = [];
  const MODEL = window.HN_MODEL || 'gemma4:e4b'; const log = (m) => { window.HN_BEAT = Date.now(); window.HN_LOG.push(new Date().toISOString().slice(11, 19) + ' ' + m); if (window.HN_LOG.length > 20) window.HN_LOG.shift(); };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const H = () => ({ 'X-HN-Token': window.HN_TOKEN });
  // every network call has a time limit (owner order 17.12.2026, stall fix): a hung request is aborted, becomes an error and the loop carries on
  const jf = async (url, opts, ms) => { const ac = new AbortController(); const tm = setTimeout(() => ac.abort(), ms); try { const r = await fetch(url, Object.assign({}, opts, { signal: ac.signal })); let j = {}; try { j = await r.json(); } catch (e) { j = {}; } return { ok: r.ok, status: r.status, j }; } finally { clearTimeout(tm); } };
  (async () => {
    if (!window.HN_TOKEN && window.HN_PAIR) { // swap the one-time code for the token; the token is then kept in this tab's storage, so a reload needs no code
      try { const base = window.HN_BASE || 'https://app.vakpatilabs.com'; const pr = await fetch(base + '/api/hnlocal/pair', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ code: String(window.HN_PAIR) }) }); const pj = await pr.json();
        if (pj.token) { window.HN_TOKEN = pj.token; window.HN_BASE = pj.base || base; try { localStorage.setItem('HN_TOKEN', pj.token); localStorage.setItem('HN_BASE', window.HN_BASE); } catch (e) { /* storage not available */ } } else log('pair: ' + (pj.error || pr.status)); } catch (e) { log('pair failed'); }
      window.HN_PAIR = null;
    }
    if (!window.HN_TOKEN) { log('no token: set window.HN_PAIR to the code from Super Admin and run again'); window.HN_RUNNING = false; return; }
    while (!window.HN_STOP) {
      try {
        window.HN_BEAT = Date.now(); const r = await jf(window.HN_BASE + '/api/hnlocal/next', { headers: H() }, 60000); const job = r.j;
        if (!r.ok) { log('next: ' + (job.error || r.status)); await sleep(60000); continue; }
        if (job.empty) { await sleep(60000); continue; }
        const m = job.meta; const prompt = `Judgment (court: ${m.court}; stored title: ${m.title}; stored date: ${m.date}; stored case number: ${m.case_no}; stored bench: ${m.bench}).\n\n${job.body}${job.reference ? "\n\nHEADNOTE ALREADY PRINTED IN THE SOURCE (read it to understand the judgment; then write your own headnote in your own words, never copy it):\n" + job.reference : ""}\n\nReturn JSON in exactly this shape:\n${job.shape}`;
        const t0 = Date.now(); let out = null; let tmo = false;
        try {
          const gen = (opt) => jf('/api/generate', { method: 'POST', body: JSON.stringify({ model: MODEL, system: job.system, prompt, stream: false, format: 'json', options: opt }) }, 300000);
          let g = await gen({ temperature: 0, num_ctx: 20000, num_predict: 2500 });
          if (g.j.done_reason === 'length') g = await gen({ temperature: 0.3, repeat_penalty: 1.1, num_ctx: 20000, num_predict: 2500 }); // runaway output: one varied retry, a second cut-off fails the parse and is skipped
          out = JSON.parse(g.j.response);
        } catch (e) { out = null; tmo = !!(e && e.name === 'AbortError'); }
        if (tmo) { log(`${job.folder}/${job.id} generate timed out, left for requeue`); await sleep(5000); continue; } // a timeout is not a model failure: post nothing, the server requeues the lease
        for (let k = 0; k < 2 && out && out.headnote; k++) { // self-repair: ask the server what is still wrong, let the local model mend its own draft
          let chk = []; try { const dr = await jf(window.HN_BASE + '/api/hnlocal/put/' + encodeURIComponent(job.folder) + '/' + encodeURIComponent(job.id), { method: 'POST', headers: { ...H(), 'Content-Type': 'text/plain' }, body: JSON.stringify({ dry: true, data: out }) }, 60000); chk = dr.j.checks || []; } catch (e) { break; }
          if (!chk.length) break;
          try {
            const g2 = await jf('/api/generate', { method: 'POST', body: JSON.stringify({ model: MODEL, system: job.system, prompt: prompt + '\n\nYOUR PREVIOUS ANSWER:\n' + JSON.stringify(out) + '\n\nIt failed these checks. Return the full corrected JSON in the same shape:\n- ' + chk.join('\n- '), stream: false, format: 'json', options: { temperature: 0, num_ctx: 20000, num_predict: 2500 } }) }, 300000);
            const o2 = JSON.parse(g2.j.response); if (o2 && o2.headnote) out = o2; else break;
          } catch (e) { break; }
        }
        const body = out && out.headnote ? { data: out, model: MODEL } : { skip: 'local model gave no usable JSON' };
        const p = await jf(window.HN_BASE + '/api/hnlocal/put/' + encodeURIComponent(job.folder) + '/' + encodeURIComponent(job.id), { method: 'POST', headers: { ...H(), 'Content-Type': 'text/plain' }, body: JSON.stringify(body) }, 60000);
        const pj = p.j; bump(); const gap = Math.min(180000, Math.round((Date.now() - t0) * (job.yield == null ? 1 : Number(job.yield) || 0))); window.HN_YIELD = gap; log(`${job.folder}/${job.id} ${Math.round((Date.now() - t0) / 1000)}s ${p.status} ${(pj.checks || []).length ? 'checks:' + pj.checks.length : 'ok'}${gap ? ' wait ' + Math.round(gap / 1000) + 's' : ''}`);
        for (let w = 0; w < gap && !window.HN_STOP; w += 15000) { await sleep(Math.min(15000, gap - w)); try { const u = (await jf(window.HN_BASE + '/api/hnlocal/urgent', { headers: H() }, 30000)).j; if (u.urgent > 0) break; } catch (e) { /* keep waiting */ } } // leave the model to the other worker; an opened or landmark item ends the wait
      } catch (e) { log('error ' + String(e.message || e).slice(0, 80)); await sleep(30000); }
    }
    window.HN_RUNNING = false; log('stopped');
  })();
})();
