// The side panel (overview, a part, a file, a connection), impact, and search.
function openPanel(...content) {
  const p = clear($('panel'));
  p.hidden = false;
  p.dir = rtl() ? 'rtl' : 'ltr';
  p.append(el('button.btn.icon.close', { type: 'button', 'aria-label': t('ui.close'), onclick: () => { p.hidden = true; } }, '×'), ...content.flat().filter(Boolean));
  p.scrollTop = 0;
}
const section = (title, ...body) => { const b = body.flat().filter(Boolean); return b.length ? el('section', el('h3', title), b) : null; };
const row = (attrs, ...kids) => el('button.row', { type: 'button', ...attrs }, ...kids);

function fileRow(i, extra) {
  const f = G.files[i];
  return row({ onclick: () => reveal(i) }, el('span.r-title', { dir: 'auto' }, fileTitle(f)), el('span.r-sub', code(f.p)), extra);
}
function nodeRow(id, extra) {
  const n = nodeById.get(id);
  return row({ onclick: () => reveal(id) }, el('span.r-title', { dir: 'auto' }, tx(n.label)), el('span.r-sub', kindLabel(n.kind)), extra);
}
const more = (list, limit, render) => {
  const out = list.slice(0, limit).map(render);
  if (list.length > limit) {
    const btn = el('button.btn.ghost.small', { type: 'button', onclick: () => { btn.replaceWith(...list.slice(limit).map(render)); } }, t('ui.showMore', { n: num(list.length - limit) }));
    out.push(btn);
  }
  return out;
};

/** Group file indexes by the part they belong to: [[nodeId, idx[]]], biggest first. */
function byPart(idxs) {
  const m = new Map();
  for (const i of idxs) { const k = G.files[i].node; (m.get(k) || m.set(k, []).get(k)).push(i); }
  return [...m].sort((a, b) => b[1].length - a[1].length);
}

function neighbours(files) {
  const set = new Set(files);
  const uses = new Set(), usedBy = new Set();
  for (const i of files) { for (const [j] of OUT[i]) if (!set.has(j)) uses.add(j); for (const [j] of IN[i]) if (!set.has(j)) usedBy.add(j); }
  return { uses: [...uses], usedBy: [...usedBy] };
}
function externalLinks(files, nodeId) {
  const paths = new Set(files.map((i) => G.files[i].p));
  const ids = new Set(nodeId ? [nodeId] : []);
  if (nodeId) for (const n of G.nodes) if (chain(n.id).includes(nodeId)) ids.add(n.id);
  const out = [];
  for (const x of G.xedges) {
    const a = paths.has(x.from) || ids.has(x.from), b = paths.has(x.to) || ids.has(x.to);
    if (a !== b) out.push({ x, other: a ? x.to : x.from, outgoing: a });
  }
  return out;
}
function linkList(files, nodeId) {
  const { uses, usedBy } = neighbours(files);
  const ext = externalLinks(files, nodeId);
  const group = (idxs) => (idxs.length > 8
    ? more(byPart(idxs), 8, ([id, list]) => (nodeById.has(id) ? nodeRow(id, el('span.count', num(list.length))) : fileRow(list[0])))
    : idxs.map((i) => fileRow(i)));
  const extRows = (outgoing) => ext.filter((e) => e.outgoing === outgoing).filter((e, i, l) => l.findIndex((o) => o.other === e.other) === i)
    .map((e) => (nodeById.has(e.other) ? nodeRow(e.other, e.x.label && el('span.count', { dir: 'auto' }, tx(e.x.label))) : fileIdx.has(e.other) ? fileRow(fileIdx.get(e.other)) : null));
  return [
    section(t('ui.uses'), group(uses), extRows(true)),
    section(t('ui.usedBy'), group(usedBy), extRows(false)),
  ];
}

/** The values a finding's sentences are filled with. Text the agent wrote may come per language. */
function findingParams(f) {
  const params = { file: f.file || '', line: f.line || '' };
  for (const [k, v] of Object.entries(f.params || {})) params[k] = v && typeof v === 'object' ? tx(v) : v;
  if (f.params?.variant) params.variantText = t(`health.rules.${f.rule}.variants.${f.params.variant}`);
  return params;
}
function findingCard(f, { withFile = true } = {}) {
  const params = findingParams(f);
  const fix = t(`health.rules.${f.rule}.fix`, params);
  if (f.overflow) return el('div.finding.sev-info', el('div.f-what', t('health.more', { more: num(f.params.more) })));
  return el('div.finding.sev-' + f.severity,
    el('div.f-head', el('span.dot'), el('strong', { dir: 'auto' }, t(`health.rules.${f.rule}.title`, params)), f.new && el('span.chip.fresh', t('ui.newFinding')), el('span.sev', t('health.severities.' + f.severity))),
    el('div.f-what', { dir: 'auto' }, t(`health.rules.${f.rule}.what`, params)),
    f.evidence && el('div.f-ev', code(f.evidence)),
    withFile && f.file && el('button.f-file', { type: 'button', onclick: () => fileIdx.has(f.file) && reveal(f.file) }, code(f.file + (f.line ? ':' + f.line : ''))),
    el('div.f-actions',
      el('button.btn.small.primary', { type: 'button', onclick: () => copy(fix, t('ui.fixCopied', { agent: AGENT })) }, t('ui.fixWith', { agent: AGENT })),
      f.file && fileIdx.has(f.file) && el('a.btn.small.ghost', { href: editorUrl(f.file, f.line) }, t('ui.openInEditor'))));
}

function statLine(pairs) {
  return el('div.stats', pairs.filter(([, v]) => v).map(([k, v]) => el('div.stat', el('b', num(v)), el('span', k))));
}

function showOverview() {
  if (S.board.startsWith('t:')) return openPanel(el('h2', { dir: 'auto' }, S.trace.title), el('p.lead', { dir: 'auto' }, S.trace.note || ''), el('button.btn', { type: 'button', onclick: back }, t('ui.back')));
  if (S.board) {
    const key = S.board;
    if (key.startsWith('n:')) return showNode(key.slice(2), true);
    const it = { type: 'dir', dir: key.slice(key.indexOf('|') + 1), node: key.slice(2, key.indexOf('|')), files: (ownFiles.get(key.slice(2, key.indexOf('|'))) || []).filter((i) => G.files[i].p.startsWith(key.slice(key.indexOf('|') + 1) + '/')) };
    return showDir(it);
  }
  const h = G.health;
  const langs = Object.entries(G.stats.byLang).sort((a, b) => b[1] - a[1]);
  const total = langs.reduce((s, [, v]) => s + v, 0) || 1;
  openPanel(
    el('div.eyebrow', t('ui.overview')),
    el('h2', { dir: 'auto' }, tx(G.project.name)),
    el('p.lead', { dir: 'auto' }, tx(G.project.summary)),
    statLine([[t('ui.stat.parts'), G.nodes.filter((n) => n.kind !== 'external' && !n.auto).length], [t('ui.stat.files'), G.stats.files], [t('ui.stat.endpoints'), G.stats.routes], [t('ui.stat.screens'), G.stats.screens], [t('ui.stat.lines'), G.stats.lines]]),
    el('div.langbar', langs.slice(0, 6).map(([l, v], i) => el('i.l' + i, { style: `flex:${v / total}`, title: `${l} ${Math.round((v / total) * 100)}%` }))),
    el('div.langkey', langs.slice(0, 6).map(([l, v], i) => el('span', el('i.l' + i), `${l} ${num(Math.round((v / total) * 100))}%`))),
    el('div.actions',
      G.tour?.length ? el('button.btn.primary', { type: 'button', onclick: () => startTour() }, t('ui.startTour')) : null,
      h ? el('button.btn', { type: 'button', onclick: showHealth }, t('ui.healthScore', { score: num(h.score) })) : null),
    section(t('ui.flows'), (G.flows || []).map((f) => row({ onclick: () => startFlow(f) }, el('span.r-title', { dir: 'auto' }, tx(f.title)), el('span.r-sub', { dir: 'auto' }, tx(f.description) || t('ui.nSteps', { count: f.steps.length, n: num(f.steps.length) }))))),
    G.recent?.tasks?.length ? section(t('ui.recent'), G.recent.tasks.slice(0, 3).map((task) => row({ onclick: showRecent }, el('span.r-title', { dir: 'auto' }, tx(task.title)), el('span.r-sub', { dir: 'auto' }, tx(task.summary))))) : null,
    el('p.foot', t('ui.builtWith', { agent: AGENT, date: new Date(G.builtAt).toLocaleDateString(S.lang, { year: 'numeric', month: 'short', day: 'numeric' }) }), ' · ', credit()));
}

function showPanel(id) {
  const it = M.items.get(id);
  if (!it) return showOverview();
  if (it.type === 'node') return showNode(it.node);
  if (it.type === 'dir') return showDir(it);
  showFile(it.file);
}

function impactButton(files, id) {
  return el('button.btn', { type: 'button', onclick: () => showImpact(files, id) }, t('ui.whatBreaks'));
}

function showNode(id, isBoard) {
  const n = nodeById.get(id);
  const files = deepFiles(id);
  const routes = files.reduce((s, i) => s + (G.files[i].rt?.length || 0), 0);
  const fl = files.flatMap((i) => findingsByFile.get(i) || []);
  const rec = recentByNode.get(id);
  const canOpen = !isBoard && n.kind !== 'external' && ((kids.get(id) || []).length || (ownFiles.get(id) || []).length);
  openPanel(
    el('div.eyebrow.k-' + n.kind, kindLabel(n.kind)),
    el('h2', { dir: 'auto' }, tx(n.label)),
    el('p.lead', { dir: 'auto' }, tx(n.summary)),
    tx(n.details) ? tx(n.details).split(/\n\s*\n/).map((p) => el('p', { dir: 'auto' }, p)) : null,
    n.tags?.length ? el('div.tags', n.tags.map((x) => el('span.chip', x))) : null,
    rec && el('div.note.fresh', { dir: 'auto' }, rec.note),
    (notesByRef.get(id) || []).map((x) => el('div.note', { dir: 'auto' }, tx(x.note))),
    statLine([[t('ui.stat.files'), files.length], [t('ui.stat.endpoints'), routes], [t('ui.stat.lines'), files.reduce((s, i) => s + G.files[i].lines, 0)]]),
    el('div.actions',
      canOpen ? el('button.btn.primary', { type: 'button', onclick: () => go('n:' + id) }, t('ui.lookInside')) : null,
      files.length ? impactButton(files, 'n:' + id) : null,
      el('button.btn.ghost', { type: 'button', onclick: () => askAbout(tx(n.label)) }, t('ui.askAbout'))),
    linkList(files, id),
    fl.length ? section(t('ui.health'), more(fl, 4, (f) => findingCard(f))) : null);
}

function showDir(it) {
  openPanel(
    el('div.eyebrow', t('ui.folder')),
    el('h2', code(it.dir + '/')),
    statLine([[t('ui.stat.files'), it.files.length], [t('ui.stat.lines'), it.files.reduce((s, i) => s + G.files[i].lines, 0)]]),
    el('div.actions', S.board !== it.id && it.id ? el('button.btn.primary', { type: 'button', onclick: () => go(it.id) }, t('ui.lookInside')) : null, impactButton(it.files, it.id)),
    section(t('ui.stat.files'), more(it.files, 12, (i) => fileRow(i))),
    linkList(it.files));
}

function authChip(a) {
  if (a === true) return el('span.chip.ok', t('ui.auth.yes'));
  if (a === false) return el('span.chip.warn', t('ui.auth.no'));
  return null;
}

function showFile(i) {
  const f = G.files[i];
  const rec = recentByFile.get(i);
  const fl = findingsByFile.get(i) || [];
  const node = nodeById.get(f.node);
  openPanel(
    el('div.eyebrow', node ? el('button.linkish', { type: 'button', onclick: () => reveal(node.id) }, tx(node.label)) : (f.lang || f.cat)),
    el('h2', { dir: 'auto' }, tx(f.n) || fileName(f)),
    el('p.lead', { dir: 'auto' }, tx(f.d) || t('ui.noDescription')),
    el('div.pathline', code(f.p), el('button.btn.small.ghost', { type: 'button', onclick: () => copy(f.p) }, t('ui.copy')), el('a.btn.small.ghost', { href: editorUrl(f.p) }, t('ui.openInEditor'))),
    rec && el('div.note.fresh', el('b', t(rec.change === 'new' ? 'ui.new' : 'ui.changed')), ' ', el('span', { dir: 'auto' }, tx(rec.note))),
    (notesByRef.get(f.p) || []).map((x) => el('div.note', { dir: 'auto' }, tx(x.note))),
    f.review && el('div.note', { dir: 'auto' }, t('ui.needsReview')),
    statLine([[t('ui.stat.lines'), f.lines], [t('ui.usedBy'), IN[i].length], [t('ui.uses'), OUT[i].length]]),
    el('div.actions', impactButton([i], 'f:' + i), el('button.btn.ghost', { type: 'button', onclick: () => showFiles(i) }, t('ui.inFiles')), el('button.btn.ghost', { type: 'button', onclick: () => askAbout(tx(f.n) || f.p) }, t('ui.askAbout'))),
    f.unity && section('Unity', el('p', code(f.unity.role || '')), f.unity.messages?.length ? el('div.tags', f.unity.messages.map((m) => el('span.chip', code(m)))) : null, f.unity.loadsScenes?.length ? el('p', t('ui.loadsScenes'), ' ', f.unity.loadsScenes.map((s) => el('span.chip', s))) : null),
    f.sc?.length ? section(t('ui.screens'), f.sc.map((s) => row({ onclick: () => showScreen(i, s) }, el('span.r-title', { dir: 'auto' }, s.n || s.r), el('span.r-sub', code(s.r))))) : null,
    f.rt?.length ? section(t('ui.endpoints'), more(f.rt, 12, (r) => el('div.route', el('div.route-head', el('span.method.m-' + r.m, r.m), code(r.p), authChip(r.a)), (tx(r.n) || tx(r.d)) && el('div.route-desc', { dir: 'auto' }, el('b', tx(r.n)), tx(r.n) && tx(r.d) ? ' — ' : '', tx(r.d))))) : null,
    f.rq?.length ? section(t('ui.requests'), more(f.rq, 8, (q) => el('div.route', el('div.route-head', el('span.method.m-' + q.m, q.m), code(q.u))))) : null,
    linkList([i]),
    fl.length ? section(t('ui.health'), fl.map((x) => findingCard(x, { withFile: false }))) : null,
    S.dev && f.ex?.length ? section(t('ui.exports'), more(f.ex, 14, ([name, kind, line, doc]) => el('a.row', { href: editorUrl(f.p, line) }, el('span.r-title', code(name)), el('span.r-sub', { dir: 'auto' }, doc || kind)))) : null);
}

function showEdge(e) {
  S.sel = null; paintState();
  for (const w of $('wires').children) { w.classList.toggle('on', w.dataset.id === e.id); w.classList.toggle('dim', w.dataset.id !== e.id); }
  const A = M.items.get(e.from), B = M.items.get(e.to);
  const detail = (d) => {
    if (d.x) return el('div.route', el('div.route-head', el('span.method', t('edges.' + d.x.kind)), el('span', { dir: 'auto' }, tx(d.x.label))), d.x.description && el('div.route-desc', { dir: 'auto' }, tx(d.x.description)));
    const a = G.files[d.a], b = G.files[d.b];
    return el('div.route',
      el('div.route-head', el('span.method', t('edges.' + d.kind)), d.label ? code(d.label) : null),
      el('div.pair', el('button.linkish', { type: 'button', dir: 'auto', onclick: () => reveal(d.a) }, fileTitle(a)), el('span.arrow', rtl() ? '←' : '→'), el('button.linkish', { type: 'button', dir: 'auto', onclick: () => reveal(d.b) }, fileTitle(b))));
  };
  openPanel(
    el('div.eyebrow', t('ui.connection')),
    el('h2', { dir: 'auto' }, label(A), ' ', el('span.arrow', rtl() ? '←' : '→'), ' ', label(B)),
    el('p.lead', t('ui.nConnections', { count: e.count, n: num(e.count) })),
    section(t('ui.details'), more(e.details, 20, detail)));
}

// ---- impact: what would be affected by a change -------------------------------------------------
function showImpact(files, id) {
  const dep = dependents(files);
  const idxs = [...dep.keys()];
  S.sel = M.items.has(id) ? id : S.sel;
  S.impact = new Map();
  for (const i of idxs) { const item = M.itemOfFile(i); if (item && M.items.has(item) && item !== id) S.impact.set(item, (S.impact.get(item) || 0) + 1); }
  render();
  const direct = idxs.filter((i) => dep.get(i) === 1);
  const screens = idxs.filter((i) => G.files[i].sc?.length);
  const routes = idxs.filter((i) => G.files[i].rt?.length);
  openPanel(
    el('div.eyebrow', t('ui.impact')),
    el('h2', { dir: 'auto' }, t('ui.impactTitle', { name: M.items.has(id) ? label(M.items.get(id)) : '' })),
    el('p.lead', idxs.length ? t('ui.impactLead', { count: idxs.length, n: num(idxs.length), direct: num(direct.length) }) : t('ui.impactNone')),
    statLine([[t('ui.impactDirect'), direct.length], [t('ui.impactIndirect'), idxs.length - direct.length], [t('ui.stat.screens'), screens.length], [t('ui.stat.endpoints'), routes.reduce((s, i) => s + G.files[i].rt.length, 0)]]),
    el('div.actions', el('button.btn', { type: 'button', onclick: () => { S.impact = null; render(); showPanel(S.sel); } }, t('ui.done'))),
    screens.length ? section(t('ui.impactScreens'), more(screens, 8, (i) => fileRow(i))) : null,
    section(t('ui.impactByPart'), more(byPart(idxs), 12, ([nid, list]) => (nodeById.has(nid) ? nodeRow(nid, el('span.count', num(list.length))) : fileRow(list[0])))),
    section(t('ui.impactDirect'), more(direct, 10, (i) => fileRow(i))));
}

// ---- search -------------------------------------------------------------------------------------
let SEARCH = null;
function searchIndex() {
  if (SEARCH && SEARCH.lang === S.lang) return SEARCH.items;
  const items = [];
  const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[ً-ٰٟـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
  for (const n of G.nodes) items.push({ kind: 'part', title: tx(n.label), sub: tx(n.summary), hay: norm(`${tx(n.label)} ${n.id} ${tx(n.summary)}`), run: () => reveal(n.id) });
  G.files.forEach((f, i) => {
    items.push({ kind: 'file', title: tx(f.n) || fileName(f), sub: f.p, mono: true, hay: norm(`${tx(f.n)} ${f.p} ${tx(f.d)}`), run: () => reveal(i) });
    for (const r of f.rt || []) items.push({ kind: 'endpoint', title: `${r.m} ${r.p}`, titleMono: true, sub: tx(r.n) || f.p, hay: norm(`${r.m} ${r.p} ${tx(r.n)} ${tx(r.d)}`), run: () => reveal(i) });
    for (const s of f.sc || []) items.push({ kind: 'screen', title: s.n || s.r, sub: s.r, mono: true, hay: norm(`${s.n} ${s.r}`), run: () => showScreen(i, s) });
  });
  for (const fl of G.flows || []) items.push({ kind: 'flow', title: tx(fl.title), sub: tx(fl.description), hay: norm(`${tx(fl.title)} ${tx(fl.description)}`), run: () => startFlow(fl) });
  SEARCH = { lang: S.lang, items, norm };
  return items;
}
function openPalette() {
  const pal = $('palette'), input = $('pal-in'), list = $('pal-list');
  pal.hidden = false;
  pal.dir = rtl() ? 'rtl' : 'ltr';
  input.value = '';
  input.placeholder = t('ui.searchPlaceholder');
  let active = 0, shown = [];
  const draw = () => {
    const items = searchIndex();
    const words = SEARCH.norm(input.value).split(/\s+/).filter(Boolean);
    shown = (words.length ? items.filter((it) => words.every((w) => it.hay.includes(w))) : items.filter((it) => it.kind === 'part' || it.kind === 'flow')).slice(0, 40);
    active = Math.min(active, Math.max(0, shown.length - 1));
    clear(list);
    if (!shown.length) list.append(el('div.pal-empty', t('ui.noResults')));
    shown.forEach((it, i) => list.append(el('button.pal-row' + (i === active ? '.on' : ''), { type: 'button', onclick: () => pick(i) },
      el('span.pal-kind', t('ui.kind.' + it.kind)),
      el('span.r-title', { dir: 'auto' }, it.titleMono ? code(it.title) : it.title),
      el('span.r-sub', { dir: 'auto' }, it.mono ? code(it.sub) : it.sub))));
    list.children[active]?.scrollIntoView({ block: 'nearest' });
  };
  const pick = (i) => { const it = shown[i]; closePalette(); if (it) it.run(); };
  input.oninput = () => { active = 0; draw(); };
  input.onkeydown = (e) => {
    if (e.key === 'ArrowDown') { active = Math.min(shown.length - 1, active + 1); draw(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { active = Math.max(0, active - 1); draw(); e.preventDefault(); }
    else if (e.key === 'Enter') { pick(active); e.preventDefault(); }
    else if (e.key === 'Escape') { closePalette(); e.stopPropagation(); }
  };
  draw();
  input.focus();
}
function closePalette() { $('palette').hidden = true; }
$('palette').addEventListener('click', (e) => { if (e.target === $('palette')) closePalette(); });
