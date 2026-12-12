/* Lumen design prototype helpers: icons, cursor spotlight, notes overlay, demo interactions. */
(function () {
  const P = {
    file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
    upload: '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    send: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/>',
    lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    shield: '<path d="M12 3 4 6v6c0 5 3.4 8 8 9 4.6-1 8-4 8-9V6z"/><path d="m9 12 2 2 4-4"/>',
    alert: '<path d="M12 3 2 20h20z"/><path d="M12 10v5M12 18v.5"/>',
    check: '<path d="m5 12 5 5 9-10"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    refresh: '<path d="M20 11a8 8 0 0 0-14-4L4 9M4 4v5h5M4 13a8 8 0 0 0 14 4l2-2M20 20v-5h-5"/>',
    chevron: '<path d="m9 6 6 6-6 6"/>',
    down: '<path d="m6 9 6 6 6-6"/>',
    spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18"/>',
    book: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 19V5M8 7h7"/>',
    layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
    msg: '<path d="M4 5h16v11H9l-5 4z"/>',
    cmd: '<path d="M9 9V6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3z"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    logout: '<path d="M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4M15 8l4 4-4 4M19 12H9"/>',
    table: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M3 15h18M9 4v16"/>',
    eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    quote: '<path d="M9 7H6a2 2 0 0 0-2 2v3h4v5H4M20 7h-3a2 2 0 0 0-2 2v3h4v5h-4"/>',
    github: '<path d="M9 19c-4 1.5-4-2-6-2m12 4v-3.5c0-1 .1-1.4-.5-2 2.800-.3 5.500-1.400 5.500-6a4.600 4.600 0 0 0-1.300-3.200 4.200 4.200 0 0 0-.1-3.200s-1.100-.3-3.500 1.300a12 12 0 0 0-6.200 0C6.500 2.800 5.400 3.100 5.400 3.100a4.200 4.200 0 0 0-.1 3.200A4.600 4.600 0 0 0 4 9.500c0 4.600 2.700 5.700 5.500 6-.6.600-.6 1.200-.5 2V21"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    moreh: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
    panel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8v.5"/>'
  };
  function icons(root) {
    (root || document).querySelectorAll('i[data-i]').forEach(function (el) {
      if (el.firstChild) return;
      el.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + (P[el.dataset.i] || '') + '</svg>';
    });
  }
  icons();

  var qs = new URLSearchParams(location.search);
  if (qs.get('theme') === 'light') document.documentElement.setAttribute('data-theme', 'light');
  if (qs.has('shot')) document.body.classList.add('shot');

  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var root = document.documentElement;
  if (!reduce) {
    addEventListener('pointermove', function (e) {
      root.style.setProperty('--mx', e.clientX + 'px');
      root.style.setProperty('--my', e.clientY + 'px');
      document.querySelectorAll('.spot').forEach(function (el) {
        var r = el.getBoundingClientRect();
        el.style.setProperty('--x', (e.clientX - r.left) + 'px');
        el.style.setProperty('--y', (e.clientY - r.top) + 'px');
      });
    }, { passive: true });
  }

  /* Theme toggle */
  document.querySelectorAll('[data-toggle-theme]').forEach(function (b) {
    b.addEventListener('click', function () {
      var light = root.getAttribute('data-theme') === 'light';
      if (light) root.removeAttribute('data-theme'); else root.setAttribute('data-theme', 'light');
    });
  });

  /* Citation <-> source linking */
  var cites = document.querySelectorAll('.cite[data-src]');
  var srcs = document.querySelectorAll('.src[data-id]');
  function light(id) {
    var ap = document.querySelector('.app.collapsed'); if (ap) ap.classList.remove('collapsed');
    cites.forEach(function (c) { c.classList.toggle('on', c.dataset.src === id); });
    srcs.forEach(function (s) {
      var on = s.dataset.id === id;
      s.classList.toggle('active', on);
      s.classList.toggle('dim', !on);
    });
    var t = document.querySelector('.src[data-id="' + id + '"]');
    if (t && t.scrollIntoView) t.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  cites.forEach(function (c) { c.addEventListener('click', function () { light(c.dataset.src); }); });
  srcs.forEach(function (s) { s.addEventListener('click', function () { light(s.dataset.id); }); });
  if (qs.get('lit')) light(qs.get('lit'));

  /* Sidebar doc selection */
  document.querySelectorAll('.doc').forEach(function (d) {
    d.addEventListener('click', function () {
      document.querySelectorAll('.doc').forEach(function (x) { x.classList.remove('active'); });
      d.classList.add('active');
    });
  });

  /* Dropzone hover demo */
  document.querySelectorAll('.dropzone').forEach(function (z) {
    ['dragenter', 'dragover'].forEach(function (ev) { z.addEventListener(ev, function (e) { e.preventDefault(); z.classList.add('over'); }); });
    ['dragleave', 'drop'].forEach(function (ev) { z.addEventListener(ev, function (e) { e.preventDefault(); z.classList.remove('over'); }); });
  });

  /* Collapsible right panel (Sources / Summary) */
  var app = document.querySelector('.app');
  if (app) {
    var side = app.querySelector('.sources');
    if (side) {
      var rail = document.createElement('div'); rail.className = 'rail';
      rail.innerHTML = '<button class="icon-btn" data-toggle-panel title="Open sources panel"><i data-i="panel"></i></button><span class="railtxt">Sources</span>';
      side.appendChild(rail); icons(rail);
    }
    var setPanel = function (c) { app.classList.toggle('collapsed', c); };
    if (qs.has('collapsed') || (matchMedia('(max-width:1279px)').matches && !qs.has('open'))) setPanel(true);
    document.addEventListener('click', function (e) { if (e.target.closest('[data-toggle-panel]')) setPanel(!app.classList.contains('collapsed')); });
    addEventListener('keydown', function (e) { if (e.key === ']' && !/input|textarea/i.test((e.target || {}).tagName || '')) setPanel(!app.classList.contains('collapsed')); });
  }

  /* Notes overlay: window.NOTES = [{sel, t, dx, dy}] ; press N or click button */
  var notes = window.NOTES || [];
  if (notes.length) {
    var bar = document.createElement('div'); bar.className = 'notebar';
    var hint = document.createElement('div'); hint.className = 'hint-n'; hint.innerHTML = 'Press <kbd>N</kbd> for design notes';
    document.body.appendChild(hint);
    var pins = [];
    notes.forEach(function (n, i) {
      var p = document.createElement('div'); p.className = 'pin'; p.textContent = i + 1; document.body.appendChild(p);
      pins.push({ p: p, n: n });
      var d = document.createElement('div'); d.innerHTML = '<b>' + (i + 1) + '</b>' + n.t; bar.appendChild(d);
    });
    document.body.appendChild(bar);
    function place() {
      pins.forEach(function (o) {
        var el = document.querySelector(o.n.sel);
        if (!el) { o.p.style.display = 'none'; return; }
        var r = el.getBoundingClientRect();
        o.p.style.left = Math.max(6, Math.min(innerWidth - 30, r.left + (o.n.dx == null ? 8 : o.n.dx))) + 'px';
        o.p.style.top = Math.max(6, Math.min(innerHeight - 30, r.top + (o.n.dy == null ? 8 : o.n.dy))) + 'px';
      });
    }
    function toggle() { document.body.classList.toggle('notes'); place(); }
    addEventListener('keydown', function (e) { if (e.key === 'n' || e.key === 'N') { if (!/input|textarea/i.test((e.target || {}).tagName || '')) toggle(); } });
    addEventListener('resize', place);
    if (qs.has('notes')) { document.body.classList.add('notes'); setTimeout(place, 60); }
  }
})();
