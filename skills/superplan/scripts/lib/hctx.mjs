// The view of a scanned project that health rules work against (see references/internals.md).
export function buildHealthContext(ctx, scan, { entrypoints = [], extra = null } = {}) {
  const byPath = new Map(scan.files.map((f) => [f.path, f]));
  const out = new Map();
  const inn = new Map();
  const add = (map, k, v) => { if (k !== v) (map.get(k) || map.set(k, new Set()).get(k)).add(v); };
  for (const f of scan.files) for (const i of f.imports) if (i.to) { add(out, f.path, i.to); add(inn, i.to, f.path); }
  const matched = new Map();
  for (const l of scan.links || []) { matched.set(`${l.from}:${l.line}`, l.route); add(out, l.from, l.to); add(inn, l.to, l.from); }
  const routes = [];
  const requests = [];
  for (const f of scan.files) {
    for (const r of f.routes) routes.push({ ...r, file: f.path });
    for (const q of f.requests) requests.push({ ...q, file: f.path, matched: matched.get(`${f.path}:${q.line}`) || null });
  }
  return {
    ctx,
    files: scan.files,
    file: (p) => byPath.get(p),
    routes,
    requests,
    importsOf: (p) => [...(out.get(p) || [])],
    importersOf: (p) => [...(inn.get(p) || [])],
    stacks: scan.stacks || [],
    packages: scan.packages || [],
    entrypoints,
    // What other steps left on disk: { advisories, audit } (see lib/findings.mjs).
    extra: extra || { advisories: [], audit: [] },
  };
}
