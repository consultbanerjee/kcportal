'use strict';
/* Searchable long dropdowns: every <select> with many entries (clients, matters, payees ...) becomes ONE box.
   Click it to see the whole list, or type a few letters (several words, any order) to narrow it; pick with the mouse, or use Up/Down and Enter. */
(function () {
  const MIN = 12;
  const enhance = (s) => {
    if (!s || s.dataset.sx || s.multiple || s.dataset.nosx || s.options.length < MIN || !s.parentNode) return;
    s.dataset.sx = '1';
    const wrap = document.createElement('div');
    wrap.style.cssText = 'position:relative;display:block;width:100%;box-sizing:border-box;margin:0';
    const box = document.createElement('input');
    box.type = 'text'; box.autocomplete = 'off'; box.spellcheck = false;
    box.setAttribute('role', 'combobox'); box.setAttribute('aria-label', 'Type to search, or pick from the list');
    box.style.cssText = 'display:block;width:100%;box-sizing:border-box;margin:0;padding:.45rem 2rem .45rem .6rem;border:1px solid #cbd5e1;border-radius:8px;font:inherit;background:#fff;color:inherit;cursor:pointer;text-overflow:ellipsis';
    const caret = document.createElement('span');
    caret.textContent = '▾';
    caret.style.cssText = 'position:absolute;right:.7rem;top:50%;transform:translateY(-50%);pointer-events:none;color:#64748b';
    const list = document.createElement('div');
    list.style.cssText = 'display:none;position:absolute;left:0;right:0;top:100%;margin-top:2px;max-height:16rem;overflow:auto;background:#fff;color:#0f172a;border:1px solid #cbd5e1;border-radius:8px;box-shadow:0 6px 18px rgba(0,0,0,.15);z-index:1000';
    wrap.appendChild(box); wrap.appendChild(caret); wrap.appendChild(list);
    s.parentNode.insertBefore(wrap, s);
    s.style.display = 'none';
    let items = [], idx = -1, open = false;
    const label = (o) => (o.textContent || '').trim();
    const cur = () => s.options[s.selectedIndex];
    const reset = () => { const o = cur(); box.value = o ? label(o) : ''; };
    const hl = (i) => {
      items.forEach((x, k) => { x.el.style.background = k === i ? '#dbeafe' : (x.o === cur() ? '#f1f5f9' : ''); });
      idx = i;
      if (items[i]) items[i].el.scrollIntoView({ block: 'nearest' });
    };
    const pick = (o) => { s.selectedIndex = o.index; s.dispatchEvent(new Event('change', { bubbles: true })); hide(); };
    const render = (filter) => {
      const words = (filter || '').toLowerCase().split(' ').filter(Boolean);
      list.innerHTML = ''; items = [];
      [...s.options].forEach((o) => {
        if (words.length && (o.value === '' || !words.every((w) => label(o).toLowerCase().includes(w)))) return;
        const el = document.createElement('div');
        el.textContent = label(o) || '-';
        el.style.cssText = 'padding:.4rem .7rem;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis';
        el.addEventListener('mousedown', (e) => { e.preventDefault(); pick(o); });
        el.addEventListener('mouseenter', () => hl(items.findIndex((x) => x.el === el)));
        list.appendChild(el); items.push({ o: o, el: el });
      });
      if (!items.length) {
        const n = document.createElement('div'); n.textContent = 'No match';
        n.style.cssText = 'padding:.4rem .7rem;color:#64748b'; list.appendChild(n); idx = -1; return;
      }
      const at = items.findIndex((x) => x.o === cur());
      hl(words.length ? 0 : (at < 0 ? 0 : at));
    };
    const show = (filter) => { render(filter); list.style.display = 'block'; open = true; };
    const hide = () => { list.style.display = 'none'; open = false; reset(); };
    box.addEventListener('focus', () => { reset(); box.select(); show(''); });
    box.addEventListener('click', () => { if (!open) show(''); });
    box.addEventListener('input', () => show(box.value));
    box.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); if (!open) show(''); else hl(Math.min(idx + 1, items.length - 1)); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); if (open) hl(Math.max(idx - 1, 0)); }
      else if (e.key === 'Enter') { e.preventDefault(); if (open && items[idx]) pick(items[idx].o); }
      else if (e.key === 'Escape' || e.key === 'Tab') { hide(); }
    });
    box.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== box) hide(); }, 120));
    s.addEventListener('change', () => { if (document.activeElement !== box) reset(); });
    s._sxSync = () => { if (document.activeElement !== box) { reset(); box.disabled = s.disabled; } };
    reset(); box.disabled = s.disabled;
  };
  const scan = () => document.querySelectorAll('select').forEach((s) => { enhance(s); if (s._sxSync) s._sxSync(); });
  let t = null;
  new MutationObserver(() => { clearTimeout(t); t = setTimeout(scan, 60); }).observe(document.documentElement, { childList: true, subtree: true });
  scan();
})();
