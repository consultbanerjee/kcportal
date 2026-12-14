// Mac-side local headnote worker (owner 15.12.2026). Paste into the console of a Chrome tab opened on http://127.0.0.1:11434/
// (the Ollama page; same origin as Ollama, so no CORS to Ollama). It pulls queued judgments from the portal, runs the local model, posts the draft back.
// Set before running:  window.HN_BASE = 'https://app.vakpatilabs.com'; window.HN_TOKEN = '<token from /api/research/headnote-queue/local-token>';
// Stop: window.HN_STOP = true.  Progress: window.HN_LOG (last 20 lines), window.HN_DONE (count).
(() => {
  if (window.HN_RUNNING) return; window.HN_RUNNING = true; window.HN_STOP = false; window.HN_DONE = 0; window.HN_LOG = [];
  const MODEL = window.HN_MODEL || 'gemma4:e4b'; const log = (m) => { window.HN_LOG.push(new Date().toISOString().slice(11, 19) + ' ' + m); if (window.HN_LOG.length > 20) window.HN_LOG.shift(); };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const H = () => ({ 'X-HN-Token': window.HN_TOKEN });
  (async () => {
    while (!window.HN_STOP) {
      try {
        const r = await fetch(window.HN_BASE + '/api/hnlocal/next', { headers: H() }); const job = await r.json();
        if (!r.ok) { log('next: ' + (job.error || r.status)); await sleep(60000); continue; }
        if (job.empty) { await sleep(60000); continue; }
        const m = job.meta; const prompt = `Judgment (court: ${m.court}; stored title: ${m.title}; stored date: ${m.date}; stored case number: ${m.case_no}; stored bench: ${m.bench}).\n\n${job.body}\n\nReturn JSON in exactly this shape:\n${job.shape}`;
        const t0 = Date.now(); let out = null;
        try {
          const g = await fetch('/api/generate', { method: 'POST', body: JSON.stringify({ model: MODEL, system: job.system, prompt, stream: false, format: 'json', options: { temperature: 0, num_ctx: 20000 } }) });
          const gj = await g.json(); out = JSON.parse(gj.response);
        } catch (e) { out = null; }
        const body = out && out.headnote ? { data: out, model: MODEL } : { skip: 'local model gave no usable JSON' };
        const p = await fetch(window.HN_BASE + '/api/hnlocal/put/' + encodeURIComponent(job.folder) + '/' + encodeURIComponent(job.id), { method: 'POST', headers: { ...H(), 'Content-Type': 'text/plain' }, body: JSON.stringify(body) });
        const pj = await p.json().catch(() => ({})); window.HN_DONE++; log(`${job.folder}/${job.id} ${Math.round((Date.now() - t0) / 1000)}s ${p.status} ${(pj.checks || []).length ? 'checks:' + pj.checks.length : 'ok'}`);
      } catch (e) { log('error ' + String(e.message || e).slice(0, 80)); await sleep(30000); }
    }
    window.HN_RUNNING = false; log('stopped');
  })();
})();
