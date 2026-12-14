// Prefix chains for Python routers: Flask blueprints, FastAPI include_router, Django include(), DRF routers.
import { joinRoute } from '../util.mjs';

/** Which file (and router variable in it) an expression like `orders.router`, `bp` or `blog_urls` points at. */
export function childTarget(f, h, expr, ctx, resolveFn) {
  if (!expr) return null;
  const parts = expr.split('.');
  if (parts.length === 1 && h.recv[expr] && !h.bindings[expr]) return { file: f.path, recv: expr };
  const b = h.bindings[parts[0]];
  if (!b || !ctx || !resolveFn) return null;
  const toOf = (spec) => {
    const hit = f.imports.find((i) => i.spec === spec && i.to);
    if (hit) return hit.to;
    try { return resolveFn(spec, f.path, ctx)?.file || null; } catch { return null; }
  };
  const join = (a, rest) => (/^\.+$/.test(a) ? a + rest : a + '.' + rest);
  if (b.name != null) {
    const file = toOf(b.spec);
    return file ? { file, recv: parts.length === 1 ? b.name : parts[parts.length - 1] } : null;
  }
  if (parts.length === 1) { const file = toOf(b.spec); return file ? { file, recv: null } : null; }
  const asModule = toOf(join(b.spec, parts.slice(1).join('.')));
  if (asModule) return { file: asModule, recv: null };
  const mid = parts.slice(1, -1);
  const file = mid.length ? toOf(join(b.spec, mid.join('.'))) : toOf(b.spec);
  return file ? { file, recv: parts[parts.length - 1] } : null;
}

/**
 * Give every route and screen that carries `_recv`/`_sub` its full path: the router's own prefix plus every
 * prefix it is mounted under. localOnly: only mounts inside the same file (used during extract).
 */
export function computePaths(files, ctx, resolveFn, localOnly) {
  const byPath = new Map(files.map((f) => [f.path, f]));
  const edges = new Map();
  for (const f of files) {
    const h = f.facts?._py;
    if (!h) continue;
    for (const mt of h.mounts) {
      let t = null;
      if (mt.childSpec) {
        if (localOnly) continue;
        let r = null;
        try { r = resolveFn(mt.childSpec, f.path, ctx); } catch { r = null; }
        t = r?.file ? { file: r.file, recv: null } : null;
      } else if (localOnly) t = h.recv[mt.child] && !h.bindings[mt.child] ? { file: f.path, recv: mt.child } : null;
      else t = childTarget(f, h, mt.child, ctx, resolveFn);
      if (!t || (t.file === f.path && (t.recv === mt.parentRecv || t.recv == null))) continue;
      if (!edges.has(t.file)) edges.set(t.file, []);
      edges.get(t.file).push({ childRecv: t.recv, parentFile: f.path, parentRecv: mt.parentRecv, prefix: mt.prefix, auth: mt.auth, mode: mt.mode });
    }
  }
  const full = (file, recv, depth) => {
    const h = byPath.get(file)?.facts?._py;
    const own = h?.recv?.[recv] || { prefix: '', auth: false };
    const list = edges.get(file) || [];
    const e = list.find((x) => x.childRecv === recv) || list.find((x) => x.childRecv == null);
    if (!e || depth > 12) return { prefix: own.prefix || '', auth: !!own.auth };
    const up = full(e.parentFile, e.parentRecv, depth + 1);
    const mid = e.mode === 'override' ? (e.prefix ?? own.prefix ?? '') : joinRoute(e.prefix || '', own.prefix || '');
    return { prefix: joinRoute(up.prefix, mid), auth: up.auth || !!e.auth || !!own.auth };
  };
  for (const f of files) {
    for (const r of f.routes || []) {
      if (r._recv === undefined) continue;
      const { prefix, auth } = full(f.path, r._recv, 0);
      r.path = joinRoute(prefix, r._sub);
      if (auth) r.auth = true;
    }
    for (const s of f.screens || []) {
      if (s._recv === undefined) continue;
      s.route = joinRoute(full(f.path, s._recv, 0).prefix, s._sub);
    }
  }
}
