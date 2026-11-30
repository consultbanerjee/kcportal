'use strict';
// LAND RECORDS: reads the text of a Banglar Bhumi result page (pasted or from a saved page) into clean fields, and makes search keys.
// Nothing here talks to Banglar Bhumi. It only reads what a person has already fetched there, so it works the same for every firm.

// page text from pasted HTML or plain text: tags become line breaks / separators so a table row stays on one line
function toText(src) {
  let s = String(src == null ? '' : src).slice(0, 400000);
  if (/<\s*(html|body|table|tr|td|div|p|br|script|style|span)\b/i.test(s)) {
    s = s.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<\s*br\s*\/?>/gi, '\n').replace(/<\/\s*(tr|p|div|li|h\d|table)\s*>/gi, '\n').replace(/<\/\s*t[dh]\s*>/gi, ' | ').replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  }
  return s.replace(/\r/g, '').split('\n').map((l) => l.replace(/[ \t ]+/g, ' ').replace(/(\|\s*)+$/g, '').trim()).filter(Boolean).join('\n');
}

// label words as the site shows them (English and Bengali). The value is whatever follows the label on the same line, or the next line.
const LABELS = {
  district: ['district', 'জেলা'],
  block: ['block', 'ব্লক', 'block/municipality', 'block / municipality'],
  mouza: ['mouza', 'mouza name', 'মৌজা', 'মৌজার নাম'],
  jl_no: ['jl no', 'j.l. no', 'j l no', 'jl number', 'জে এল নং', 'জে.এল. নং'],
  khatian_no: ['khatian no', 'khatian number', 'khatian', 'খতিয়ান নং', 'খতিয়ান নম্বর'],
  plot_no: ['plot no', 'plot number', 'dag no', 'dag number', 'plot', 'দাগ নং', 'দাগ নম্বর'],
  land_class: ['land class', 'classification', 'land classification', 'nature of land', 'class of land', 'জমির প্রকৃতি', 'শ্রেণী'],
  area: ['total area', 'area', 'plot area', 'land area', 'জমির পরিমাণ', 'পরিমাণ'],
  share: ['share', "owner's share", 'owner share', 'অংশ'],
  remarks: ['remarks', 'remark', 'মন্তব্য'],
  mutation_status: ['mutation status', 'status', 'application status'],
};
const OWNER_LABELS = ['name of owner', 'owner name', 'name of the owner', 'owner', 'raiyat name', 'name of raiyat', 'raiyat', 'recorded owner', 'name', 'মালিকের নাম', 'রায়তের নাম', 'রায়ত'];
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const clean = (v) => String(v || '').replace(/\s+/g, ' ').replace(/^[:\-–—\s|]+|[\s|]+$/g, '').slice(0, 300);

function pick(lines, words, used) {
  const alt = words.map(esc).sort((a, b) => b.length - a.length).join('|');
  const re = new RegExp('(?:^|[\\s|])(?:' + alt + ')\\s*(?:[:：=\\-–]|\\|)\\s*(.*)$', 'i');
  const re2 = new RegExp('^(?:' + alt + ')\\s*$', 'i');
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    let m = re.exec(ln);
    if (m) { let v = clean(m[1].split(/\s\|\s/)[0]); if (!v && lines[i + 1]) v = clean(lines[i + 1].split(/\s\|\s/)[0]); if (v) { used.push(words[0]); return v; } }
    if (re2.test(ln) && lines[i + 1]) { const v = clean(lines[i + 1].split(/\s\|\s/)[0]); if (v) { used.push(words[0]); return v; } }
  }
  return '';
}
const number = (s) => { const m = String(s || '').match(/[0-9]+(?:\s*[\/\-]\s*[0-9]+)*[A-Za-z]?/); return m ? m[0].replace(/\s+/g, '') : ''; };

// area text -> { text, decimals }: "0.12 Acre", "12 decimal", "0.0405 Hectare" are all brought to decimal (1 acre = 100 decimal, 1 hectare = 247.105 decimal)
function areaOf(text) {
  const t = String(text || ''); if (!t) return { text: '', decimal: null };
  let m, dec = null;
  if ((m = t.match(/([0-9]*\.?[0-9]+)\s*(?:acre|acres|একর)/i))) dec = parseFloat(m[1]) * 100;
  else if ((m = t.match(/([0-9]*\.?[0-9]+)\s*(?:hectare|hectares|ha\b|হেক্টর)/i))) dec = parseFloat(m[1]) * 247.105;
  else if ((m = t.match(/([0-9]*\.?[0-9]+)\s*(?:decimal|decimals|dec\b|শতক)/i))) dec = parseFloat(m[1]);
  return { text: clean(t), decimal: dec != null && isFinite(dec) ? Math.round(dec * 10000) / 10000 : null };
}

// light spelling fold for names written in English letters from Bengali (Banerjee / Bandyopadhyay / Bonerjee, Sk / Sheikh ...). Used only to MATCH; the real spelling is always kept.
function fold(s) {
  let t = String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
  t = t.replace(/[^a-z0-9ঀ-৿ ]+/g, ' ').replace(/\b(sri|shri|smt|late|md|mohammad|mohammed|mohd|sk|sheikh|shaikh)\b/g, (w) => (/^(sk|sheikh|shaikh)$/.test(w) ? 'sk' : /^(md|mohammad|mohammed|mohd)$/.test(w) ? 'md' : ''));
  t = t.replace(/ph/g, 'f').replace(/sh|ss|s(?=[^aeiou ]|$)/g, 's').replace(/ch+/g, 'c').replace(/th/g, 't').replace(/dh/g, 'd').replace(/bh/g, 'b').replace(/kh/g, 'k').replace(/gh/g, 'g').replace(/jh/g, 'j')
    .replace(/[wv]/g, 'b').replace(/z/g, 'j').replace(/y/g, 'i').replace(/ee|ii/g, 'i').replace(/oo|uu/g, 'u').replace(/ou|au/g, 'o').replace(/ae|ai|ei/g, 'e').replace(/(.)\1+/g, '$1').replace(/h(?=[^aeiou]|$)/g, '').replace(/o/g, 'a');
  return t.replace(/\s+/g, ' ').trim();
}

// owners: one name per line of the table. Lines look like "1 | Ram Das | Late Hari Das | 1/2 | 0.10 Acre"; names are taken from the owner column.
function owners(lines, used) {
  const out = [];
  const lab = OWNER_LABELS.map(esc).sort((a, b) => b.length - a.length).join('|');
  const re = new RegExp('(?:^|[\\s|])(?:' + lab + ')\\s*(?:[:：=]|\\|)\\s*(.+)$', 'i');
  for (const ln of lines) {
    const m = re.exec(ln); if (!m) continue;
    const v = clean(m[1].split(/\s\|\s/)[0]); if (v && !/^(name|owner|share|area)\b/i.test(v) && v.length > 1) out.push(v);
  }
  // table form: a header row naming the owner column, then rows below it
  for (let i = 0; i < lines.length; i++) {
    const cols = lines[i].split(/\s\|\s/).map(clean); const ix = cols.findIndex((c) => new RegExp('^(?:' + lab + ')$', 'i').test(c));
    if (cols.length >= 2 && ix >= 0) { for (let j = i + 1; j < lines.length; j++) { const rc = lines[j].split(/\s\|\s/).map(clean); if (rc.length < cols.length - 1) break; const v = rc[ix]; if (v && /[A-Za-zঀ-৿]{2}/.test(v) && !out.includes(v)) out.push(v); } break; }
  }
  if (out.length) used.push('owner');
  return [...new Set(out)].slice(0, 40);
}

function parse(src) {
  const text = toText(src), lines = text.split('\n'), used = [], f = {};
  for (const k of Object.keys(LABELS)) f[k] = pick(lines, LABELS[k], used);
  f.khatian_no = number(f.khatian_no); f.plot_no = number(f.plot_no); f.jl_no = number(f.jl_no);
  f.owners = owners(lines, used);
  // plot kind: LR (Hal) or RS (Sabek), when the page says so
  const kind = /\bL\.?R\.?\b|হাল/i.test(text) ? 'LR' : /\bR\.?S\.?\b|সাবেক/i.test(text) ? 'RS' : '';
  f.plot_kind = f.plot_kind || kind;
  const a = areaOf(f.area); f.area = a.text; f.area_decimal = a.decimal;
  const needed = ['district', 'mouza', 'khatian_no', 'plot_no', 'owners'];
  const missing = needed.filter((k) => (k === 'owners' ? !f.owners.length : !f[k]));
  return { fields: f, text, found: [...new Set(used)], missing, ok: missing.length < needed.length };
}

// the one string we search on: every field a person might remember, in plain and folded spelling
function searchKey(r) {
  const parts = [r.district, r.block, r.mouza, r.jl_no ? 'jl ' + r.jl_no : '', r.khatian_no ? 'khatian ' + r.khatian_no : '', r.plot_no ? 'plot ' + r.plot_no : '', ...(Array.isArray(r.owners) ? r.owners : []), r.land_class, r.remarks, r.mutation_status].filter(Boolean).join(' ');
  return (parts.toLowerCase() + ' ' + fold(parts)).replace(/\s+/g, ' ').trim().slice(0, 4000);
}
module.exports = { parse, toText, fold, areaOf, searchKey };
