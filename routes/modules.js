'use strict';
// CHAPTERS (Super Admin only; owner 13.12.2026). The portal's code is divided into chapters so that a team can rebuild one
// chapter without disturbing another. tools/chapters.json says which file and table belongs to which chapter;
// tools/inventory.js turns that into lib/chaptermap.json (lib/ is what the running image carries). This file only shows that map. It changes nothing.
const fs = require('fs'), path = require('path');
const L = require('../lib');
module.exports = (app) => {
  const SA = L.need('superadmin');
  app.get('/api/platform/modules', SA, (req, res) => {
    try { res.json(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'lib', 'chaptermap.json'), 'utf8'))); }
    catch (e) { res.status(503).json({ error: 'The chapter map has not been generated yet (node tools/inventory.js).' }); }
  });
};
