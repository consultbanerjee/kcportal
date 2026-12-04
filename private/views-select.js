'use strict';
/* Searchable long dropdowns: every <select> with many entries (clients, matters, payees …) gets a small search box above it.
   Type a few letters of the name (or of several words, in any order); the list narrows; press Enter or pick one. */
(function () {
  const MIN = 12;
  const enhance = (s) => {
    if (!s || s.dataset.sx || s.multiple || s.dataset.nosx || s.options.length < MIN || !s.parentNode) return;
    s.dataset.sx = '1';
    const box = document.createElement('input');
    box.type = 'search'; box.placeholder = 'Type to search the list…'; box.autocomplete = 'off'; box.setAttribute('aria-label', 'Search the list below');
    box.style.cssText = 'display:block;width:100%;box-sizing:border-box;margin:0 0 .3rem;padding:.45rem .6rem;border:1px solid #cbd5e1;border-radius:8px;font:inherit;background:#fff';
    s.parentNode.insertBefore(box, s);
    let snap = [...s.options];
    const text = (o) => (o.textContent || '').toLowerCase();
    const restore = () => { s.size = 0; };
    const apply = () => {
      const words = box.value.trim().toLowerCase().split(/\s+/).filter(Boolean), keep = s.value;
      if (!words.length) { s.innerHTML = ''; snap.forEach((o) => s.appendChild(o)); s.value = keep; restore(); return; }
      const hit = snap.filter((o) => o.value === '' ? false : words.every((w) => text(o).includes(w)));
      s.innerHTML = ''; hit.forEach((o) => s.appendChild(o));
      if (!hit.length) { const n = document.createElement('option'); n.value = ''; n.textContent = 'No match'; s.appendChild(n); s.size = 0; return; }
      const cur = hit.find((o) => o.value === keep); s.value = cur ? cur.value : hit[0].value;
      s.size = Math.min(8, hit.length + (hit.length > 1 ? 0 : 1)); if (s.size < 2) s.size = 2;
    };
    box.addEventListener('focus', () => { if (!box.value) snap = [...s.options]; });
    box.addEventListener('input', () => { if (box.value.length === 1 && snap.length < s.options.length) snap = [...s.options]; apply(); s.dispatchEvent(new Event('change', { bubbles: true })); });
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); restore(); s.dispatchEvent(new Event('change', { bubbles: true })); s.focus(); }
      else if (e.key === 'Escape') { box.value = ''; apply(); }
      else if (e.key === 'ArrowDown' && s.size > 1) { e.preventDefault(); s.focus(); }
    });
    s.addEventListener('change', () => { if (document.activeElement === s) { const v = s.value; setTimeout(() => { restore(); s.value = v; }, 0); } });
    s.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== box && document.activeElement !== s) restore(); }, 150));
  };
  const scan = () => document.querySelectorAll('select').forEach(enhance);
  let t = null;
  new MutationObserver(() => { clearTimeout(t); t = setTimeout(scan, 60); }).observe(document.documentElement, { childList: true, subtree: true });
  scan();
})();
