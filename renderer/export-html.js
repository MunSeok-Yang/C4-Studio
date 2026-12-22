/* HTML export: wraps one or more exported view SVGs in one self-contained page (no external files or network).
   The page works offline: pan, zoom, click an element to read its full description and relationships,
   and, when several views are included, move between them (double-click, path, list, browser back). */
'use strict';

/* Runs inside the exported page, not in the app — it is embedded as source text, so it must not use anything outside itself. */
function htmlViewerMain() {
  const $ = s => document.querySelector(s);
  const data = JSON.parse($('#c4data').textContent);
  const stage = $('#stage'), panel = $('#panel'), picker = $('#views');
  const boxes = {}; document.querySelectorAll('[data-view]').forEach(n => { boxes[n.getAttribute('data-view')] = n; });
  const viewOf = id => data.views.find(v => v.id === id);
  const saved = {}; // where each view was left: id -> cam, only when moved or zoomed by hand
  let view = null, svg = null, W = 0, H = 0;
  let cam = { x: 0, y: 0, k: 1 }, fitted = true, selected = null;

  function apply() {
    const r = stage.getBoundingClientRect(); if (!r.width || !r.height) return;
    svg.setAttribute('viewBox', [-cam.x / cam.k, -cam.y / cam.k, r.width / cam.k, r.height / cam.k].join(' '));
    $('#zVal').textContent = Math.round(cam.k * 100) + '%';
  }
  function fit() {
    const r = stage.getBoundingClientRect(); if (!r.width || !r.height) return;
    const k = Math.min(r.width / W, r.height / H, 1.6);
    cam = { k, x: (r.width - W * k) / 2, y: (r.height - H * k) / 2 };
    fitted = true; apply();
  }
  function zoomAt(px, py, f) {
    const k = Math.max(Math.min(.2, cam.k), Math.min(4, cam.k * f)), q = k / cam.k;
    cam = { k, x: px - (px - cam.x) * q, y: py - (py - cam.y) * q };
    fitted = false; apply();
  }
  function zoomCenter(f) { const r = stage.getBoundingClientRect(); zoomAt(r.width / 2, r.height / 2, f); }
  function panBy(dx, dy) { cam.x += dx; cam.y += dy; fitted = false; apply(); }

  /* details panel — always built with textContent, never markup */
  function add(parent, tag, text, cls) {
    const n = document.createElement(tag); if (text) n.textContent = text; if (cls) n.className = cls;
    parent.appendChild(n); return n;
  }
  function select(id) {
    if (!svg) return;
    const old = svg.querySelector('.picked'); if (old) old.remove();
    selected = id && view.elements[id] ? id : null;
    panel.hidden = !selected; if (!selected) return;
    const e = view.elements[selected], body = $('#panelBody'); body.textContent = '';
    add(body, 'h2', e.name); add(body, 'p', e.type, 'type');
    if (e.desc) add(body, 'p', e.desc, 'desc');
    if (e.drill) add(body, 'button', viewOf(e.drill).label + ' 뷰 열기', 'open').onclick = () => go(e.drill);
    const list = (title, edges, other) => {
      if (!edges.length) return;
      add(body, 'h3', title); const ul = add(body, 'ul');
      edges.forEach(x => {
        const li = add(ul, 'li'); add(li, 'b', x[other]);
        const t = [x.label, x.tech && '[' + x.tech + ']'].filter(Boolean).join(' '); if (t) add(li, 'span', t);
      });
    };
    list('나가는 관계', view.edges.filter(x => x.from === selected), 'toName');
    list('들어오는 관계', view.edges.filter(x => x.to === selected), 'fromName');
    const mark = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    const a = { class: 'picked', x: -4, y: -4, width: e.w + 8, height: e.h + 8, rx: 10 };
    for (const k in a) mark.setAttribute(k, a[k]);
    const node = svg.querySelector('[data-id="' + selected + '"]'); node.appendChild(mark);
    // slide the diagram left when the panel would cover the picked element (if there is room beside it)
    const n = node.getBoundingClientRect(), q = panel.getBoundingClientRect(), left = stage.getBoundingClientRect().left;
    const over = n.right + 16 - q.left;
    if (over > 0 && n.bottom > q.top && n.top < q.bottom && n.left - over >= left) panBy(-over, 0);
  }

  /* the address (#view-…) holds the current view, so back/forward and links to a view work */
  function go(id) { location.hash = 'view-' + id; }
  function show() {
    const next = viewOf(location.hash.replace('#view-', '')) || viewOf(data.start);
    if (next === view) return;
    if (view) { select(null); if (fitted) delete saved[view.id]; else saved[view.id] = cam; }
    view = next; W = view.width; H = view.height;
    for (const id in boxes) boxes[id].hidden = id !== view.id;
    svg = boxes[view.id].querySelector('svg');
    document.title = view.title + ' - ' + data.project;
    $('#title').textContent = view.title;
    const nav = $('#crumbs'); nav.textContent = ''; nav.hidden = view.path.length < 2;
    view.path.forEach((c, i) => {
      if (i) add(nav, 'span', '›');
      if (c.view && c.view !== view.id) add(nav, 'button', c.label).onclick = () => go(c.view); else add(nav, 'span', c.label);
    });
    if (picker) picker.value = view.id;
    if (saved[view.id]) { cam = saved[view.id]; fitted = false; apply(); } else fit();
  }

  /* one pointer pans, two pinch-zoom, a press without movement selects */
  const ptrs = new Map(); let press = null, lastTap = null;
  stage.addEventListener('pointerdown', ev => {
    if (ev.button > 1) return;
    if (ev.button === 1) ev.preventDefault();
    const node = ev.target.closest('[data-id]');
    ptrs.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    press = ptrs.size === 1 ? { x: ev.clientX, y: ev.clientY, id: node && node.getAttribute('data-id'), moved: false } : null;
    stage.setPointerCapture(ev.pointerId);
  });
  stage.addEventListener('pointermove', ev => {
    const p = ptrs.get(ev.pointerId); if (!p) return;
    const now = { x: ev.clientX, y: ev.clientY };
    if (ptrs.size === 1) {
      if (press && !press.moved && Math.hypot(now.x - press.x, now.y - press.y) < 4) return;
      if (press) press.moved = true;
      stage.classList.add('panning'); panBy(now.x - p.x, now.y - p.y);
    } else if (ptrs.size === 2) {
      const o = [...ptrs].find(x => x[0] !== ev.pointerId)[1], r = stage.getBoundingClientRect();
      const d0 = Math.hypot(p.x - o.x, p.y - o.y), d1 = Math.hypot(now.x - o.x, now.y - o.y);
      panBy((now.x - p.x) / 2, (now.y - p.y) / 2);
      if (d0 && d1) zoomAt((now.x + o.x) / 2 - r.left, (now.y + o.y) / 2 - r.top, d1 / d0);
    }
    ptrs.set(ev.pointerId, now);
  });
  // the second tap of a double-click counts for the first one's element: selecting may have slid the diagram away
  function tap(id, x, y) {
    const now = Date.now(), l = lastTap;
    if (l && now - l.t < 400 && Math.hypot(x - l.x, y - l.y) < 8) {
      lastTap = null; const e = l.id && view.elements[l.id];
      if (e && e.drill) go(e.drill);
      return;
    }
    lastTap = { id, x, y, t: now }; select(id);
  }
  const release = ev => {
    if (!ptrs.delete(ev.pointerId)) return;
    if (ev.type === 'pointerup' && press && !press.moved) tap(press.id, press.x, press.y);
    press = null; if (!ptrs.size) stage.classList.remove('panning');
  };
  stage.addEventListener('pointerup', release);
  stage.addEventListener('pointercancel', release);
  stage.addEventListener('wheel', ev => {
    ev.preventDefault();
    const r = stage.getBoundingClientRect();
    if (ev.ctrlKey || ev.metaKey) zoomAt(ev.clientX - r.left, ev.clientY - r.top, Math.exp(-ev.deltaY * .0016));
    else panBy(-ev.deltaX, -ev.deltaY);
  }, { passive: false });

  data.views.forEach(v => boxes[v.id].querySelectorAll('[data-id]').forEach(n => {
    const e = v.elements[n.getAttribute('data-id')]; if (!e) return;
    n.setAttribute('tabindex', '0'); n.setAttribute('role', 'button'); n.setAttribute('aria-label', e.name + ' ' + e.type);
    n.addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); select(n.getAttribute('data-id')); } });
  }));
  window.addEventListener('keydown', ev => { if (ev.key === 'Escape') select(null); });
  $('#panelClose').onclick = () => select(null);
  $('#zIn').onclick = () => zoomCenter(1.2);
  $('#zOut').onclick = () => zoomCenter(1 / 1.2);
  $('#zVal').onclick = fit;
  window.addEventListener('resize', () => fitted ? fit() : apply());
  // printing always shows the whole diagram, whatever the current zoom
  window.addEventListener('beforeprint', () => svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H));
  window.addEventListener('afterprint', apply);
  if (picker) picker.onchange = () => go(picker.value);
  window.addEventListener('hashchange', show);
  show();
}

/* page = { project, dark, canvas, start, views } — start is the id of the view shown first.
   view = { id, type, label, title, path, width, height, elements, edges, svg } — svg is serialized markup, the rest is what the viewer reads */
function buildViewerHTML(page) {
  const txt = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const json = JSON.stringify({ project: page.project, start: page.start, views: page.views.map(v => ({ ...v, svg: undefined })) }).replace(/</g, '\\u003c'); // user text must not be able to close the script tag
  const first = page.views.find(v => v.id === page.start);
  const options = (label, list) => list.length ? `<optgroup label="${label}">${list.map(v => `<option value="${txt(v.id)}">${txt(v.title)}</option>`).join('')}</optgroup>` : '';
  const picker = page.views.length < 2 ? '' : `<select id="views" aria-label="뷰 선택">${options('설계', page.views.filter(v => v.type !== 'deployment'))}${options('배포', page.views.filter(v => v.type === 'deployment'))}</select>`;
  const c = page.dark
    ? { panel: '#1d1e22', ink: '#f3f4f5', mute: '#b0b3ba', line: '#393d46' }
    : { panel: '#ffffff', ink: '#1a1c20', mute: '#555d6d', line: '#dcdee3' };
  return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'">
<title>${txt(first.title)} - ${txt(page.project)}</title>
<style>
* { box-sizing: border-box; }
[hidden] { display: none !important; }
html, body { height: 100%; margin: 0; }
body { display: flex; flex-direction: column; background: ${page.canvas}; color: ${c.ink}; color-scheme: ${page.dark ? 'dark' : 'light'};
  font: 14px/1.5 Pretendard, "Apple SD Gothic Neo", "Malgun Gothic", "Segoe UI", "Noto Sans KR", Roboto, Arial, sans-serif; }
header { display: flex; align-items: center; gap: 16px; padding: 10px 16px; background: ${c.panel}; border-bottom: 1px solid ${c.line}; }
h1 { margin: 0; font-size: 16px; overflow-wrap: anywhere; }
header > div { flex: 1; min-width: 0; }
.sub { display: flex; flex-wrap: wrap; column-gap: 12px; font-size: 12px; color: ${c.mute}; overflow-wrap: anywhere; }
#crumbs button { min-width: 0; height: auto; padding: 0 4px; text-decoration: underline; text-underline-offset: 2px; }
#crumbs span { padding: 0 4px; }
select { font: inherit; color: inherit; background: ${c.panel}; border: 1px solid ${c.line}; border-radius: 6px; height: 34px; padding: 0 8px; max-width: 45%; }
select:focus-visible { outline: 2px solid #ff6600; }
main { position: relative; flex: 1; min-height: 0; }
#stage { position: absolute; inset: 0; overflow: hidden; cursor: grab; touch-action: none; user-select: none; -webkit-user-select: none; }
#stage.panning { cursor: grabbing; }
#stage > div { height: 100%; }
#stage svg { display: block; width: 100%; height: 100%; }
#stage [data-id] { cursor: pointer; outline: none; }
#stage.panning [data-id] { cursor: grabbing; }
#stage [data-id]:focus-visible { outline: 3px solid #ff6600; outline-offset: 4px; }
.picked { fill: none; stroke: #ff6600; stroke-width: 2.5; pointer-events: none; }
button { font: inherit; color: inherit; background: none; border: 0; border-radius: 6px; min-width: 34px; height: 34px; cursor: pointer; }
button:hover { background: ${c.line}; }
button:focus-visible { outline: 2px solid #ff6600; }
#zoom { position: absolute; left: 16px; bottom: 16px; display: flex; padding: 3px; background: ${c.panel}; border: 1px solid ${c.line}; border-radius: 9px; }
#zVal { min-width: 56px; font-size: 12px; font-variant-numeric: tabular-nums; }
#panel { position: absolute; top: 16px; right: 16px; width: min(320px, calc(100% - 32px)); max-height: calc(100% - 90px); overflow: auto;
  padding: 16px; background: ${c.panel}; border: 1px solid ${c.line}; border-radius: 10px; overflow-wrap: anywhere; }
#panelClose { position: absolute; top: 8px; right: 8px; font-size: 18px; }
#panel h2 { margin: 0 32px 0 0; font-size: 16px; }
#panel h3 { margin: 16px 0 4px; font-size: 12px; color: ${c.mute}; }
#panel p { margin: 8px 0 0; }
#panel .type { margin: 0; font-size: 12px; color: ${c.mute}; }
#panel .desc { white-space: pre-wrap; }
#panel .open { margin-top: 12px; padding: 0 12px; border: 1px solid ${c.line}; }
#panel ul { margin: 0; padding: 0; list-style: none; }
#panel li { padding: 6px 0; border-top: 1px solid ${c.line}; }
#panel li span { display: block; font-size: 13px; color: ${c.mute}; }
@media print {
  #zoom, #panel, #views, .picked { display: none !important; }
  body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
}
</style>
</head>
<body>
<header><div><h1 id="title">${txt(first.title)}</h1><div class="sub"><span>${txt(page.project)}</span><nav id="crumbs" aria-label="뷰 경로" hidden></nav></div></div>${picker}</header>
<main>
<div id="stage">${page.views.map(v => `<div data-view="${txt(v.id)}"${v === first ? '' : ' hidden'}>${v.svg}</div>`).join('\n')}</div>
<div id="zoom"><button id="zOut" title="축소" aria-label="축소">−</button><button id="zVal" title="화면 맞춤">100%</button><button id="zIn" title="확대" aria-label="확대">+</button></div>
<aside id="panel" aria-label="요소 정보" hidden><button id="panelClose" title="닫기" aria-label="닫기">×</button><div id="panelBody" aria-live="polite"></div></aside>
</main>
<script type="application/json" id="c4data">${json}</script>
<script>(${htmlViewerMain.toString()})();</script>
</body>
</html>
`;
}
