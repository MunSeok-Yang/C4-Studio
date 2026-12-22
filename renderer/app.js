'use strict';
/* ============================================================
   C4 Studio (desktop) — model-based C4 editor, local files
   ============================================================ */

/* ---------- tiny helpers ---------- */
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const uid = p => p + Math.random().toString(36).slice(2, 9);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const SVGNS = 'http://www.w3.org/2000/svg';
function E(tag, attrs, kids) {
  const n = document.createElementNS(SVGNS, tag);
  if (attrs) for (const k in attrs) if (attrs[k] != null) n.setAttribute(k, attrs[k]);
  if (kids) (Array.isArray(kids) ? kids : [kids]).forEach(c => c != null && n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c));
  return n;
}
let _toastN = 0;
function toast(msg, action) {
  const box = $('#toast'); const t = document.createElement('div'); t.className = 'toast';
  t.appendChild(Object.assign(document.createElement('span'), { textContent: msg }));
  const close = () => { t.classList.remove('on'); setTimeout(() => t.remove(), 250); };
  if (action) { // e.g. { label: '되돌리기', run: fn }
    const b = document.createElement('button'); b.className = 'toastAct'; b.textContent = action.label;
    b.onclick = () => { close(); action.run(); };
    t.appendChild(b);
  }
  box.appendChild(t); requestAnimationFrame(() => t.classList.add('on'));
  const id = ++_toastN;
  setTimeout(close, action ? 5000 : 2600);
  return id;
}

/* measure text width for wrapping */
const _mc = document.createElement('canvas').getContext('2d');
function wrap(text, maxW, font) {
  _mc.font = font;
  const out = []; let line = '';
  const words = String(text || '').split(/(\s+)/);
  for (const w of words) {
    const test = line + w;
    if (_mc.measureText(test).width > maxW && line) { out.push(line.trimEnd()); line = w.trimStart(); }
    else line = test;
  }
  if (line.trim()) out.push(line.trimEnd());
  // hard-break very long tokens
  const fin = [];
  for (let ln of out) {
    while (_mc.measureText(ln).width > maxW && ln.length > 1) {
      let i = ln.length;
      while (i > 1 && _mc.measureText(ln.slice(0, i)).width > maxW) i--;
      fin.push(ln.slice(0, i)); ln = ln.slice(i);
    }
    fin.push(ln);
  }
  return fin.length ? fin : [''];
}

/* ---------- file API (Electron or browser fallback) ---------- */
const isElectron = !!(window.c4api && window.c4api.isElectron);
const FileAPI = isElectron ? window.c4api : {
  isElectron: false,
  openProject() {
    return new Promise(res => {
      const i = document.createElement('input'); i.type = 'file'; i.accept = '.c4json,application/json';
      i.onchange = () => { const f = i.files[0]; if (!f) return res({ canceled: true }); const r = new FileReader(); r.onload = () => res({ canceled: false, path: f.name, text: r.result }); r.readAsText(f); };
      i.click();
    });
  },
  saveProject(args) {
    const blob = new Blob([args.text], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = (args.suggestedName || 'project') + '.c4json'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    return Promise.resolve({ canceled: false, path: a.download });
  },
  exportFile(args) {
    let href;
    if (args.kind === 'png') href = 'data:image/png;base64,' + args.base64;
    else href = URL.createObjectURL(new Blob([args.text], { type: args.kind === 'html' ? 'text/html' : 'image/svg+xml' }));
    const a = document.createElement('a'); a.href = href; a.download = args.defaultName || 'diagram'; a.click();
    if (args.kind !== 'png') setTimeout(() => URL.revokeObjectURL(href), 1000);
    return Promise.resolve({ canceled: false });
  },
  setTitle() {}, recentList() { return Promise.resolve([]); },
  onMenu() {}, forceClose() {}, confirmDiscard() {}, onDiscardResult() {}
};

/* ============================================================
   MODEL
   ============================================================ */
// element kinds
const KIND = {
  person:    { lvl: 'ctx', label: '사람',            tint: 'person' },
  system:    { lvl: 'ctx', label: '소프트웨어 시스템', tint: 'node' },
  container: { lvl: 'cnt', label: '컨테이너',         tint: 'container' },
  component: { lvl: 'cmp', label: '컴포넌트',         tint: 'component' },
  node:      { lvl: 'dep', label: '배포 노드',        tint: 'depnode' },
  infra:     { lvl: 'dep', label: '인프라 노드',      tint: 'depnode' },
  instance:  { lvl: 'dep', label: '컨테이너 인스턴스', tint: 'container' }
};
const CONTAINER_SHAPES = {
  box: '컨테이너', database: '데이터베이스', filesystem: '파일시스템',
  mobile: '모바일 앱', browser: '웹 브라우저', queue: '큐/버스'
};
const VIEW_LABEL = { context: '시스템 컨텍스트', container: '컨테이너', component: '컴포넌트', deployment: '배포' };

function newDoc(name) {
  const d = { format: 'c4studio.desktop', version: 1, name: name || '새 프로젝트', elements: {}, rels: {}, views: {}, meta: { created: Date.now(), updated: Date.now() } };
  const v = { id: uid('v'), type: 'context', scopeId: null, name: '시스템 컨텍스트', placements: {}, order: 0, camera: null };
  d.views[v.id] = v;
  return d;
}

/* normalize an opened doc defensively */
function normalize(raw) {
  const d = newDoc(raw && raw.name);
  d.elements = {}; d.rels = {}; d.views = {};
  if (!raw || typeof raw !== 'object') return d;
  d.name = typeof raw.name === 'string' && raw.name ? raw.name : '새 프로젝트';
  d.meta = Object.assign({ created: Date.now(), updated: Date.now() }, raw.meta || {});
  const E_ = raw.elements || {};
  for (const id in E_) {
    const e = E_[id] || {};
    if (!KIND[e.kind]) continue;
    const idOk = /^[A-Za-z0-9_-]{1,40}$/.test(id) ? id : uid('e');
    d.elements[idOk] = {
      id: idOk, kind: e.kind,
      shape: (e.kind === 'container' && CONTAINER_SHAPES[e.shape]) ? e.shape : (e.kind === 'container' ? 'box' : null),
      name: typeof e.name === 'string' ? e.name.slice(0, 200) : '',
      desc: typeof e.desc === 'string' ? e.desc.slice(0, 600) : '',
      tech: typeof e.tech === 'string' ? e.tech.slice(0, 120) : '',
      external: !!e.external,
      parentId: typeof e.parentId === 'string' ? e.parentId : null,
      ofId: typeof e.ofId === 'string' ? e.ofId : null // for instance -> container
    };
  }
  // drop dangling parents
  for (const id in d.elements) { const p = d.elements[id].parentId; if (p && !d.elements[p]) d.elements[id].parentId = null; }
  const R_ = raw.rels || {};
  for (const id in R_) {
    const r = R_[id] || {};
    if (!d.elements[r.source] || !d.elements[r.target]) continue;
    const idOk = /^[A-Za-z0-9_-]{1,40}$/.test(id) ? id : uid('r');
    d.rels[idOk] = { id: idOk, source: r.source, target: r.target, label: typeof r.label === 'string' ? r.label.slice(0, 200) : '', tech: typeof r.tech === 'string' ? r.tech.slice(0, 120) : '', desc: typeof r.desc === 'string' ? r.desc.slice(0, 400) : '' };
  }
  const V_ = raw.views || {};
  let order = 0;
  for (const id in V_) {
    const v = V_[id] || {};
    if (!['context', 'container', 'component', 'deployment'].includes(v.type)) continue;
    const idOk = /^[A-Za-z0-9_-]{1,40}$/.test(id) ? id : uid('v');
    const pl = {};
    const P = v.placements || {};
    for (const eid in P) {
      if (!d.elements[eid]) continue;
      const p = P[eid] || {};
      pl[eid] = { x: +p.x || 0, y: +p.y || 0, w: clamp(+p.w || 190, 60, 900), h: clamp(+p.h || 110, 40, 700) };
      if (p.auto) pl[eid].auto = true;
    }
    const b = v.boundary;
    d.views[idOk] = { id: idOk, type: v.type, scopeId: (typeof v.scopeId === 'string' && d.elements[v.scopeId]) ? v.scopeId : null, name: typeof v.name === 'string' ? v.name : VIEW_LABEL[v.type], placements: pl, order: order++, camera: v.camera && typeof v.camera === 'object' ? { x: +v.camera.x || 0, y: +v.camera.y || 0, scale: clamp(+v.camera.scale || 1, .2, 3) } : null,
      boundary: b && typeof b === 'object' ? { x: +b.x || 0, y: +b.y || 0, w: clamp(+b.w || 640, 120, 6000), h: clamp(+b.h || 420, 80, 6000) } : null,
      dismissed: Array.isArray(v.dismissed) ? v.dismissed.filter(x => typeof x === 'string' && d.elements[x]) : [],
      hiddenRels: Array.isArray(v.hiddenRels) ? v.hiddenRels.filter(x => typeof x === 'string' && d.rels[x]) : [] };
  }
  // ensure a landscape context view exists
  if (!Object.values(d.views).some(v => v.type === 'context' && v.scopeId == null)) {
    const v = { id: uid('v'), type: 'context', scopeId: null, name: '시스템 컨텍스트', placements: {}, order: -1, camera: null };
    d.views[v.id] = v;
  }
  return d;
}

/* ============================================================
   STATE
   ============================================================ */
let doc = newDoc();
let curViewId = Object.keys(doc.views)[0];
let filePath = null;      // disk path (electron) or null
let dirty = false;
let sel = new Set();      // selected element ids in current view
let selRel = null;        // selected relationship id
let cam = { x: 0, y: 0, scale: 1 };
let theme = localStorage.getItem('c4.theme') || 'light';
let exporting = false;    // true while building an export (no handles/selection)

/* history */
let past = [], future = [];
function snapshot() { return JSON.stringify(doc); }
let _lastSnap = snapshot();
function commit(groupKey) {
  // push previous state; group consecutive same-key edits (e.g. dragging)
  if (groupKey && commit._k === groupKey && past.length) { /* keep baseline */ }
  else past.push(_lastSnap);
  if (past.length > 100) past.shift();
  commit._k = groupKey || null;
  future = [];
  _lastSnap = snapshot();
  setDirty(true);
  doc.meta.updated = Date.now();
}
function undo() { if (!past.length) return; future.push(snapshot()); const s = past.pop(); doc = JSON.parse(s); _lastSnap = s; commit._k = null; afterStructuralChange(); setDirty(true); }
function redo() { if (!future.length) return; past.push(snapshot()); const s = future.pop(); doc = JSON.parse(s); _lastSnap = s; commit._k = null; afterStructuralChange(); setDirty(true); }

function setDirty(d) {
  dirty = d;
  const star = d ? '● ' : '';
  const base = (filePath ? filePath.split(/[\\/]/).pop() : doc.name) || 'C4 Studio';
  FileAPI.setTitle(star + base + ' — C4 Studio');
  const sb = $('#btnSave'); if (sb) { sb.classList.toggle('dirty', !!d); sb.title = d ? '저장되지 않은 변경 사항이 있어요' : '저장'; }
}

/* ============================================================
   VIEW HELPERS
   ============================================================ */
function curView() { return doc.views[curViewId]; }
function landscapeView() { return Object.values(doc.views).find(v => v.type === 'context' && v.scopeId == null); }
function childViewFor(type, scopeId) { return Object.values(doc.views).find(v => v.type === type && v.scopeId === scopeId); }
function childrenOf(pid) { return Object.values(doc.elements).filter(e => e.parentId === pid); }

function ensureChildView(type, scopeId, autoPlaceKind) {
  let v = childViewFor(type, scopeId);
  if (v) return v;
  v = { id: uid('v'), type, scopeId, name: (doc.elements[scopeId] ? doc.elements[scopeId].name + ' · ' : '') + VIEW_LABEL[type], placements: {}, order: Object.keys(doc.views).length, camera: null };
  // auto-place existing children
  const kids = childrenOf(scopeId).filter(e => e.kind === autoPlaceKind);
  layoutGrid(kids, v);
  doc.views[v.id] = v;
  v.dismissed = [];
  boundaryRect(v); syncRelated(v);
  return v;
}
/* ---------- scope boundary (dashed box = the element this view looks inside) ---------- */
function hasBoundary(v) { return !!(v && (v.type === 'container' || v.type === 'component') && v.scopeId && doc.elements[v.scopeId]); }
function isDescendant(id, anc) { let e = doc.elements[id], g = 0; while (e && e.parentId && g++ < 50) { if (e.parentId === anc) return true; e = doc.elements[e.parentId]; } return false; }
function ancestry(id) { const out = []; let e = doc.elements[id], g = 0; while (e && g++ < 50) { out.unshift(e.id); e = e.parentId ? doc.elements[e.parentId] : null; } return out; }
const BPAD = { l: 40, t: 40, r: 40, b: 64 }; // room for the title at the bottom
function innerIds(v) { return Object.keys(v.placements).filter(id => doc.elements[id] && isDescendant(id, v.scopeId)); }
function boundaryRect(v) {
  v = v || curView(); if (!hasBoundary(v)) return null;
  const ins = innerIds(v);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  ins.forEach(id => { const p = v.placements[id]; x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x + p.w); y1 = Math.max(y1, p.y + p.h); });
  if (!v.boundary) v.boundary = ins.length ? { x: x0 - BPAD.l, y: y0 - BPAD.t, w: x1 - x0 + BPAD.l + BPAD.r, h: y1 - y0 + BPAD.t + BPAD.b } : { x: 0, y: 0, w: 720, h: 460 };
  const b = v.boundary;
  if (!ins.length) return { ...b };
  // always grow to contain everything inside
  const nx0 = Math.min(b.x, x0 - BPAD.l), ny0 = Math.min(b.y, y0 - BPAD.t);
  const nx1 = Math.max(b.x + b.w, x1 + BPAD.r), ny1 = Math.max(b.y + b.h, y1 + BPAD.b);
  return { x: nx0, y: ny0, w: nx1 - nx0, h: ny1 - ny0 };
}
/* the element to show for an outside relationship end: the first ancestor of X not shared with the scope */
function outerRep(x, scopeId) {
  const cx = ancestry(x), cs = ancestry(scopeId);
  let i = 0; while (i < cx.length && i < cs.length && cx[i] === cs[i]) i++;
  return i < cx.length ? cx[i] : null; // null: X is the scope or one of its ancestors
}
/* place (or tidy away) the outside elements related to the scope — like C4 container/component diagrams do */
function syncRelated(v) {
  v = v || curView(); if (!hasBoundary(v)) return;
  const S = v.scopeId, need = new Set();
  for (const rid in doc.rels) { // hidden relationships still count: hiding an arrow must not remove the elements it joins
    const r = doc.rels[rid];
    const inA = r.source === S || isDescendant(r.source, S), inB = r.target === S || isDescendant(r.target, S);
    if (inA === inB) continue;
    const rep = outerRep(inA ? r.target : r.source, S);
    if (rep && doc.elements[rep]) need.add(rep);
  }
  // drop auto-placed ones that are no longer related
  for (const id in v.placements) if (v.placements[id].auto && !need.has(id)) delete v.placements[id];
  const B = boundaryRect(v);
  const taken = () => Object.values(v.placements).concat([B]);
  const hits = (r) => taken().some(o => r.x < o.x + o.w + 30 && r.x + r.w + 30 > o.x && r.y < o.y + o.h + 30 && r.y + r.h + 30 > o.y);
  need.forEach(id => {
    if (v.placements[id] || (v.dismissed || []).includes(id)) return;
    const e = doc.elements[id], sz = defaultSize(e);
    // people above the box, everything else to the right (then below, left)
    const tries = [];
    for (let k = 0; k < 12; k++) {
      if (e.kind === 'person') tries.push({ x: B.x + k * (sz.w + 40), y: B.y - sz.h - 90 });
      tries.push({ x: B.x + B.w + 110, y: B.y + k * (sz.h + 40) });
      tries.push({ x: B.x + k * (sz.w + 40), y: B.y + B.h + 90 });
      tries.push({ x: B.x - sz.w - 110, y: B.y + k * (sz.h + 40) });
    }
    const spot = tries.find(t => !hits({ ...t, w: sz.w, h: sz.h })) || tries[0];
    v.placements[id] = { x: Math.round(spot.x), y: Math.round(spot.y), w: sz.w, h: sz.h, auto: true };
  });
}
/* first free slot (row by row) inside the dashed box; if it's full, just below the last row — the box grows */
function freeSpotInBoundary(v, spec) {
  const B = boundaryRect(v), sz = defaultSize({ kind: spec.kind, shape: spec.shape });
  const others = innerIds(v).map(id => v.placements[id]);
  const free = r => !others.some(o => r.x < o.x + o.w + 30 && r.x + r.w + 30 > o.x && r.y < o.y + o.h + 30 && r.y + r.h + 30 > o.y);
  const x0 = B.x + BPAD.l, y0 = B.y + BPAD.t, stepX = sz.w + 50, stepY = sz.h + 50;
  for (let row = 0; row < 30; row++) {
    const y = y0 + row * stepY;
    const inside = y + sz.h <= B.y + B.h - BPAD.b;
    for (let col = 0; col < 12; col++) {
      const x = x0 + col * stepX;
      if (x + sz.w > B.x + B.w - BPAD.r && col > 0) break;
      const r = { x, y, w: sz.w, h: sz.h };
      if (free(r) && (inside || row > 0)) return [x + sz.w / 2, y + sz.h / 2];
    }
  }
  return [B.x + B.w / 2, B.y + B.h + sz.h];
}
/* relationships hidden in one view only (the model keeps them) */
function isRelHidden(v, rid) { return !!(v.hiddenRels && v.hiddenRels.includes(rid)); }
/* is view O the same as V or one of its parents (context → container → component)? */
function isAncestorView(O, V) {
  if (!O || !V) return false;
  if (O.id === V.id) return true;
  if (V.type === 'deployment' || O.type === 'deployment') return false;
  if (O.type === 'context' && O.scopeId == null) return true;
  if (O.type === 'container' && V.type === 'component') { const c = doc.elements[V.scopeId]; return !!c && c.parentId === O.scopeId; }
  return false;
}
function relVisibleIn(v, rid) { return !isRelHidden(v, rid); }
/* parent views of v (context ← container ← component) that exist */
function ancestorViews(v) { v = v || curView(); return Object.values(doc.views).filter(O => O.id !== v.id && isAncestorView(O, v)); }
function hiddenInParents(rids, v) { const ps = ancestorViews(v); return ps.length > 0 && ps.every(O => rids.every(r => isRelHidden(O, r))); }
function toggleRelsInParents(rids) {
  const ps = ancestorViews(); if (!ps.length) return;
  const hide = !hiddenInParents(rids);
  ps.forEach(O => {
    O.hiddenRels = O.hiddenRels || [];
    if (hide) rids.forEach(r => { if (!O.hiddenRels.includes(r)) O.hiddenRels.push(r); });
    else O.hiddenRels = O.hiddenRels.filter(r => !rids.includes(r));
  });
  commit(); afterStructuralChange();
  toast(hide ? `부모 뷰 ${ps.length}곳에서 이 화살표를 숨겼어요.` : '부모 뷰에서 다시 보여줘요.');
}
/* right-click on an arrow */
function relMenu(ev, rid) {
  ev.preventDefault(); ev.stopPropagation();
  selRel = rid; sel.clear(); draw(); renderInspector(); renderTree();
  const rids = edgeRelsFor(rid), items = [{ label: '이 뷰에서 숨기기', act: 'hide' }];
  if (ancestorViews().length) items.push({ label: hiddenInParents(rids) ? '부모 뷰에서 다시 보이기' : '부모 뷰에서 숨기기', act: 'parents' });
  items.push({ sep: true }, { label: '관계 삭제…', act: 'del' });
  const at = { getBoundingClientRect: () => ({ left: ev.clientX, bottom: ev.clientY }) };
  simpleMenu(at, items, it => it.act === 'hide' ? hideRelsInView(rids) : it.act === 'parents' ? toggleRelsInParents(rids) : confirmDeleteRel(rid));
}
function hiddenRelCount(v) { v = v || curView(); return (v.hiddenRels || []).filter(rid => doc.rels[rid]).length; }
/* the drawn arrow that carries a relationship (one arrow can stand for several, e.g. lifted from inside a system) */
function edgeRelsFor(rid) { const ed = viewEdges().find(e => e.rels.includes(rid)); return ed ? ed.rels.slice() : [rid]; }
function hideRelsInView(rids) {
  const v = curView(); v.hiddenRels = v.hiddenRels || [];
  rids.forEach(r => { if (!v.hiddenRels.includes(r)) v.hiddenRels.push(r); });
  if (rids.includes(selRel)) selRel = null;
  commit(); afterStructuralChange();
  const vid = v.id;
  toast('이 뷰에서 화살표를 숨겼어요.', { label: '되돌리기', run: () => showRelsInView(rids, vid) });
}
function showRelsInView(rids, vid) {
  const v = doc.views[vid || curViewId]; if (!v) return;
  v.hiddenRels = (v.hiddenRels || []).filter(r => !rids.includes(r));
  commit(); afterStructuralChange();
}
function showHiddenRels() { const v = curView(); v.hiddenRels = []; commit(); afterStructuralChange(); toast('숨긴 화살표를 모두 다시 보여줘요.'); }
/* the "숨긴 관계" button: list each hidden arrow so it can be brought back one by one */
function openHiddenMenu(anchor) {
  const v = curView(), nm = eid => (doc.elements[eid] && doc.elements[eid].name) || '?';
  const ids = (v.hiddenRels || []).filter(r => doc.rels[r]);
  const items = ids.map(rid => { const r = doc.rels[rid]; return { label: `${nm(r.source)} → ${nm(r.target)}` + (r.label ? `  ·  ${r.label}` : ''), rid }; });
  items.push({ sep: true }, { label: '모두 다시 보이기', all: true });
  simpleMenu(anchor, items, it => { if (it.all) showHiddenRels(); else { showRelsInView([it.rid]); toast('화살표를 다시 보여줘요.'); } });
  const m = document.querySelector('.menu');
  if (m) { // right-align under the button, title on top
    const r = anchor.getBoundingClientRect(); m.style.left = Math.max(8, r.right - m.offsetWidth) + 'px';
    m.insertBefore(Object.assign(document.createElement('div'), { className: 'mtitle', textContent: '눌러서 다시 보이기' }), m.firstChild);
  }
}
function removeFromView(ids) {
  const v = curView(); v.dismissed = v.dismissed || [];
  ids.forEach(id => { delete v.placements[id]; if (!v.dismissed.includes(id)) v.dismissed.push(id); });
}
function contentBounds() {
  const v = curView(); const rects = placedIds().map(id => v.placements[id]);
  const B = boundaryRect(v); if (B) rects.push(B);
  if (!rects.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  rects.forEach(p => { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x + p.w); y1 = Math.max(y1, p.y + p.h); });
  return { x0, y0, x1, y1 };
}
function parentViewId() { const path = crumbPath(); return path.length > 1 ? path[path.length - 2].viewId : null; }

function layoutGrid(els, v) {
  const cols = Math.max(1, Math.ceil(Math.sqrt(els.length)));
  els.forEach((e, i) => {
    const col = i % cols, row = Math.floor(i / cols);
    const s = defaultSize(e);
    v.placements[e.id] = { x: 80 + col * 300, y: 80 + row * 240, w: s.w, h: s.h };
  });
}

function switchView(id, keepSelection) {
  if (!doc.views[id]) return;
  // save camera of old
  if (doc.views[curViewId]) doc.views[curViewId].camera = { x: cam.x, y: cam.y, scale: cam.scale };
  curViewId = id;
  const v = curView();
  syncRelated(v);
  if (v.camera) cam = { x: v.camera.x, y: v.camera.y, scale: v.camera.scale };
  else { cam = { x: 0, y: 0, scale: 1 }; fitView(); }
  if (!keepSelection) { sel.clear(); selRel = null; }
  afterStructuralChange();
}

/* breadcrumb path for current view */
function crumbPath() {
  const v = curView();
  if (v.type === 'deployment') return [{ label: '배포: ' + v.name, viewId: v.id, cur: true }];
  const path = [];
  const land = landscapeView();
  path.push({ label: '시스템 컨텍스트', viewId: land.id, cur: v.type === 'context' });
  if (v.type === 'container' || v.type === 'component') {
    // find system scope
    let sysId = v.type === 'container' ? v.scopeId : (doc.elements[v.scopeId] ? doc.elements[v.scopeId].parentId : null);
    if (sysId && doc.elements[sysId]) {
      const cv = childViewFor('container', sysId);
      path.push({ label: doc.elements[sysId].name || '시스템', viewId: cv ? cv.id : null, cur: v.type === 'container', makeType: 'container', scopeId: sysId });
    }
  }
  if (v.type === 'component') {
    const contId = v.scopeId;
    if (contId && doc.elements[contId]) path.push({ label: doc.elements[contId].name || '컨테이너', viewId: v.id, cur: true });
  }
  return path;
}

/* ============================================================
   RENDER — breadcrumb, palette, tree, inspector, canvas
   ============================================================ */
function afterStructuralChange() {
  syncRelated();
  $('#projName').value = doc.name;
  renderCrumbs(); renderPalette(); renderTree(); renderInspector(); draw();
}

/* ---------- top: 설계 | 배포 tabs, and the nav bar under it ---------- */
let lastDesignViewId = null, lastDeployViewId = null;
const CHEV = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>';
const PLUS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';
function deployViews() { return Object.values(doc.views).filter(v => v.type === 'deployment').sort((a, b) => (a.order || 0) - (b.order || 0)); }
function isDeployMode() { return curView().type === 'deployment'; }
function goDesign() {
  if (!isDeployMode()) return;
  switchView(lastDesignViewId && doc.views[lastDesignViewId] ? lastDesignViewId : landscapeView().id);
}
function goDeploy() {
  if (isDeployMode()) return;
  const deps = deployViews();
  if (!deps.length) { newDeploymentView(); return; }
  switchView(lastDeployViewId && doc.views[lastDeployViewId] ? lastDeployViewId : deps[0].id);
}
function renderCrumbs() {
  const v = curView(), dep = v.type === 'deployment';
  if (dep) lastDeployViewId = v.id; else lastDesignViewId = v.id;
  $('#tabDesign').classList.toggle('on', !dep); $('#tabDesign').setAttribute('aria-selected', String(!dep));
  $('#tabDeploy').classList.toggle('on', dep); $('#tabDeploy').setAttribute('aria-selected', String(dep));
  const nav = $('#navbar'); nav.innerHTML = '';
  const add = (tag, cls, html) => { const n = document.createElement(tag); if (cls) n.className = cls; if (html != null) n.innerHTML = html; nav.appendChild(n); return n; };
  if (!dep) {
    // breadcrumb: 시스템 컨텍스트 › 결제 시스템 › API 서버
    const path = crumbPath();
    path.forEach((p, i) => {
      if (i) add('span', 'navSep', CHEV);
      const b = add('button', 'navCrumb' + (p.cur ? ' cur' : ''));
      b.textContent = p.label; b.title = p.cur ? '현재 뷰' : p.label + '(으)로 이동';
      if (p.cur) b.setAttribute('aria-current', 'page');
      b.onclick = () => {
        if (p.cur) return;
        if (p.viewId) switchView(p.viewId);
        else if (p.makeType) switchView(ensureChildView(p.makeType, p.scopeId, p.makeType === 'container' ? 'container' : 'component').id);
      };
    });
    add('span', 'navTag', VIEW_LABEL[v.type] + ' 뷰');
  } else {
    // deployment views as tabs
    deployViews().forEach(dv => {
      const b = add('button', 'navChip' + (dv.id === v.id ? ' cur' : ''));
      b.textContent = dv.name || '배포'; b.title = '더블클릭: 이름 바꾸기 · 우클릭: 메뉴';
      b.onclick = () => { if (dv.id !== curViewId) switchView(dv.id); };
      b.ondblclick = () => renameDeployView(dv.id);
      b.oncontextmenu = (ev) => { ev.preventDefault(); simpleMenu(b, [{ label: '이름 바꾸기', act: 'rename' }, { label: '배포 뷰 삭제', act: 'del' }], it => it.act === 'rename' ? renameDeployView(dv.id) : confirmDeleteDeployView(dv.id)); };
    });
    const nb = add('button', 'navAdd', PLUS + '<span>새 배포 뷰</span>'); nb.onclick = newDeploymentView;
  }
  const hidden = hiddenRelCount(v);
  if (hidden) {
    add('span', 'spacer');
    const hb = add('button', 'navHidden', `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3l18 18"/><path d="M10.6 5.1A10 10 0 0 1 12 5c5 0 9 4.5 10 7a13 13 0 0 1-3.1 4.2M6.6 6.6A13 13 0 0 0 2 12c1 2.5 5 7 10 7a9.7 9.7 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>숨긴 화살표 ${hidden}개<svg class="caret" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>`);
    hb.title = '숨긴 화살표 목록 — 골라서 다시 보이기'; hb.onclick = () => openHiddenMenu(hb);
  }
}
function renameDeployView(id) {
  const v = doc.views[id]; if (!v) return;
  modalPrompt('배포 뷰 이름 바꾸기', '뷰 이름', v.name, name => { if (!name) return false; v.name = name.slice(0, 80); commit(); renderCrumbs(); return true; });
}
function confirmDeleteDeployView(id) {
  const v = doc.views[id]; if (!v) return;
  // deployment-only elements (nodes / instances) that live in no other view go with it
  const orphans = Object.keys(v.placements).filter(eid => doc.elements[eid] && KIND[doc.elements[eid].kind].lvl === 'dep' && viewsUsing(eid) === 1);
  const body = `“${v.name}” 뷰를 삭제할까요?` + (orphans.length ? `\n이 뷰에만 있는 배포 노드·인스턴스 ${orphans.length}개도 함께 삭제돼요.` : '');
  openModal(`<h2>배포 뷰 삭제</h2><p style="white-space:pre-line;color:var(--mute);line-height:1.6">${esc(body)}</p>
    <div class="mrow"><button id="mCancel">취소</button><button class="danger" id="mOk">삭제</button></div><p class="mkeys">Enter 삭제 · Esc 취소</p>`);
  $('#mOk').onclick = () => {
    closeModal();
    orphans.forEach(eid => delete doc.elements[eid]);
    for (const rid in doc.rels) { const r = doc.rels[rid]; if (!doc.elements[r.source] || !doc.elements[r.target]) delete doc.rels[rid]; }
    delete doc.views[id];
    const rest = deployViews();
    curViewId = rest.length ? rest[0].id : (lastDesignViewId && doc.views[lastDesignViewId] ? lastDesignViewId : landscapeView().id);
    sel.clear(); selRel = null; commit(); switchView(curViewId); toast('배포 뷰를 삭제했어요. (Ctrl+Z로 되돌리기)');
  };
  $('#mCancel').onclick = closeModal; $('#mOk').focus();
}

function newDeploymentView() {
  modalPrompt('새 배포 뷰', '뷰 이름', '배포', (name) => {
    const v = { id: uid('v'), type: 'deployment', scopeId: null, name: name || '배포', placements: {}, order: Object.keys(doc.views).length, camera: null };
    doc.views[v.id] = v; commit(); switchView(v.id); toast('배포 뷰를 만들었어요.');
    return true;
  });
}

/* lightweight popup menu */
function simpleMenu(anchor, items, onPick) {
  closeMenus();
  const m = document.createElement('div'); m.className = 'ov'; m.style.background = 'transparent'; m.dataset.menu = '1';
  const box = document.createElement('div');
  const r = anchor.getBoundingClientRect();
  box.className = 'menu'; box.style.left = Math.min(r.left, innerWidth - 240) + 'px'; box.style.top = (r.bottom + 6) + 'px';
  items.forEach(it => {
    if (it.sep) { const s = document.createElement('div'); s.className = 'msep'; box.appendChild(s); return; }
    const b = document.createElement('button'); b.textContent = it.label;
    b.onclick = () => { closeMenus(); onPick(it); };
    box.appendChild(b);
  });
  m.appendChild(box); m.onclick = (e) => { if (e.target === m) closeMenus(); };
  document.body.appendChild(m);
}
function closeMenus() { $$('[data-menu]').forEach(m => m.remove()); }

/* ---------- palette ---------- */
function paletteFor(type) {
  if (type === 'context') return [{ kind: 'person' }, { kind: 'system' }, { kind: 'system', external: true, label: '외부 시스템' }];
  if (type === 'container') return Object.keys(CONTAINER_SHAPES).map(sh => ({ kind: 'container', shape: sh, label: CONTAINER_SHAPES[sh] })).concat([{ kind: 'person', external: true, label: '사람' }, { kind: 'system', external: true, label: '외부 시스템' }]);
  if (type === 'component') return [{ kind: 'component' }, { kind: 'container', shape: 'box', label: '컨테이너' }, { kind: 'system', external: true, label: '외부 시스템' }];
  if (type === 'deployment') return [{ kind: 'node' }, { kind: 'infra' }, { kind: 'instance' }];
  return [];
}
function renderPalette() {
  const v = curView(); const pal = $('#palette'); pal.innerHTML = '';
  $('#palTitle').textContent = VIEW_LABEL[v.type] + ' 뷰 · 요소 추가';
  paletteFor(v.type).forEach(spec => {
    const d = document.createElement('div'); d.className = 'pItem'; d.draggable = true;
    const lab = spec.label || KIND[spec.kind].label;
    const ic = document.createElementNS(SVGNS, 'svg'); ic.setAttribute('viewBox', '0 0 24 24'); ic.appendChild(paletteIcon(spec));
    d.appendChild(ic); d.appendChild(Object.assign(document.createElement('span'), { textContent: lab }));
    d.title = '끌어다 놓거나 클릭해서 추가';
    d.addEventListener('dragstart', e => { e.dataTransfer.setData('text/c4', JSON.stringify(spec)); e.dataTransfer.effectAllowed = 'copy'; d.classList.add('drag'); });
    d.addEventListener('dragend', () => d.classList.remove('drag'));
    d.addEventListener('click', () => {
      let c = toWorld(VB.w / 2, VB.h / 2);
      const inner = hasBoundary(v) && !spec.external && spec.kind === (v.type === 'container' ? 'container' : 'component');
      if (inner) { createElementFromSpec(spec, ...freeSpotInBoundary(v, spec)); return; }
      createElementFromSpec(spec, c.x + (Math.random() * 40 - 20), c.y + (Math.random() * 40 - 20));
    });
    pal.appendChild(d);
  });
  const hints = {
    context: '사람과 시스템을 끌어다 놓으세요. 시스템을 더블클릭하면 안(컨테이너)으로 들어가요.',
    container: '점선 박스 안에 컨테이너를 놓으세요. 컨테이너를 더블클릭하면 컴포넌트로 들어가요.',
    component: '점선 박스 안에 컴포넌트를 놓으세요.',
    deployment: '배포 노드를 놓고 그 위에 컨테이너 인스턴스를 올리세요. 컨테이너 간 관계가 자동으로 그려져요.'
  };
  const tips = [hints[v.type]];
  if (hasBoundary(v)) tips.push('점선 박스: 테두리를 끌어 옮기고, 더블클릭하면 상위 뷰로 돌아가요.');
  tips.push('관계: 요소 가장자리의 점을 다른 요소로 끌어다 놓으세요 (Alt+드래그도 돼요).');
  $('#palHintText').innerHTML = tips.filter(Boolean).map(t => `<li>${esc(t)}</li>`).join('');
  applyHintVisibility();
}
function paletteIcon(spec) {
  const g = document.createElementNS(SVGNS, 'g'); g.setAttribute('fill', 'none'); g.setAttribute('stroke', 'currentColor'); g.setAttribute('stroke-width', '1.7');
  const add = (t, a) => g.appendChild(E(t, a));
  if (spec.kind === 'person') { add('circle', { cx: 12, cy: 7, r: 3.2 }); add('path', { d: 'M5.5 19c0-3.6 3-6 6.5-6s6.5 2.4 6.5 6' }); }
  else if (spec.shape === 'database') { add('ellipse', { cx: 12, cy: 6, rx: 7, ry: 2.6 }); add('path', { d: 'M5 6v12c0 1.4 3.1 2.6 7 2.6s7-1.2 7-2.6V6' }); }
  else if (spec.shape === 'filesystem') { add('path', { d: 'M3 7h6l2 2h10v10H3z' }); }
  else if (spec.shape === 'mobile') { add('rect', { x: 7, y: 3, width: 10, height: 18, rx: 2 }); add('line', { x1: 10, y1: 18, x2: 14, y2: 18 }); }
  else if (spec.shape === 'browser') { add('rect', { x: 3, y: 5, width: 18, height: 14, rx: 2 }); add('line', { x1: 3, y1: 9, x2: 21, y2: 9 }); add('circle', { cx: 6, cy: 7, r: .6 }); }
  else if (spec.shape === 'queue') { add('path', { d: 'M4 8c0-1.4 3.6-2 8-2s8 .6 8 2v8c0 1.4-3.6 2-8 2s-8-.6-8-2z' }); add('path', { d: 'M4 8c0 1.4 3.6 2 8 2s8-.6 8-2' }); }
  else if (spec.kind === 'node') { add('rect', { x: 3, y: 4, width: 18, height: 16, rx: 2, 'stroke-dasharray': '3 2' }); }
  else if (spec.kind === 'infra') { add('rect', { x: 4, y: 7, width: 16, height: 11, rx: 2 }); add('line', { x1: 8, y1: 11, x2: 16, y2: 11 }); }
  else if (spec.kind === 'instance') { add('rect', { x: 4, y: 5, width: 16, height: 14, rx: 2 }); add('line', { x1: 4, y1: 9, x2: 20, y2: 9 }); }
  else { add('rect', { x: 3.5, y: 5, width: 17, height: 14, rx: 2 }); if (spec.kind === 'component') add('line', { x1: 3.5, y1: 9, x2: 7, y2: 9 }); }
  return g;
}

/* ---------- element tree ---------- */
function viewsUsing(eid) { return Object.values(doc.views).filter(v => v.placements[eid]).length; }
let hintsHidden = false; try { hintsHidden = localStorage.getItem('c4.hints') === 'off'; } catch (_) {}
function applyHintVisibility() { $('#palHint').hidden = hintsHidden; $('#hintOpen').hidden = !hintsHidden; }
function setHints(show) { hintsHidden = !show; try { localStorage.setItem('c4.hints', show ? 'on' : 'off'); } catch (_) {} applyHintVisibility(); }

/* ---------- 구조 tree: model outline that doubles as navigation ---------- */
const collapsed = new Set();
const ICON_OPEN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6"/><path d="M20 4l-8 8"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>';
const ICON_CTX = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="8.5" stroke-dasharray="3 3"/></svg>';
const ICON_CHEV = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>';
/* the view an element "lives" in (where clicking it in the tree should take you) */
function homeViewFor(e) {
  if (e.kind === 'person' || e.kind === 'system') return landscapeView().id;
  if (e.kind === 'container' && e.parentId && doc.elements[e.parentId]) return ensureChildView('container', e.parentId, 'container').id;
  if (e.kind === 'component' && e.parentId && doc.elements[e.parentId]) return ensureChildView('component', e.parentId, 'component').id;
  const dv = Object.values(doc.views).find(v => v.type === 'deployment' && v.placements[e.id]);
  return dv ? dv.id : null;
}
function revealInView(id) {
  const p = curView().placements[id]; if (!p) return;
  const sx = cam.x + (p.x + p.w / 2) * cam.scale, sy = cam.y + (p.y + p.h / 2) * cam.scale;
  if (sx < 40 || sy < 40 || sx > VB.w - 40 || sy > VB.h - 40) { cam.x = VB.w / 2 - (p.x + p.w / 2) * cam.scale; cam.y = VB.h / 2 - (p.y + p.h / 2) * cam.scale; }
  draw();
}
function renderTree() {
  const t = $('#tree'); t.innerHTML = '';
  const v = curView();
  const q = ($('#treeSearch').value || '').trim().toLowerCase();
  const match = e => !q || (e.name || '').toLowerCase().includes(q) || (e.tech || '').toLowerCase().includes(q) || (e.desc || '').toLowerCase().includes(q);
  const systems = Object.values(doc.elements).filter(e => e.kind === 'system');
  const people = Object.values(doc.elements).filter(e => e.kind === 'person');
  const deploy = Object.values(doc.elements).filter(e => ['node', 'infra', 'instance'].includes(e.kind));

  const searching = !!q;
  const subtreeMatch = e => match(e) || childrenOf(e.id).some(subtreeMatch);
  const group = (title) => { const g = document.createElement('div'); g.className = 'tgroup'; g.textContent = title; t.appendChild(g); };
  const el = (tag, cls, html) => { const n = document.createElement(tag); if (cls) n.className = cls; if (html != null) n.innerHTML = html; return n; };

  // root: 시스템 컨텍스트 (always one click away)
  const land = landscapeView();
  const root = el('div', 'tnode troot' + (v.id === land.id ? ' scope' : ''));
  root.appendChild(el('span', 'ticon', ICON_CTX));
  root.appendChild(Object.assign(el('span', 'tname'), { textContent: '시스템 컨텍스트' }));
  if (v.id === land.id) root.appendChild(Object.assign(el('span', 'tnow'), { textContent: '보는 중' }));
  root.title = '시스템 컨텍스트 뷰로 이동';
  root.onclick = () => { if (curViewId !== land.id) switchView(land.id); };
  t.appendChild(root);

  const row = (e, depth) => {
    if (!subtreeMatch(e)) return;
    const kids = childrenOf(e.id).filter(k => k.kind === 'container' || k.kind === 'component');
    const drillable = e.kind === 'system' || e.kind === 'container';
    const isScope = v.scopeId === e.id && v.type !== 'deployment';
    const inView = !!v.placements[e.id] || isScope;
    const d = el('div', 'tnode' + (sel.has(e.id) ? ' sel' : '') + (isScope ? ' scope' : '') + (inView ? '' : ' off'));
    d.style.paddingLeft = (8 + depth * 16) + 'px';
    const open = kids.length && (searching || !collapsed.has(e.id));
    const tw = el('button', 'ttwist' + (kids.length ? '' : ' none') + (open ? ' open' : ''), ICON_CHEV);
    tw.tabIndex = -1; tw.title = open ? '접기' : '펼치기';
    tw.onclick = ev => { ev.stopPropagation(); if (!kids.length) return; collapsed.has(e.id) ? collapsed.delete(e.id) : collapsed.add(e.id); renderTree(); };
    d.appendChild(tw);
    const dot = el('span', 'tdot'); dot.style.background = tintColor(e); d.appendChild(dot);
    d.appendChild(Object.assign(el('span', 'tname'), { textContent: e.name || '(이름 없음)' }));
    if (isScope) d.appendChild(Object.assign(el('span', 'tnow'), { textContent: '보는 중' }));
    else if (!viewsUsing(e.id)) d.appendChild(Object.assign(el('span', 'tbadge'), { textContent: '미사용', title: '어느 다이어그램에도 놓이지 않은 요소예요' }));
    if (drillable && !isScope) {
      const ob = el('button', 'topen', ICON_OPEN); ob.title = (e.kind === 'system' ? '컨테이너' : '컴포넌트') + ' 뷰 열기';
      ob.onclick = ev => { ev.stopPropagation(); drillInto(e.id); };
      d.appendChild(ob);
    }
    d.title = isScope ? '지금 이 요소의 안을 보고 있어요' : inView ? '클릭: 선택 · 더블클릭: 안으로' : '클릭: 이 요소가 있는 뷰로 이동';
    d.onclick = () => { if (isDoubleDown('tree:' + e.id) && drillable) { drillInto(e.id); return; } selectFromTree(e.id); };
    t.appendChild(d);
    if (open) kids.forEach(k => row(k, depth + 1));
  };
  const shown = systems.filter(subtreeMatch).length + people.filter(match).length;
  systems.forEach(s => row(s, 1));
  people.forEach(p => row(p, 1));
  if (deploy.length && deploy.some(match)) { group('배포'); deploy.forEach(p => row(p, 1)); }
  if (!systems.length && !people.length && !deploy.length) t.appendChild(Object.assign(el('div', 'tempty'), { textContent: '아직 요소가 없어요. 위에서 요소를 캔버스로 끌어다 놓으세요.' }));
  else if (searching && !shown && !deploy.some(match)) t.appendChild(Object.assign(el('div', 'tempty'), { textContent: '검색 결과가 없어요.' }));
}
function selectFromTree(eid) {
  const e = doc.elements[eid]; if (!e) return;
  const v = curView();
  if (v.scopeId === eid && v.type !== 'deployment') return; // that's the dashed box you're in
  if (v.placements[eid]) { sel = new Set([eid]); selRel = null; renderInspector(); renderTree(); revealInView(eid); return; }
  // not here → jump to where it lives
  const home = homeViewFor(e);
  if (home && doc.views[home] && doc.views[home].placements[eid]) {
    switchView(home); sel = new Set([eid]); selRel = null; renderInspector(); renderTree(); revealInView(eid); return;
  }
  // nowhere to show it: select so the inspector can offer "이 뷰에 추가"
  sel = new Set([eid]); selRel = null; renderInspector(); renderTree();
}

/* ---------- colors (official C4 palette — fixed across themes, like the web version) ---------- */
function cssVar(n) { return getComputedStyle(document.documentElement).getPropertyValue(n).trim(); }
const C4 = {
  person:    { fill: '#08427B', stroke: '#073763', text: '#ffffff', ext: '#686868' },
  system:    { fill: '#1168BD', stroke: '#0B4884', text: '#ffffff', ext: '#8A8A8A' },
  container: { fill: '#438DD5', stroke: '#3C7FC0', text: '#ffffff', ext: '#8A8A8A' },
  component: { fill: '#85BBF0', stroke: '#5F9BD8', text: '#0a2540', ext: '#CCCCCC' },
  instance:  { fill: '#438DD5', stroke: '#3C7FC0', text: '#ffffff', ext: '#8A8A8A' }
};
const EDGE = '#707070', PINK = '#ff5c8a';
function palette(e) {
  const p = C4[e.kind] || C4.container;
  if (e.external) return { fill: p.ext, stroke: '#6f6f6f', text: e.kind === 'component' ? '#000000' : '#ffffff' };
  return { fill: p.fill, stroke: p.stroke, text: p.text };
}
function tintColor(e) { // small dot in the tree
  if (e.kind === 'node' || e.kind === 'infra') return '#8a8a8a';
  return palette(e).fill;
}
function typeText(e) {
  if (e.kind === 'node') return `[Deployment Node${e.tech ? ': ' + e.tech : ''}]`;
  if (e.kind === 'infra') return `[Infrastructure Node${e.tech ? ': ' + e.tech : ''}]`;
  if (e.kind === 'instance') { const c = e.ofId && doc.elements[e.ofId]; return `[Container${c && c.tech ? ': ' + c.tech : ''}]`; }
  if (e.kind === 'container') return `[Container${e.tech ? ': ' + e.tech : ''}]`;
  if (e.kind === 'component') return `[Component${e.tech ? ': ' + e.tech : ''}]`;
  if (e.kind === 'system') return `[${e.external ? 'External System' : 'Software System'}]`;
  if (e.kind === 'person') return `[${e.external ? 'External Person' : 'Person'}]`;
  return '';
}
function clip1(t, maxW, font) { _mc.font = font; t = String(t || ''); if (_mc.measureText(t).width <= maxW) return t; while (t.length && _mc.measureText(t + '…').width > maxW) t = t.slice(0, -1); return t + '…'; }

/* ============================================================
   CANVAS
   ============================================================ */
const svg = $('#svg'); const stage = $('#stage');
let VB = { w: 1200, h: 800 };
function resize() { const r = stage.getBoundingClientRect(); VB.w = r.width; VB.h = r.height; svg.setAttribute('viewBox', `0 0 ${VB.w} ${VB.h}`); draw(); if (linking) drawLinkPreview(); }
function toWorld(px, py) { return { x: (px - cam.x) / cam.scale, y: (py - cam.y) / cam.scale }; }

/* which element ids are shown in current view */
function placedIds() { return Object.keys(curView().placements).filter(id => doc.elements[id]); }

/* elevate an element to the nearest ancestor that is placed in the view */
function elevate(eid, placedSet) {
  let cur = eid, guard = 0;
  while (cur && guard++ < 50) {
    if (placedSet.has(cur)) return cur;
    const e = doc.elements[cur]; cur = e ? e.parentId : null;
  }
  return null;
}

/* compute edges to draw for current view (with elevation) */
function viewEdges() {
  const v = curView();
  const placed = new Set(placedIds());
  const agg = new Map(); // "a|b" -> {from,to,labels:Set,rels:[]}
  if (v.type === 'deployment') {
    // map container relationships onto placed instances
    const instByContainer = {};
    placed.forEach(id => { const e = doc.elements[id]; if (e && e.kind === 'instance' && e.ofId) (instByContainer[e.ofId] = instByContainer[e.ofId] || []).push(id); });
    for (const rid in doc.rels) {
      if (isRelHidden(v, rid)) continue;
      const r = doc.rels[rid];
      const a = instByContainer[r.source], b = instByContainer[r.target];
      if (a && b) a.forEach(x => b.forEach(y => { if (x !== y) pushEdge(agg, x, y, r); }));
    }
  } else {
    const S = hasBoundary(v) ? v.scopeId : null;
    if (S) placed.add(S); // the dashed boundary stands in for the scope element
    for (const rid in doc.rels) {
      if (!relVisibleIn(v, rid)) continue;
      const r = doc.rels[rid];
      const a = elevate(r.source, placed), b = elevate(r.target, placed);
      if (!a || !b || a === b) continue;
      if (S && ((a === S && isDescendant(b, S)) || (b === S && isDescendant(a, S)))) continue; // inside → own boundary
      pushEdge(agg, a, b, r);
    }
  }
  const out = [...agg.values()];
  out.forEach(e => { e.twoWay = agg.has(e.to + '|' + e.from); });
  return out;
}
function pushEdge(agg, from, to, r) {
  const key = from + '|' + to;
  let o = agg.get(key); if (!o) { o = { from, to, labels: [], techs: [], rels: [] }; agg.set(key, o); }
  if (r.label && !o.labels.includes(r.label)) o.labels.push(r.label);
  const tech = (r.tech || '').trim(); if (tech && !o.techs.includes(tech)) o.techs.push(tech);
  o.rels.push(r.id);
}

function draw() {
  while (svg.firstChild) svg.removeChild(svg.firstChild);
  // defs: grid + arrow
  const defs = E('defs');
  const pat = E('pattern', { id: 'grid', width: 26 * cam.scale, height: 26 * cam.scale, patternUnits: 'userSpaceOnUse', x: cam.x, y: cam.y });
  pat.appendChild(E('path', { d: `M ${26 * cam.scale} 0 L 0 0 0 ${26 * cam.scale}`, fill: 'none', stroke: cssVar('--grid'), 'stroke-width': 1 }));
  defs.appendChild(pat);
  const mk = E('marker', { id: 'arrow', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' });
  mk.appendChild(E('path', { d: 'M0 0 L10 5 L0 10 z', fill: EDGE })); defs.appendChild(mk);
  const mk2 = E('marker', { id: 'arrowPink', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' });
  mk2.appendChild(E('path', { d: 'M0 0 L10 5 L0 10 z', fill: PINK })); defs.appendChild(mk2);
  svg.appendChild(defs);
  svg.appendChild(E('rect', { x: 0, y: 0, width: VB.w, height: VB.h, fill: 'url(#grid)' }));

  const root = E('g', { transform: `translate(${cam.x},${cam.y}) scale(${cam.scale})` });
  svg.appendChild(root);

  const v = curView();
  const placed = placedIds();
  // scope boundary (behind edges and nodes)
  if (hasBoundary(v)) drawBoundary(root, v);
  // edges first
  const edgeLayer = E('g'); root.appendChild(edgeLayer);
  const labelLayer = E('g');
  viewEdges().forEach(ed => drawEdge(edgeLayer, ed, labelLayer));
  // nodes
  placed.forEach(id => drawNode(root, id));
  root.appendChild(labelLayer); // relationship labels sit on top so short edges don't hide them under nodes

  // empty hint
  const eh = $('#emptyHint');
  if (!placed.length) { eh.hidden = false; eh.firstElementChild.textContent = curView().type === 'deployment' ? '배포 노드를 왼쪽에서 끌어다 놓으세요.' : '왼쪽에서 요소를 캔버스로 끌어다 놓으면 모델에 추가됩니다.'; }
  else eh.hidden = true;

  $('#zVal').textContent = Math.round(cam.scale * 100) + '%';
}

function nodeRect(id) { const v = curView(); if (hasBoundary(v) && id === v.scopeId) return boundaryRect(v); return v.placements[id]; }
function center(id) { const p = nodeRect(id); return { x: p.x + p.w / 2, y: p.y + p.h / 2 }; }

function drawEdge(layer, ed, labelLayer) {
  const lab_ = labelLayer || layer;
  const a = nodeRect(ed.from), b = nodeRect(ed.to); if (!a || !b) return;
  const c1 = { x: a.x + a.w / 2, y: a.y + a.h / 2 }, c2 = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  let p1 = edgePoint(a, c1, c2), p2 = edgePoint(b, c2, c1);
  const len = Math.hypot(p2.x - p1.x, p2.y - p1.y) || 1, ux = (p2.x - p1.x) / len, uy = (p2.y - p1.y) / len;
  if (ed.twoWay) { const o = 9; p1 = { x: p1.x - uy * o, y: p1.y + ux * o }; p2 = { x: p2.x - uy * o, y: p2.y + ux * o }; }
  p2 = { x: p2.x - ux * 3, y: p2.y - uy * 3 }; // leave a hair of space before the target border
  const selected = selRel && ed.rels.includes(selRel);
  // transparent hit line for easier clicking
  const hit = E('line', { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, stroke: 'transparent', 'stroke-width': 14 });
  hit.style.cursor = 'pointer';
  hit.addEventListener('mousedown', e => { if (e.button !== 0) return; e.stopPropagation(); selRel = ed.rels[0]; sel.clear(); draw(); renderInspector(); });
  hit.addEventListener('contextmenu', e => relMenu(e, ed.rels[0]));
  layer.appendChild(hit);
  const line = E('line', { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, stroke: selected ? PINK : EDGE, 'stroke-width': selected ? 2.2 : 1.6, 'marker-end': selected ? 'url(#arrowPink)' : 'url(#arrow)' });
  line.style.pointerEvents = 'none';
  layer.appendChild(line);
  const lab = ed.labels.join(', '), tech = ed.techs.length ? '[' + ed.techs.join(', ') + ']' : '';
  if (lab || tech) {
    // two-way pairs: put each label nearer its own source and nudge it to its own side so they don't stack
    const t = ed.twoWay ? .36 : .5, side = ed.twoWay ? 14 : 0;
    const mx = p1.x + (p2.x - p1.x) * t - uy * side, my = p1.y + (p2.y - p1.y) * t + ux * side;
    // C4 style: description (bold) on top, [technology] (smaller, muted) below
    const rows = [];
    if (lab) wrap(lab, 170, '600 12px Pretendard').slice(0, 2).forEach(t => rows.push({ t, font: '600 12px Pretendard', size: 12, weight: 600, fill: '#333', lh: 15 }));
    if (tech) rows.push({ t: clip1(tech, 190, '400 11px Pretendard'), font: '400 11px Pretendard', size: 11, weight: 400, fill: '#666', lh: 14 });
    const w = Math.min(Math.max(...rows.map(r => { _mc.font = r.font; return _mc.measureText(r.t).width; })) + 14, 220);
    const h = rows.reduce((a, r) => a + r.lh, 0) + 8;
    lab_.appendChild(E('rect', { x: mx - w / 2, y: my - h / 2, width: w, height: h, rx: 6, fill: '#fbfcfe', stroke: '#e3e8ef', 'pointer-events': 'none' }));
    let y = my - h / 2 + 4;
    rows.forEach(r => { y += r.lh; const txt = E('text', { x: mx, y: y - 3, 'text-anchor': 'middle', 'font-size': r.size, 'font-weight': r.weight, fill: r.fill, 'pointer-events': 'none' }); txt.textContent = r.t; lab_.appendChild(txt); });
  }
}
function edgePoint(r, from, to) {
  const dx = to.x - from.x, dy = to.y - from.y;
  if (!dx && !dy) return from;
  const hw = r.w / 2, hh = r.h / 2;
  const sx = dx === 0 ? Infinity : hw / Math.abs(dx), sy = dy === 0 ? Infinity : hh / Math.abs(dy);
  const s = Math.min(sx, sy);
  return { x: from.x + dx * s, y: from.y + dy * s };
}

function drawBoundary(root, v) {
  const B = boundaryRect(v), e = doc.elements[v.scopeId];
  const g = E('g', { class: 'boundary' + (linking && linking.to === v.scopeId ? ' target' : '') });
  const ink = cssVar('--seed-color-fg-neutral') || '#222', mute = cssVar('--seed-color-fg-neutral-muted') || '#555';
  g.appendChild(E('rect', { x: B.x, y: B.y, width: B.w, height: B.h, rx: 6, fill: 'none', stroke: '#8a8a8a', 'stroke-width': 1.5, 'stroke-dasharray': '8 5', 'pointer-events': 'none' }));
  // fat invisible border = grab area (interior stays click-through so canvas panning still works)
  const grab = exporting ? null : E('rect', { x: B.x, y: B.y, width: B.w, height: B.h, rx: 6, fill: 'none', stroke: 'transparent', 'stroke-width': 14, class: 'bgrab' });
  if (grab) g.appendChild(grab);
  const typ = e.kind === 'system' ? (e.external ? '[External System]' : '[Software System]') : `[Container${e.tech ? ': ' + e.tech : ''}]`;
  const t1 = E('text', { x: B.x + 14, y: B.y + B.h - 30, 'font-size': 15, 'font-weight': 700, fill: ink, class: 'btitle' }); t1.textContent = clip1(e.name || '(이름 없음)', B.w - 28, '700 15px Pretendard');
  const t2 = E('text', { x: B.x + 14, y: B.y + B.h - 12, 'font-size': 12, fill: mute, class: 'btitle' }); t2.textContent = typ;
  g.appendChild(t1); g.appendChild(t2);
  if (!exporting) { // editing handles only on screen — their look comes from app CSS, which exports don't carry
    const rz = E('rect', { x: B.x + B.w - 7, y: B.y + B.h - 7, width: 14, height: 14, rx: 3, class: 'bresize' });
    g.appendChild(rz);
    [grab, t1, t2].forEach(n => n.addEventListener('mousedown', ev => startBoundaryDrag(ev, 'move')));
    rz.addEventListener('mousedown', ev => startBoundaryDrag(ev, 'resize'));
  }
  root.appendChild(g);
}
let bdrag = null, lastDown = null;
function isDoubleDown(key) {
  const now = Date.now(), dbl = lastDown && lastDown.key === key && now - lastDown.t < 400;
  lastDown = dbl ? null : { key, t: now }; return dbl;
}
function startBoundaryDrag(ev, mode) {
  if (ev.button !== 0) return;
  ev.stopPropagation(); ev.preventDefault(); closeMenus();
  const v = curView();
  if (mode === 'move' && isDoubleDown('__boundary')) { const pv = parentViewId(); if (pv) switchView(pv); return; }
  if (ev.altKey && mode === 'move') return startLink(ev, v.scopeId);
  const r = stage.getBoundingClientRect();
  const B = boundaryRect(v); v.boundary = { ...B };
  const origin = {}; innerIds(v).forEach(id => origin[id] = { x: v.placements[id].x, y: v.placements[id].y });
  bdrag = { mode, start: toWorld(ev.clientX - r.left, ev.clientY - r.top), B, origin, moved: false };
  sel.clear(); selRel = null; renderInspector(); renderTree();
  const mv = e2 => {
    const w = toWorld(e2.clientX - r.left, e2.clientY - r.top);
    const dx = w.x - bdrag.start.x, dy = w.y - bdrag.start.y;
    if (Math.abs(dx) + Math.abs(dy) > 2) bdrag.moved = true;
    if (bdrag.mode === 'move') {
      v.boundary = { ...bdrag.B, x: Math.round(bdrag.B.x + dx), y: Math.round(bdrag.B.y + dy) };
      for (const id in bdrag.origin) { v.placements[id].x = Math.round(bdrag.origin[id].x + dx); v.placements[id].y = Math.round(bdrag.origin[id].y + dy); }
    } else {
      v.boundary = { ...bdrag.B, w: Math.max(160, Math.round(bdrag.B.w + dx)), h: Math.max(120, Math.round(bdrag.B.h + dy)) };
    }
    draw();
  };
  const up = () => {
    window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up);
    if (bdrag && bdrag.moved) { v.boundary = boundaryRect(v); commit('bdrag'); }
    bdrag = null; draw();
  };
  window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up);
}

function drawNode(root, id) {
  const e = doc.elements[id]; const p = curView().placements[id]; if (!e || !p) return;
  const g = E('g', { transform: `translate(${p.x},${p.y})`, 'data-id': id });
  g.classList.add('node-rect');
  const isDep = e.kind === 'node' || e.kind === 'infra';
  const a = drawShape(g, e, p); // returns inner text area {x,y,w,h}
  if (isDep) {
    const nm = E('text', { x: 14, y: 24, 'font-size': 15, 'font-weight': 700, fill: '#222' }); nm.textContent = clip1(e.name || '(이름 없음)', p.w - 28, '700 15px Pretendard'); g.appendChild(nm);
    const tp = E('text', { x: 14, y: 42, 'font-size': 12, fill: '#555' }); tp.textContent = clip1(typeText(e), p.w - 28, '12px Pretendard'); g.appendChild(tp);
  } else {
    drawTextBlock(g, e, a);
  }
  // selection box
  if (sel.has(id)) {
    g.classList.add('sel');
    g.appendChild(E('rect', { x: -4, y: -4, width: p.w + 8, height: p.h + 8, rx: 10, class: 'selbox' }));
  }
  // link handles on all four sides (visible on hover / when selected)
  if (!linking && !exporting && !(sel.size > 1 && sel.has(id))) {
    [[p.w / 2, -6], [p.w + 6, p.h / 2], [p.w / 2, p.h + 6], [-6, p.h / 2]].forEach(([cx, cy]) => {
      const hg = E('g', { class: 'linkhandle' });
      hg.appendChild(E('circle', { cx, cy, r: 14, class: 'linkhit' }));
      hg.appendChild(E('circle', { cx, cy, r: 6, class: 'linkdot' }));
      hg.addEventListener('mousedown', ev => startLink(ev, id));
      hg.appendChild(Object.assign(E('title'), { textContent: '끌어서 다른 요소와 관계 연결' }));
      g.appendChild(hg);
    });
  }
  g.addEventListener('mousedown', ev => startNodeDrag(ev, id));
  root.appendChild(g);
}

/* centered multi-line text block, matching the web version */
function drawTextBlock(g, e, a) {
  const col = palette(e).text;
  const max = a.w - 16;
  const name = wrap(e.name || '(이름 없음)', max, '700 16px Pretendard').slice(0, 3);
  const type = wrap(typeText(e), max, '400 12px Pretendard').slice(0, 2);
  let desc = e.desc ? wrap(e.desc, max, '400 13px Pretendard') : [];
  const head = name.length * 20 + 4 + type.length * 16;
  const room = a.h - 12 - head - (desc.length ? 8 : 0);
  const fit = Math.max(0, Math.floor(room / 17));
  if (desc.length > fit) { desc = desc.slice(0, fit); if (fit) desc[fit - 1] = (desc[fit - 1] || '').replace(/.?$/, '…'); }
  const total = head + (desc.length ? 8 + desc.length * 17 : 0);
  let y = a.y + (a.h - total) / 2; const cx = a.x + a.w / 2;
  const T = (t, size, w, op) => { const el = E('text', { x: cx, y: y + size * 0.82, 'font-size': size, 'font-weight': w, fill: col, 'text-anchor': 'middle' }); if (op) el.setAttribute('fill-opacity', op); el.textContent = t; g.appendChild(el); };
  for (const l of name) { T(l, 16, 700); y += 20; }
  y += 4; for (const l of type) { T(l, 12, 400, .85); y += 16; }
  if (desc.length) { y += 8; for (const l of desc) { T(l, 13, 400); y += 17; } }
}

/* draw the shape; returns the inner rectangle where text should sit */
function drawShape(g, e, p) {
  const { fill, stroke } = palette(e);
  const w = p.w, h = p.h; let a = { x: 0, y: 0, w, h };
  const R = attrs => g.appendChild(E('rect', attrs));
  if (e.kind === 'node' || e.kind === 'infra') {
    R({ x: 0, y: 0, width: w, height: h, rx: e.kind === 'node' ? 10 : 8, fill: '#ffffff', 'fill-opacity': e.kind === 'node' ? .55 : 1, stroke: '#8a8a8a', 'stroke-width': 1.5 });
    return a;
  }
  if (e.kind === 'person') {
    const r = Math.min(w, h) * .17, bt = r * 1.5, bh = h - r * 1.5;
    R({ x: 0, y: bt, width: w, height: bh, rx: Math.min(30, bh / 3), fill, stroke });
    g.appendChild(E('circle', { cx: w / 2, cy: r, r, fill, stroke }));
    a = { x: 0, y: bt + r * .5, w, h: bh - r * .5 };
  } else if (e.kind === 'container' && e.shape === 'database') {
    const ry = Math.min(14, h * .12);
    g.appendChild(E('path', { d: `M0,${ry} A${w / 2},${ry} 0 0 1 ${w},${ry} L${w},${h - ry} A${w / 2},${ry} 0 0 1 0,${h - ry} Z`, fill, stroke }));
    g.appendChild(E('path', { d: `M0,${ry} A${w / 2},${ry} 0 0 0 ${w},${ry}`, fill: 'none', stroke }));
    a = { x: 0, y: ry * 2, w, h: h - ry * 3 };
  } else if (e.kind === 'container' && e.shape === 'queue') {
    const rx = Math.min(16, w * .08);
    g.appendChild(E('path', { d: `M${rx},0 L${w - rx},0 A${rx},${h / 2} 0 0 1 ${w - rx},${h} L${rx},${h} A${rx},${h / 2} 0 0 1 ${rx},0 Z`, fill, stroke }));
    g.appendChild(E('path', { d: `M${w - rx},0 A${rx},${h / 2} 0 0 0 ${w - rx},${h}`, fill: 'none', stroke }));
    a = { x: rx, y: 0, w: w - rx * 3, h };
  } else if (e.kind === 'container' && e.shape === 'browser') {
    const bar = Math.min(26, h * .2), c = bar / 2;
    R({ x: 0, y: 0, width: w, height: h, rx: 8, fill, stroke });
    g.appendChild(E('path', { d: `M0,${bar} L${w},${bar}`, stroke: '#fff', 'stroke-opacity': .6 }));
    [0, 1, 2].forEach(i => g.appendChild(E('circle', { cx: 12 + i * 12, cy: c, r: 3.5, fill: '#fff', 'fill-opacity': .85 })));
    R({ x: 52, y: c - 6, width: Math.max(0, w - 64), height: 12, rx: 6, fill: '#fff', 'fill-opacity': .3 });
    a = { x: 0, y: bar, w, h: h - bar };
  } else if (e.kind === 'container' && e.shape === 'mobile') {
    const t = Math.min(30, h * .12), bt = Math.min(36, h * .14);
    R({ x: 0, y: 0, width: w, height: h, rx: Math.min(22, w * .14), fill, stroke });
    R({ x: w / 2 - 18, y: t / 2 - 2.5, width: 36, height: 5, rx: 2.5, fill: '#fff', 'fill-opacity': .7 });
    g.appendChild(E('path', { d: `M8,${t} L${w - 8},${t} M8,${h - bt} L${w - 8},${h - bt}`, stroke: '#fff', 'stroke-opacity': .5 }));
    g.appendChild(E('circle', { cx: w / 2, cy: h - bt / 2, r: Math.min(9, bt * .28), fill: 'none', stroke: '#fff', 'stroke-opacity': .75, 'stroke-width': 1.5 }));
    a = { x: 4, y: t, w: w - 8, h: h - t - bt };
  } else if (e.kind === 'container' && e.shape === 'filesystem') {
    const th = Math.min(16, h * .12), tw_ = Math.min(w * .42, 110);
    g.appendChild(E('path', { d: `M0,${th} L0,${h - 6} Q0,${h} 6,${h} L${w - 6},${h} Q${w},${h} ${w},${h - 6} L${w},${th + 6} Q${w},${th} ${w - 6},${th} L${tw_ + 12},${th} L${tw_},0 L6,0 Q0,0 0,6 Z`, fill, stroke }));
    a = { x: 0, y: th, w, h: h - th };
  } else {
    R({ x: 0, y: 0, width: w, height: h, rx: 8, fill, stroke });
  }
  return a;
}

/* ============================================================
   INTERACTION
   ============================================================ */
/* palette drag -> drop on canvas */
stage.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('text/c4')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
stage.addEventListener('drop', e => {
  const raw = e.dataTransfer.getData('text/c4'); if (!raw) return;
  e.preventDefault();
  const spec = JSON.parse(raw);
  const r = stage.getBoundingClientRect();
  const w = toWorld(e.clientX - r.left, e.clientY - r.top);
  createElementFromSpec(spec, w.x, w.y);
});

function createElementFromSpec(spec, x, y) {
  const v = curView();
  let parentId = null;
  if (spec.kind === 'container') parentId = v.type === 'component' ? ((doc.elements[v.scopeId] || {}).parentId || null) : v.scopeId; // container view: inside the system; component view: a sibling container
  else if (spec.kind === 'component') parentId = v.scopeId; // container scope
  const e = {
    id: uid('e'), kind: spec.kind, shape: spec.kind === 'container' ? (spec.shape || 'box') : null,
    name: defaultName(spec.kind), desc: '', tech: '', external: !!spec.external, parentId, ofId: null
  };
  // component view: parent must be a container; container view: parent must be a system
  if (spec.kind === 'container' && !(parentId && doc.elements[parentId] && doc.elements[parentId].kind === 'system')) e.parentId = null;
  if ((spec.kind === 'person' || spec.kind === 'system')) e.parentId = null;
  if (spec.kind === 'instance') { const conts = Object.values(doc.elements).filter(x => x.kind === 'container'); e.ofId = conts[0] ? conts[0].id : null; e.name = e.ofId ? doc.elements[e.ofId].name : '컨테이너 인스턴스'; }
  doc.elements[e.id] = e;
  const size = defaultSize(e);
  // x,y is the desired center point
  v.placements[e.id] = { x: Math.round(x - size.w / 2), y: Math.round(y - size.h / 2), w: size.w, h: size.h };
  sel = new Set([e.id]); selRel = null;
  commit();
  afterStructuralChange();
}
function defaultName(kind) { return ({ person: '사용자', system: '소프트웨어 시스템', container: '컨테이너', component: '컴포넌트', node: '배포 노드', infra: '인프라', instance: '컨테이너 인스턴스' })[kind] || '요소'; }
function defaultSize(e) {
  if (e.kind === 'person') return { w: 200, h: 180 };
  if (e.kind === 'container' && e.shape === 'mobile') return { w: 180, h: 240 };
  if (e.kind === 'container' && e.shape === 'browser') return { w: 240, h: 160 };
  if (e.kind === 'node' || e.kind === 'infra') return { w: 280, h: 180 };
  if (e.kind === 'instance') return { w: 200, h: 120 };
  if (e.kind === 'component') return { w: 220, h: 140 };
  return { w: 230, h: 150 };
}

/* node drag / selection */
let drag = null;
function startNodeDrag(ev, id) {
  if (ev.button !== 0) return;
  if (ev.altKey) return startLink(ev, id);
  if (!ev.shiftKey && isDoubleDown(id)) { ev.stopPropagation(); drillInto(id); return; }
  ev.stopPropagation();
  closeMenus();
  if (ev.shiftKey) { if (sel.has(id)) sel.delete(id); else sel.add(id); selRel = null; draw(); renderInspector(); renderTree(); return; }
  if (!sel.has(id)) { sel = new Set([id]); }
  selRel = null;
  const start = toWorld(ev.clientX - stage.getBoundingClientRect().left, ev.clientY - stage.getBoundingClientRect().top);
  const origin = {}; sel.forEach(sid => { const p = curView().placements[sid]; if (p) origin[sid] = { x: p.x, y: p.y }; });
  drag = { id, start, origin, moved: false };
  draw(); renderInspector(); renderTree();
  window.addEventListener('mousemove', onNodeDragMove);
  window.addEventListener('mouseup', onNodeDragUp);
}
function onNodeDragMove(ev) {
  if (!drag) return;
  const r = stage.getBoundingClientRect();
  const w = toWorld(ev.clientX - r.left, ev.clientY - r.top);
  let dx = w.x - drag.start.x, dy = w.y - drag.start.y;
  if (Math.abs(dx) + Math.abs(dy) > 2) drag.moved = true;
  for (const sid in drag.origin) { const p = curView().placements[sid]; p.x = Math.round(drag.origin[sid].x + dx); p.y = Math.round(drag.origin[sid].y + dy); }
  draw();
}
function onNodeDragUp() {
  window.removeEventListener('mousemove', onNodeDragMove); window.removeEventListener('mouseup', onNodeDragUp);
  if (drag && drag.moved) commit('drag');
  drag = null;
}

/* relationship creation */
let linking = null;
const LINK_SNAP = 24; // px (screen) — how close to an element counts as "on" it
function startLink(ev, fromId) {
  if (ev.button !== 0) return;
  ev.stopPropagation(); ev.preventDefault();
  closeMenus();
  linking = { from: fromId, to: null, pt: null };
  draw(); // hides handles while linking
  window.addEventListener('mousemove', onLinkMove); window.addEventListener('mouseup', onLinkUp);
  window.addEventListener('keydown', onLinkKey);
}
/* which placed element is under world point w? innermost (smallest) wins; small tolerance around edges */
function nodeAt(w, exclude) {
  const tol = LINK_SNAP / cam.scale;
  let best = null, bestScore = Infinity;
  placedIds().forEach(id => {
    if (id === exclude) return;
    const p = curView().placements[id];
    const dx = Math.max(p.x - w.x, 0, w.x - (p.x + p.w)), dy = Math.max(p.y - w.y, 0, w.y - (p.y + p.h));
    const dist = Math.hypot(dx, dy);
    if (dist > tol) return;
    const score = (dist > 0 ? 1e9 + dist : 0) + p.w * p.h; // inside beats near; then smaller beats larger
    if (score < bestScore) { bestScore = score; best = id; }
  });
  // nothing else here but inside / on the dashed boundary → the scope element itself
  const v = curView();
  if (!best && hasBoundary(v) && v.scopeId !== exclude && !isDescendant(exclude, v.scopeId)) {
    const B = boundaryRect(v);
    if (w.x >= B.x - tol && w.x <= B.x + B.w + tol && w.y >= B.y - tol && w.y <= B.y + B.h + tol) best = v.scopeId;
  }
  return best;
}
function onLinkMove(ev) {
  if (!linking) return;
  const r = stage.getBoundingClientRect();
  linking.pt = toWorld(ev.clientX - r.left, ev.clientY - r.top);
  linking.to = nodeAt(linking.pt, linking.from);
  drawLinkPreview();
}
function drawLinkPreview() {
  const root = svg.querySelector('g'); if (!root || !linking) return;
  let lay = root.querySelector('#linkLayer');
  if (!lay) { lay = E('g', { id: 'linkLayer', 'pointer-events': 'none' }); root.appendChild(lay); }
  while (lay.firstChild) lay.removeChild(lay.firstChild);
  const a = nodeRect(linking.from); if (!a || !linking.pt) return;
  const ca = { x: a.x + a.w / 2, y: a.y + a.h / 2 };
  let p2 = linking.pt;
  if (linking.to) {
    const b = nodeRect(linking.to), cb = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    lay.appendChild(E('rect', { x: b.x - 5, y: b.y - 5, width: b.w + 10, height: b.h + 10, rx: 12, class: 'linktarget' }));
    p2 = edgePoint(b, cb, ca);
  }
  const p1 = edgePoint(a, ca, p2);
  lay.appendChild(E('line', { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, stroke: PINK, 'stroke-width': 2 / Math.max(cam.scale, .5), 'stroke-dasharray': '6 4', 'marker-end': 'url(#arrowPink)' }));
  if (!linking.to) lay.appendChild(E('circle', { cx: p2.x, cy: p2.y, r: 4, fill: PINK }));
}
function endLink() {
  window.removeEventListener('mousemove', onLinkMove); window.removeEventListener('mouseup', onLinkUp);
  window.removeEventListener('keydown', onLinkKey);
  const l = linking; linking = null; return l;
}
function onLinkKey(ev) { if (ev.key === 'Escape') { endLink(); draw(); } }
function onLinkUp() {
  const l = endLink(); if (!l) return;
  if (l.to && l.to !== l.from) addRelationship(l.from, l.to);
  else { draw(); if (l.pt && !nodeAt(l.pt)) toast('요소 위에서 놓아야 관계가 만들어져요.'); }
}
function addRelationship(source, target) {
  // avoid exact duplicate — select the existing one instead
  const dup = Object.values(doc.rels).find(r => r.source === source && r.target === target);
  if (dup) {
    const v = curView();
    if (!relVisibleIn(v, dup.id)) { // it exists but is hidden here → show it again
      v.hiddenRels = (v.hiddenRels || []).filter(x => x !== dup.id);
      selRel = dup.id; sel.clear(); commit(); afterStructuralChange(); toast('숨겨 둔 관계를 다시 표시했어요.'); return;
    }
    selRel = dup.id; sel.clear(); draw(); renderInspector(); renderTree(); toast('이미 있는 관계예요.'); return;
  }
  const r = { id: uid('r'), source, target, label: '사용', tech: '', desc: '' };
  doc.rels[r.id] = r; selRel = r.id; sel.clear();
  commit(); afterStructuralChange();
}

/* pan + zoom on stage */
stage.addEventListener('mousedown', ev => {
  if (ev.button !== 0 && ev.button !== 1) return;
  // clicking empty canvas
  if (ev.target === svg || ev.target.tagName === 'rect' && ev.target.getAttribute('fill') === 'url(#grid)') {
    sel.clear(); selRel = null; draw(); renderInspector(); renderTree();
    const sx = ev.clientX, sy = ev.clientY, c0 = { x: cam.x, y: cam.y };
    const mv = e => { cam.x = c0.x + (e.clientX - sx); cam.y = c0.y + (e.clientY - sy); draw(); };
    const up = () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); doc.views[curViewId].camera = { x: cam.x, y: cam.y, scale: cam.scale }; };
    window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up);
  }
});
stage.addEventListener('wheel', ev => {
  ev.preventDefault();
  if (ev.ctrlKey || ev.metaKey) {
    const r = stage.getBoundingClientRect(); const mx = ev.clientX - r.left, my = ev.clientY - r.top;
    const factor = Math.exp(-ev.deltaY * 0.0016);
    zoomAt(mx, my, factor);
  } else { cam.x -= ev.deltaX; cam.y -= ev.deltaY; draw(); }
}, { passive: false });
function zoomAt(mx, my, factor) {
  const ns = clamp(cam.scale * factor, 0.2, 3);
  const k = ns / cam.scale;
  cam.x = mx - (mx - cam.x) * k; cam.y = my - (my - cam.y) * k; cam.scale = ns;
  draw();
}
function zoomBy(f) { zoomAt(VB.w / 2, VB.h / 2, f); }
function fitView() {
  const cb = contentBounds(); if (!cb) { cam = { x: 60, y: 60, scale: 1 }; draw(); return; }
  const { x0, y0, x1, y1 } = cb;
  const pad = 60; const w = x1 - x0 + pad * 2, h = y1 - y0 + pad * 2;
  const s = clamp(Math.min(VB.w / w, VB.h / h), 0.2, 1.6);
  cam.scale = s; cam.x = (VB.w - (x1 + x0) * s) / 2; cam.y = (VB.h - (y1 + y0) * s) / 2;
  draw();
}

/* drill-down */
function drillInto(id) {
  const e = doc.elements[id]; if (!e) return;
  if (e.kind === 'system') { switchView(ensureChildView('container', id, 'container').id); commit(); setDirty(dirty || true); }
  else if (e.kind === 'container' && curView().type !== 'deployment') { switchView(ensureChildView('component', id, 'component').id); commit(); }
  else { // not drillable -> focus name in inspector
    sel = new Set([id]); selRel = null; renderInspector(); draw();
    const nf = $('#inspName'); if (nf) { nf.focus(); nf.select(); }
  }
}

/* ============================================================
   INSPECTOR
   ============================================================ */
function renderInspector() {
  const ins = $('#insp'); const main = $('#main');
  if (selRel && doc.rels[selRel]) { renderRelInspector(ins); main.classList.add('insp'); return; }
  if (sel.size === 1) { renderElemInspector(ins, [...sel][0]); main.classList.add('insp'); return; }
  if (sel.size > 1) { renderMultiInspector(ins); main.classList.add('insp'); return; }
  main.classList.remove('insp'); ins.innerHTML = '';
}
function fld(label, inputHTML) { return `<label class="fld"><span>${esc(label)}</span>${inputHTML}</label>`; }
function renderElemInspector(ins, id) {
  const e = doc.elements[id]; if (!e) { ins.innerHTML = ''; return; }
  const inView = !!curView().placements[id];
  const contOpts = Object.values(doc.elements).filter(x => x.kind === 'container').map(c => `<option value="${c.id}"${e.ofId === c.id ? ' selected' : ''}>${esc(c.name || '컨테이너')}</option>`).join('');
  const drillable = e.kind === 'system' || e.kind === 'container';
  ins.innerHTML = `
    <h3>${esc(KIND[e.kind].label)}</h3>
    ${fld('이름', `<input id="inspName" maxlength="200" value="${esc(e.name)}">`)}
    ${fld('설명', `<textarea id="inspDesc" maxlength="600">${esc(e.desc)}</textarea>`)}
    ${['container', 'component', 'node', 'infra'].includes(e.kind) ? fld('기술', `<input id="inspTech" maxlength="120" placeholder="${e.kind === 'node' || e.kind === 'infra' ? '예: AWS EC2, Kubernetes' : '예: Spring Boot, PostgreSQL'}" value="${esc(e.tech)}">`) : ''}
    ${e.kind === 'instance' ? fld('어느 컨테이너의 인스턴스', `<select id="inspOf">${contOpts || '<option value="">(컨테이너 없음)</option>'}</select>`) : ''}
    <div class="insp-actions">
      ${drillable ? `<button id="inspDrill">↳ ${e.kind === 'system' ? '컨테이너' : '컴포넌트'} 뷰 열기</button>` : ''}
      ${inView ? `<button id="inspRemove">이 뷰에서 빼기</button>` : `<button id="inspAdd">이 뷰에 추가</button>`}
      <button class="danger" id="inspDelete">모델에서 완전 삭제</button>
    </div>`;
  const on = (sel2, ev, fn) => { const el = ins.querySelector(sel2); if (el) el.addEventListener(ev, fn); };
  on('#inspName', 'input', e2 => { e.name = e2.target.value; liveCommit(); draw(); renderTree(); });
  on('#inspDesc', 'input', e2 => { e.desc = e2.target.value; liveCommit(); draw(); });
  on('#inspTech', 'input', e2 => { e.tech = e2.target.value; liveCommit(); draw(); });
  on('#inspOf', 'change', e2 => { e.ofId = e2.target.value; commit(); draw(); renderTree(); });
  on('#inspDrill', 'click', () => drillInto(id));
  on('#inspRemove', 'click', () => { removeFromView([id]); sel.clear(); commit(); afterStructuralChange(); toast('이 뷰에서 뺐어요. (모델에는 남아 있어요)'); });
  on('#inspAdd', 'click', () => { addToView(id); });
  on('#inspDelete', 'click', () => confirmDeleteElement(id));
}
let _liveT = null;
function liveCommit() { setDirty(true); clearTimeout(_liveT); _liveT = setTimeout(flushLive, 400); }
function flushLive() { if (!_liveT) return; clearTimeout(_liveT); _liveT = null; commit('edit'); } // also before saving, or the late commit marks the saved file as changed

function addToView(id) {
  const v = curView();
  v.dismissed = (v.dismissed || []).filter(x => x !== id);
  const cx = toWorld(VB.w / 2, VB.h / 2); const e = doc.elements[id]; const size = defaultSize(e);
  v.placements[id] = { x: Math.round(cx.x - size.w / 2), y: Math.round(cx.y - size.h / 2), w: size.w, h: size.h };
  sel = new Set([id]); commit(); afterStructuralChange();
}
function renderRelInspector(ins) {
  const r = doc.rels[selRel]; if (!r) return;
  const nm = eid => (doc.elements[eid] && doc.elements[eid].name) || '?';
  ins.innerHTML = `<h3>관계</h3>
    <div class="insp-note">${esc(nm(r.source))} → ${esc(nm(r.target))}</div>
    ${fld('설명/레이블', `<input id="relLabel" maxlength="200" value="${esc(r.label)}">`)}
    ${fld('기술', `<input id="relTech" maxlength="120" placeholder="예: HTTPS/JSON" value="${esc(r.tech)}">`)}
    <div class="insp-actions"><button id="relHide">이 뷰에서 숨기기</button>${ancestorViews().length ? `<button id="relParents">${hiddenInParents(edgeRelsFor(selRel)) ? '부모 뷰에서 다시 보이기' : '부모 뷰에서 숨기기'}</button>` : ''}<button class="danger" id="relDel">관계 삭제</button></div>`;
  ins.querySelector('#relLabel').addEventListener('input', e => { r.label = e.target.value; liveCommit(); draw(); });
  ins.querySelector('#relTech').addEventListener('input', e => { r.tech = e.target.value; liveCommit(); draw(); });
  ins.querySelector('#relDel').addEventListener('click', () => confirmDeleteRel(selRel));
  ins.querySelector('#relHide').addEventListener('click', () => hideRelsInView(edgeRelsFor(selRel)));
  const rp = ins.querySelector('#relParents'); if (rp) rp.addEventListener('click', () => toggleRelsInParents(edgeRelsFor(selRel)));
}
function renderMultiInspector(ins) {
  ins.innerHTML = `<h3>${sel.size}개 선택됨</h3>
    <div class="insp-actions">
      <button id="mAlignL">왼쪽 맞춤</button><button id="mAlignT">위 맞춤</button>
      <button id="mDistH">가로 간격 균등</button><button id="mDistV">세로 간격 균등</button>
      <button id="mRemove">이 뷰에서 빼기</button>
      <button class="danger" id="mDelete">모델에서 완전 삭제</button>
    </div>`;
  const P = curView().placements;
  const ids = [...sel].filter(id => P[id]);
  ins.querySelector('#mAlignL').onclick = () => { const x = Math.min(...ids.map(i => P[i].x)); ids.forEach(i => P[i].x = x); commit(); draw(); };
  ins.querySelector('#mAlignT').onclick = () => { const y = Math.min(...ids.map(i => P[i].y)); ids.forEach(i => P[i].y = y); commit(); draw(); };
  ins.querySelector('#mDistH').onclick = () => { const s = ids.slice().sort((a, b) => P[a].x - P[b].x); if (s.length < 3) return; const x0 = P[s[0]].x, x1 = P[s[s.length - 1]].x, step = (x1 - x0) / (s.length - 1); s.forEach((i, k) => P[i].x = Math.round(x0 + step * k)); commit(); draw(); };
  ins.querySelector('#mDistV').onclick = () => { const s = ids.slice().sort((a, b) => P[a].y - P[b].y); if (s.length < 3) return; const y0 = P[s[0]].y, y1 = P[s[s.length - 1]].y, step = (y1 - y0) / (s.length - 1); s.forEach((i, k) => P[i].y = Math.round(y0 + step * k)); commit(); draw(); };
  ins.querySelector('#mRemove').onclick = () => { removeFromView(ids); sel.clear(); commit(); afterStructuralChange(); };
  ins.querySelector('#mDelete').onclick = () => confirmDeleteMany(ids);
}

/* ---------- delete from model ---------- */
function descendants(id) { const out = []; const walk = p => childrenOf(p).forEach(c => { out.push(c.id); walk(c.id); }); walk(id); return out; }
function deleteElements(ids) {
  const all = new Set();
  ids.forEach(id => { all.add(id); descendants(id).forEach(d => all.add(d)); });
  // also instances referencing deleted containers
  Object.values(doc.elements).forEach(e => { if (e.kind === 'instance' && all.has(e.ofId)) all.add(e.id); });
  all.forEach(id => {
    delete doc.elements[id];
    Object.values(doc.views).forEach(v => { delete v.placements[id]; if (v.scopeId === id) delete doc.views[v.id]; });
  });
  for (const rid in doc.rels) { const r = doc.rels[rid]; if (all.has(r.source) || all.has(r.target)) delete doc.rels[rid]; }
  sel.clear(); selRel = null;
  if (!doc.views[curViewId]) curViewId = landscapeView().id;
  commit(); afterStructuralChange();
}
function confirmDeleteElement(id) {
  const e = doc.elements[id]; const kids = descendants(id).length;
  modalConfirm('모델에서 완전 삭제', `“${e.name || '이 요소'}”을(를) 모델에서 완전히 삭제할까요?` + (kids ? `\n하위 요소 ${kids}개와 관련 관계, 모든 뷰에서의 표시도 함께 삭제됩니다.` : `\n모든 뷰에서의 표시와 관련 관계도 함께 삭제됩니다.`), () => { deleteElements([id]); toast('삭제했어요.'); }, true);
}
function confirmDeleteMany(ids) {
  modalConfirm('모델에서 완전 삭제', `${ids.length}개 요소를 모델에서 완전히 삭제할까요?\n하위 요소와 관련 관계, 모든 뷰 표시가 함께 삭제됩니다.`, () => { deleteElements(ids); toast('삭제했어요.'); }, true);
}

/* ============================================================
   MODALS
   ============================================================ */
function openModal(html) { const m = $('#modal'); $('#modalBox').innerHTML = html; m.hidden = false; }
function closeModal() { $('#modal').hidden = true; }
$('#modal').addEventListener('mousedown', e => { if (e.target === $('#modal')) closeModal(); });
function modalPrompt(title, label, def, onOk) {
  openModal(`<h2>${esc(title)}</h2>${fld(label, `<input id="mInput" value="${esc(def || '')}">`)}<p class="merr" id="mErr"></p><div class="mrow"><button id="mCancel">취소</button><button class="prim" id="mOk">확인</button></div>`);
  const inp = $('#mInput'); inp.focus(); inp.select();
  const ok = () => { if (onOk(inp.value.trim()) !== false) closeModal(); };
  $('#mOk').onclick = ok; $('#mCancel').onclick = closeModal;
  inp.onkeydown = e => { if (e.key === 'Enter') ok(); if (e.key === 'Escape') closeModal(); };
}
function modalConfirm(title, body, onOk, danger) {
  openModal(`<h2>${esc(title)}</h2><p style="white-space:pre-line;color:var(--mute);line-height:1.6">${esc(body)}</p><div class="mrow"><button id="mCancel">취소</button><button class="${danger ? 'danger' : 'prim'}" id="mOk">${danger ? '삭제' : '확인'}</button></div>`);
  $('#mOk').onclick = () => { onOk(); closeModal(); };
  $('#mCancel').onclick = closeModal;
}

/* ============================================================
   THEME
   ============================================================ */
function applyTheme() { document.documentElement.setAttribute('data-theme', theme); document.documentElement.setAttribute('data-seed-color-mode', theme === 'dark' ? 'dark-only' : 'light-only'); localStorage.setItem('c4.theme', theme); draw(); }
function toggleTheme() { theme = theme === 'light' ? 'dark' : 'light'; applyTheme(); }

/* ============================================================
   EXPORT (PNG / SVG / HTML)
   ============================================================ */
function buildExportSVG() {
  const cb = contentBounds(); if (!cb) return null;
  let { x0, y0, x1, y1 } = cb;
  const pad = 40; x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
  const W = x1 - x0, H = y1 - y0;
  // reuse the live root by cloning current drawing transformed to origin
  const saveCam = { ...cam };
  cam = { x: -x0, y: -y0, scale: 1 };
  const prevVB = { ...VB }; VB = { w: W, h: H };
  const prevSel = sel, prevRel = selRel; sel = new Set(); selRel = null; exporting = true;
  draw();
  const liveRoot = svg.querySelector('g');
  const out = document.createElementNS(SVGNS, 'svg');
  out.setAttribute('xmlns', SVGNS); out.setAttribute('width', W); out.setAttribute('height', H); out.setAttribute('viewBox', `0 0 ${W} ${H}`);
  out.setAttribute('font-family', 'Pretendard, "Apple SD Gothic Neo", "Malgun Gothic", "Segoe UI", "Noto Sans KR", Roboto, Arial, sans-serif');
  out.appendChild(E('rect', { x: 0, y: 0, width: W, height: H, fill: cssVar('--canvas') }));
  // copy defs (arrow marker)
  const defs = svg.querySelector('defs').cloneNode(true); out.appendChild(defs);
  const clone = liveRoot.cloneNode(true); out.appendChild(clone);
  exporting = false; sel = prevSel; selRel = prevRel;
  cam = saveCam; VB = prevVB; draw();
  return { svg: out, W, H };
}
function exportSVG() {
  const r = buildExportSVG(); if (!r) { toast('내보낼 요소가 없어요.'); return; }
  const text = '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(r.svg);
  FileAPI.exportFile({ kind: 'svg', defaultName: (viewFileName()) + '.svg', text });
}
function exportPNG() {
  const r = buildExportSVG(); if (!r) { toast('내보낼 요소가 없어요.'); return; }
  const text = new XMLSerializer().serializeToString(r.svg);
  const scale = 2;
  const img = new Image();
  img.onload = () => {
    const c = document.createElement('canvas'); c.width = r.W * scale; c.height = r.H * scale;
    const ctx = c.getContext('2d'); ctx.scale(scale, scale); ctx.drawImage(img, 0, 0);
    const data = c.toDataURL('image/png').split(',')[1];
    FileAPI.exportFile({ kind: 'png', defaultName: viewFileName() + '.png', base64: data });
  };
  img.onerror = () => toast('PNG 생성에 실패했어요.');
  img.src = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(text)));
}
/* HTML: one self-contained page — see export-html.js */
function viewTitle(v) { return hasBoundary(v) ? (doc.elements[v.scopeId].name || '(이름 없음)') + ' · ' + VIEW_LABEL[v.type] : v.name || VIEW_LABEL[v.type]; }
/* the current view as data for the page; included = ids of all views in the page (links go only to those) */
function htmlViewData(included) {
  const r = buildExportSVG(); if (!r) return null;
  const v = curView();
  r.svg.querySelector('rect').remove(); // the page paints the background itself, beyond the diagram's edges too
  r.svg.querySelectorAll('line[stroke="transparent"]').forEach(n => n.remove()); // click targets for editing only
  // ids must be unique in a page with several SVGs — a marker inside a hidden view would not be drawn
  r.svg.querySelectorAll('#grid, #arrowPink').forEach(n => n.remove());
  r.svg.querySelector('#arrow').id = 'arrow-' + v.id;
  r.svg.querySelectorAll('[marker-end]').forEach(n => n.setAttribute('marker-end', `url(#arrow-${v.id})`));
  const nameOf = id => doc.elements[id].name || '(이름 없음)';
  const elements = {};
  placedIds().forEach(id => {
    const e = doc.elements[id], p = v.placements[id];
    const child = e.kind === 'system' ? childViewFor('container', id) : e.kind === 'container' ? childViewFor('component', id) : null;
    elements[id] = { name: nameOf(id), type: typeText(e), desc: e.desc || '', w: p.w, h: p.h, drill: child && included.has(child.id) ? child.id : null };
  });
  const edges = viewEdges().map(x => ({ from: x.from, to: x.to, fromName: nameOf(x.from), toName: nameOf(x.to), label: x.labels.join(', '), tech: x.techs.join(', ') }));
  const path = included.size > 1 ? crumbPath().map(c => ({ label: c.label, view: included.has(c.viewId) ? c.viewId : null })) : [];
  return { id: v.id, type: v.type, label: VIEW_LABEL[v.type], title: viewTitle(v), path, width: r.W, height: r.H, elements, edges, svg: new XMLSerializer().serializeToString(r.svg) };
}
/* every reachable view, in reading order: context, each system's containers followed by their components, deployments */
function allViewsInOrder() {
  const byOrder = type => Object.values(doc.views).filter(v => v.type === type && (type === 'deployment' || hasBoundary(v))).sort((a, b) => (a.order || 0) - (b.order || 0));
  const comps = byOrder('component'), out = [landscapeView()];
  byOrder('container').forEach(v => out.push(v, ...comps.filter(c => doc.elements[c.scopeId].parentId === v.scopeId)));
  return [...new Set([...out, ...comps, ...byOrder('deployment')])];
}
function buildExportHTML(all) {
  // work on a copy: views that weren't opened lately get their related elements placed first, and exporting must not edit the project
  const liveDoc = doc, liveView = curViewId;
  try {
    doc = JSON.parse(JSON.stringify(doc));
    const list = all ? allViewsInOrder() : [curView()];
    list.forEach(v => syncRelated(v));
    const filled = list.filter(v => Object.keys(v.placements).some(id => doc.elements[id]) || (!all && hasBoundary(v)));
    if (!filled.length) return null;
    const included = new Set(filled.map(v => v.id));
    const views = filled.map(v => { curViewId = v.id; return htmlViewData(included); });
    return buildViewerHTML({ project: doc.name, dark: theme === 'dark', canvas: cssVar('--canvas'), start: views[0].id, views });
  } finally { doc = liveDoc; curViewId = liveView; draw(); }
}
async function exportHTML(all) {
  const text = buildExportHTML(all); if (!text) { toast('내보낼 요소가 없어요.'); return; }
  const name = all ? fileSafe(doc.name) : viewFileName();
  const res = await FileAPI.exportFile({ kind: 'html', defaultName: name + '.html', text });
  if (res.error) toast('내보내기 실패: ' + res.error);
  else if (!res.canceled) toast(all ? '모든 뷰를 HTML로 내보냈어요.' : 'HTML로 내보냈어요.');
}
function fileSafe(name) { return name.replace(/[\\/:*?"<>|]+/g, '_'); }
function viewFileName() { const v = curView(); return fileSafe(doc.name + '-' + (v.name || VIEW_LABEL[v.type])); }

/* ============================================================
   FILE: new / open / save
   ============================================================ */
function loadDoc(d, path) {
  clearTimeout(_liveT); _liveT = null; // a pending edit belongs to the old project
  doc = d; filePath = path || null;
  curViewId = (landscapeView() || Object.values(doc.views)[0]).id;
  past = []; future = []; _lastSnap = snapshot(); commit._k = null;
  sel.clear(); selRel = null;
  cam = { x: 0, y: 0, scale: 1 };
  setDirty(false);
  afterStructuralChange(); fitView();
}
function doNew() { loadDoc(newDoc()); toast('새 프로젝트'); }
async function doOpen(path) {
  const res = path ? await FileAPI.readFile(path) : await FileAPI.openProject();
  if (res.canceled) return; if (res.error) { toast('열기 실패: ' + res.error); return; }
  let parsed; try { parsed = JSON.parse(res.text); } catch (e) { toast('파일을 읽을 수 없어요 (형식 오류).'); return; }
  loadDoc(normalize(parsed), res.path || null);
  toast('열었어요: ' + (res.path ? res.path.split(/[\\/]/).pop() : ''));
}
async function doSave(forceDialog) {
  flushLive();
  doc.meta.updated = Date.now();
  const text = JSON.stringify(doc, null, 2);
  const res = await FileAPI.saveProject({ text, path: forceDialog ? null : filePath, suggestedName: fileSafe(doc.name) });
  if (res.canceled) return false; if (res.error) { toast('저장 실패: ' + res.error); return false; }
  filePath = res.path || filePath; setDirty(false);
  toast('저장했어요' + (res.path ? ': ' + res.path.split(/[\\/]/).pop() : ''));
  return true;
}

/* unsaved-change guard for new/open/close */
let pendingAfterDiscard = null;
function guard(next) {
  if (!dirty) { next(); return; }
  if (isElectron) { pendingAfterDiscard = next; FileAPI.confirmDiscard(null); }
  else { if (confirm('저장하지 않은 변경이 있어요. 계속할까요? (취소하면 멈춤)')) next(); }
}
if (isElectron) FileAPI.onDiscardResult(async r => {
  const next = pendingAfterDiscard; pendingAfterDiscard = null;
  if (r.choice === 2) return; // cancel
  if (r.choice === 0) { const ok = await doSave(false); if (!ok) return; }
  if (next) next(); else FileAPI.forceClose();
});

/* ============================================================
   MENU / BUTTON WIRING
   ============================================================ */
$('#btnSave').onclick = () => doSave(false);
{ // project name — edits apply as you type (like the inspector); an empty name is never stored
  const inp = $('#projName'); let before = '';
  const rename = name => { if (name && name !== doc.name) { doc.name = name; liveCommit(); } };
  inp.onfocus = () => { before = doc.name; commit._k = null; inp.select(); }; // its own undo step
  inp.oninput = () => rename(inp.value.trim());
  inp.onblur = () => { if (!inp.value.trim()) rename(before); inp.value = doc.name; inp.scrollLeft = 0; };
  inp.onkeydown = e => {
    if (e.isComposing) return;
    if (e.key === 'Enter') inp.blur();
    else if (e.key === 'Escape') { rename(before); inp.value = doc.name; inp.blur(); }
  };
}
$('#btnOpen').onclick = () => guard(() => doOpen());
$('#btnTheme').onclick = toggleTheme;
$('#tabDesign').onclick = goDesign;
$('#tabDeploy').onclick = goDeploy;
$('#btnExport').onclick = (e) => simpleMenu(e.currentTarget, [{ label: 'PNG로 내보내기', act: 'png' }, { label: 'SVG로 내보내기', act: 'svg' }, { label: 'HTML로 내보내기', act: 'html' }, { sep: true }, { label: '모든 뷰를 HTML로 내보내기', act: 'htmlAll' }], it => ({ png: exportPNG, svg: exportSVG, html: () => exportHTML(false), htmlAll: () => exportHTML(true) })[it.act]());
$('#zIn').onclick = () => zoomBy(1.2);
$('#zOut').onclick = () => zoomBy(1 / 1.2);
$('#zVal').onclick = () => fitView();
$('#treeSearch').addEventListener('input', renderTree);
$('#hintClose').onclick = () => setHints(false);
$('#hintOpen').onclick = () => setHints(true);

FileAPI.onMenu((action, payload) => {
  switch (action) {
    case 'new': guard(doNew); break;
    case 'open': guard(() => doOpen()); break;
    case 'open-path': guard(() => doOpen(payload)); break;
    case 'save': doSave(false); break;
    case 'save-as': doSave(true); break;
    case 'export-png': exportPNG(); break;
    case 'export-svg': exportSVG(); break;
    case 'export-html': exportHTML(false); break;
    case 'export-html-all': exportHTML(true); break;
    case 'toggle-theme': toggleTheme(); break;
    case 'zoom-in': zoomBy(1.2); break;
    case 'zoom-out': zoomBy(1 / 1.2); break;
    case 'zoom-fit': fitView(); break;
    case 'undo': undo(); break;
    case 'redo': redo(); break;
    case 'select-all': sel = new Set(placedIds()); selRel = null; draw(); renderInspector(); renderTree(); break;
    case 'delete': deleteSelectionWithConfirm(); break;
    case 'app-close': guard(() => FileAPI.forceClose()); if (!dirty) {} break;
  }
});
/* Delete / Backspace: relationships go straight away (undoable); elements ask first — Enter = delete, Esc = cancel */
function deleteSelectionWithConfirm() {
  if (!$('#modal').hidden) return;
  if (selRel && doc.rels[selRel]) { confirmDeleteRel(selRel); return; }
  const ids = [...sel].filter(id => doc.elements[id]);
  if (!ids.length) return;
  const kids = new Set(); ids.forEach(id => descendants(id).forEach(d => { if (!ids.includes(d)) kids.add(d); }));
  const used = ids.some(id => viewsUsing(id) > 1);
  const title = ids.length === 1 ? `“${doc.elements[ids[0]].name || '이 요소'}” 삭제` : `${ids.length}개 요소 삭제`;
  const body = '모델에서 삭제하면 관련 관계도 함께 지워져요.'
    + (kids.size ? `\n하위 요소 ${kids.size}개도 함께 삭제돼요.` : '')
    + (used ? '\n다른 뷰에서도 사라져요.' : '');
  openModal(`<h2>${esc(title)}</h2><p style="white-space:pre-line;color:var(--mute);line-height:1.6">${esc(body)}</p>
    <div class="mrow"><button id="mCancel">취소</button><button id="mViewOnly">이 뷰에서만 빼기</button><button class="danger" id="mOk">삭제</button></div>
    <p class="mkeys">Enter 삭제 · Esc 취소</p>`);
  $('#mOk').onclick = () => { closeModal(); deleteElements(ids); toast('삭제했어요. (Ctrl+Z로 되돌리기)'); };
  $('#mViewOnly').onclick = () => { closeModal(); removeFromView(ids.filter(id => curView().placements[id])); sel.clear(); commit(); afterStructuralChange(); toast('이 뷰에서 뺐어요. (모델에는 남아 있어요)'); };
  $('#mCancel').onclick = closeModal;
  $('#mOk').focus(); // Enter activates the focused 삭제 button
}
function confirmDeleteRel(rid) {
  const r = doc.rels[rid]; if (!r) return;
  const nm = eid => (doc.elements[eid] && doc.elements[eid].name) || '?';
  const arrow = edgeRelsFor(rid);
  const body = `${nm(r.source)} → ${nm(r.target)}` + (r.label ? `\n“${r.label}”` : '')
    + '\n삭제하면 모든 뷰에서 이 관계가 사라져요.'
    + (arrow.length > 1 ? `\n이 화살표는 관계 ${arrow.length}개를 묶어 보여줘요. 숨기기는 화살표 전체에, 삭제는 선택한 관계에만 적용돼요.` : '');
  openModal(`<h2>관계 삭제</h2><p style="white-space:pre-line;color:var(--mute);line-height:1.6">${esc(body)}</p>
    <div class="mrow"><button id="mCancel">취소</button><button id="mViewOnly">이 뷰에서만 숨기기</button><button class="danger" id="mOk">삭제</button></div>
    <p class="mkeys">Enter 삭제 · Esc 취소</p>`);
  $('#mViewOnly').onclick = () => { closeModal(); hideRelsInView(arrow); };
  $('#mOk').onclick = () => { closeModal(); delete doc.rels[rid]; if (selRel === rid) selRel = null; commit(); afterStructuralChange(); toast('관계를 삭제했어요. (Ctrl+Z로 되돌리기)'); };
  $('#mCancel').onclick = closeModal;
  $('#mOk').focus();
}
window.addEventListener('keydown', e => {
  const typing = /INPUT|TEXTAREA|SELECT/.test(e.target.tagName || '') || e.target.isContentEditable;
  if (!$('#modal').hidden) {
    if (e.key === 'Escape') { e.preventDefault(); closeModal(); }
    else if (e.key === 'Enter' && !typing && !e.isComposing) {
      // Enter = the focused dialog button (삭제 by default)
      const f = document.activeElement, ok = $('#mOk');
      const btn = f && f.tagName === 'BUTTON' && $('#modalBox').contains(f) ? f : ok;
      if (btn) { e.preventDefault(); btn.click(); }
    }
    return;
  }
  if ((e.key === 'Delete' || e.key === 'Backspace') && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); deleteSelectionWithConfirm(); }
});

/* keyboard (browser fallback only; Electron uses menu accelerators) */
if (!isElectron) window.addEventListener('keydown', e => {
  const typing = /INPUT|TEXTAREA|SELECT/.test((e.target.tagName || ''));
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); doSave(e.shiftKey); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') { e.preventDefault(); guard(() => doOpen()); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') { e.preventDefault(); guard(doNew); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'j') { e.preventDefault(); toggleTheme(); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && !typing) { e.preventDefault(); sel = new Set(placedIds()); draw(); renderInspector(); }
});

/* ============================================================
   INIT
   ============================================================ */
window.addEventListener('resize', resize);
// the stage also changes size when the inspector panel opens/closes — keep the SVG viewBox in sync
// (otherwise the drawing gets scaled and mouse positions no longer match elements)
if (window.ResizeObserver) new ResizeObserver(() => {
  const r = stage.getBoundingClientRect();
  if (Math.abs(r.width - VB.w) > .5 || Math.abs(r.height - VB.h) > .5) resize();
}).observe(stage);
applyTheme();
resize();
loadDoc(newDoc());
// expose for tests
window.__c4 = { get doc() { return doc; }, get sel() { return sel; }, get cam() { return cam; }, get curViewId() { return curViewId; }, createElementFromSpec, addRelationship, drillInto, switchView, normalize, newDoc, exportSVG, buildExportSVG, buildExportHTML, loadDoc, curView, placedIds, viewEdges, toggleTheme, doSave, deleteElements };
