// Drawing a board: cards, the lines between them, pan and zoom, moving between boards.
let M = null;        // current board model
let EDGES = [];      // aggregated edges on it
let BOX = new Map(); // item id -> { x, y, w, h }
const history = [];

function boardTitle(key) {
  if (!key) return tx(G.project.name);
  if (key.startsWith('t:')) return S.trace?.title || '';
  if (key.startsWith('n:')) return tx(nodeById.get(key.slice(2))?.label) || key.slice(2);
  const dir = key.slice(key.indexOf('|') + 1);
  return dir.slice(dir.lastIndexOf('/') + 1) + '/';
}
function boardParents(key) {
  if (!key) return [];
  if (key.startsWith('t:')) return [''];
  const bar = key.indexOf('|');
  const nodeId = key.startsWith('n:') ? key.slice(2) : key.slice(2, bar);
  const out = ['', ...chain(nodeId).map((id) => 'n:' + id)];
  if (key.startsWith('n:')) out.pop();
  return out;
}
/** The board on which a file's own card appears, and that card's id. */
function homeOf(i) {
  const f = G.files[i];
  if (!nodeById.has(f.node)) return { board: '', id: 'f:' + i };
  let key = 'n:' + f.node;
  for (let guard = 0; guard < 12; guard++) {
    const m = boardModel(key);
    for (const it of m.items.values()) {
      if (it.ghost || !it.files.includes(i)) continue;
      if (it.type === 'file') return { board: key, id: it.id };
      if (it.type === 'dir') { key = it.id; break; }
    }
  }
  return { board: key, id: 'f:' + i };
}

function go(key, { select = null, push = true } = {}) {
  if (push && key !== S.board) history.push({ board: S.board, sel: S.sel, trace: S.trace });
  S.board = key;
  S.sel = select;
  S.impact = null;
  render();
  fit(false);
  if (select) showPanel(select); else showOverview();
}
function back() {
  const h = history.pop();
  if (!h) { if (S.board) go('', { push: false }); return; }
  S.trace = h.trace;
  go(h.board, { select: h.sel, push: false });
}
function openItem(id) {
  const it = M.items.get(id);
  if (!it) return;
  if (it.type === 'file') {
    if (it.ghost || M.trace) { const home = homeOf(it.file); go(home.board, { select: home.id }); } else select(id);
    return;
  }
  if (it.type === 'dir') return go(it.id);
  const n = nodeById.get(it.node);
  if (n.kind === 'external' || (!(kids.get(n.id) || []).length && !(ownFiles.get(n.id) || []).length)) return select(id);
  go('n:' + it.node);
}
/** Show a node or file wherever it lives. ref: node id, file path or file index. */
function reveal(ref) {
  if (typeof ref === 'number' || fileIdx.has(ref)) {
    const home = homeOf(typeof ref === 'number' ? ref : fileIdx.get(ref));
    return go(home.board, { select: home.id });
  }
  const n = nodeById.get(ref);
  if (!n) return;
  go(n.parent ? 'n:' + n.parent : '', { select: 'n:' + n.id });
}

function select(id) {
  S.sel = id;
  S.impact = null;
  paintState();
  if (id) showPanel(id); else showOverview();
}

// ---- cards --------------------------------------------------------------------------------------
function badges(it) {
  const out = [];
  const fs = it.files || [];
  const list = fs.flatMap((i) => findingsByFile.get(i) || []);
  const w = worst(list.filter((f) => f.severity !== 'info'));
  if (w) out.push(el('span.badge.sev-' + w, { title: t('ui.problems', { count: list.length }) }, num(list.filter((f) => f.severity !== 'info').length)));
  let fresh = fs.filter((i) => recentByFile.has(i)).length;
  if (it.type === 'node' && recentByNode.has(it.node)) fresh++;
  if (fresh) out.push(el('span.badge.fresh', it.type === 'file' ? t(recentByFile.get(it.file)?.change === 'new' ? 'ui.new' : 'ui.changed') : t('ui.nChanged', { count: fresh, n: num(fresh) })));
  if (S.impact?.has(it.id)) out.push(el('span.badge.hit', t('ui.affected', { count: S.impact.get(it.id), n: num(S.impact.get(it.id)) })));
  return out;
}

function cardFor(it) {
  const box = BOX.get(it.id);
  const base = { dataset: { id: it.id }, style: `left:${box.x}px;top:${box.y}px;width:${box.w}px;height:${box.h}px`, dir: rtl() ? 'rtl' : 'ltr', tabindex: 0, role: 'button' };
  if (it.type === 'node') {
    const n = nodeById.get(it.node);
    const routes = it.files.reduce((s, i) => s + (G.files[i].rt?.length || 0), 0);
    const meta = [];
    if (it.files.length) meta.push(t('ui.nFiles', { count: it.files.length, n: num(it.files.length) }));
    if (routes) meta.push(t('ui.nEndpoints', { count: routes, n: num(routes) }));
    return el(`div.card.node.k-${n.kind}${it.ghost ? '.ghost' : ''}${n.kind === 'external' ? '.ext' : ''}`, base,
      el('div.c-top', el('span.kind', kindLabel(n.kind)), badges(it)),
      el('div.c-title', { dir: 'auto' }, tx(n.label) || n.id),
      !it.ghost && el('div.c-desc', { dir: 'auto' }, tx(n.summary)),
      !it.ghost && meta.length ? el('div.c-meta', meta.join(' · ')) : null);
  }
  if (it.type === 'dir') {
    return el('div.card.dir', base,
      el('div.c-top', el('span.kind', t('ui.folder')), badges(it)),
      el('div.c-title', code(it.dir.slice(it.dir.lastIndexOf('/') + 1) + '/')),
      el('div.c-meta', t('ui.nFiles', { count: it.files.length, n: num(it.files.length) })));
  }
  const f = G.files[it.file];
  const named = !S.dev && tx(f.n);
  const chips = [];
  if (f.rt?.length) chips.push(el('span.chip', t('ui.nEndpoints', { count: f.rt.length, n: num(f.rt.length) })));
  if (f.sc?.length) chips.push(el('span.chip', t('ui.screen')));
  if (f.unity) chips.push(el('span.chip', 'Unity'));
  return el(`div.card.file${it.ghost ? '.ghost' : ''}${f.cat === 'test' ? '.test' : ''}${notesByRef.has(f.p) ? '.noted' : ''}`, base,
    el('div.c-top', el('span.kind', f.lang || f.cat), chips, badges(it)),
    el('div.c-title', { dir: 'auto' }, named ? tx(f.n) : code(fileName(f))),
    !it.ghost && (S.dev ? el('div.c-desc', { dir: 'auto' }, tx(f.d)) : el('div.c-desc', { dir: 'auto' }, tx(f.d))),
    !it.ghost && named ? el('div.c-path', code(f.p)) : null);
}

// ---- wires --------------------------------------------------------------------------------------
function wirePath(a, b) {
  if (VERT) {
    const ax = a.x + a.w / 2 + (a.slotOut || 0) * 3, bx = b.x + b.w / 2 + (b.slotIn || 0) * 3;
    if (b.y > a.y + 20) { const y1 = a.y + a.h, y2 = b.y, c = Math.max(26, (y2 - y1) * 0.45); return { d: `M${ax},${y1} C${ax},${y1 + c} ${bx},${y2 - c} ${bx},${y2}`, end: [bx, y2], angle: 90 }; }
    if (a.y > b.y + 20) { const y1 = a.y, y2 = b.y + b.h, c = Math.max(26, (y1 - y2) * 0.45); return { d: `M${ax},${y1} C${ax},${y1 - c} ${bx},${y2 + c} ${bx},${y2}`, end: [bx, y2], angle: -90 }; }
    const y1 = a.y + a.h, y2 = b.y + b.h;
    return { d: `M${ax},${y1} C${ax},${y1 + 44} ${bx},${y2 + 44} ${bx},${y2}`, end: [bx, y2], angle: -90 };
  }
  // In the reading direction, a card's lines leave from its far side and arrive at its near side.
  const fwd = rtl() ? -1 : 1;
  const ahead = (b.x - a.x) * fwd > 20;
  const behind = (a.x - b.x) * fwd > 20;
  const ay = a.y + a.h / 2 + (a.slotOut || 0), by = b.y + b.h / 2 + (b.slotIn || 0);
  const far = (r) => (fwd > 0 ? r.x + r.w : r.x), near = (r) => (fwd > 0 ? r.x : r.x + r.w);
  if (ahead) {
    const x1 = far(a), x2 = near(b), c = Math.max(40, Math.abs(x2 - x1) * 0.45) * fwd;
    return { d: `M${x1},${ay} C${x1 + c},${ay} ${x2 - c},${by} ${x2},${by}`, end: [x2, by], angle: fwd > 0 ? 0 : 180 };
  }
  if (behind) {                                           // against the flow: the same curve, the other way round
    const x1 = near(a), x2 = far(b), c = Math.max(40, Math.abs(x2 - x1) * 0.45) * fwd;
    return { d: `M${x1},${ay} C${x1 - c},${ay} ${x2 + c},${by} ${x2},${by}`, end: [x2, by], angle: fwd > 0 ? 180 : 0 };
  }
  const x = far(a), c = 70 * fwd;                          // same column: bulge out to the side
  return { d: `M${x},${ay} C${x + c},${ay} ${x + c},${by} ${x},${by}`, end: [x, by], angle: fwd > 0 ? 180 : 0 };
}

function drawWires() {
  const layer = clear($('wires'));
  if (!BOX.size) return;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const b of BOX.values()) { minX = Math.min(minX, b.x); minY = Math.min(minY, b.y); maxX = Math.max(maxX, b.x + b.w); maxY = Math.max(maxY, b.y + b.h); }
  const pad = 160;
  layer.setAttribute('viewBox', `${minX - pad} ${minY - pad} ${maxX - minX + pad * 2} ${maxY - minY + pad * 2}`);
  layer.style.cssText = `left:${minX - pad}px;top:${minY - pad}px;width:${maxX - minX + pad * 2}px;height:${maxY - minY + pad * 2}px`;
  // Spread the lines on each side of a card so they don't all meet at one point.
  const outs = new Map(), ins = new Map();
  for (const e of EDGES) { (outs.get(e.from) || outs.set(e.from, []).get(e.from)).push(e); (ins.get(e.to) || ins.set(e.to, []).get(e.to)).push(e); }
  const slot = (list, other, id) => { const sorted = [...list].sort((p, q) => BOX.get(p[other]).y - BOX.get(q[other]).y); const h = BOX.get(id).h; const step = Math.min(12, (h - 24) / Math.max(1, sorted.length)); return new Map(sorted.map((e, i) => [e, (i - (sorted.length - 1) / 2) * step])); };
  const so = new Map(), si = new Map();
  for (const [id, l] of outs) so.set(id, slot(l, 'to', id));
  for (const [id, l] of ins) si.set(id, slot(l, 'from', id));
  layer.classList.toggle('calm', EDGES.length > 70);          // a crowded board keeps still until you point at a line
  for (const e of EDGES) {
    const a = { ...BOX.get(e.from), slotOut: so.get(e.from).get(e) }, b = { ...BOX.get(e.to), slotIn: si.get(e.to).get(e) };
    const p = wirePath(a, b);
    const kind = e.kinds.has('http') || e.kinds.has('rpc') ? 'http' : e.kinds.has('event') || e.kinds.has('queue') ? 'event' : e.kinds.has('data') ? 'data' : 'import';
    const g = svg('g', { class: `wire w-${kind}`, 'data-id': e.id, 'data-from': e.from, 'data-to': e.to });
    g.append(svg('path', { class: 'hit', d: p.d }));
    const w = Math.min(3.2, 1.2 + Math.log2(e.count) * 0.4);
    const start = /^M(-?[\d.]+),(-?[\d.]+)/.exec(p.d);
    g.append(svg('path', { class: 'glow', d: p.d, 'stroke-width': w + 5 }));
    g.append(svg('path', { class: 'line', d: p.d, 'stroke-width': w }));
    g.append(svg('path', { class: 'flow', d: p.d, 'stroke-width': w + 1.4 }));   // dots that travel the way the line points
    if (start) g.append(svg('circle', { class: 'tail', cx: start[1], cy: start[2], r: 2.6 }));
    g.append(svg('path', { class: 'head', d: 'M0.5,0 L-8.5,-4.2 Q-6.6,0 -8.5,4.2 Z', transform: `translate(${p.end[0]},${p.end[1]}) rotate(${p.angle})` }));
    g.addEventListener('click', (ev) => { ev.stopPropagation(); showEdge(e); });
    layer.append(g);
  }
}

let ENTERED = null;      // the board whose cards last animated in
function render() {
  M = boardModel(S.board);
  const be = boardEdges(M);
  EDGES = be.edges;
  BOX = layout(M, EDGES);
  const cards = clear($('cards'));
  // Cards arrive in reading order when the board itself changed, not on every repaint.
  const entering = ENTERED !== S.board;
  ENTERED = S.board;
  cards.classList.toggle('enter', entering);
  $('wires').classList.toggle('enter', entering);
  const ordered = [...M.items.values()].sort((a, b) => { const A = BOX.get(a.id), B = BOX.get(b.id); return (VERT ? A.y - B.y : (rtl() ? B.x - A.x : A.x - B.x)) || A.y - B.y; });
  ordered.forEach((it, i) => { const c = cardFor(it); c.style.setProperty('--i', Math.min(i, 40)); cards.append(c); });
  drawWires();
  [...$('wires').children].forEach((w, i) => w.style.setProperty('--i', Math.min(i, 60)));
  const empty = $('empty');
  empty.hidden = M.items.size > 0;
  if (!M.items.size) empty.textContent = t('ui.emptyBoard');
  renderCrumbs();
  paintState();
}

function paintState() {
  const near = new Set();
  if (S.sel) { near.add(S.sel); for (const e of EDGES) { if (e.from === S.sel) near.add(e.to); if (e.to === S.sel) near.add(e.from); } }
  for (const c of $('cards').children) {
    const id = c.dataset.id;
    c.classList.toggle('sel', id === S.sel);
    c.classList.toggle('dim', S.impact ? !(S.impact.has(id) || id === S.sel) : !!S.sel && !near.has(id));
    c.classList.toggle('impact', !!S.impact?.has(id));
  }
  for (const w of $('wires').children) {
    const on = S.sel && (w.dataset.from === S.sel || w.dataset.to === S.sel);
    w.classList.toggle('on', !!on);
    w.classList.toggle('dim', !!S.sel && !on);
  }
}

function renderCrumbs() {
  const nav = clear($('crumbs'));
  const trail = [...boardParents(S.board), S.board].filter((k, i, l) => l.indexOf(k) === i);
  trail.forEach((key, i) => {
    if (i) nav.append(el('span.sep', rtl() ? '‹' : '›'));
    const last = i === trail.length - 1;
    nav.append(el('button.crumb' + (last ? '.here' : ''), { type: 'button', dir: 'auto', onclick: () => !last && go(key) }, key ? boardTitle(key) : t('ui.wholeApp')));
  });
  $('brand-name').textContent = tx(G.project.name);
}

// ---- pan and zoom -------------------------------------------------------------------------------
function applyView(animate) {
  const w = $('world');
  w.classList.toggle('smooth', !!animate);
  w.style.transform = `translate(${S.x}px, ${S.y}px) scale(${S.zoom})`;
  $('stage').style.setProperty('--grid', `${28 * S.zoom}px`);
  $('stage').style.backgroundPosition = `${S.x}px ${S.y}px, 0 0`;
}
function fit(animate = true) {
  const st = $('stage').getBoundingClientRect();
  if (!BOX.size) { S.zoom = 1; S.x = st.width / 2; S.y = st.height / 2; return applyView(animate); }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const b of BOX.values()) { minX = Math.min(minX, b.x); minY = Math.min(minY, b.y); maxX = Math.max(maxX, b.x + b.w); maxY = Math.max(maxY, b.y + b.h); }
  const panelW = !$('panel').hidden && st.width > 900 ? $('panel').offsetWidth + 16 : 0;
  const topH = $('top').offsetHeight + 14;
  const availW = st.width - panelW - (st.width < 700 ? 28 : 80), availH = st.height - topH - 84;
  S.zoom = Math.max(0.2, Math.min(1.15, availW / (maxX - minX + 60), availH / (maxY - minY + 60)));
  const left = rtl() ? panelW : 0;                         // the panel sits at the end side
  S.x = left + (st.width < 700 ? 14 : 40) + (availW - (maxX - minX) * S.zoom) / 2 - minX * S.zoom;
  S.y = topH + (availH - (maxY - minY) * S.zoom) / 2 - minY * S.zoom;
  applyView(animate);
}
function zoomAt(cx, cy, factor) {
  const z = Math.max(0.15, Math.min(2.2, S.zoom * factor));
  S.x = cx - ((cx - S.x) / S.zoom) * z;
  S.y = cy - ((cy - S.y) / S.zoom) * z;
  S.zoom = z;
  applyView(false);
}
function centerOn(id) {
  const b = BOX.get(id);
  if (!b) return;
  const st = $('stage').getBoundingClientRect();
  S.x = st.width / 2 - (b.x + b.w / 2) * S.zoom;
  S.y = st.height / 2 - (b.y + b.h / 2) * S.zoom;
  applyView(true);
}

(function wireStage() {
  const stage = $('stage');
  const pointers = new Map();
  let drag = null, pinch = null, moved = false;
  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = stage.getBoundingClientRect();
    const mouseWheel = e.deltaMode !== 0 || (e.deltaX === 0 && Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 50);
    if (e.ctrlKey || e.metaKey || mouseWheel) zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * (e.ctrlKey && !mouseWheel ? 0.01 : 0.0015) * (e.deltaMode === 1 ? 30 : 1)));
    else { S.x -= e.deltaX; S.y -= e.deltaY; applyView(false); }
  }, { passive: false });
  stage.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    pointers.set(e.pointerId, e);
    moved = false;
    if (pointers.size === 1) drag = { x: e.clientX, y: e.clientY, sx: S.x, sy: S.y };
    if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), zoom: S.zoom }; drag = null; }
  });
  stage.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, e);
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const r = stage.getBoundingClientRect();
      const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      zoomAt((a.clientX + b.clientX) / 2 - r.left, (a.clientY + b.clientY) / 2 - r.top, (pinch.zoom * d / pinch.d) / S.zoom);
      moved = true;
    } else if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!moved && Math.hypot(dx, dy) < 5) return;
      if (!moved) { moved = true; stage.setPointerCapture(e.pointerId); stage.classList.add('grabbing'); }
      S.x = drag.sx + dx; S.y = drag.sy + dy; applyView(false);
    }
  });
  const up = (e) => { pointers.delete(e.pointerId); if (pointers.size < 2) pinch = null; if (!pointers.size) { drag = null; stage.classList.remove('grabbing'); } };
  stage.addEventListener('pointerup', up);
  stage.addEventListener('pointercancel', up);
  stage.addEventListener('click', (e) => {
    if (moved) { moved = false; return; }
    const card = e.target.closest('.card');
    if (card) select(card.dataset.id); else if (!e.target.closest('.wire')) select(null);
  });
  stage.addEventListener('dblclick', (e) => { const card = e.target.closest('.card'); if (card) openItem(card.dataset.id); });
  stage.addEventListener('keydown', (e) => { const card = e.target.closest?.('.card'); if (card && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.key === 'Enter' ? openItem(card.dataset.id) : select(card.dataset.id); } });
  $('z-in').onclick = () => { const r = stage.getBoundingClientRect(); zoomAt(r.width / 2, r.height / 2, 1.25); };
  $('z-out').onclick = () => { const r = stage.getBoundingClientRect(); zoomAt(r.width / 2, r.height / 2, 0.8); };
  $('z-fit').onclick = () => fit(true);
  let wasNarrow = window.innerWidth < 700;
  window.addEventListener('resize', () => { const narrow = window.innerWidth < 700; if (narrow !== wasNarrow) { wasNarrow = narrow; render(); } fit(false); });
})();
