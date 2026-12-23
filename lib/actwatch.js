'use strict';
// Weekly check for new Amendment Acts, ordinances and repeals (owner order 18.12.2026). Pure helpers: the page text goes in, a list of items comes out.
// No source or publisher name is ever kept: only the instrument title, year, date, the Act(s) it matches and a plain note.
const AM = require('./actamend'), AU = require('./actupload');

const MON = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };
const iso = (d, m, y) => { const mo = /^\d+$/.test(m) ? +m : MON[String(m).toLowerCase()]; if (!mo || mo > 12 || +d < 1 || +d > 31 || +y < 1950) return null; const s = y + '-' + String(mo).padStart(2, '0') + '-' + String(+d).padStart(2, '0'); return Date.parse(s) <= Date.now() + 864e5 ? s : null; };

function plain(html) {
  return String(html || '').replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, '\n').replace(/<\/t[dh]>/gi, '  ').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&apos;|&rsquo;|&lsquo;/g, "'").replace(/&quot;|&ldquo;|&rdquo;/g, '"').replace(/[ \t]+/g, ' ');
}

// instrument titles in a listing: "The X (Amendment) Act, 2025", "The Y Ordinance, 2026", "The Repealing and Amending Act, 2025"
const TITLE = /(?:The\s+)?[A-Z][A-Za-z0-9 ,&()'\u2019.\-\/]{2,150}?\s(?:Act|Ordinance),?\s*((?:19|20)\d{2})/g;
function parseListing(text) {
  const lines = String(text || '').split('\n'), out = [], seen = new Set();
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim(); if (!l) continue;
    TITLE.lastIndex = 0; let m;
    while ((m = TITLE.exec(l))) {
      let title = m[0].replace(/\s+/g, ' ').trim(); const year = +m[1]; const lt = title.lastIndexOf('The '); if (lt > 0) title = title.slice(lt); if (AU.PUB.test(title)) continue;
      let kind = null;
      if (/\brepealing\b|\brepeal\b/i.test(title)) kind = 'repeal';
      else if (/\bordinance\b/i.test(title)) kind = 'ordinance';
      else if (/\(\s*(?:[A-Za-z ]*\s)?amendment[^)]*\)|\bamending\b/i.test(title)) kind = 'amendment';
      if (!kind) continue;
      const key = AM.nb(title) + year; if (seen.has(key)) continue; seen.add(key);
      const near = lines.slice(i, i + 3).join(' ');
      const d = /(\d{1,2})[./-](\d{1,2})[./-]((?:19|20)\d{2})/.exec(near) || null, d2 = /(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+),?\s+((?:19|20)\d{2})/.exec(near);
      const date = d ? iso(d[1], d[2], d[3]) : d2 ? iso(d2[1], d2[2], d2[3]) : null;
      out.push({ key, kind, title, year, date });
    }
  }
  return out;
}

// "The Code of Civil Procedure (Amendment) Act, 2023" -> "The Code of Civil Procedure"
function baseName(title) {
  return String(title).replace(/\(\s*(?:[A-Za-z ]*\s)?amendment[^)]*\)/i, ' ').replace(/\b(?:Repealing\s+and\s+)?Amending\b/i, ' ').replace(/,?\s*(?:Act|Ordinance),?\s*(?:19|20)\d{2}\s*$/i, '').replace(/\s+/g, ' ').trim();
}

// rows: Central register [{id,name,year}]; ready: {actId: {as_on}} for Acts that have text in the library
// -> items with targets [{id,name,as_on}], waiting only when the item is later than the stored as-on date
function match(items, rows, ready) {
  const out = [];
  for (const it of items) {
    const base = baseName(it.title), generic = !base || /^(the\s+)?$/i.test(base) || /^(the\s+)?(jan\s+vishwas|repealing|amending)/i.test(base);
    let tg = [];
    if (!generic) { const want = AM.nb(base); tg = (rows || []).filter((r) => r.year < it.year + (it.kind === 'ordinance' ? 1 : 0) && AM.nb(r.name) === want); }
    const have = tg.filter((r) => ready[r.id] && ready[r.id].act);
    out.push({ ...it, targets: tg.map((r) => ({ id: r.id, name: r.name })), stored: have.map((r) => ({ id: r.id, name: r.name, as_on: ready[r.id].act.as_on || null })),
      multi: generic || tg.length > 1 || it.kind === 'repeal' });
  }
  return out;
}

// is it newer than what the library holds?
function waiting(it, asOn) {
  if (!asOn) return true;
  if (it.date) return it.date > asOn;
  return it.year >= +String(asOn).slice(0, 4);
}

module.exports = { plain, parseListing, baseName, match, waiting };
