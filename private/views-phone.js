/* ===== Phone helpers (79zb, owner order 26.12.2026). Same for every firm; plain code; nothing is fetched and nothing is changed on the server.
   On a phone (window up to 820 wide):
   1. a long list or table shows 25 rows and a "Show more" button (25 more each press; "Show all" after the first press);
   (Wide tables are drawn as cards by the helper at the end of public/app.js; 79zb widened the list of screens it works on.)
   Reading screens (a judgment, an Act, a letter, an invoice, the Mail screen, the chat) are never trimmed or redrawn.
   The top part is pure functions (no page): test/fix79zb.js loads it in node. ===== */
const KCPhone = (function () {
  const STEP = 25, MIN = 30, WIDTH = 820;   // a list of up to 30 rows is left whole (no button for 5 rows)
  // screens that are documents to read or sign, or that page themselves
  const SKIP = /^\/(judgment\/|acts\/\d+|bareact\/[a-z0-9._-]+\/[a-z0-9._-]+|article\/|invoice\/|receipt\/|letter\/|draft\/|template|auditpack|mail|mailreply|sampark|ai$|calendar|login|pay-us|meeting\/)/;
  const skipPath = (path) => SKIP.test(String(path || '').replace(/^#/, '').split('?')[0]);
  const isPhone = (w) => Number(w) > 0 && Number(w) <= WIDTH;
  // how many rows to show: all when the list is short, else `shown` (25 to start with)
  const limitOf = (total, shown) => (total <= MIN ? total : Math.min(total, Math.max(STEP, shown || STEP)));
  const nextLimit = (total, shown) => Math.min(total, (shown || STEP) + STEP);
  const moreLabel = (total, shown) => 'Show more (' + (total - shown) + ' left)';
  return { STEP, MIN, WIDTH, skipPath, isPhone, limitOf, nextLimit, moreLabel };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = KCPhone;

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  (function () {
    const P = KCPhone;
    const on = () => P.isPhone(window.innerWidth) && !P.skipPath(location.hash);
    const inNoGo = (el) => !!el.closest('.wm, pre, [contenteditable], .sheet, .overlay, .cal, .cd, [data-nomore], .sn-sheet, svg');
    // ---- 1. long lists: 25 rows and Show more ----
    const rowsOf = (box) => Array.from(box.children).filter((c) => !c.classList.contains('kc-more-row'));
    function paint(box) {
      const rows = rowsOf(box), total = rows.length, lim = P.limitOf(total, +box.dataset.kcShown || P.STEP);
      rows.forEach((r, i) => r.classList.toggle('kc-mh', i >= lim));
      box.dataset.kcN = String(total); box.dataset.kcShown = String(lim);
      let bar = box.__kcBar;
      if (lim >= total) { if (bar) { bar.remove(); box.__kcBar = null; } return; }
      if (!bar || !bar.isConnected) {
        bar = document.createElement('div'); bar.className = 'kc-more noprint';
        const host = box.tagName === 'TBODY' ? box.closest('table') : box;
        (host.closest('.tw') || host).insertAdjacentElement('afterend', bar); box.__kcBar = bar;
      }
      bar.innerHTML = '<button type="button" class="btn ghost" data-kc="more">' + P.moreLabel(total, lim) + '</button>' + (lim > P.STEP ? ' <button type="button" class="btn ghost" data-kc="all">Show all</button>' : '');
      bar.onclick = (e) => { const b = e.target.closest('[data-kc]'); if (!b) return; box.dataset.kcShown = String(b.dataset.kc === 'all' ? total : P.nextLimit(total, lim)); paint(box); };
    }
    function lists(view) {
      const boxes = Array.from(view.querySelectorAll('ul.list, ol.list, ul.bl, tbody, #lmList, #wslist'));
      for (const box of boxes) {
        if (inNoGo(box)) continue;
        const n = rowsOf(box).length;
        if (n <= P.MIN) { if (box.dataset.kcN) { rowsOf(box).forEach((r) => r.classList.remove('kc-mh')); delete box.dataset.kcN; if (box.__kcBar) { box.__kcBar.remove(); box.__kcBar = null; } } continue; }
        if (box.dataset.kcN === String(n) && box.__kcBar && box.__kcBar.isConnected) continue;   // already done and nothing changed
        if (box.dataset.kcN && +box.dataset.kcN !== n && !(box.__kcBar && box.__kcBar.isConnected)) delete box.dataset.kcShown;   // the list was drawn afresh
        paint(box);
      }
    }
    function unlists(view) { view.querySelectorAll('.kc-mh').forEach((r) => r.classList.remove('kc-mh')); view.querySelectorAll('.kc-more').forEach((b) => b.remove()); view.querySelectorAll('[data-kc-n]').forEach((b) => { delete b.dataset.kcN; delete b.dataset.kcShown; b.__kcBar = null; }); }
    let busy = false, timer = null, was = false;
    function run() {
      timer = null; const view = document.getElementById('view'); if (!view) return;
      busy = true;
      try { if (on()) { lists(view); was = true; } else if (was) { unlists(view); was = false; } } catch (e) { /* a helper must never break a screen */ }
      busy = false;
    }
    const later = () => { if (busy || timer) return; timer = setTimeout(run, 60); };
    new MutationObserver((ms) => { if (busy) return; if (ms.some((m) => !(m.target.closest && m.target.closest('.kc-more')))) later(); }).observe(document.documentElement, { childList: true, subtree: true });
    window.addEventListener('resize', later); window.addEventListener('hashchange', later);
    window.KCPhone = P; later();
  })();
}
