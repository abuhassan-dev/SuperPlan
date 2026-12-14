// Go: imports through go.mod, exported identifiers, net/http / gorilla / chi / gin / echo / fiber routes, outgoing requests.
import { joinRoute } from '../util.mjs';
import { lex, braceTree, closeOf, argsOf, exprValue, cleanUrl, docAbove, authFromNames, verb, hide, cached } from './_shared-text.mjs';

const LEX = { sq: 'char', bt: 'raw' };

const FRAMEWORK_OF = [
  [/^github\.com\/gin-gonic\/gin(\/|$)/, 'gin'],
  [/^github\.com\/labstack\/echo(\/v\d+)?$/, 'echo'],
  [/^github\.com\/gofiber\/fiber(\/v\d+)?$/, 'fiber'],
  [/^github\.com\/go-chi\/chi(\/v\d+)?$/, 'chi'],
  [/^github\.com\/gorilla\/mux$/, 'gorilla'],
];
const CTOR = { 'gin.Default': 'gin', 'gin.New': 'gin', 'echo.New': 'echo', 'fiber.New': 'fiber', 'chi.NewRouter': 'chi', 'chi.NewMux': 'chi', 'mux.NewRouter': 'gorilla', 'http.NewServeMux': 'nethttp' };
const PARAM_TYPE = [
  [/gin\.(Engine|RouterGroup|IRouter|IRoutes)\b/, 'gin'],
  [/echo\.(Echo|Group)\b/, 'echo'],
  [/fiber\.(App|Router|Group)\b/, 'fiber'],
  [/chi\.(Router|Mux)\b/, 'chi'],
  [/mux\.Router\b/, 'gorilla'],
  [/http\.ServeMux\b/, 'nethttp'],
];
const ROUTE_METHODS = 'GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|Any|Get|Post|Put|Patch|Delete|Head|Options|All|Handle|HandleFunc|Method|MethodFunc|Match|Add|Connect|Trace';
const NAME_SPACE_METHOD = /^([A-Z]+)\s+(.*)$/;

function goMod(ctx, p) {
  return cached(ctx, 'gomod:' + p, () => {
    const t = ctx.read(p) || '';
    const mod = /^\s*module\s+("?)([^\s"]+)\1/m.exec(t)?.[2] || null;
    const requires = [];
    const replaces = new Map();
    const reqBlock = /^\s*require\s*\(([\s\S]*?)^\s*\)/gm;
    let m;
    while ((m = reqBlock.exec(t))) for (const l of m[1].split('\n')) { const x = /^\s*([^\s/]+\/?[^\s]*)\s+v/.exec(l); if (x) requires.push(x[1]); }
    for (const x of t.matchAll(/^\s*require\s+([^\s(]+)\s+v/gm)) requires.push(x[1]);
    for (const x of t.matchAll(/^\s*(?:replace\s+)?([^\s(]+)(?:\s+v\S+)?\s+=>\s+(\.{1,2}\/\S*)/gm)) replaces.set(x[1], x[2]);
    return { mod, requires, replaces, dir: ctx.dirname(p) };
  });
}

function pickGoFile(ctx, dir) {
  const list = ctx.inDir(dir).filter((p) => p.endsWith('.go') && !p.endsWith('_test.go')).sort();
  return list[0] || null;
}

/** Walk back from a `.Method(` call over a chain like `r.With(a).Group(b).Get` -> { recv, calls }. */
function receiverBack(code, idx) {
  const calls = [];
  let k = idx;
  for (let guard = 0; guard < 12; guard++) {
    let j = k - 1;
    while (j >= 0 && /\s/.test(code[j])) j--;
    if (code[j] !== ')') break;
    let depth = 0, o = j;
    for (; o >= 0; o--) { if (code[o] === ')') depth++; else if (code[o] === '(') { depth--; if (!depth) break; } }
    if (o < 0) break;
    let e = o;
    let b = e;
    while (b > 0 && /\w/.test(code[b - 1])) b--;
    const name = code.slice(b, e);
    if (!name || code[b - 1] !== '.') return { recv: null, calls };
    calls.unshift({ name, open: o });
    k = b - 1;
  }
  let b = k;
  while (b > 0 && /[\w.]/.test(code[b - 1])) b--;
  const recv = code.slice(b, k).replace(/^\.+|\.+$/g, '');
  return { recv: recv || null, calls };
}

function argName(src, a) {
  return src.code.slice(a.s, a.e).replace(/\s+/g, '').replace(/\(.*$/s, '').replace(/^&/, '');
}

function cleanPath(p) {
  return String(p).replace(/\{\$\}/g, '').replace(/\{(\w+)\.\.\.\}/g, '*').replace(/\*\w+/g, '*');
}

export default {
  id: 'go',
  exts: ['.go'],

  extract(file) {
    const src = lex(file.text, LEX);
    const { code, text, lineOf } = src;
    const imports = [], exports = [], routes = [], requests = [];
    const frameworks = new Set();

    // ---- imports
    for (const m of code.matchAll(/(^|\n)[ \t]*import\s*\(/g)) {
      const open = m.index + m[0].length - 1;
      const close = closeOf(code, open);
      for (const l of src.litsIn(open, close < 0 ? code.length : close)) imports.push({ spec: l.v, line: lineOf(l.s) });
    }
    for (const m of code.matchAll(/(^|\n)[ \t]*import\s+(?:[\w.]+\s+)?(?=["`])/g)) {
      const l = src.litAt(m.index + m[0].length);
      if (l) imports.push({ spec: l.v, line: lineOf(l.s) });
    }
    const importNames = new Set();
    for (const i of imports) {
      for (const [re, fw] of FRAMEWORK_OF) if (re.test(i.spec)) frameworks.add(fw);
      importNames.add(i.spec);
    }

    // ---- exports
    for (const m of code.matchAll(/(^|\n)func\s+([A-Z]\w*)\s*[([]/g)) {
      const at = m.index + m[1].length;
      exports.push({ name: m[2], kind: 'function', line: lineOf(at), doc: docAbove(text, at) });
    }
    const typeDecl = (name, rest, at) => exports.push({ name, kind: /^struct\b/.test(rest) ? 'class' : 'type', line: lineOf(at), doc: docAbove(text, at) });
    for (const m of code.matchAll(/(^|\n)type\s+([A-Z]\w*)(?:\[[^\]\n]*\])?\s+(\S+)/g)) typeDecl(m[2], m[3], m.index + m[1].length);
    for (const m of code.matchAll(/(^|\n)(type|const|var)\s*\(/g)) {
      const open = m.index + m[0].length - 1;
      const close = closeOf(code, open);
      if (close < 0) continue;
      const body = code.slice(open + 1, close);
      for (const x of body.matchAll(/(^|\n)[ \t]*([A-Z]\w*)\b(?:\s+(\S+))?/g)) {
        const at = open + 1 + x.index + x[1].length;
        if (m[2] === 'type') typeDecl(x[2], x[3] || '', at);
        else exports.push({ name: x[2], kind: 'const', line: lineOf(at), doc: docAbove(text, at) });
      }
    }
    for (const m of code.matchAll(/(^|\n)(?:const|var)\s+([A-Z]\w*)\b/g)) {
      const at = m.index + m[1].length;
      exports.push({ name: m[2], kind: 'const', line: lineOf(at), doc: docAbove(text, at) });
    }

    // ---- functions (for scoping router variables)
    const funcs = [];
    for (const m of code.matchAll(/(^|\n)func\s+(?:\([^)]*\)\s*)?(\w+)\s*(?:\[[^\]]*\])?\s*\(/g)) {
      const open = m.index + m[0].length - 1;
      const pc = closeOf(code, open);
      if (pc < 0) continue;
      const bo = code.indexOf('{', pc);
      if (bo < 0) continue;
      const bc = closeOf(code, bo);
      const params = [];
      let pendingNames = [];
      for (const a of argsOf(code, open)) {
        const t = code.slice(a.s, a.e).trim();
        const pm = /^(\w+)\s+(.+)$/s.exec(t);
        if (pm) { for (const nm of [...pendingNames, pm[1]]) params.push({ name: nm, type: pm[2] }); pendingNames = []; }
        else if (/^\w+$/.test(t)) pendingNames.push(t);
      }
      funcs.push({ name: m[2], s: bo, e: bc < 0 ? code.length : bc, params });
    }
    const funcAt = (idx) => { let f = null; for (const x of funcs) if (x.s <= idx && idx < x.e) f = x; return f; };
    const tree = braceTree(code);
    const blockEnd = (idx) => tree.enclosingClose(idx);

    // ---- router variables
    const binds = [];
    const byName = new Map();
    const addBind = (b) => { binds.push(b); (byName.get(b.name) || byName.set(b.name, []).get(b.name)).push(b); };
    const lookup = (name, idx) => {
      let best = null;
      for (const b of byName.get(name) || []) if (b.s <= idx && idx < b.e && (!best || b.s >= best.s)) best = b;
      return best;
    };
    const single = frameworks.size === 1 ? [...frameworks][0] : null;
    for (const f of funcs) {
      f.params.forEach((p, pi) => {
        for (const [re, fw] of PARAM_TYPE) if (re.test(p.type)) addBind({ name: p.name, s: f.s, e: f.e, fw, prefix: '', mws: [], uses: [], known: false, fn: f.name, pi });
      });
    }
    for (const m of code.matchAll(/(?<![\w.])([\w.]{1,80})\s*:?=\s*(\w+\.\w+|[\w.]+\.(?:Group|PathPrefix|With|Route))\s*\(/g)) {
      const name = m[1];
      const at = m.index;
      const callee = m[2];
      const open = m.index + m[0].length - 1;
      const gm = /^([\w.]+)\.(Group|PathPrefix|With|Route)$/.exec(callee);
      if (!CTOR[callee] && !gm) continue;
      const f = funcAt(at);
      const scope = { s: at, e: blockEnd(at), fn: f?.name || null, pi: -1 };
      if (CTOR[callee]) { addBind({ name, ...scope, fw: CTOR[callee], prefix: '', mws: [], uses: [], known: true }); continue; }
      const parent = lookup(gm[1], at);
      if (!parent && !single) continue;
      const base = parent || { fw: single, prefix: '', mws: [], uses: [], known: false, fn: scope.fn, pi: -1 };
      const args = argsOf(code, open);
      const lit = args[0] && src.litAt(args[0].s);
      const parentMws = [...base.mws, ...base.uses.filter((u) => u.idx < at || base.fw === 'chi' || base.fw === 'echo').flatMap((u) => u.names)];
      if (gm[2] === 'With') { addBind({ name, ...scope, fw: base.fw, prefix: base.prefix, mws: [...parentMws, ...args.map((a) => argName(src, a))], uses: [], known: base.known }); continue; }
      if (!lit) continue;
      let after = code.slice(args.close + 1, args.close + 40);
      if (gm[2] === 'PathPrefix' && !/^\s*\.Subrouter\(\)/.test(after)) continue;
      addBind({ name, ...scope, fw: base.fw, prefix: joinRoute(base.prefix, lit.v), mws: [...parentMws, ...args.slice(1).map((a) => argName(src, a))], uses: [], known: base.known, origin: base });
    }
    // closures: r.Route("/x", func(r chi.Router) {...}), r.Group(func(r chi.Router) {...}), app.Route("/x", func(router fiber.Router) {...})
    for (const m of code.matchAll(/\.(Route|Group)\s*\(/g)) {
      const open = m.index + m[0].length - 1;
      const pre = receiverBack(code, m.index);
      if (!pre.recv) continue;
      const args = argsOf(code, open);
      const fnArg = args.find((a) => /^func\s*\(/.test(code.slice(a.s, a.e)));
      if (!fnArg) continue;
      const pm = /^func\s*\(\s*(\w+)\s+([^)]*)\)/.exec(code.slice(fnArg.s, fnArg.e));
      if (!pm) continue;
      const bo = code.indexOf('{', fnArg.s + pm[0].length);
      const bc = closeOf(code, bo);
      const parent = lookup(pre.recv, m.index) || (single ? { fw: single, prefix: '', mws: [], uses: [], known: false } : null);
      if (!parent) continue;
      const lit = m[1] === 'Route' && args[0] ? src.litAt(args[0].s) : null;
      if (m[1] === 'Route' && !lit) continue;
      const withMws = pre.calls.filter((c) => c.name === 'With').flatMap((c) => argsOf(code, c.open).map((a) => argName(src, a)));
      const parentMws = [...parent.mws, ...parent.uses.flatMap((u) => u.names)];
      const f = funcAt(m.index);
      addBind({ name: pm[1], s: bo, e: bc < 0 ? code.length : bc, fw: parent.fw, prefix: lit ? joinRoute(parent.prefix, lit.v) : parent.prefix, mws: [...parentMws, ...withMws], uses: [], known: parent.known, fn: f?.name || null, pi: parent.pi ?? -1, closure: true });
    }
    // .Use(...)
    for (const m of code.matchAll(/(?<![\w.])([\w.]{1,80})\.Use\s*\(/g)) {
      const b = lookup(m[1], m.index);
      if (!b) continue;
      const args = argsOf(code, m.index + m[0].length - 1);
      b.uses.push({ idx: m.index, names: args.map((a) => argName(src, a)) });
    }

    // ---- routes
    const mounts = [];
    for (const m of code.matchAll(new RegExp('\\.(' + ROUTE_METHODS + '|Mount)\\s*\\(', 'g'))) {
      const name = m[1];
      const open = m.index + m[0].length - 1;
      const { recv, calls } = receiverBack(code, m.index);
      if (!recv) continue;
      let b = lookup(recv, m.index);
      let fw = b?.fw;
      if (!b) {
        if (recv === 'http' && (name === 'HandleFunc' || name === 'Handle')) fw = 'nethttp';
        else if (single && /^(r|e|g|app|api|router|mux|v\d|group|grp|engine|server|srv|s\.router|s\.r|s\.app|s\.e)$|router|group|api/i.test(recv)) fw = single;
        else if (!frameworks.size && (name === 'HandleFunc' || name === 'Handle') && /mux|router|http/i.test(recv)) fw = 'nethttp';
        else continue;
      }
      // method names that only some frameworks have
      if (fw === 'gin' && !/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|Any|Handle|Match)$/.test(name)) continue;
      if (fw === 'echo' && !/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|CONNECT|TRACE|Any|Add|Match)$/.test(name)) continue;
      if (fw === 'fiber' && !/^(Get|Post|Put|Patch|Delete|Head|Options|All|Add|Connect|Trace|Mount)$/.test(name)) continue;
      if (fw === 'chi' && !/^(Get|Post|Put|Patch|Delete|Head|Options|Connect|Trace|Handle|HandleFunc|Method|MethodFunc|Mount)$/.test(name)) continue;
      if ((fw === 'gorilla' || fw === 'nethttp') && !/^(Handle|HandleFunc)$/.test(name)) continue;
      const args = argsOf(code, open);
      if (!args.length) continue;
      let methods = null, pathArg = 0;
      if (/^(Handle|Method|MethodFunc|Add)$/.test(name) && fw !== 'gorilla' && fw !== 'nethttp' && fw !== 'chi' || /^(Method|MethodFunc)$/.test(name)) {
        const ml = src.litAt(args[0].s);
        methods = [ml ? ml.v.toUpperCase() : verb(code.slice(args[0].s, args[0].e)) || 'ANY'];
        pathArg = 1;
      } else if (name === 'Match') {
        methods = src.litsIn(args[0].s, args[0].e).map((l) => l.v.toUpperCase());
        if (!methods.length) methods = ['ANY'];
        pathArg = 1;
      }
      const pa = args[pathArg];
      if (!pa) continue;
      const lit = src.litAt(pa.s);
      if (!lit) continue;
      let path = lit.v;
      if (name === 'Mount') {
        const target = args[pathArg + 1] ? code.slice(args[pathArg + 1].s, args[pathArg + 1].e) : '';
        const fm = /^(?:[\w]+\.)?(\w+)\s*\(/.exec(target);
        const bt = /^\w+$/.test(target) ? lookup(target, m.index) : null;
        if (bt) bt.mountedAt = joinRoute(b?.prefix || '', path);
        if (fm) mounts.push({ fn: fm[1], prefix: joinRoute(b?.prefix || '', path), names: b ? [...b.mws, ...b.uses.flatMap((u) => u.names)] : [] });
        continue;
      }
      if (!methods) {
        if (/^(Handle|HandleFunc)$/.test(name)) {
          const nm = NAME_SPACE_METHOD.exec(path);
          if (nm) { methods = [nm[1]]; path = nm[2]; } else methods = ['ANY'];
          path = path.replace(/^[^/]+(?=\/)/, '');
        } else methods = [/^(Any|All)$/.test(name) ? 'ANY' : name.toUpperCase()];
      }
      if (fw === 'gorilla') {
        const after = code.slice(args.close + 1, args.close + 200);
        const mm = /^\s*\.Methods\s*\(/.exec(after);
        if (mm) {
          const mo = args.close + 1 + mm[0].length - 1;
          const ls = src.litsIn(mo, closeOf(code, mo));
          if (ls.length) methods = ls.map((l) => l.v.toUpperCase());
        }
      }
      const rest = args.slice(pathArg + 1);
      let handlerArg = fw === 'echo' ? rest[0] : rest[rest.length - 1];
      const routeMws = rest.filter((a) => a !== handlerArg).map((a) => argName(src, a));
      const withMws = calls.filter((c) => c.name === 'With').flatMap((c) => argsOf(code, c.open).map((a) => argName(src, a)));
      const ordered = !b || b.fw === 'gin' || b.fw === 'fiber';
      const chainNames = [];
      for (let x = b; x; x = x.origin) {
        chainNames.push(...x.mws, ...x.uses.filter((u) => !ordered || u.idx < m.index).flatMap((u) => u.names));
      }
      const names = [...chainNames, ...routeMws, ...withMws];
      let auth = authFromNames(names);
      if (auth === false && !(b && b.known)) auth = null;
      const handler = handlerArg ? code.slice(handlerArg.s, handlerArg.e).replace(/\s+/g, ' ') : undefined;
      const prefix = b?.prefix || '';
      for (const meth of methods) {
        const r = { method: meth, path: joinRoute(prefix, cleanPath(path)), line: lineOf(m.index), handler: handler && handler.length < 80 && !/^func\b/.test(handler) ? handler : undefined, auth, framework: fw };
        if (r.handler === undefined) delete r.handler;
        hide(r, '_fn', b?.fn ?? funcAt(m.index)?.name ?? null);
        hide(r, '_pi', b ? b.pi ?? -1 : -1);
        hide(r, '_names', names);
        hide(r, '_known', !!b?.known);
        if (b?.mountedAt) hide(r, '_mountedAt', b.mountedAt);
        routes.push(r);
        frameworks.add(fw);
      }
    }
    // mounted local routers: r.Mount("/admin", adminRouter) where adminRouter is a variable here
    for (const r of routes) if (r._mountedAt) r.path = joinRoute(r._mountedAt, r.path);

    // calls that hand a router to another function: api.RegisterRoutes(v1)  routes.Setup(r.Group("/x"))
    const calls = [];
    if (binds.length) for (const m of code.matchAll(/\b(?:\w+\.)?([A-Z_a-z]\w*)\s*\(/g)) {
      if (/^(func|if|for|switch|return|go|defer|make|new|append|len|Group|Use|Route|With|Mount|Handle|HandleFunc)$/.test(m[1])) continue;
      const args = argsOf(code, m.index + m[0].length - 1);
      args.forEach((a, ai) => {
        const t = code.slice(a.s, a.e);
        if (!/^[\w.]+$/.test(t)) return;
        const b = lookup(t, m.index);
        if (!b || (b.fn === funcAt(m.index)?.name && b.pi >= 0 && b.prefix === '' && !b.mws.length && !b.uses.length && m[1] === b.fn)) return;
        calls.push({ fn: m[1], ai, prefix: b.prefix, names: [...b.mws, ...b.uses.flatMap((u) => u.names)], known: b.known });
      });
    }

    // ---- requests
    const addReq = (method, s, e, at, client) => {
      const url = cleanUrl(exprValue(src, s, e));
      if (url) requests.push({ method, url, line: lineOf(at), client });
    };
    for (const m of code.matchAll(/\bhttp\.(Get|Head|Post|PostForm)\s*\(/g)) {
      const args = argsOf(code, m.index + m[0].length - 1);
      if (args[0]) addReq(m[1] === 'PostForm' ? 'POST' : m[1].toUpperCase(), args[0].s, args[0].e, m.index, 'net/http');
    }
    for (const m of code.matchAll(/\bhttp\.NewRequest(WithContext)?\s*\(/g)) {
      const args = argsOf(code, m.index + m[0].length - 1);
      const off = m[1] ? 1 : 0;
      if (!args[off + 1]) continue;
      const ml = src.litAt(args[off].s);
      const method = ml ? ml.v.toUpperCase() : verb(code.slice(args[off].s, args[off].e)) || 'ANY';
      addReq(method, args[off + 1].s, args[off + 1].e, m.index, 'net/http');
    }
    for (const m of code.matchAll(/(?<![\w.])([\w.]{0,60}?[cC]lient)\.(Get|Head|Post)\s*\(/g)) {
      if (importNames.has('github.com/go-resty/resty/v2') && /\.R\(\)/.test(code.slice(Math.max(0, m.index - 300), m.index))) continue;
      const args = argsOf(code, m.index + m[0].length - 1);
      if (args[0] && src.litsIn(args[0].s, args[0].e).length) addReq(m[2].toUpperCase(), args[0].s, args[0].e, m.index, 'net/http');
    }
    if ([...importNames].some((s) => /resty/.test(s))) {
      for (const m of code.matchAll(/\.R\(\)/g)) {
        const re = /\.(Get|Post|Put|Patch|Delete|Head|Options)\s*\(/g;
        re.lastIndex = m.index;
        const limit = Math.min(code.length, m.index + 1500);
        let x;
        while ((x = re.exec(code)) && x.index < limit) {
          const between = code.slice(m.index + 4, x.index);
          if (/\.R\(\)|;|\n\s*\n/.test(between)) break;
          const args = argsOf(code, x.index + x[0].length - 1);
          if (args[0]) addReq(x[1].toUpperCase(), args[0].s, args[0].e, x.index, 'resty');
          break;
        }
      }
    }

    const facts = { frameworks: [...frameworks].sort() };
    hide(facts, '_calls', calls);
    hide(facts, '_mounts', mounts);
    return { imports, exports, routes, requests, screens: [], facts };
  },

  resolve(spec, fromPath, ctx) {
    const modPath = ctx.nearest(fromPath, 'go.mod');
    const gm = modPath ? goMod(ctx, modPath) : null;
    if (gm?.mod && (spec === gm.mod || spec.startsWith(gm.mod + '/'))) {
      const dir = ctx.join(gm.dir, spec.slice(gm.mod.length));
      const f = dir != null ? pickGoFile(ctx, dir) : null;
      return f ? { file: f } : null;
    }
    if (gm) {
      for (const [from, to] of gm.replaces) {
        if (spec === from || spec.startsWith(from + '/')) {
          const dir = ctx.join(gm.dir, to, spec.slice(from.length));
          const f = dir != null ? pickGoFile(ctx, dir) : null;
          if (f) return { file: f };
        }
      }
    }
    const first = spec.split('/')[0];
    if (!first.includes('.')) return null;   // standard library
    if (gm) {
      let best = null;
      for (const r of gm.requires) if ((spec === r || spec.startsWith(r + '/')) && (!best || r.length > best.length)) best = r;
      if (best) return { pkg: 'go:' + best };
    }
    const segs = spec.split('/');
    if (/^(github\.com|gitlab\.com|bitbucket\.org|golang\.org|go\.etcd\.io|k8s\.io|sigs\.k8s\.io)$/.test(first) && segs.length >= 3 && first !== 'k8s.io') return { pkg: 'go:' + segs.slice(0, 3).join('/').replace(/(\/v\d+)$/, '') + (/^v\d+$/.test(segs[3] || '') ? '/' + segs[3] : '') };
    if (/^gopkg\.in$/.test(first)) return { pkg: 'go:' + segs.slice(0, segs[1]?.includes('.v') ? 2 : 3).join('/') };
    return { pkg: 'go:' + (segs.length > 2 ? segs.slice(0, 2).join('/') : spec) };
  },

  link(files) {
    const calls = [], mounts = [];
    for (const f of files) { calls.push(...(f.facts?._calls || [])); mounts.push(...(f.facts?._mounts || [])); }
    if (!calls.length && !mounts.length) return;
    for (const f of files) {
      for (const r of f.routes) {
        if (!r._fn) continue;
        const c = r._pi >= 0 ? calls.find((x) => x.fn === r._fn && x.ai === r._pi) : mounts.find((x) => x.fn === r._fn);
        if (!c) continue;
        if (c.prefix) r.path = joinRoute(c.prefix, r.path);
        const names = [...c.names, ...(r._names || [])];
        const a = authFromNames(names);
        r.auth = a === false && !(c.known || r._known) ? null : a;
      }
    }
  },
};
