// GET /api/judgment/:court/:id/export?fmt=docx|pdf  -- white-label Manupatra-style export, metadata stripped
const L = require('../lib');
const X = require('../lib/exportjudgment');
const ENGINE = process.env.KCENGINE_URL || 'http://kcengine:3200';
module.exports = (app) => {
  app.get('/api/judgment/:court/:id/export', L.need('judgments'), async (req, res) => {
    try {
      const fmt = String(req.query.fmt || 'docx').toLowerCase();
      if (!['docx', 'pdf'].includes(fmt)) return res.status(400).json({ error: 'fmt must be docx or pdf' });
      const court = String(req.params.court).replace(/[^A-Za-z0-9_-]/g, '');
      const id = String(req.params.id).replace(/[^A-Za-z0-9_-]/g, '');
      const r = await fetch(`${ENGINE}/api/v1/doc/${court}/${id}`);
      if (!r.ok) return res.status(r.status === 404 ? 404 : 502).json({ error: 'judgment not available' });
      const doc = (await r.json()).doc;
      const tid = req.user && req.user.tenant_id;
      let tenant = { name: 'Advocates', tagline: '', lines: [] };
      try { const AI = require('../lib/ai'); const f = await AI.firmInfo(tid); if (f) tenant = { name: f.name || f.firm || tenant.name, tagline: f.tagline || '', lines: f.lines || [], logo: f.logo }; } catch (e) {}
      const buf = fmt === 'pdf' ? await X.buildPdf(doc, tenant) : await X.buildDocx(doc, tenant);
      const fname = (doc.case_no || 'judgment').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 80) + '.' + fmt;
      res.set('Content-Type', fmt === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      res.set('Content-Disposition', `attachment; filename="${fname}"`);
      res.send(buf);
    } catch (e) { res.status(500).json({ error: 'export failed' }); }
  });
};
