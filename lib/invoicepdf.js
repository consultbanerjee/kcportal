'use strict';
// Designed invoice PDF: the same layout as the invoice screen (letterhead, red title, bordered boxes, items,
// totals, payment details, signature, terms). Pure: give it the data, get the PDF bytes. No metadata is written.
const fs = require('fs');
const { PDFDocument, rgb, StandardFonts } = require('pdf-lib');
const fontkit = require('@pdf-lib/fontkit');
const { fontPath } = require('../draftdoc');

const MM = 72 / 25.4;
const PAGES = { a4: [210, 297], legal: [216, 356], letter: [216, 279] };

function inWords(paise) {
  const n = Math.round((paise || 0) / 100);
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const two = (x) => (x < 20 ? ones[x] : tens[Math.floor(x / 10)] + (x % 10 ? ' ' + ones[x % 10] : ''));
  const three = (x) => (x >= 100 ? ones[Math.floor(x / 100)] + ' Hundred' + (x % 100 ? ' ' + two(x % 100) : '') : two(x));
  if (!n) return 'Indian Rupee Zero Only';
  const parts = []; let r = n;
  [[10000000, 'Crore'], [100000, 'Lakh'], [1000, 'Thousand']].forEach(([v, name]) => { if (r >= v) { parts.push(three(Math.floor(r / v)) + ' ' + name); r %= v; } });
  if (r) parts.push(three(r));
  return 'Indian Rupee ' + parts.join(' ') + ' Only';
}
const inr = (p) => (p / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dmy = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); return m ? m[3] + '/' + m[2] + '/' + m[1] : String(s || ''); };
const hex = (h, d) => { const m = /^#([0-9a-f]{6})$/i.exec(String(h || '')); const n = parseInt(m ? m[1] : d, 16); return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255); };
const mix = (c, t, k) => rgb(c.red + (t - c.red) * k, c.green + (t - c.green) * k, c.blue + (t - c.blue) * k);

// data = { inv, items, payments, client:{name,address}, settings, terms:[..], payItems:[{t,x}], assets:{letterhead,signature,qr} (file paths or null) }
async function build(data) {
  const S = data.settings || {}, inv = data.inv, A = data.assets || {};
  const pg = PAGES[S.page_size] || PAGES.a4, W = pg[0] * MM, H = pg[1] * MM;
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.registerFontkit(fontkit);
  let R, B, I, clean;
  if (S.font === 'serif') {
    R = await doc.embedFont(fs.readFileSync(fontPath('Times New Roman', 'r')), { subset: true });
    B = await doc.embedFont(fs.readFileSync(fontPath('Times New Roman', 'b')), { subset: true });
    I = await doc.embedFont(fs.readFileSync(fontPath('Times New Roman', 'i')), { subset: true });
    clean = (s) => String(s == null ? '' : s).replace(/[\t\r]/g, ' ').replace(/[^ -ɏ‐-•…₹\n]/g, '?');
  } else {
    R = await doc.embedFont(StandardFonts.Helvetica); B = await doc.embedFont(StandardFonts.HelveticaBold); I = await doc.embedFont(StandardFonts.HelveticaOblique);
    clean = (s) => String(s == null ? '' : s).replace(/₹/g, 'Rs. ').replace(/[\t\r]/g, ' ').replace(/[‐-―]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/…/g, '...').replace(/[^ -~ -ÿ\n]/g, '?');
  }
  const pri = hex(S.primary, '14388c'), acc = hex(S.accent, 'ffad33'), ttl = hex(S.title_color, 'd0021b');
  const ink = rgb(.1, .12, .2), mute = rgb(.29, .33, .44), line = rgb(.79, .81, .86), soft = rgb(.87, .88, .92);
  const mL = (S.left_mm || 20) * MM, mR = (S.right_mm || 20) * MM, tw = W - mL - mR, botY = Math.max(8, S.bottom_mm || 11) * MM;
  const img = async (p) => { if (!p || !fs.existsSync(p)) return null; const b = fs.readFileSync(p); try { return /\.png$/i.test(p) ? await doc.embedPng(b) : await doc.embedJpg(b); } catch (e) { return null; } };
  const lhImg = await img(A.letterhead), sigImg = await img(A.signature), qrImg = await img(A.qr);

  let page, y, pageNo = 0;
  const newPage = () => {
    page = doc.addPage([W, H]); pageNo++;
    if (pageNo === 1) {
      if (lhImg) { page.drawImage(lhImg, { x: 0, y: 0, width: W, height: H }); y = H - (S.top_mm || 50) * MM; }
      else {
        page.drawRectangle({ x: 0, y: H - 6 * MM, width: W, height: 6 * MM, color: pri });
        const nm = clean(S.header_name || '').toUpperCase();
        page.drawText(nm, { x: mL, y: H - 20 * MM, size: 18, font: B, color: pri });
        let yy = H - 26 * MM; for (const t of [S.tagline, S.address, [S.phone, S.email, S.website].filter(Boolean).join('   ')]) { if (t) { page.drawText(clean(t).slice(0, 120), { x: mL, y: yy, size: 8.5, font: R, color: mute }); yy -= 4.5 * MM; } }
        y = yy - 4 * MM;
      }
    } else y = H - 18 * MM;
  };
  const need = (h) => { if (y - h < botY) { newPage(); } };
  const width = (t, f, s) => f.widthOfTextAtSize(clean(t), s);
  const wrap = (t, f, s, w) => {
    const out = [];
    for (const para of clean(t).split('\n')) {
      let l = '';
      for (const wd of para.split(' ')) {
        const c = l ? l + ' ' + wd : wd;
        if (f.widthOfTextAtSize(c, s) <= w || !l) l = c; else { out.push(l); l = wd; }
      }
      out.push(l);
    }
    return out;
  };
  const txt = (t, x, yy, s, f, c) => page.drawText(clean(t), { x, y: yy, size: s, font: f || R, color: c || ink });
  const right = (t, xr, yy, s, f, c) => txt(t, xr - width(t, f || R, s), yy, s, f, c);
  const hline = (x1, x2, yy, c, th) => page.drawLine({ start: { x: x1, y: yy }, end: { x: x2, y: yy }, thickness: th || .6, color: c || line });
  const box = (x, yTop, w, h, o) => page.drawRectangle(Object.assign({ x, y: yTop - h, width: w, height: h, borderColor: line, borderWidth: .6 }, o || {}));

  newPage();
  // ---- title (+ status stamp)
  const stamp = { paid: 'PAID', cancelled: 'CANCELLED', draft: 'DRAFT' }[inv.status] || '';
  const title = clean(S.invoice_title || 'INVOICE'); const ts = 22, sp = 4;
  const tws = width(title, B, ts) + sp * (title.length - 1);
  let tx = mL + (tw - tws) / 2; y -= ts;
  for (const ch of title) { txt(ch, tx, y, ts, B, ttl); tx += width(ch, B, ts) + sp; }
  if (stamp) { const sw = width(stamp, B, 8.5) + 12; page.drawRectangle({ x: W - mR - sw, y: y - 2, width: sw, height: 14, borderColor: acc, borderWidth: 1.4 }); txt(stamp, W - mR - sw + 6, y + 2, 8.5, B, rgb(.72, .47, 0)); }
  y -= 8;

  // ---- meta box
  const terms = (() => { if (!inv.due_date || inv.due_date <= inv.inv_date) return 'Due on Receipt'; const n = Math.round((new Date(inv.due_date) - new Date(inv.inv_date)) / 864e5); return 'Due in ' + n + ' day' + (n === 1 ? '' : 's'); })();
  const mh = 30; need(mh + 60);
  box(mL, y, tw, mh); page.drawLine({ start: { x: mL + tw / 2, y }, end: { x: mL + tw / 2, y: y - mh }, thickness: .6, color: line });
  const meta = [[mL, [['Invoice No.', inv.inv_no], ['Invoice Date', dmy(inv.inv_date)]]], [mL + tw / 2, [['Terms', terms], ['Due Date', dmy(inv.due_date || inv.inv_date)]]]];
  for (const [x0, rows] of meta) rows.forEach(([k, v], i) => { const yy = y - 12 - i * 13; txt(k, x0 + 8, yy, 9, R, mute); txt(': ', x0 + 8 + 74, yy, 9); txt(v, x0 + 8 + 82, yy, 9, B); });
  y -= mh;

  // ---- bill to
  const bar = (label) => { need(30); const h = 15; page.drawRectangle({ x: mL, y: y - h, width: tw, height: h, color: mix(pri, 1, .9), borderColor: line, borderWidth: .6 }); page.drawRectangle({ x: mL, y: y - h, width: 3, height: h, color: pri }); hline(mL, mL + tw, y - h, acc, 1.6); txt(label, mL + 9, y - 10.5, 9.5, B, pri); y -= h; };
  bar('Bill To');
  const nameL = wrap(data.client.name || '', B, 10.5, tw - 16), addrL = data.client.address ? wrap(data.client.address, R, 9, tw - 16) : [];
  const bh = 8 + nameL.length * 13 + addrL.length * 11; need(bh + 40);
  box(mL, y, tw, bh, { borderWidth: .6 }); let by = y - 13;
  for (const l of nameL) { txt(l, mL + 8, by, 10.5, B); by -= 13; }
  for (const l of addrL) { txt(l, mL + 8, by + 2, 9, R); by -= 11; }
  y -= bh;
  if (inv.subject) { const sl = wrap('Subject : ' + inv.subject, R, 9, tw - 16), sh = 6 + sl.length * 11; need(sh + 40); box(mL, y, tw, sh); let sy = y - 11; sl.forEach((l, i) => { if (i === 0) { txt('Subject :', mL + 8, sy, 9, R, mute); txt(l.slice(10), mL + 8 + width('Subject : ', R, 9), sy, 9, B); } else txt(l, mL + 8, sy, 9, B); sy -= 11; }); y -= sh; }

  // ---- items
  const cw = { n: 22, q: 38, r: 62, a: 70 }; const dW = tw - cw.n - cw.q - cw.r - cw.a;
  const head = () => { need(40); const h = 15; page.drawRectangle({ x: mL, y: y - h, width: tw, height: h, borderColor: line, borderWidth: .6 }); hline(mL, mL + tw, y - h, acc, 1.6); let x = mL; txt('#', x + 8, y - 10.5, 8.5, B, pri); x += cw.n; txt('Item & Description', x + 5, y - 10.5, 8.5, B, pri); x += dW; right('Qty', x + cw.q - 6, y - 10.5, 8.5, B, pri); x += cw.q; right('Rate', x + cw.r - 6, y - 10.5, 8.5, B, pri); x += cw.r; right('Amount', x + cw.a - 6, y - 10.5, 8.5, B, pri); y -= h; };
  head();
  (data.items || []).forEach((it, k) => {
    const parts = String(it.description || '').split('\n'), h1 = wrap(parts[0], B, 9.5, dW - 10), rest = parts.slice(1).join('\n') ? wrap(parts.slice(1).join('\n'), R, 8, dW - 10) : [];
    const rh = 7 + h1.length * 12 + rest.length * 10; if (y - rh < botY) { newPage(); head(); }
    page.drawRectangle({ x: mL, y: y - rh, width: tw, height: rh, borderColor: soft, borderWidth: .5 });
    let x = mL, yy = y - 11; right(String(k + 1), x + cw.n - 7, yy, 9); x += cw.n;
    let ly = yy; for (const l of h1) { txt(l, x + 5, ly, 9.5, B); ly -= 12; } for (const l of rest) { txt(l, x + 5, ly + 1, 8, R, mute); ly -= 10; }
    x += dW; right(Number(it.qty).toFixed(2), x + cw.q - 6, yy, 9); x += cw.q; right(inr(it.rate_paise), x + cw.r - 6, yy, 9); x += cw.r; right(inr(Math.round(it.qty * it.rate_paise)), x + cw.a - 6, yy, 9);
    y -= rh;
  });

  // ---- totals
  const paid = (data.payments || []).reduce((s, p) => s + p.amount_paise, 0), due = inv.total_paise - paid, closed = ['draft', 'cancelled'].includes(inv.status);
  const rowsT = [['Sub Total', inr(inv.total_paise), 0], ['Total', 'Rs. ' + inr(inv.total_paise), 1]];
  if (paid) rowsT.push(['Payment Received', '(-) Rs. ' + inr(paid), 0]);
  if (!closed) rowsT.push(['Balance Due', 'Rs. ' + inr(due), 2]);
  const th = Math.max(rowsT.length * 15 + 8, 40); need(th + 10);
  box(mL, y, tw, th); const wl = wrap(inWords(inv.total_paise), I, 9, tw - 210);
  txt('Total In Words', mL + 8, y - 12, 8.5, R, mute); wl.forEach((l, i) => txt(l, mL + 8, y - 24 - i * 11, 9, I));
  const tx0 = mL + tw - 190; rowsT.forEach(([k, v, st], i) => { const yy = y - 15 - i * 15; if (st === 2) { hline(tx0, mL + tw - 8, yy + 11, acc, 1.4); hline(tx0, mL + tw - 8, yy - 4, acc, 1.4); } txt(k, tx0 + 4, yy, 9.5, st ? B : R); right(v, mL + tw - 12, yy, 9.5, st ? B : R); });
  y -= th;

  // ---- payment details | signature
  const pis = data.payItems || [];
  const pl = []; for (const p of pis) { if (p.t) pl.push({ u: clean(p.t).toUpperCase() }); for (const l of wrap(String(p.x).replace(/(IFSC[^\n(]*?)\s*\(([^)\n]+)\)/i, '$1\nBranch: $2'), R, 8.5, tw * .55)) pl.push({ l }); pl.push({ g: 1 }); }
  if (inv.notes) for (const l of wrap(inv.notes, R, 8.5, tw * .55)) pl.push({ l });
  const ftx = S.invoice_footer ? wrap(S.invoice_footer, I, 8, tw - 16) : [];
  const qrW = qrImg ? 64 : 0, sigW = 150, plH = pl.reduce((s, p) => s + (p.g ? 4 : 10.5), 0), nh = Math.max(plH + 10, 62) + ftx.length * 10 + 4;
  need(nh + 10);
  box(mL, y, tw, nh);
  let ny = y - 12; for (const p of pl) { if (p.u) { txt(p.u, mL + 8, ny, 8.5, B, pri); hline(mL + 8, mL + 8 + width(p.u, B, 8.5), ny - 1.5, pri, .5); ny -= 10.5; } else if (p.g) ny -= 4; else { txt(p.l, mL + 8, ny, 8.5); ny -= 10.5; } }
  if (qrImg) { const qh = qrW; page.drawImage(qrImg, { x: mL + tw - sigW - qrW - 20, y: y - 12 - qh, width: qrW, height: qh }); if (S.qr_caption) txt(S.qr_caption, mL + tw - sigW - qrW - 20, y - 12 - qh - 9, 7.5, R, mute); }
  const sx = mL + tw - sigW - 8, sbase = y - Math.max(plH + 10, 62) + 10;
  if (sigImg) { const sh = 38, sw = Math.min(sigW, sigImg.width * sh / sigImg.height); page.drawImage(sigImg, { x: sx + (sigW - sw) / 2, y: sbase + 4, width: sw, height: sh }); }
  hline(sx, sx + sigW, sbase + 2, rgb(.6, .64, .72), .7); const as = 'Authorised Signatory', aw = width(as, R, 9); txt(as, sx + (sigW - aw) / 2, sbase - 9, 9, R);
  ftx.forEach((l, i) => txt(l, mL + 8, y - nh + 6 + (ftx.length - 1 - i) * 10, 8, I, mute));
  y -= nh;

  // ---- terms
  const tc = (data.terms || []).filter(Boolean);
  if (tc.length) {
    const lines = []; tc.forEach((t, i) => { const w = wrap(t, R, 7.4, tw - 24); w.forEach((l, k) => lines.push({ n: k ? '' : (i + 1) + '.', l })); });
    const h = 18 + lines.length * 9.4; need(Math.min(h, 120)); y -= 8; need(30);
    txt('Terms & Conditions', mL, y - 10, 8.5, B, pri); hline(mL, mL + tw, y - 13, acc, 1.4); y -= 24;
    for (const o of lines) { if (y < botY) { newPage(); } if (o.n) txt(o.n, mL + 2, y, 7.4, R, rgb(.2, .2, .2)); txt(o.l, mL + 16, y, 7.4, R, rgb(.2, .2, .2)); y -= 9.4; }
  }
  return Buffer.from(await doc.save());
}
module.exports = { build, inWords };
