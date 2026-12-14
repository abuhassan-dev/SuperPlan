// Turn a JavaScript/TypeScript import spec into a project file or an npm package.

const EXTS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.vue', '.svelte', '.astro', '.json', '.d.ts'];
const JS_TO_TS = { '.js': ['.ts', '.tsx'], '.jsx': ['.tsx'], '.mjs': ['.mts'], '.cjs': ['.cts'] };

const BUILTINS = new Set(('assert assert/strict async_hooks buffer child_process cluster console constants crypto dgram diagnostics_channel dns dns/promises domain events fs fs/promises http http2 https inspector module net os path path/posix path/win32 perf_hooks process punycode querystring readline readline/promises repl stream stream/promises stream/web string_decoder sys timers timers/promises tls trace_events tty url util util/types v8 vm wasi worker_threads zlib test').split(' '));

const cache = new WeakMap();
function state(ctx) {
  let s = cache.get(ctx);
  if (!s) { s = { tsconfig: new Map(), workspaces: null }; cache.set(ctx, s); }
  return s;
}

/** Probe a path for a real file: as is, .js -> .ts, with extensions, as a folder with index. */
export function probe(ctx, base) {
  if (base == null) return null;
  base = base.replace(/\/+$/, '');
  if (ctx.has(base) && /\.[A-Za-z0-9]+$/.test(base.slice(base.lastIndexOf('/') + 1))) return base;
  const m = /\.[cm]?jsx?$/.exec(base);
  if (m) for (const e of JS_TO_TS[m[0]] || []) { const c = base.slice(0, -m[0].length) + e; if (ctx.has(c)) return c; }
  for (const e of EXTS) if (ctx.has(base + e)) return base + e;
  for (const e of EXTS) if (ctx.has(base + '/index' + e)) return base + '/index' + e;
  const pj = ctx.json(base + '/package.json');
  if (pj) { const entry = pkgEntry(ctx, base, pj); if (entry) return entry; }
  if (ctx.has(base)) return base;
  return null;
}

function dirOf(p) { return p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''; }
function join(ctx, ...parts) { return ctx.join(...parts.filter((x) => x != null && x !== '')); }

/** The compilerOptions of the nearest tsconfig/jsconfig, with one level of relative `extends` followed. */
function tsOptions(ctx, from) {
  const s = state(ctx);
  const dir = dirOf(from);
  if (s.tsconfig.has(dir)) return s.tsconfig.get(dir);
  let found = null;
  const cands = [ctx.nearest(from, 'tsconfig.json'), ctx.nearest(from, 'jsconfig.json')].filter(Boolean);
  // the deeper one wins
  cands.sort((a, b) => b.length - a.length);
  const cfgPath = cands[0];
  if (cfgPath) {
    const cfg = ctx.json(cfgPath) || {};
    const cfgDir = dirOf(cfgPath);
    let opts = { ...(cfg.compilerOptions || {}) };
    let pathsDir = cfgDir;
    const ext = typeof cfg.extends === 'string' ? cfg.extends : Array.isArray(cfg.extends) ? cfg.extends[0] : null;
    if (ext && ext.startsWith('.')) {
      let p = join(ctx, cfgDir, ext);
      if (p && !p.endsWith('.json')) p += '.json';
      const parent = p && ctx.json(p);
      if (parent?.compilerOptions) {
        const po = parent.compilerOptions;
        const parentDir = dirOf(p);
        if (!opts.paths && po.paths) { opts.paths = po.paths; pathsDir = parentDir; if (!opts.baseUrl && po.baseUrl) opts.baseUrl = po.baseUrl; }
        if (!opts.baseUrl && po.baseUrl) { opts.baseUrl = po.baseUrl; opts._baseDir = parentDir; }
      }
    }
    const baseDir = opts.baseUrl != null ? join(ctx, opts._baseDir ?? pathsDir, opts.baseUrl) ?? '' : null;
    found = { paths: opts.paths || null, baseDir, pathsDir: baseDir ?? pathsDir };
  }
  s.tsconfig.set(dir, found);
  return found;
}

function viaPaths(ctx, spec, opts) {
  if (!opts?.paths) return null;
  let best = null;
  for (const [pattern, targets] of Object.entries(opts.paths)) {
    if (!Array.isArray(targets)) continue;
    const star = pattern.indexOf('*');
    let rest = null;
    if (star < 0) { if (pattern === spec) rest = ''; }
    else {
      const pre = pattern.slice(0, star), post = pattern.slice(star + 1);
      if (spec.startsWith(pre) && spec.endsWith(post) && spec.length >= pre.length + post.length) rest = spec.slice(pre.length, spec.length - post.length);
    }
    if (rest == null) continue;
    const weight = star < 0 ? Infinity : star;
    if (best && best.weight >= weight) continue;
    best = { weight, targets, rest };
  }
  if (!best) return null;
  for (const t of best.targets) {
    const f = probe(ctx, join(ctx, opts.pathsDir, String(t).replace('*', best.rest)));
    if (f) return f;
  }
  return null;
}

/** Map every workspace package name to its folder. */
function workspaces(ctx) {
  const s = state(ctx);
  if (s.workspaces) return s.workspaces;
  const map = new Map();
  for (const p of ctx.paths) {
    if (!(p === 'package.json' || p.endsWith('/package.json'))) continue;
    const pj = ctx.json(p);
    if (pj && typeof pj.name === 'string' && !map.has(pj.name)) map.set(pj.name, dirOf(p));
  }
  s.workspaces = map;
  return map;
}

function exportTarget(x) {
  if (typeof x === 'string') return x;
  if (Array.isArray(x)) { for (const y of x) { const t = exportTarget(y); if (t) return t; } return null; }
  if (x && typeof x === 'object') {
    for (const k of ['source', 'development', 'import', 'module', 'default', 'require', 'node', 'types']) if (k in x) { const t = exportTarget(x[k]); if (t) return t; }
  }
  return null;
}

function pkgEntry(ctx, dir, pj, sub = '') {
  const cands = [];
  if (sub) {
    const ex = pj.exports && typeof pj.exports === 'object' && !Array.isArray(pj.exports) ? pj.exports['./' + sub] : null;
    if (ex) cands.push(exportTarget(ex));
    cands.push(sub, 'src/' + sub);
  } else {
    let ex = pj.exports;
    if (ex && typeof ex === 'object' && !Array.isArray(ex) && '.' in ex) ex = ex['.'];
    cands.push(pj.source, exportTarget(ex), pj.module, pj.main, pj.types, pj.typings, 'src/index', 'index');
  }
  for (const c of cands) {
    if (!c || typeof c !== 'string') continue;
    const f = probe(ctx, join(ctx, dir, c));
    if (f) return f;
    // dist/index.js -> src/index.ts
    const src = c.replace(/^\.?\/?(dist|build|lib|out)\//, 'src/').replace(/\.(d\.ts|[cm]?js)$/, '');
    if (src !== c) { const g = probe(ctx, join(ctx, dir, src)); if (g) return g; }
  }
  return null;
}

export function npmName(spec) {
  if (spec.startsWith('@')) { const [a, b] = spec.split('/'); return b ? a + '/' + b : a; }
  return spec.split('/')[0];
}

export function resolveJs(spec, fromPath, ctx) {
  if (typeof spec !== 'string' || !spec) return null;
  spec = spec.split('?')[0];
  if (!spec) return null;
  const fromDir = dirOf(fromPath);
  if (spec.startsWith('./') || spec.startsWith('../') || spec === '.' || spec === '..') {
    const f = probe(ctx, join(ctx, fromDir, spec));
    return f ? { file: f } : null;
  }
  if (spec.startsWith('node:') || BUILTINS.has(spec)) return null;
  if (spec.startsWith('/')) { const f = probe(ctx, ctx.join(spec)); return f ? { file: f } : null; }

  const opts = tsOptions(ctx, fromPath);
  const viaTs = viaPaths(ctx, spec, opts);
  if (viaTs) return { file: viaTs };

  if (spec.startsWith('#')) {
    const pjPath = ctx.nearest(fromPath, 'package.json');
    const pj = pjPath && ctx.json(pjPath);
    const imports = pj?.imports;
    if (imports && typeof imports === 'object') {
      for (const [k, v] of Object.entries(imports)) {
        const star = k.indexOf('*');
        let rest = null;
        if (star < 0) { if (k === spec) rest = ''; }
        else if (spec.startsWith(k.slice(0, star)) && spec.endsWith(k.slice(star + 1))) rest = spec.slice(star, spec.length - (k.length - star - 1));
        if (rest == null) continue;
        const t = exportTarget(v);
        if (!t) continue;
        const f = probe(ctx, join(ctx, dirOf(pjPath), t.replace('*', rest)));
        if (f) return { file: f };
      }
    }
    return null;
  }

  // workspace packages
  const ws = workspaces(ctx);
  const name = npmName(spec);
  if (ws.has(name)) {
    const dir = ws.get(name);
    const pj = ctx.json(dir ? dir + '/package.json' : 'package.json') || {};
    const sub = spec.slice(name.length + 1);
    const f = pkgEntry(ctx, dir, pj, sub);
    if (f && f !== fromPath) return { file: f };
  }

  // baseUrl-relative imports
  if (opts?.baseDir != null) {
    const f = probe(ctx, join(ctx, opts.baseDir, spec));
    if (f) return { file: f };
  }

  // Common aliases with no config: @/x, ~/x (Vue, Nuxt, Vite), $lib (SvelteKit)
  const alias = /^(@|~|~~|\$lib)\/(.*)$/.exec(spec) || (spec === '$lib' ? [spec, '$lib', ''] : null);
  if (alias) {
    const pj = ctx.nearest(fromPath, 'package.json');
    const root = pj ? dirOf(pj) : '';
    const bases = alias[1] === '$lib' ? ['src/lib'] : ['src', '', 'app'];
    for (const b of bases) { const f = probe(ctx, join(ctx, root, b, alias[2])); if (f) return { file: f }; }
    if (alias[1] !== '@') return null;
  }
  if (/^[a-z][\w+.-]*:/i.test(spec) || spec.startsWith('$') || spec.startsWith('~')) return null;   // virtual:, astro:, $app/…
  if (BUILTINS.has(name)) return null;
  if (!/^(@[\w.-]+\/)?[\w.-]+/.test(spec)) return null;
  return { pkg: 'npm:' + name };
}
