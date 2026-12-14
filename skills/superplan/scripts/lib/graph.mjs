// Turn a scan plus what the agent wrote (architecture, descriptions, recent work) into graph.json.
import { matchGlob, literalPrefix, globToRegExp } from './glob.mjs';
import { hostOf } from './match.mjs';
import { VERSION } from './util.mjs';

export const KINDS = ['ui', 'service', 'worker', 'library', 'feature', 'data', 'config', 'test', 'script', 'infra', 'external', 'game'];
export const EDGE_KINDS = ['import', 'call', 'http', 'rpc', 'event', 'queue', 'data', 'config'];
export const DEFAULT_INCLUDE = ['code', 'test', 'data'];
export const UNASSIGNED = '_unassigned';

const isText = (v) => typeof v === 'string' || (v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).every((x) => typeof x === 'string'));
const routeKey = (r) => `${r.method} ${r.path}`;
const isRouteRef = (s) => /^[A-Z]+ \//.test(s);

/** Did-you-mean among known names. */
function nearest(name, known) {
  let best = null, bestD = 4;
  for (const k of known) {
    const d = lev(String(name), String(k));
    if (d < bestD) { best = k; bestD = d; }
  }
  return best ? ` (did you mean "${best}"?)` : '';
}
function lev(a, b) {
  if (Math.abs(a.length - b.length) > 3) return 9;
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]; row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cur = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
  }
  return row[b.length];
}

/**
 * @returns {{ graph, errors: string[], warnings: string[], report }}
 */
export function buildGraph({ scan, arch, descriptions = {}, recent = null, health = null, agent = 'claude' }) {
  const errors = [];
  const warnings = [];
  const E = (m) => errors.push(m);
  const W = (m) => warnings.push(m);

  // ---- validate architecture.json -------------------------------------------------------------
  if (!arch || typeof arch !== 'object') { E('architecture.json is missing or is not a JSON object'); return { graph: null, errors, warnings, report: {} }; }
  if (!arch.project?.name) E('project.name is required');
  const nodesIn = Array.isArray(arch.nodes) ? arch.nodes : [];
  if (!nodesIn.length) E('nodes must be a non-empty array');
  const byId = new Map();
  nodesIn.forEach((n, i) => {
    const at = `nodes[${i}]${n?.id ? ` ("${n.id}")` : ''}`;
    if (!n || typeof n !== 'object') return E(`${at} must be an object`);
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(n.id || '')) return E(`${at}.id must use letters, digits, "_", "-" and "."`);
    if (byId.has(n.id)) return E(`${at}.id is used twice`);
    if (!isText(n.label)) E(`${at}.label is required`);
    if (!KINDS.includes(n.kind)) E(`${at}.kind "${n.kind}" is not one of ${KINDS.join(', ')}`);
    for (const k of ['paths', 'exclude', 'packages', 'hosts', 'tags']) if (n[k] != null && !(Array.isArray(n[k]) && n[k].every((x) => typeof x === 'string'))) E(`${at}.${k} must be a list of strings`);
    for (const g of [...(n.paths || []), ...(n.exclude || [])]) { try { globToRegExp(g); } catch { E(`${at}: "${g}" is not a valid pattern`); } }
    if (n.kind === 'external' && n.paths?.length) W(`${at} is external, so it owns no files: its paths are ignored`);
    byId.set(n.id, n);
  });
  for (const n of byId.values()) {
    if (n.parent != null && !byId.has(n.parent)) E(`nodes "${n.id}".parent "${n.parent}" is not a node id${nearest(n.parent, byId.keys())}`);
  }
  for (const n of byId.values()) {                       // parent loops
    const seen = new Set([n.id]);
    for (let p = byId.get(n.parent); p; p = byId.get(p.parent)) { if (seen.has(p.id)) { E(`nodes "${n.id}" is its own ancestor`); break; } seen.add(p.id); }
  }
  if (errors.length) return { graph: null, errors, warnings, report: {} };

  const depth = (n) => { let d = 0; for (let p = byId.get(n.parent); p; p = byId.get(p.parent)) d++; return d; };
  const inheritedExclude = (n) => { const out = []; for (let p = n; p; p = byId.get(p.parent)) out.push(...(p.exclude || [])); return out; };

  // ---- which files are on the map, and who owns each ------------------------------------------
  const include = new Set(Array.isArray(arch.include) && arch.include.length ? arch.include : DEFAULT_INCLUDE);
  const ignore = arch.ignore || [];
  const claimers = [...byId.values()].filter((n) => n.kind !== 'external' && n.paths?.length).map((n) => ({ n, depth: depth(n), exclude: inheritedExclude(n) }));
  const notMapped = {};
  const files = [];
  const fileIndex = new Map();
  let unassigned = 0;
  for (const f of scan.files) {
    if (ignore.some((g) => matchGlob(g, f.path))) { notMapped.ignored = (notMapped.ignored || 0) + 1; continue; }
    let best = null;
    for (const c of claimers) {
      let lit = -1;
      for (const g of c.n.paths) if (matchGlob(g, f.path)) lit = Math.max(lit, literalPrefix(g));
      if (lit < 0 || c.exclude.some((g) => matchGlob(g, f.path))) continue;
      if (!best || c.depth > best.depth || (c.depth === best.depth && lit > best.lit)) best = { ...c, lit, tie: false };
      else if (c.depth === best.depth && lit === best.lit && c.n.id !== best.n.id) best.tie = c.n.id;
    }
    // A file a node claims by an exact path is mapped even if its category is normally left out.
    const explicit = best && best.n.paths.includes(f.path);
    if (!include.has(f.category) && !explicit) { notMapped[f.category] = (notMapped[f.category] || 0) + 1; continue; }
    if (best?.tie) W(`${f.path} is claimed equally by "${best.n.id}" and "${best.tie}"; it went to "${best.n.id}"`);
    if (!best) unassigned++;
    fileIndex.set(f.path, files.length);
    files.push({ src: f, node: best ? best.n.id : UNASSIGNED });
  }

  // ---- names and descriptions ------------------------------------------------------------------
  const missing = { files: 0, routes: 0 };
  const usedDesc = new Set();
  const descOf = (key) => { const d = descriptions[key]; if (d) usedDesc.add(key); return d && typeof d === 'object' ? d : null; };
  const outFiles = files.map(({ src: f, node }) => {
    const d = descOf(f.path);
    if (!d?.name) missing.files++;
    const rec = { p: f.path, node, lang: f.lang, cat: f.category, lines: f.lines };
    if (d?.name) rec.n = d.name;
    if (d?.desc) rec.d = d.desc;
    if (d?.review) rec.review = d.review;
    if (f.exports.length) rec.ex = f.exports.slice(0, 60).map((e) => [e.name, e.kind, e.line, e.doc || '']);
    if (f.routes.length) rec.rt = f.routes.map((r) => {
      const rd = descOf(routeKey(r));
      if (!rd?.name) missing.routes++;
      return { m: r.method, p: r.path, l: r.line, a: r.auth, ...(r.framework ? { fw: r.framework } : {}), ...(rd?.name ? { n: rd.name } : {}), ...(rd?.desc ? { d: rd.desc } : {}) };
    });
    if (f.screens.length) rec.sc = f.screens.map((s) => ({ r: s.route, n: s.name || '', l: s.line }));
    if (f.requests.length) rec.rq = f.requests.map((q) => ({ m: q.method, u: q.url, l: q.line }));
    if (f.facts?.unity) rec.unity = f.facts.unity;
    return rec;
  });
  for (const key of Object.keys(descriptions)) {
    if (usedDesc.has(key)) continue;
    if (isRouteRef(key) ? true : !scan.files.some((f) => f.path === key)) W(`descriptions: "${key}" is not on the map${isRouteRef(key) ? '' : nearest(key, fileIndex.keys())}`);
  }

  // ---- connections -----------------------------------------------------------------------------
  const edgeSet = new Map();
  const addEdge = (a, b, kind, label) => {
    if (a == null || b == null || a === b) return;
    const k = `${a}>${b}>${kind}`;
    const e = edgeSet.get(k);
    if (e) { if (label && e.length < 4) e.push(label); } else edgeSet.set(k, label ? [a, b, kind, label] : [a, b, kind]);
  };
  for (const { src: f } of files) for (const i of f.imports) if (i.to) addEdge(fileIndex.get(f.path), fileIndex.get(i.to), 'import');
  for (const l of scan.links || []) addEdge(fileIndex.get(l.from), fileIndex.get(l.to), 'http', l.route);

  // Outside services: packages imported and hosts called.
  const externals = [...byId.values()].filter((n) => n.kind === 'external');
  const pkgMatchers = externals.flatMap((n) => (n.packages || []).map((p) => ({ id: n.id, re: globToRegExp(p.includes(':') ? p : '{npm,pypi,go,cargo,maven,nuget,composer,gem,pub,swiftpm}:' + p) })));
  const hostMatchers = externals.flatMap((n) => (n.hosts || []).map((h) => ({ id: n.id, re: globToRegExp(h.toLowerCase()) })));
  const xedges = [];
  const xseen = new Set();
  const addX = (from, to, kind, label, description) => {
    const k = `${from}>${to}>${kind}>${label || ''}`;
    if (xseen.has(k) || from === to) return;
    xseen.add(k);
    xedges.push({ from, to, kind, ...(label ? { label } : {}), ...(description ? { description } : {}) });
  };
  const unknownHosts = {};
  for (const { src: f } of files) {
    for (const i of f.imports) if (i.pkg) for (const m of pkgMatchers) if (m.re.test(i.pkg)) addX(f.path, m.id, 'import');
    for (const q of f.requests) {
      const host = hostOf(q.url);
      if (!host) continue;
      const m = hostMatchers.find((x) => x.re.test(host));
      if (m) addX(f.path, m.id, 'http'); else unknownHosts[host] = (unknownHosts[host] || 0) + 1;
    }
  }

  // Connections the agent declared.
  const routeOwner = new Map();
  for (const { src: f } of files) for (const r of f.routes) routeOwner.set(routeKey(r), f.path);
  const resolveRef = (ref, at) => {
    if (typeof ref !== 'string') { E(`${at} must be a node id or a file path`); return null; }
    if (byId.has(ref) || fileIndex.has(ref)) return ref;
    if (routeOwner.has(ref)) return routeOwner.get(ref);
    E(`${at} "${ref}" is not a node id, a mapped file or an endpoint${nearest(ref, [...byId.keys(), ...fileIndex.keys()])}`);
    return null;
  };
  (arch.edges || []).forEach((e, i) => {
    const at = `edges[${i}]`;
    if (!EDGE_KINDS.includes(e.kind)) return E(`${at}.kind "${e.kind}" is not one of ${EDGE_KINDS.join(', ')}`);
    const from = resolveRef(e.from, `${at}.from`), to = resolveRef(e.to, `${at}.to`);
    if (from && to) addX(from, to, e.kind, e.label, e.description);
  });

  const flows = (arch.flows || []).map((fl, i) => {
    const at = `flows[${i}]${fl?.id ? ` ("${fl.id}")` : ''}`;
    if (!fl?.id || !isText(fl.title)) { E(`${at} needs id and title`); return null; }
    if (!Array.isArray(fl.steps) || fl.steps.length < 2) { E(`${at} needs at least 2 steps`); return null; }
    const steps = fl.steps.map((s, j) => ({ ref: resolveRef(s.node, `${at}.steps[${j}].node`), note: s.note || '' }));
    return steps.every((s) => s.ref) ? { id: fl.id, title: fl.title, description: fl.description || '', steps } : null;
  }).filter(Boolean);
  const tour = (arch.tour || []).map((s, i) => ({ ref: resolveRef(s.node, `tour[${i}].node`), title: s.title || '', note: s.note || '' })).filter((s) => s.ref);
  const notes = (arch.notes || []).map((a, i) => ({ ref: resolveRef(a.path || a.node, `notes[${i}].path`), note: a.note || '', tags: a.tags || [] })).filter((a) => a.ref);

  // ---- recent work -----------------------------------------------------------------------------
  let recentOut = null;
  if (recent?.tasks?.length) {
    recentOut = { updatedAt: recent.updatedAt || null, tasks: [] };
    for (const t of recent.tasks) {
      const items = [];
      for (const it of t.items || []) {
        const ref = byId.has(it.ref) || fileIndex.has(it.ref) ? it.ref : routeOwner.has(it.ref) ? it.ref : null;
        if (!ref) { W(`recent-work: "${it.ref}" is not on the map, so it is left out`); continue; }
        items.push({ ref, file: routeOwner.get(ref) || (fileIndex.has(ref) ? ref : null), change: it.change === 'new' ? 'new' : 'changed', note: it.note || '' });
      }
      recentOut.tasks.push({ title: t.title || '', request: t.request || '', summary: t.summary || '', items });
    }
  }

  // ---- nodes -----------------------------------------------------------------------------------
  const nodes = [...byId.values()].map((n) => ({
    id: n.id, label: n.label, kind: n.kind, parent: n.parent || null,
    ...(n.summary ? { summary: n.summary } : {}), ...(n.details ? { details: n.details } : {}), ...(n.tags?.length ? { tags: n.tags } : {}),
  }));
  if (unassigned) nodes.push({ id: UNASSIGNED, label: { en: 'Unassigned', ar: 'غير مصنّف' }, kind: 'config', parent: null, auto: true });
  const fileCount = {};
  for (const f of outFiles) fileCount[f.node] = (fileCount[f.node] || 0) + 1;
  for (const n of byId.values()) {
    if (n.kind === 'external') {
      if (!xedges.some((e) => e.to === n.id || e.from === n.id)) W(`external node "${n.id}" has no connections: check its packages/hosts, or add an edge`);
      continue;
    }
    const hasChild = [...byId.values()].some((c) => c.parent === n.id);
    if (!fileCount[n.id] && !hasChild) W(`node "${n.id}" owns no files: check its paths`);
  }

  // ---- stats -----------------------------------------------------------------------------------
  const byLang = {};
  let lines = 0, routes = 0, screens = 0;
  for (const f of outFiles) { byLang[f.lang || 'other'] = (byLang[f.lang || 'other'] || 0) + f.lines; lines += f.lines; routes += f.rt?.length || 0; screens += f.sc?.length || 0; }

  const mapped = outFiles.length;
  const pct = mapped ? Math.round((unassigned / mapped) * 100) : 0;
  if (pct > 10) W(`${unassigned} of ${mapped} files (${pct}%) are unassigned: add paths for their folders`);

  const graph = {
    v: 1,
    tool: { name: 'superplan', version: VERSION },
    builtAt: new Date().toISOString(),
    agent,
    project: { name: arch.project?.name || '', summary: arch.project?.summary || '', entrypoints: arch.project?.entrypoints || [] },
    lang: arch.language || 'en',
    audience: arch.audience === 'developers' ? 'developers' : 'everyone',
    editor: arch.editor || 'vscode',
    root: scan.root,
    stacks: scan.stacks,
    nodes,
    files: outFiles,
    edges: [...edgeSet.values()],
    xedges,
    flows, tour, notes,
    recent: recentOut,
    health,
    stats: { files: mapped, lines, routes, screens, byLang, links: (scan.links || []).length },
  };
  const report = {
    mapped, unassigned, notMapped, missing, unknownHosts,
    unassignedDirs: topDirs(files.filter((f) => f.node === UNASSIGNED).map((f) => f.src.path)),
  };
  return { graph: errors.length ? null : graph, errors, warnings, report };
}

function topDirs(paths) {
  const m = {};
  for (const p of paths) { const d = p.split('/').slice(0, -1).slice(0, 3).join('/') || '.'; m[d] = (m[d] || 0) + 1; }
  return Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, 20);
}

/** Merge every descriptions/*.json into one { key: { name, desc } } map. Later files win. */
export function mergeDescriptions(list) {
  const out = {};
  const problems = [];
  for (const { file, data } of list) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) { problems.push(`${file}: must be an object of "path" or "METHOD /path" keys`); continue; }
    for (const [key, v] of Object.entries(data)) {
      if (key.startsWith('$')) continue;
      if (!v || typeof v !== 'object') { problems.push(`${file}: "${key}" must be { "name": …, "desc": … }`); continue; }
      if (v.name != null && !isText(v.name)) { problems.push(`${file}: "${key}".name must be text`); continue; }
      if (v.desc != null && !isText(v.desc)) { problems.push(`${file}: "${key}".desc must be text`); continue; }
      out[key] = { ...out[key], ...v };
    }
  }
  return { descriptions: out, problems };
}
