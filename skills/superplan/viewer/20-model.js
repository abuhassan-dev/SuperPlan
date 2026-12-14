// What a board shows, and where each card goes.
const GROUP_OVER = 24;       // more own files than this get grouped into folders
const MAX_GHOSTS = 8;
const PER_COLUMN = 6;
let VERT = false;         // true while boards are laid out top to bottom (narrow screens)

function commonDir(paths) {
  if (!paths.length) return '';
  let parts = paths[0].split('/').slice(0, -1);
  for (const p of paths) {
    const q = p.split('/').slice(0, -1);
    let i = 0;
    while (i < parts.length && i < q.length && parts[i] === q[i]) i++;
    parts = parts.slice(0, i);
  }
  return parts.join('/');
}

/** Split a node's own files into loose files and folder groups under `base`. */
function groupFiles(idxs, base) {
  if (idxs.length <= GROUP_OVER) return { loose: idxs, groups: new Map() };
  const cut = base ? base.length + 1 : 0;
  const loose = [];
  const groups = new Map();
  for (const i of idxs) {
    const rest = G.files[i].p.slice(cut);
    const slash = rest.indexOf('/');
    if (slash < 0) loose.push(i);
    else { const d = (base ? base + '/' : '') + rest.slice(0, slash); (groups.get(d) || groups.set(d, []).get(d)).push(i); }
  }
  if (groups.size <= 1 && !loose.length) {                 // one folder holding everything: look inside it
    const [d, list] = [...groups][0];
    return groupFiles(list, d);
  }
  return { loose, groups };
}

/**
 * @returns { key, items: Map<id,item>, itemOfFile(idx) -> id|null, itemOfNode(nodeId) -> id|null }
 * item = { id, type:'node'|'dir'|'file', node?, dir?, file?, files:[idx…], ghost?:bool }
 */
function boardModel(key) {
  const items = new Map();
  const fileItem = new Map();
  const add = (item) => { items.set(item.id, item); for (const i of item.files) fileItem.set(i, item.id); return item; };

  if (key.startsWith('t:')) {
    for (const i of S.trace.files) add({ id: 'f:' + i, type: 'file', file: i, files: [i] });
    const nodeItems = new Set(S.trace.nodes);
    for (const id of nodeItems) items.set('n:' + id, { id: 'n:' + id, type: 'node', node: id, files: [] });
    return { key, items, itemOfFile: (i) => fileItem.get(i) || null, itemOfNode: (id) => (nodeItems.has(id) ? 'n:' + id : null), trace: true };
  }

  let nodeId = null, dir = null;
  if (key.startsWith('n:')) nodeId = key.slice(2);
  else if (key.startsWith('d:')) { const bar = key.indexOf('|'); nodeId = key.slice(2, bar); dir = key.slice(bar + 1); }

  if (dir == null) for (const c of kids.get(nodeId || '') || []) add({ id: 'n:' + c.id, type: 'node', node: c.id, files: deepFiles(c.id) });
  let own = nodeId ? ownFiles.get(nodeId) || [] : [];
  if (dir != null) own = own.filter((i) => G.files[i].p.startsWith(dir + '/'));
  const { loose, groups } = groupFiles(own, dir != null ? dir : commonDir(own.map((i) => G.files[i].p)));
  for (const i of loose) add({ id: 'f:' + i, type: 'file', file: i, files: [i] });
  for (const [d, list] of groups) add({ id: `d:${nodeId}|${d}`, type: 'dir', node: nodeId, dir: d, files: list });

  const here = nodeId ? chain(nodeId) : [];
  /** The card that stands for something outside this board: the outermost part that isn't one of our ancestors. */
  const ghostOfNode = (id) => {
    const c = chain(id);
    let i = 0;
    while (i < c.length && i < here.length && c[i] === here[i]) i++;
    return i < c.length ? 'n:' + c[i] : null;
  };
  const ghost = (id, make) => { if (!items.has(id)) items.set(id, { ...make(), id, ghost: true }); return id; };
  const itemOfFile = (i) => {
    if (fileItem.has(i)) return fileItem.get(i);
    const f = G.files[i];
    const g = ghostOfNode(f.node);
    if (g) return ghost(g, () => ({ type: 'node', node: g.slice(2), files: [] }));
    // The file belongs to this node (another folder of it) or to one of its ancestors.
    return ghost('f:' + i, () => ({ type: 'file', file: i, files: [i] }));
  };
  const itemOfNode = (id) => {
    if (items.has('n:' + id) && !items.get('n:' + id).ghost) return 'n:' + id;
    const c = chain(id);
    if (!c.length) return null;
    if (here.length && c.length > here.length && here.every((x, k) => c[k] === x)) {      // inside this board's node
      const child = 'n:' + c[here.length];
      return items.has(child) ? child : null;
    }
    if (!here.length) return items.has('n:' + c[0]) ? 'n:' + c[0] : null;
    if (here.includes(id)) return null;                    // this board's own node or an ancestor
    const g = ghostOfNode(id);
    return g ? ghost(g, () => ({ type: 'node', node: g.slice(2), files: [] })) : null;
  };
  return { key, items, itemOfFile, itemOfNode };
}

/** Aggregate file-level connections into the lines between this board's cards. */
function boardEdges(model) {
  const agg = new Map();
  const link = (a, b, kind, detail) => {
    if (!a || !b || a === b) return;
    const A = model.items.get(a), B = model.items.get(b);
    if (!A || !B || (A.ghost && B.ghost)) return;
    const k = a + '>' + b;
    let e = agg.get(k);
    if (!e) agg.set(k, (e = { id: k, from: a, to: b, count: 0, kinds: new Set(), details: [] }));
    e.count++; e.kinds.add(kind);
    if (e.details.length < 60) e.details.push(detail);
  };
  const inBoard = new Set();
  for (const it of model.items.values()) for (const i of it.files) inBoard.add(i);
  for (const i of inBoard) {
    for (const [j, kind, label] of OUT[i]) link(model.itemOfFile(i), model.trace && !inBoard.has(j) ? null : model.itemOfFile(j), kind, { a: i, b: j, kind, label });
    if (!model.trace) for (const [j, kind, label] of IN[i]) if (!inBoard.has(j)) link(model.itemOfFile(j), model.itemOfFile(i), kind, { a: j, b: i, kind, label });
  }
  const refItem = (ref) => (nodeById.has(ref) ? model.itemOfNode(ref) : fileIdx.has(ref) ? (model.trace && !inBoard.has(fileIdx.get(ref)) ? null : model.itemOfFile(fileIdx.get(ref))) : null);
  for (const x of G.xedges) {
    const touches = (ref) => (nodeById.has(ref) ? model.items.has('n:' + ref) && !model.items.get('n:' + ref).ghost || deepFiles(ref).some((i) => inBoard.has(i)) : inBoard.has(fileIdx.get(ref)));
    if (!touches(x.from) && !touches(x.to)) continue;
    link(refItem(x.from), refItem(x.to), x.kind, { x });
  }
  // Keep the busiest outside cards only, so a board stays readable.
  const weight = new Map();
  for (const e of agg.values()) for (const id of [e.from, e.to]) if (model.items.get(id).ghost) weight.set(id, (weight.get(id) || 0) + e.count);
  const keep = new Set([...weight].sort((a, b) => b[1] - a[1]).slice(0, MAX_GHOSTS).map(([id]) => id));
  let hidden = 0;
  for (const [id, it] of [...model.items]) if (it.ghost && !keep.has(id)) { model.items.delete(id); hidden++; }
  const edges = [...agg.values()].filter((e) => model.items.has(e.from) && model.items.has(e.to));
  return { edges, hiddenGhosts: hidden };
}

const CARD_W = 264;
// Tall enough for two full lines of description in the language's own line height: text is never cut mid-line.
const cardH = (it) => { const r = rtl() ? 1 : 0; return it.ghost ? 62 + r * 4 : it.type === 'node' ? (nodeById.get(it.node)?.kind === 'external' ? 112 + r * 10 : 126 + r * 14) : it.type === 'dir' ? 82 + r * 6 : 104 + r * 10; };

/** Layered layout: things that use others sit before them, in the reading direction. */
function layout(model, edges) {
  const ids = [...model.items.keys()];
  const out = new Map(ids.map((id) => [id, []]));
  const inn = new Map(ids.map((id) => [id, []]));
  for (const e of edges) { out.get(e.from).push(e.to); inn.get(e.to).push(e.from); }

  // Break cycles: depth-first, ignoring any edge that points back up the current path.
  const state = new Map();
  const fwd = new Map(ids.map((id) => [id, []]));
  const order = [...ids].sort((a, b) => (inn.get(a).length - out.get(a).length) - (inn.get(b).length - out.get(b).length));
  for (const root of order) {
    if (state.get(root)) continue;
    const stack = [[root, 0]];
    state.set(root, 1);
    while (stack.length) {
      const top = stack[stack.length - 1];
      const nexts = out.get(top[0]);
      if (top[1] >= nexts.length) { state.set(top[0], 2); stack.pop(); continue; }
      const nx = nexts[top[1]++];
      if (state.get(nx) === 1) continue;                    // back edge
      fwd.get(top[0]).push(nx);
      if (!state.get(nx)) { state.set(nx, 1); stack.push([nx, 0]); }
    }
  }
  // Longest-path layering over the acyclic part.
  const layer = new Map();
  const indeg = new Map(ids.map((id) => [id, 0]));
  for (const id of ids) for (const n of fwd.get(id)) indeg.set(n, indeg.get(n) + 1);
  const queue = ids.filter((id) => !indeg.get(id));
  for (const id of queue) layer.set(id, 0);
  for (let q = 0; q < queue.length; q++) {
    const id = queue[q];
    for (const n of fwd.get(id)) {
      layer.set(n, Math.max(layer.get(n) || 0, layer.get(id) + 1));
      indeg.set(n, indeg.get(n) - 1);
      if (!indeg.get(n)) queue.push(n);
    }
  }
  for (const id of ids) if (!layer.has(id)) layer.set(id, 0);
  // Cards with no lines at all go in their own block at the end rather than crowding the first column.
  const lonely = ids.filter((id) => !out.get(id).length && !inn.get(id).length);
  const maxLayer = Math.max(0, ...ids.filter((id) => !lonely.includes(id)).map((id) => layer.get(id)));
  if (lonely.length && lonely.length < ids.length) for (const id of lonely) layer.set(id, maxLayer + 1);

  let cols = [];
  for (const id of ids) (cols[layer.get(id)] ||= []).push(id);
  cols = cols.filter(Boolean);
  // A long chain of near-empty columns makes a strip too wide to read: fold neighbouring columns together until the board is roughly square.
  const maxCols = Math.max(4, Math.ceil(Math.sqrt(ids.length)));
  if (cols.length > maxCols) {
    const folded = Array.from({ length: maxCols }, () => []);
    cols.forEach((c, i) => folded[Math.floor((i * maxCols) / cols.length)].push(...c));
    cols = folded.filter((c) => c.length);
  }
  // Order inside each column by where neighbours sit, a few sweeps each way.
  const pos = new Map();
  const place = () => cols.forEach((c) => c.forEach((id, i) => pos.set(id, i)));
  const stable = (a, b) => { const A = model.items.get(a), B = model.items.get(b); return (A.ghost ? 1 : 0) - (B.ghost ? 1 : 0) || label(A).localeCompare(label(B)); };
  cols.forEach((c) => c.sort(stable));
  place();
  const bary = (id, neigh) => { const ns = neigh.get(id).filter((n) => pos.has(n)); return ns.length ? ns.reduce((s, n) => s + pos.get(n), 0) / ns.length : pos.get(id); };
  for (let sweep = 0; sweep < 4; sweep++) {
    for (let i = 1; i < cols.length; i++) { cols[i].sort((a, b) => bary(a, inn) - bary(b, inn)); place(); }
    for (let i = cols.length - 2; i >= 0; i--) { cols[i].sort((a, b) => bary(a, out) - bary(b, out)); place(); }
  }
  // Tall columns wrap into several. On a narrow screen the map runs top to bottom instead, two cards to a row.
  VERT = window.innerWidth < 700;
  const perGroup = VERT ? 2 : PER_COLUMN;
  const wrapped = [];
  for (const c of cols) {
    const n = Math.ceil(c.length / perGroup);
    const per = Math.ceil(c.length / n);
    for (let i = 0; i < c.length; i += per) wrapped.push(c.slice(i, i + per));
  }
  const GAP_X = 120, GAP_Y = 22;
  const boxes = new Map();
  if (VERT) {
    let y = 0;
    wrapped.forEach((row, ri) => {
      const list = rtl() ? [...row].reverse() : row;
      const h = Math.max(...row.map((id) => cardH(model.items.get(id))));
      list.forEach((id, i) => boxes.set(id, { x: (i - (list.length - 1) / 2) * (CARD_W + 28) - CARD_W / 2, y, w: CARD_W, h: cardH(model.items.get(id)), col: ri }));
      y += h + 64;
    });
    return boxes;
  }
  wrapped.forEach((c, ci) => {
    const total = c.reduce((s, id) => s + cardH(model.items.get(id)), 0) + GAP_Y * (c.length - 1);
    let y = -total / 2;
    for (const id of c) {
      const h = cardH(model.items.get(id));
      const x = ci * (CARD_W + GAP_X);
      boxes.set(id, { x: rtl() ? -x - CARD_W : x, y, w: CARD_W, h, col: ci });
      y += h + GAP_Y;
    }
  });
  return boxes;
}

function label(it) {
  if (it.type === 'node') return tx(nodeById.get(it.node)?.label) || it.node;
  if (it.type === 'dir') return it.dir.slice(it.dir.lastIndexOf('/') + 1) + '/';
  return fileTitle(G.files[it.file]);
}

/** Everything that would be affected if these files changed: whatever uses them, directly or through others. */
function dependents(seed) {
  const depth = new Map(seed.map((i) => [i, 0]));
  const queue = [...seed];
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q];
    for (const [j] of IN[i]) if (!depth.has(j)) { depth.set(j, depth.get(i) + 1); queue.push(j); }
  }
  for (const i of seed) depth.delete(i);
  return depth;
}
/** Everything these files rely on, to a few steps. */
function reach(seed, maxDepth = 6) {
  const depth = new Map(seed.map((i) => [i, 0]));
  const queue = [...seed];
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q];
    if (depth.get(i) >= maxDepth) continue;
    for (const [j] of OUT[i]) if (!depth.has(j)) { depth.set(j, depth.get(i) + 1); queue.push(j); }
  }
  return depth;
}
