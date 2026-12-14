// Rust: `use` / `mod` resolution, pub items, Actix / Axum / Rocket / Warp routes, reqwest-style requests.
import { joinRoute } from '../util.mjs';
import { lex, closeOf, argsOf, exprValue, cleanUrl, isUrlish, docAbove, depthTracker, AUTH_RE, verb, hide, cached } from './_shared-text.mjs';

const LEX = { sq: 'char', rustRaw: true, nested: true };
const STD = new Set(['std', 'core', 'alloc', 'proc_macro', 'test']);
const FW = { actix_web: 'actix', axum: 'axum', rocket: 'rocket', warp: 'warp' };
const AUTH_TYPE = /^(?:[\w:]*::)?(Auth\w*|\w*Auth|\w*Claims|Identity|\w*Session|Jwt\w*|Bearer\w*|Basic\w*|CurrentUser|AuthUser|AuthenticatedUser|LoggedInUser|\w*Guard|AdminUser|ApiKey|Token\w*|\w*Token)\b/;

function cargo(ctx, p) {
  return cached(ctx, 'cargo:' + p, () => {
    const t = ctx.read(p) || '';
    const deps = new Set();
    let table = '';
    for (const raw of t.split('\n')) {
      const l = raw.trim();
      const h = /^\[([^\]]+)\]/.exec(l);
      if (h) {
        table = h[1].trim();
        const dt = /^(?:workspace\.|target\.[^\]]*\.)?(?:dev-|build-)?dependencies\.([\w-]+)$/.exec(table);
        if (dt) deps.add(dt[1]);
        continue;
      }
      if (/^(?:workspace\.|target\..*\.)?(?:dev-|build-)?dependencies$/.test(table)) { const k = /^([\w-]+)\s*=/.exec(l); if (k) deps.add(k[1]); }
    }
    const name = /^\s*\[package\][\s\S]*?^\s*name\s*=\s*"([^"]+)"/m.exec(t)?.[1] || null;
    return { name, deps, dir: ctx.dirname(p) };
  });
}

function workspaceCrates(ctx) {
  return cached(ctx, 'rust:crates', () => {
    const m = new Map();
    for (const p of ctx.paths) if (p === 'Cargo.toml' || p.endsWith('/Cargo.toml')) { const c = cargo(ctx, p); if (c.name) m.set(c.name.replace(/-/g, '_'), c); }
    return m;
  });
}

function crateRootFile(ctx, srcDir) {
  return ctx.firstExisting([ctx.join(srcDir, 'lib.rs'), ctx.join(srcDir, 'main.rs')].filter(Boolean));
}

function moduleFile(ctx, srcDir, segs) {
  if (!segs.length) return crateRootFile(ctx, srcDir);
  const base = ctx.join(srcDir, ...segs);
  if (base == null) return null;
  return ctx.firstExisting([base + '.rs', base + '/mod.rs']);
}

/** Module path of a file inside its crate: src/a/b.rs -> ['a','b']; src/a/mod.rs -> ['a']. */
function modSegs(file, srcDir) {
  if (!srcDir || !file.startsWith(srcDir ? srcDir + '/' : '')) return [];
  const rel = srcDir ? file.slice(srcDir.length + 1) : file;
  const segs = rel.replace(/\.rs$/, '').split('/');
  const last = segs[segs.length - 1];
  if (last === 'mod' || (segs.length === 1 && (last === 'lib' || last === 'main'))) segs.pop();
  return segs;
}

function childDir(ctx, file) {
  const base = file.slice(file.lastIndexOf('/') + 1);
  const dir = ctx.dirname(file);
  if (/^(mod|lib|main)\.rs$/.test(base)) return dir;
  return (dir ? dir + '/' : '') + base.replace(/\.rs$/, '');
}

/** Expand a use tree: 'a::{b, c::{d as x, e}, self}' -> ['a::b', 'a::c::d', 'a::c::e', 'a']. */
function expandUse(s, out = [], depth = 0) {
  s = s.replace(/\s+/g, '');
  const open = s.indexOf('{');
  if (open < 0 || depth > 4) {
    const p = s.replace(/\bas\b.*$/, '').replace(/::\*$/, '').replace(/::self$/, '').replace(/::$/, '');
    if (p) out.push(p);
    return out;
  }
  const prefix = s.slice(0, open).replace(/::$/, '');
  const inner = s.slice(open + 1, s.lastIndexOf('}'));
  let d = 0, start = 0;
  const parts = [];
  for (let i = 0; i <= inner.length; i++) {
    const c = inner[i];
    if (c === '{') d++;
    else if (c === '}') d--;
    else if ((c === ',' || i === inner.length) && d === 0) { parts.push(inner.slice(start, i)); start = i + 1; }
  }
  for (const p of parts) {
    if (!p) continue;
    if (p === 'self') { out.push(prefix); continue; }
    expandUse(prefix ? prefix + '::' + p : p, out, depth + 1);
  }
  return out;
}

function fnRanges(code) {
  const out = [];
  for (const m of code.matchAll(/\bfn\s+(\w+)\s*(?:<[^{};()]{0,200}?>)?\s*\(/g)) {
    const po = m.index + m[0].length - 1;
    const pc = closeOf(code, po);
    if (pc < 0) continue;
    const bo = code.indexOf('{', pc);
    const semi = code.indexOf(';', pc);
    if (bo < 0 || (semi >= 0 && semi < bo)) continue;
    const bc = closeOf(code, bo);
    out.push({ name: m[1], at: m.index, po, pc, s: bo, e: bc < 0 ? code.length : bc });
  }
  return out;
}

function hasAuthParam(src, fn) {
  for (const a of argsOf(src.code, fn.po)) {
    const t = src.code.slice(a.s, a.e);
    const m = /:\s*&?\s*(?:mut\s+)?([\w:]+)/.exec(t);
    if (m && AUTH_TYPE.test(m[1]) && !/^(?:web::)?(Json|Form|Path|Query|Data|State|Extension)$/.test(m[1])) return true;
    if (/Extension\s*<\s*(?:[\w:]*::)?(Claims|\w*User|Auth\w*|Session)\s*>/.test(t)) return true;
  }
  return false;
}

/** Top-level `.name(...)` calls of a chain starting at `start` (after its first call). */
function chainCalls(code, start, end) {
  const out = [];
  let k = start;
  while (k < end) {
    while (k < end && /\s/.test(code[k])) k++;
    if (code[k] !== '.') break;
    const m = /^\.\s*(\w+)\s*(?:::\s*<[^{};()]{0,200}?>\s*)?\(/.exec(code.slice(k, k + 120));
    if (!m) break;
    const open = k + m[0].length - 1;
    const close = closeOf(code, open);
    if (close < 0) break;
    out.push({ name: m[1], at: k, open, close });
    k = close + 1;
    while (k < end && /\s/.test(code[k])) k++;
    if (code[k] === '?') k++;
  }
  return out;
}

function exprEnd(code, i) {
  // end of the method chain starting at identifier/path `i` (Router::new().route(..).layer(..))
  let k = i;
  while (k < code.length && /[\w:<>]/.test(code[k])) k++;
  if (code[k] === '(') { const c = closeOf(code, k); if (c < 0) return code.length; k = c + 1; }
  const calls = chainCalls(code, k, code.length);
  return calls.length ? calls[calls.length - 1].close + 1 : k;
}

const cleanPath = (p) => String(p).replace(/<(\w+)\.\.>/g, '*').replace(/\{\*(\w+)\}/g, '*');

export default {
  id: 'rust',
  exts: ['.rs'],

  extract(file) {
    const src = lex(file.text, LEX);
    const { code, text, lineOf } = src;
    const imports = [], exports = [], routes = [], requests = [];
    const frameworks = new Set();
    const depth = depthTracker(code);

    // ---- imports
    for (const m of code.matchAll(/\b(?:pub(?:\s*\([^)]*\))?\s+)?use\s+([\w:{}\s,*]+?);/g)) {
      for (const spec of expandUse(m[1])) imports.push({ spec, line: lineOf(m.index) });
    }
    for (const m of code.matchAll(/(^|[\n;{}])[ \t]*(?:pub(?:\s*\([^)]*\))?\s+)?mod\s+(\w+)\s*;/g)) imports.push({ spec: 'mod ' + m[2], line: lineOf(m.index + m[1].length) });
    for (const m of code.matchAll(/\bextern\s+crate\s+(\w+)/g)) imports.push({ spec: m[1], line: lineOf(m.index) });
    for (const i of imports) { const head = i.spec.split('::')[0]; if (FW[head]) frameworks.add(FW[head]); }
    if (/\b(actix_web|axum|rocket|warp)::/.test(code)) for (const m of code.matchAll(/\b(actix_web|axum|rocket|warp)::/g)) frameworks.add(FW[m[1]]);

    // ---- exports (top-level pub items)
    for (const m of code.matchAll(/(^|\n)[ \t]*pub\s+(?:(?:async|const|unsafe|extern\s*(?:"[^"]*")?)\s+)*(fn|struct|enum|trait|type|union|const|static)\s+(?:mut\s+)?(\w+)/g)) {
      const at = m.index + m[1].length;
      if (depth(at) !== 0) continue;
      const kind = m[2] === 'fn' ? 'function' : m[2] === 'struct' || m[2] === 'union' ? 'class' : m[2] === 'const' || m[2] === 'static' ? 'const' : 'type';
      exports.push({ name: m[3], kind, line: lineOf(at), doc: docAbove(text, at) });
    }

    const fns = fnRanges(code);
    const fnAt = (idx) => { let f = null; for (const x of fns) if (x.s <= idx && idx < x.e) f = x; return f; };
    const fnAuth = new Map(fns.map((f) => [f.name, hasAuthParam(src, f)]));
    const services = [];   // handler name -> prefix (Actix .service(x) in a scope, Rocket mount)
    const nests = [];      // Axum .nest("/p", other) by name

    // ---- attribute routes: Actix / Rocket
    const isRocket = frameworks.has('rocket');
    for (const m of code.matchAll(/#\[\s*(?:(?:actix_web|rocket)::)?(get|post|put|patch|delete|head|options|route)\s*\(/g)) {
      const open = m.index + m[0].length - 1;
      const args = argsOf(code, open);
      let path = null, methods = [];
      for (const a of args) {
        const t = code.slice(a.s, a.e);
        const lit = src.litAt(a.s);
        if (lit && lit.s === a.s && path == null) path = lit.v;
        else if (/^uri\s*=/.test(t)) path = src.litsIn(a.s, a.e)[0]?.v ?? path;
        else if (/^method\s*=/.test(t)) { const l = src.litsIn(a.s, a.e)[0]; methods.push(l ? l.v.toUpperCase() : verb(t) || 'ANY'); }
        else if (/^[A-Z]+$/.test(t)) methods.push(t);
      }
      if (path == null) continue;
      if (m[1] !== 'route') methods = [m[1].toUpperCase()];
      if (!methods.length) methods = ['ANY'];
      const fnm = /^[\s\S]*?\bfn\s+(\w+)/.exec(code.slice(args.close, args.close + 600));
      const handler = fnm?.[1];
      const fw = isRocket ? 'rocket' : 'actix';
      frameworks.add(fw);
      for (const meth of methods) {
        const r = { method: meth, path: joinRoute(cleanPath(path)), line: lineOf(m.index), auth: handler && fnAuth.get(handler) ? true : null, framework: fw };
        if (handler) r.handler = handler;
        hide(r, '_attr', true);
        routes.push(r);
      }
    }

    // ---- Actix scopes and resources
    const scopes = [];
    for (const m of code.matchAll(/\bweb::scope\s*\(/g)) {
      const lit = src.litAt(m.index + m[0].length);
      if (!lit) continue;
      const end = exprEnd(code, m.index);
      const calls = chainCalls(code, closeOf(code, m.index + m[0].length - 1) + 1, end);
      const auth = calls.some((c) => c.name === 'wrap' && AUTH_RE.test(code.slice(c.open, c.close)));
      scopes.push({ s: m.index, e: end, prefix: lit.v, auth });
      frameworks.add('actix');
    }
    const scopeAt = (idx) => {
      const hits = scopes.filter((x) => x.s < idx && idx < x.e).sort((a, b) => a.s - b.s);
      return { prefix: joinRoute(...hits.map((h) => h.prefix)), auth: hits.some((h) => h.auth) };
    };
    for (const m of code.matchAll(/\.service\s*\(/g)) {
      const args = argsOf(code, m.index + m[0].length - 1);
      if (!args[0]) continue;
      const t = code.slice(args[0].s, args[0].e).replace(/[()\s]/g, '');
      if (!/^[\w:,]+$/.test(t)) continue;
      const sc = scopeAt(m.index);
      for (const name of t.split(',')) if (name) services.push({ name: name.split('::').pop(), prefix: sc.prefix, auth: sc.auth });
    }
    for (const m of code.matchAll(/\.mount\s*\(/g)) {
      const args = argsOf(code, m.index + m[0].length - 1);
      const lit = args[0] && src.litAt(args[0].s);
      if (!lit || !args[1]) continue;
      const rm = /routes!\s*\[([^\]]*)\]/.exec(code.slice(args[1].s, args[1].e));
      if (rm) for (const name of rm[1].split(',').map((x) => x.trim().split('::').pop()).filter(Boolean)) services.push({ name, prefix: lit.v, auth: false });
    }
    for (const m of code.matchAll(/\bweb::resource\s*\(/g)) {
      const lit = src.litAt(m.index + m[0].length);
      if (!lit) continue;
      const open = m.index + m[0].length - 1;
      const end = exprEnd(code, m.index);
      const sc = scopeAt(m.index);
      const calls = chainCalls(code, closeOf(code, open) + 1, end);
      const wrapAuth = calls.some((c) => c.name === 'wrap' && AUTH_RE.test(code.slice(c.open, c.close)));
      for (const c of calls) {
        let meth = null, handler = null;
        const body = code.slice(c.open, c.close + 1);
        if (c.name === 'route') { meth = verb(/web::(\w+)\s*\(/.exec(body)?.[1] || '') || (/Method::(\w+)/.exec(body)?.[1]?.toUpperCase()) || 'ANY'; handler = /\.to\s*\(\s*([\w:]+)/.exec(body)?.[1]; }
        else if (c.name === 'to') { meth = 'ANY'; handler = /\(\s*([\w:]+)/.exec(body)?.[1]; }
        else if (/^(get|post|put|patch|delete|head)$/.test(c.name)) { meth = c.name.toUpperCase(); handler = /\.to\s*\(\s*([\w:]+)/.exec(body)?.[1]; }
        if (!meth) continue;
        const hn = handler?.split('::').pop();
        const r = { method: meth, path: joinRoute(sc.prefix, cleanPath(lit.v)), line: lineOf(c.at), auth: sc.auth || wrapAuth || (hn && fnAuth.get(hn)) ? true : null, framework: 'actix' };
        if (hn) { r.handler = hn; hide(r, '_h', hn); }
        routes.push(r);
      }
      frameworks.add('actix');
    }

    // ---- .route("/x", ...): Actix (web::get().to(h)) or Axum (get(h).post(h2))
    const routerVars = [];
    for (const m of code.matchAll(/\b(?:axum::)?Router\s*(?:::\s*<[^{};()]{0,200}?>\s*)?::\s*new\s*\(\s*\)/g)) {
      const end = exprEnd(code, m.index);
      const calls = chainCalls(code, m.index + m[0].length, end);
      const before = code.slice(Math.max(0, m.index - 80), m.index);
      const vm = /\blet\s+(?:mut\s+)?(\w+)\s*(?::\s*[\w<>:]+\s*)?=\s*$/.exec(before);
      const fn = fnAt(m.index);
      const returned = fn && !vm;
      routerVars.push({ s: m.index, e: end, calls, var: vm?.[1] || null, fn: returned ? fn.name : vm ? null : null, fnAny: fn?.name || null });
      frameworks.add('axum');
    }
    const axumChainOf = (idx) => { let best = null; for (const v of routerVars) if (v.s < idx && idx < v.e && (!best || v.s > best.s)) best = v; return best; };
    // Inline nests: .nest("/p", Router::new()...) -> prefix by position
    const axumNests = [];
    for (const v of routerVars) {
      v.calls.forEach((c, ci) => {
        const layerAuth = v.calls.slice(ci + 1).some((l) => /^(layer|route_layer)$/.test(l.name) && AUTH_RE.test(code.slice(l.open, l.close)));
        c.layerAuth = layerAuth;
        if (c.name !== 'nest' && c.name !== 'merge') return;
        const args = argsOf(code, c.open);
        const lit = c.name === 'nest' ? args[0] && src.litAt(args[0].s) : null;
        const target = args[c.name === 'nest' ? 1 : 0];
        if (!target || (c.name === 'nest' && !lit)) return;
        const tt = code.slice(target.s, target.e).trim();
        const prefix = lit ? lit.v : '';
        if (/Router\s*(?:::\s*<[^{};()]{0,200}?>\s*)?::\s*new/.test(tt)) axumNests.push({ s: target.s, e: target.e, prefix, auth: layerAuth });
        else {
          const nm = /^(?:[\w]+::)*(\w+)\s*(\()?/.exec(tt);
          if (nm) nests.push({ name: nm[1], call: !!nm[2], prefix, auth: layerAuth, file: file.path, owner: v });
        }
      });
    }
    const nestAt = (idx) => {
      const hits = axumNests.filter((x) => x.s <= idx && idx < x.e).sort((a, b) => a.s - b.s);
      return { prefix: joinRoute(...hits.map((h) => h.prefix)), auth: hits.some((h) => h.auth) };
    };
    for (const m of code.matchAll(/\.route\s*\(/g)) {
      const open = m.index + m[0].length - 1;
      const args = argsOf(code, open);
      const lit = args[0] && src.litAt(args[0].s);
      if (!lit || !args[1]) continue;
      const mt = code.slice(args[1].s, args[1].e);
      if (/\bweb::/.test(mt)) {
        const sc = scopeAt(m.index);
        const meth = verb(/web::(\w+)\s*\(/.exec(mt)?.[1] || '') || 'ANY';
        const hn = /\.to\s*\(\s*([\w:]+)/.exec(mt)?.[1]?.split('::').pop();
        const r = { method: meth, path: joinRoute(sc.prefix, cleanPath(lit.v)), line: lineOf(m.index), auth: sc.auth || (hn && fnAuth.get(hn)) ? true : null, framework: 'actix' };
        if (hn) { r.handler = hn; hide(r, '_h', hn); }
        routes.push(r);
        frameworks.add('actix');
        continue;
      }
      const chain = axumChainOf(m.index);
      const call = chain?.calls.find((c) => c.open === open);
      const ns = nestAt(m.index);
      for (const x of mt.matchAll(/(?:^|[.\s:(])(get|post|put|patch|delete|head|options|any)(?:_service)?\s*\(\s*([\w:]*)/g)) {
        const hn = x[2]?.split('::').pop() || undefined;
        const r = { method: x[1] === 'any' ? 'ANY' : x[1].toUpperCase(), path: joinRoute(ns.prefix, cleanPath(lit.v)), line: lineOf(m.index), auth: call?.layerAuth || ns.auth || (hn && fnAuth.get(hn)) ? true : null, framework: 'axum' };
        if (hn) { r.handler = hn; hide(r, '_h', hn); }
        hide(r, '_var', chain?.var || null);
        hide(r, '_fn', chain && !chain.var ? chain.fnAny : null);
        routes.push(r);
        frameworks.add('axum');
      }
    }

    // ---- Warp
    for (const m of code.matchAll(/\bwarp::path!\s*\(/g)) {
      const open = m.index + m[0].length - 1;
      const close = closeOf(code, open);
      if (close < 0) continue;
      const segs = [];
      for (const part of code.slice(open + 1, close).split('/')) {
        const t = part.trim();
        if (!t) continue;
        const l = src.litsIn(open + 1 + code.slice(open + 1, close).indexOf(part), close)[0];
        if (/^"\s*"$/.test(t) && l) segs.push(l.v);
        else if (t !== '..') segs.push(':param');
      }
      let stmtEnd = code.indexOf(';', close);
      if (stmtEnd < 0) stmtEnd = code.length;
      const mm = /warp::(get|post|put|patch|delete|head)\s*\(\s*\)/.exec(code.slice(Math.max(0, m.index - 200), stmtEnd).slice(0));
      routes.push({ method: mm ? mm[1].toUpperCase() : 'ANY', path: joinRoute(...segs), line: lineOf(m.index), auth: null, framework: 'warp' });
      frameworks.add('warp');
    }

    // ---- requests
    const usesClient = /\b(reqwest|ureq|surf|isahc|hyper)\b/.test(code);
    const addReq = (method, a, at, client) => {
      if (!a) return;
      const v = exprValue(src, a.s, a.e);
      const url = cleanUrl(v);
      if (url && isUrlish(url)) requests.push({ method, url, line: lineOf(at), client });
    };
    for (const m of code.matchAll(/\b(reqwest|ureq|surf)(?:::blocking)?::(get|post|put|patch|delete|head)\s*\(/g)) {
      addReq(m[2].toUpperCase(), argsOf(code, m.index + m[0].length - 1)[0], m.index, m[1]);
    }
    if (usesClient) {
      for (const m of code.matchAll(/(?<![\w.])([\w.]{0,60}?(?:client|Client|http|reqwest|agent)\w{0,40}(?:\(\))?)\s*\.\s*(get|post|put|patch|delete|head)\s*\(/g)) {
        addReq(m[2].toUpperCase(), argsOf(code, m.index + m[0].length - 1)[0], m.index, 'reqwest');
      }
      for (const m of code.matchAll(/\.request\s*\(\s*(?:reqwest::)?(?:Method::|http::Method::)(\w+)\s*,/g)) {
        const args = argsOf(code, m.index + m[0].indexOf('('));
        addReq(m[1].toUpperCase(), args[1], m.index, 'reqwest');
      }
    }

    const facts = { frameworks: [...frameworks].sort() };
    hide(facts, '_services', services);
    hide(facts, '_nests', nests.map(({ owner, ...x }) => ({ ...x, ownerVar: owner.var, ownerFn: owner.var ? null : owner.fnAny })));
    hide(facts, '_fnAuth', fnAuth);
    hide(facts, '_fns', fns.map((f) => ({ name: f.name, s: f.s, e: f.e })));
    return { imports, exports, routes, requests, screens: [], facts };
  },

  resolve(spec, fromPath, ctx) {
    const cargoPath = ctx.nearest(fromPath, 'Cargo.toml');
    const cg = cargoPath ? cargo(ctx, cargoPath) : null;
    const srcDir = cg ? ctx.join(cg.dir, 'src') : (fromPath.includes('/src/') ? fromPath.slice(0, fromPath.indexOf('/src/') + 4) : fromPath.startsWith('src/') ? 'src' : ctx.dirname(fromPath));
    if (spec.startsWith('mod ')) {
      const name = spec.slice(4);
      const dir = childDir(ctx, fromPath);
      const f = ctx.firstExisting([ctx.join(dir, name + '.rs'), ctx.join(dir, name, 'mod.rs')].filter(Boolean));
      return f ? { file: f } : null;
    }
    const segs = spec.split('::').filter(Boolean);
    let base, rest;
    const mine = modSegs(fromPath, srcDir);
    if (segs[0] === 'crate') { base = []; rest = segs.slice(1); }
    else if (segs[0] === 'self') { base = mine; rest = segs.slice(1); }
    else if (segs[0] === 'super') {
      let k = 0;
      while (segs[k] === 'super') k++;
      base = mine.slice(0, Math.max(0, mine.length - k));
      rest = segs.slice(k);
    } else if (STD.has(segs[0])) return null;
    else {
      // a child module of this file (2018 edition paths), else a crate
      const dir = childDir(ctx, fromPath);
      if (ctx.firstExisting([ctx.join(dir, segs[0] + '.rs'), ctx.join(dir, segs[0], 'mod.rs')].filter(Boolean))) {
        const isRoot = /\/(?:mod|lib|main)\.rs$|^(?:mod|lib|main)\.rs$/.test(fromPath);
        base = isRoot ? mine : [...mine, ...(mine.length || !/(lib|main)\.rs$/.test(fromPath) ? [] : [])];
        if (!isRoot) base = [...mine];
        rest = segs;
      } else {
        const crates = workspaceCrates(ctx);
        const ws = crates.get(segs[0]);
        if (ws && ws.dir !== cg?.dir) {
          const wsSrc = ctx.join(ws.dir, 'src');
          for (let k = segs.length - 1; k >= 0; k--) { const f = moduleFile(ctx, wsSrc, segs.slice(1, k + 1)); if (f) return { file: f }; }
        }
        if (cg) {
          for (const d of cg.deps) if (d.replace(/-/g, '_') === segs[0]) return { pkg: 'cargo:' + d };
        }
        return { pkg: 'cargo:' + segs[0] };
      }
    }
    for (let k = rest.length; k >= 0; k--) {
      const f = moduleFile(ctx, srcDir, [...base, ...rest.slice(0, k)]);
      if (f) return { file: f };
    }
    return null;
  },

  link(files) {
    const services = [], nests = [];
    const fnAuth = new Map();
    for (const f of files) {
      services.push(...(f.facts?._services || []));
      nests.push(...(f.facts?._nests || []));
      for (const [k, v] of f.facts?._fnAuth || []) if (v) fnAuth.set(k, true);
    }
    for (const f of files) {
      for (const r of f.routes) {
        if (r._attr && r.handler) {
          const s = services.find((x) => x.name === r.handler);
          if (s) { r.path = joinRoute(s.prefix, r.path); if (s.auth) r.auth = true; }
        }
        if (r._h && r.auth !== true && fnAuth.get(r._h)) r.auth = true;
        if (r.framework === 'axum') {
          // apply nests repeatedly (a router nested in a router nested in the app)
          let fn = r._fn, v = r._var, guard = 0;
          while (guard++ < 4) {
            const n = nests.find((x) => (fn && x.call && x.name === fn) || (v && !x.call && x.name === v && x.file === f.path));
            if (!n) break;
            r.path = joinRoute(n.prefix, r.path);
            if (n.auth) r.auth = true;
            fn = n.ownerFn; v = n.ownerVar;
          }
        }
      }
    }
  },
};
