'use strict';
/* CHAPTER INVENTORY (owner, 13.12.2026).  Run:  node tools/inventory.js          writes lib/chaptermap.json and CHAPTERS.md
                                               node tools/inventory.js --check  prints problems only, exit 1 if a file or table has no chapter
   Reads tools/chapters.json (which file belongs to which chapter) and the code itself, and reports for every chapter:
   its files, API routes, screens, database tables and background timers; plus what is not assigned, and where one chapter's
   code reads or writes another chapter's tables. Needs no database and no network. Nothing here changes how the portal runs. */
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const rd = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const ls = (d) => (fs.existsSync(path.join(root, d)) ? fs.readdirSync(path.join(root, d)).filter((f) => f.endsWith('.js')).map((f) => d + '/' + f) : []);
const reg = JSON.parse(rd('tools/chapters.json')).chapters;

// 1. file -> chapter
const owner = new Map(), dup = [];
const put = (f, ch) => { if (owner.has(f) && owner.get(f) !== ch) dup.push(`${f}: ${owner.get(f)} and ${ch}`); owner.set(f, ch); };
for (const [ch, c] of Object.entries(reg)) {
  for (const f of c.root || []) put(f, ch);
  for (const f of c.routes || []) put('routes/' + f + '.js', ch);
  for (const f of c.views || []) put('private/' + f + '.js', ch);
  for (const f of c.lib || []) put('lib/' + f + '.js', ch);
}
const rootJs = fs.readdirSync(root).filter((f) => f.endsWith('.js'));
const files = [...rootJs, ...ls('routes'), ...ls('private'), ...ls('lib')];
const unassigned = files.filter((f) => !owner.has(f));
const missing = [...owner.keys()].filter((f) => !fs.existsSync(path.join(root, f)));

// 2. what each file offers
const out = {}; for (const ch of Object.keys(reg)) out[ch] = { title: reg[ch].title, does: reg[ch].does, files: [], routes: [], screens: [], tables: [], timers: [], lines: 0 };
const tableOwner = new Map(), tableDefs = new Map();
for (const [ch, c] of Object.entries(reg)) for (const t of c.tables || []) tableOwner.set(t, ch);
const src = new Map();
for (const f of files) {
  const s = rd(f); src.set(f, s); const ch = owner.get(f); if (!ch) continue; const o = out[ch];
  o.files.push(f); o.lines += s.split('\n').length;
  for (const m of s.matchAll(/app\.(get|post|put|patch|delete)\(\s*(['"`])(\/[^'"`]*)\2/g)) o.routes.push(`${m[1].toUpperCase()} ${m[3]}`);
  for (const m of s.matchAll(/^route\(\/\^(\\\/[^\n]*?)\$\//gm)) o.screens.push(m[1].replace(/\\\//g, '/'));
  const nt = (s.match(/setInterval\(/g) || []).length; if (nt) o.timers.push(`${f} (${nt})`);
  for (const m of s.matchAll(/CREATE TABLE IF NOT EXISTS ([a-z0-9_]+)/gi)) {
    const t = m[1]; if (!tableDefs.has(t)) tableDefs.set(t, []); if (!tableDefs.get(t).includes(f)) tableDefs.get(t).push(f);
    if (!tableOwner.has(t)) tableOwner.set(t, ch);
  }
}
for (const [t, ch] of tableOwner) if (out[ch]) out[ch].tables.push(t);
const tablesNoOwner = [...tableDefs.keys()].filter((t) => !tableOwner.has(t));
const tablesTwice = [...tableDefs].filter(([, fs2]) => fs2.length > 1).map(([t, fs2]) => `${t}: ${fs2.join(', ')}`);

// 3. where a chapter touches another chapter's tables (report only)
const cross = {}; let crossN = 0;
const names = [...tableOwner.keys()].sort((a, b) => b.length - a.length);
const rx = new RegExp('\\b(?:FROM|INTO|UPDATE|JOIN|TABLE)\\s+(' + names.join('|') + ')\\b', 'g');
for (const f of files) {
  const ch = owner.get(f); if (!ch || f === 'db.js') continue; const seen = new Set();
  for (const m of src.get(f).matchAll(rx)) { const to = tableOwner.get(m[1]); if (to && to !== ch) seen.add(m[1]); }
  if (seen.size) { const k = ch; (cross[k] = cross[k] || []).push(`${f} -> ${[...seen].sort().map((t) => t + ' (' + tableOwner.get(t) + ')').join(', ')}`); crossN += seen.size; }
}

// 4. the same API address offered by two files
const where = new Map();
for (const f of files) for (const m of src.get(f).matchAll(/app\.(get|post|put|patch|delete)\(\s*(['"`])(\/[^'"`]*)\2/g)) { const k = `${m[1].toUpperCase()} ${m[3]}`; if (!where.has(k)) where.set(k, new Set()); where.get(k).add(f); }
const sameAddr = [...where].filter(([, s]) => s.size > 1).map(([k, s]) => `${k}: ${[...s].join(', ')}`);

const map = { generated: 'by tools/inventory.js', chapters: out, problems: { unassigned, missing, in_two_chapters: dup, tables_without_owner: tablesNoOwner, tables_defined_twice: tablesTwice, same_address_two_files: sameAddr }, cross_chapter_table_use: cross, cross_count: crossN };
for (const o of Object.values(out)) { o.files.sort(); o.routes.sort(); o.screens.sort(); o.tables.sort(); }

const hard = unassigned.length + dup.length + tablesNoOwner.length;
if (process.argv.includes('--check')) {
  if (unassigned.length) console.log('No chapter: ' + unassigned.join(', '));
  if (dup.length) console.log('In two chapters: ' + dup.join('; '));
  if (tablesNoOwner.length) console.log('Tables without owner: ' + tablesNoOwner.join(', '));
  console.log(hard ? `Chapter map: ${hard} problem(s).` : `Chapter map complete: ${files.length} files, ${tableOwner.size} tables, ${crossN} cross-chapter table uses (report only).`);
  process.exit(hard ? 1 : 0);
}
fs.writeFileSync(path.join(root, 'lib/chaptermap.json'), JSON.stringify(map, null, 1) + '\n');
let md = '# Chapters of the portal\n\nGenerated by `node tools/inventory.js` from `tools/chapters.json`. Do not edit by hand.\n\n| Chapter | Files | Lines | API routes | Screens | Tables | Timers |\n|---|---|---|---|---|---|---|\n';
for (const [ch, o] of Object.entries(out)) md += `| ${o.title} (${ch}) | ${o.files.length} | ${o.lines} | ${o.routes.length} | ${o.screens.length} | ${o.tables.length} | ${o.timers.length} |\n`;
for (const [ch, o] of Object.entries(out)) md += `\n## ${o.title} (${ch})\n\n${o.does}\n\n**Files:** ${o.files.join(', ') || '-'}\n\n**Tables owned:** ${o.tables.join(', ') || '-'}\n\n**Screens:** ${o.screens.join(', ') || '-'}\n\n**Background timers:** ${o.timers.join(', ') || '-'}\n\n**Uses other chapters' tables:**\n${(cross[ch] || []).map((x) => '- ' + x).join('\n') || '- none'}\n`;
md += `\n## Problems\n\n- Files with no chapter: ${unassigned.join(', ') || 'none'}\n- Registry names a missing file: ${missing.join(', ') || 'none'}\n- Tables defined in two files: ${tablesTwice.join('; ') || 'none'}\n- Same API address in two files: ${sameAddr.join('; ') || 'none'}\n`;
fs.writeFileSync(path.join(root, 'CHAPTERS.md'), md);
console.log(`Wrote lib/chaptermap.json and CHAPTERS.md: ${files.length} files in ${Object.keys(out).length} chapters, ${tableOwner.size} tables, ${crossN} cross-chapter table uses, ${hard} hard problem(s).`);
