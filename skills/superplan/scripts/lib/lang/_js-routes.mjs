// HTTP endpoints declared in JavaScript / TypeScript: Express-style routers, Fastify, Hono, Koa,
// NestJS controllers, file-based API routes (Next.js, SvelteKit, Astro, Remix, Expo) and serverless functions.
import { joinRoute } from '../util.mjs';
import { skipWs, matchBracket, splitArgs } from './_js-lex.mjs';

export const AUTH_RE = /auth|authenticate|requireUser|requireAuth|isLoggedIn|ensureLoggedIn|protect|verifyToken|jwt|passport|session|clerk|getServerSession|currentUser|getUser/i;
const NOT_AUTH = /^(?:get|set|fetch|find|load|update|create|list)?authors?(?:Id|Name|s)?$|^oauthCallback$/i;
const VERBS = { get: 'GET', post: 'POST', put: 'PUT', patch: 'PATCH', delete: 'DELETE', del: 'DELETE', all: 'ANY', options: 'OPTIONS', head: 'HEAD' };
const HTTP_EXPORTS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
const SERVER_CTOR = /^(?:express(?:\.Router)?|Router|KoaRouter|Hono|OpenAPIHono|fastify|Fastify|Elysia|polka|restify\.createServer|createRouter|AutoRouter|IttyRouter)$/;
const STRONG_NAME = /^(?:app|router|server|fastify|routes|route|hono)$|(?:Router|Routes|router|routes)$/;
const SERVER_PKGS = { express: 'express', fastify: 'fastify', hono: 'hono', koa: 'koa', '@koa/router': 'koa', 'koa-router': 'koa', elysia: 'elysia', polka: 'polka', restify: 'restify', 'itty-router': 'itty-router', h3: 'h3' };

/** Does a piece of code name a sign-in check? */
export function looksAuth(text) {
  const re = /[A-Za-z_$][\w$]*/g;
  let m;
  while ((m = re.exec(text))) if (AUTH_RE.test(m[0]) && !NOT_AUTH.test(m[0])) return true;
  return false;
}

/** Does a handler body visibly run a sign-in check (a call to something auth-like, or a look at req.user)? */
export function bodyChecksAuth(body) {
  if (/\b(?:req|request)\s*\.\s*(?:user|session|auth|isAuthenticated)\b|\bctx\s*\.\s*state\s*\.\s*user\b|\bcontext\s*\.\s*auth\b/.test(body)) return true;
  const re = /([A-Za-z_$][\w$]*)\s*(?:\?\.\s*)?\(/g;
  let m;
  while ((m = re.exec(body))) {
    const id = m[1];
    if (AUTH_RE.test(id) && !NOT_AUTH.test(id)) return true;
    // supabase.auth.getUser(), admin.auth().verifyIdToken()
    const before = body.slice(Math.max(0, m.index - 40), m.index);
    if (/\bauth\s*(?:\(\s*\))?\s*\.\s*$/.test(before)) return true;
  }
  return false;
}

function serverFramework(X) {
  for (const [pkg, fw] of Object.entries(SERVER_PKGS)) if (X.pkgs.has(pkg)) return fw;
  return null;
}

/** Find the body of a function value starting at `i` (arrow or function expression); null when it is not one. */
export function fnBodyAt(code, i, end) {
  let k = skipWs(code, i);
  const head = code.slice(k, k + 300);
  let mm = /^(?:async\s+)?function\b\s*\*?\s*[\w$]*\s*(?:<[^>()]{0,200}>)?\s*/.exec(head);
  if (mm) {
    const p = k + mm[0].length;
    if (code[p] !== '(') return null;
    const pc = matchBracket(code, p);
    if (pc < 0) return null;
    const b = code.indexOf('{', pc);
    if (b < 0) return null;
    const e = matchBracket(code, b);
    return e > 0 ? code.slice(b, e + 1) : null;
  }
  mm = /^(?:async\b\s*)?(?:<[^>()]{0,200}>\s*)?/.exec(head);
  k += mm[0].length;
  let a;
  if (code[k] === '(') { const pc = matchBracket(code, k, 20000); if (pc < 0) return null; a = pc + 1; }
  else { const id = /^[A-Za-z_$][\w$]*/.exec(code.slice(k, k + 100)); if (!id) return null; a = k + id[0].length; }
  a = skipWs(code, a);
  if (code[a] === ':') { const arr = code.indexOf('=>', a); if (arr < 0 || arr - a > 300) return null; a = arr; }
  if (code[a] !== '=' || code[a + 1] !== '>') return null;
  const s = skipWs(code, a + 2);
  if (code[s] === '{') { const e = matchBracket(code, s); return e > 0 ? code.slice(s, e + 1) : null; }
  return code.slice(s, Math.min(end, s + 2000));
}

/** The body of a function declared in this file under `name`, or null. */
let fnCacheCode = null;
let fnCache = new Map();
export function localFnBody(code, name) {
  if (code !== fnCacheCode) { fnCacheCode = code; fnCache = new Map(); }
  if (fnCache.has(name)) return fnCache.get(name);
  const body = findLocalFn(code, name);
  fnCache.set(name, body);
  return body;
}
function findLocalFn(code, name) {
  if (!/^[A-Za-z_$][\w$]*$/.test(name)) return null;
  const re = new RegExp(`(?:function\\s*\\*?\\s*${name.replace(/\$/g, '\\$')}\\s*\\(|(?:const|let|var)\\s+${name.replace(/\$/g, '\\$')}\\s*(?::[^=]{0,80})?=\\s*)`, 'g');
  const m = re.exec(code);
  if (!m) return null;
  const at = m.index + m[0].length;
  if (m[0].startsWith('function')) {
    const close = matchBracket(code, at - 1);
    if (close < 0) return null;
    const b = skipWs(code, close + 1);
    const b2 = code[b] === '{' ? b : code.indexOf('{', b);
    if (b2 < 0) return null;
    const e = matchBracket(code, b2);
    return e > 0 ? code.slice(b2, e + 1) : null;
  }
  return fnBodyAt(code, at, Math.min(code.length, at + 100000));
}

function handlerAuth(code, range) {
  if (!range) return null;
  const body = fnBodyAt(code, range.start, range.end);
  if (body != null) return bodyChecksAuth(body);
  const id = /^[A-Za-z_$][\w$]*$/.exec(range.text);
  if (id) { const b = localFnBody(code, id[0]); if (b != null) return bodyChecksAuth(b); }
  return null;
}

/** First string literal at position i (after whitespace). */
export function strAt(lex, i) { return lex.at.get(skipWs(lex.code, i)) || null; }

function strInObject(lex, from, to, key) {
  const re = new RegExp(`(?:^|[\\s,{])['"]?${key}['"]?\\s*:\\s*`, 'g');
  const seg = lex.code.slice(from, to);
  let m;
  while ((m = re.exec(seg))) {
    const s = strAt(lex, from + m.index + m[0].length);
    if (s) return s;
  }
  return null;
}
function strsInObject(lex, from, to, key) {
  const re = new RegExp(`(?:^|[\\s,{])['"]?${key}['"]?\\s*:\\s*`, 'g');
  const seg = lex.code.slice(from, to);
  const m = re.exec(seg);
  if (!m) return [];
  let k = skipWs(lex.code, from + m.index + m[0].length);
  if (lex.code[k] === '[') {
    const e = matchBracket(lex.code, k);
    return lex.strings.filter((s) => s.start > k && s.end <= e).map((s) => s.value);
  }
  const s = lex.at.get(k);
  return s ? [s.value] : [];
}

/**
 * Express / Koa / Hono / Fastify / Elysia style routes, `.route()` chains, `use()` mounts and auth middleware.
 * Returns { routes, mounts } — mounts feed link() across files.
 */
export function serverRoutes(X) {
  const { code, lex, line } = X;
  const routes = [];
  const mounts = [];
  const fw = serverFramework(X);

  // receivers declared from known constructors
  const recv = new Map();   // name -> { prefix, framework }
  const declRe = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::\s*[\w$.<>, ]{1,60})?=\s*(?:await\s+)?(new\s+)?([A-Za-z_$][\w$.]*)\s*(?:<[^>()]{0,80}>)?\s*\(/g;
  let m;
  while ((m = declRe.exec(code))) {
    const ctor = m[3];
    if (!SERVER_CTOR.test(ctor)) continue;
    const open = m.index + m[0].length - 1;
    const close = matchBracket(code, open);
    let prefix = '';
    if (close > 0) { const p = strInObject(lex, open, close, 'prefix'); if (p) prefix = p.value; }
    let after = close > 0 ? skipWs(code, close + 1) : -1;
    const bp = after > 0 ? /^\.\s*basePath\s*\(/.exec(code.slice(after, after + 30)) : null;
    if (bp) { const s = strAt(lex, after + bp[0].length); if (s) prefix = joinRoute(prefix, s.value); }
    const f = /hono/i.test(ctor) ? 'hono' : /fastify/i.test(ctor) ? 'fastify' : /elysia/i.test(ctor) ? 'elysia' : ctor === 'KoaRouter' || (ctor === 'Router' && m[2] && !X.pkgs.has('express')) ? 'koa' : /express|Router/.test(ctor) ? (fw === 'koa' ? 'koa' : 'express') : fw || 'express';
    recv.set(m[1], { prefix, framework: f });
  }
  // router.prefix('/x') (koa-router)
  const pre = /(?<![\w$.])([A-Za-z_$][\w$]*)\s*\.\s*prefix\s*\(/g;
  while ((m = pre.exec(code))) { const s = strAt(lex, m.index + m[0].length); if (s && recv.has(m[1])) recv.get(m[1]).prefix = s.value; }

  const accept = (name) => recv.has(name) || STRONG_NAME.test(name) || (fw && !/client|axios|http|fetch|api$/i.test(name) && /^[a-z]/.test(name));
  const frameworkOf = (name) => recv.get(name)?.framework || fw || 'express';

  // app.use(...) and Hono app.route('/x', sub), Fastify register(plugin, { prefix })
  const uses = [];   // { at, recv, prefix|null, auth }
  const useRe = /(?<![\w$.])([A-Za-z_$][\w$]*)\s*\.\s*(use|route|register)\s*\(/g;
  while ((m = useRe.exec(code))) {
    const name = m[1], kind = m[2];
    const open = m.index + m[0].length - 1;
    const close = matchBracket(code, open);
    if (close < 0) continue;
    const args = splitArgs(code, open, close);
    if (!args.length) continue;
    const first = lex.at.get(args[0].start);
    if (kind === 'route' && !(first && args.length >= 2)) continue;   // .route('/x').get(...) is a chain, handled below
    if (kind === 'register') {
      const target = args[0];
      let prefix = '';
      if (args[1] && code[args[1].start] === '{') { const p = strInObject(lex, args[1].start, args[1].end, 'prefix'); if (p) prefix = p.value; }
      const mt = mountTarget(X, target);
      if (mt) mounts.push({ ...mt, recv: name, prefix, auth: false, line: line(m.index), at: m.index });
      continue;
    }
    const prefix = first ? first.value.replace(/\/?\*$/, '') : null;
    const rest = first ? args.slice(1) : args;
    let auth = false;
    const targets = [];
    rest.forEach((a, idx) => {
      const mt = mountTarget(X, a);
      const routerish = mt && (mt.local ? recv.has(mt.local) || STRONG_NAME.test(mt.local) : X.isLocalSpec(mt.spec)) &&
        !(looksAuth(a.text) && !/rout|api|app/i.test(a.text));
      if (routerish && (idx === rest.length - 1 || /rout/i.test(a.text))) targets.push(mt);
      else if (looksAuth(a.text)) auth = true;
    });
    for (const t of targets) mounts.push({ ...t, recv: name, prefix: prefix || '', auth, line: line(m.index), at: m.index });
    if (!targets.length && auth) uses.push({ at: m.index, recv: name, prefix, auth: true });
  }

  const addRoute = (name, verb, pathStr, at, argsRange, handlerRange, middlewareText) => {
    let auth = null;
    if (looksAuth(middlewareText)) auth = true;
    else if (uses.some((u) => u.at < at && (u.recv === name || !recv.has(u.recv)) && (u.prefix == null || u.prefix === '' || (pathStr + '/').startsWith(u.prefix.replace(/\/$/, '') + '/')))) auth = true;
    else {
      const h = handlerAuth(code, handlerRange);
      auth = h;
    }
    const r = { method: VERBS[verb] || verb.toUpperCase(), path: pathStr, line: line(at), handler: handlerName(handlerRange), auth, framework: frameworkOf(name) };
    Object.defineProperty(r, '_recv', { value: name, enumerable: false, writable: true });
    routes.push(r);
  };

  // receiver.verb('/path', ...mw, handler) — also chained: app.get(...).post(...)
  const verbRe = /(?<![\w$.])([A-Za-z_$][\w$]*)\s*\.\s*(get|post|put|patch|delete|del|all|options|head)\s*\(/g;
  while ((m = verbRe.exec(code))) {
    const name = m[1];
    if (!accept(name)) continue;
    let pos = m.index;
    let verb = m[2];
    let open = m.index + m[0].length - 1;
    for (let guard = 0; guard < 50; guard++) {
      const close = matchBracket(code, open);
      if (close < 0) break;
      const args = splitArgs(code, open, close);
      const s = args.length ? lex.at.get(args[0].start) : null;
      if (s && args.length >= 2 && s.parts.every((p) => p !== null) && (/^\//.test(s.value) || s.value === '*' || (s.value === '' && recv.has(name)))) {
        const handler = args[args.length - 1];
        const mw = args.slice(1, -1).map((a) => a.text).join(' , ');
        addRoute(name, verb, s.value, pos, null, handler, mw);
      } else if (guard === 0) break;
      const nx = /^\s*\.\s*(get|post|put|patch|delete|del|all|options|head)\s*\(/.exec(code.slice(close + 1, close + 40));
      if (!nx) { verbRe.lastIndex = close; break; }
      pos = close + 1 + nx[0].indexOf(nx[1]);
      verb = nx[1];
      open = close + nx[0].length;
    }
  }

  // receiver.route('/path').get(h).post(h)  and  fastify.route({ method, url, handler })
  const routeRe = /(?<![\w$.])([A-Za-z_$][\w$]*)\s*\.\s*route\s*\(/g;
  while ((m = routeRe.exec(code))) {
    const name = m[1];
    const open = m.index + m[0].length - 1;
    const close = matchBracket(code, open);
    if (close < 0) continue;
    const k = skipWs(code, open + 1);
    if (code[k] === '{') {
      const e = matchBracket(code, k);
      if (e < 0) continue;
      const url = strInObject(lex, k, e, 'url') || strInObject(lex, k, e, 'path');
      if (!url) continue;
      const methods = strsInObject(lex, k, e, 'method');
      const seg = code.slice(k, e);
      const hookText = (/(?:preHandler|onRequest|preValidation)\s*:\s*([^\n]*)/.exec(seg) || [])[1] || '';
      const hm = /\bhandler\s*(?::|\()/.exec(seg);
      let auth = looksAuth(hookText) ? true : null;
      if (auth == null && hm) {
        const at = k + hm.index + hm[0].length;
        const body = hm[0].endsWith('(') ? (() => { const b = code.indexOf('{', at); const be = b > 0 ? matchBracket(code, b) : -1; return be > 0 ? code.slice(b, be + 1) : null; })() : fnBodyAt(code, at, e);
        if (body != null) auth = bodyChecksAuth(body);
      }
      for (const meth of methods.length ? methods : ['ANY']) {
        const r = { method: meth.toUpperCase() === 'ALL' ? 'ANY' : meth.toUpperCase(), path: url.value, line: line(m.index), auth, framework: frameworkOf(name) === 'express' ? 'fastify' : frameworkOf(name) };
        Object.defineProperty(r, '_recv', { value: name, enumerable: false, writable: true });
        routes.push(r);
      }
      continue;
    }
    const s = lex.at.get(k);
    if (!s || !accept(name)) continue;
    const argsN = splitArgs(code, open, close).length;
    if (argsN !== 1) continue;
    let cur = close + 1;
    for (let guard = 0; guard < 20; guard++) {
      const nx = /^\s*\.\s*(get|post|put|patch|delete|del|all|options|head)\s*\(/.exec(code.slice(cur, cur + 40));
      if (!nx) break;
      const o = cur + nx[0].length - 1;
      const c = matchBracket(code, o);
      if (c < 0) break;
      const args = splitArgs(code, o, c);
      const handler = args[args.length - 1];
      addRoute(name, nx[1], s.value, cur + nx[0].indexOf(nx[1]), null, handler, args.slice(0, -1).map((a) => a.text).join(' , '));
      cur = c + 1;
    }
  }

  // own prefixes of receivers and same-file mounts (const api = Router(); app.use('/api', api))
  const localParent = new Map();
  for (const mt of mounts) if (mt.local && recv.has(mt.local) && mt.local !== mt.recv) localParent.set(mt.local, mt);
  const prefixOf = (name, seen = new Set()) => {
    if (seen.has(name)) return { prefix: '', auth: false };
    seen.add(name);
    const own = recv.get(name)?.prefix || '';
    const p = localParent.get(name);
    if (!p) return { prefix: own, auth: false };
    const up = prefixOf(p.recv, seen);
    return { prefix: joinRoute(up.prefix, p.prefix, own), auth: up.auth || p.auth };
  };
  for (const r of routes) {
    const { prefix, auth } = prefixOf(r._recv);
    if (prefix) r.path = joinRoute(prefix, r.path);
    if (auth) r.auth = true;
  }
  const crossMounts = [];
  for (const mt of mounts) {
    if (mt.local && recv.has(mt.local)) continue;
    const base = prefixOf(mt.recv);
    crossMounts.push({ spec: mt.spec, local: mt.local, prefix: joinRoute(base.prefix, mt.prefix), auth: mt.auth || base.auth, line: mt.line });
  }
  return { routes, mounts: crossMounts };
}

/** What a `use()` argument points at: an imported binding, an inline require/import, or a local name. */
function mountTarget(X, arg) {
  const t = arg.text;
  const req = /^(?:require|import)\s*\(\s*$/.exec(X.code.slice(arg.start, arg.start + 30).split(/['"`]/)[0]);
  if (req) { const s = strAt(X.lex, X.code.indexOf('(', arg.start) + 1); if (s) return { spec: s.value }; }
  const id = /^([A-Za-z_$][\w$]*)(?:\s*\.\s*([A-Za-z_$][\w$]*))?(?:\s*\.\s*routes\s*\(\s*\))?$/.exec(t);
  if (!id) return null;
  const b = X.bindings.get(id[1]);
  if (b) return { spec: b.spec };
  return { local: id[1] };
}

function handlerName(range) {
  if (!range) return undefined;
  const id = /^[A-Za-z_$][\w$.]*$/.exec(range.text);
  return id ? id[0] : undefined;
}

/** NestJS controllers. */
export function nestRoutes(X) {
  const { code, lex, line } = X;
  const routes = [];
  const re = /@Controller\s*\(/g;
  let m;
  while ((m = re.exec(code))) {
    const open = m.index + m[0].length - 1;
    const close = matchBracket(code, open);
    if (close < 0) continue;
    let prefix = '';
    const k = skipWs(code, open + 1);
    if (lex.at.get(k)) prefix = lex.at.get(k).value;
    else if (code[k] === '{') { const p = strInObject(lex, k, close, 'path'); if (p) prefix = p.value; }
    const cls = /\bclass\s+[A-Za-z_$][\w$]*/g;
    cls.lastIndex = close;
    const cm = cls.exec(code);
    if (!cm) continue;
    const before = code.slice(Math.max(0, m.index - 2000), m.index);
    const lastStmt = Math.max(before.lastIndexOf(';'), before.lastIndexOf('}'));
    const classDecor = before.slice(lastStmt + 1) + code.slice(close, cm.index);
    const classAuth = /@UseGuards\s*\(/.test(classDecor);
    const bodyOpen = code.indexOf('{', cm.index);
    const bodyClose = bodyOpen > 0 ? matchBracket(code, bodyOpen) : -1;
    if (bodyClose < 0) continue;
    const dre = /@(Get|Post|Put|Patch|Delete|All|Options|Head|Sse)\s*\(/g;
    dre.lastIndex = bodyOpen;
    let cursor = bodyOpen + 1;
    let d;
    while ((d = dre.exec(code)) && d.index < bodyClose) {
      if (d.index < cursor) continue;
      const dOpen = d.index + d[0].length - 1;
      const dClose = matchBracket(code, dOpen);
      if (dClose < 0) break;
      const subs = [];
      const k2 = skipWs(code, dOpen + 1);
      if (lex.at.get(k2)) subs.push(lex.at.get(k2).value);
      else if (code[k2] === '[') { const e = matchBracket(code, k2); for (const s of lex.strings) if (s.start > k2 && s.end <= e) subs.push(s.value); }
      if (!subs.length) subs.push('');
      // skip more decorators to the method name
      let p = dClose + 1;
      for (let g = 0; g < 30; g++) {
        p = skipWs(code, p);
        if (code[p] !== '@') break;
        const nm = /^@[\w$.]+\s*/.exec(code.slice(p, p + 100));
        if (!nm) break;
        p += nm[0].length;
        if (code[p] === '(') { const e = matchBracket(code, p); if (e < 0) break; p = e + 1; }
      }
      const sig = /^\s*(?:(?:public|private|protected|async|static|override)\s+)*([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\(/.exec(code.slice(p, p + 200));
      const block = code.slice(cursor, p);
      let methodEnd = p;
      if (sig) {
        const po = p + sig[0].length - 1;
        const pc = matchBracket(code, po);
        const bo = pc > 0 ? code.indexOf('{', pc) : -1;
        const bc = bo > 0 ? matchBracket(code, bo) : -1;
        methodEnd = bc > 0 ? bc + 1 : p;
      }
      let auth = classAuth || /@UseGuards\s*\(/.test(block);
      if (/@Public\s*\(/.test(block) || /@Public\s*\(/.test(classDecor)) auth = false;
      for (const sub of subs) {
        routes.push({
          method: d[1] === 'All' ? 'ANY' : d[1] === 'Sse' ? 'GET' : d[1].toUpperCase(),
          path: joinRoute(prefix, sub), line: line(d.index), handler: sig ? sig[1] : undefined, auth, framework: 'nestjs',
        });
      }
      cursor = methodEnd;
      dre.lastIndex = methodEnd;
    }
  }
  return routes;
}

/** Exported HTTP-verb handlers of a file-based route module: export function GET / export const POST / export { h as GET }. */
export function exportedVerbs(X, names = HTTP_EXPORTS) {
  const { code } = X;
  const out = [];
  const alt = names.join('|');
  const fnRe = new RegExp(`\\bexport\\s+(?:async\\s+)?function\\s*\\*?\\s*(${alt})\\s*\\(`, 'g');
  let m;
  while ((m = fnRe.exec(code))) {
    const open = m.index + m[0].length - 1;
    const close = matchBracket(code, open);
    const b = close > 0 ? code.indexOf('{', close) : -1;
    const e = b > 0 ? matchBracket(code, b) : -1;
    out.push({ name: m[1], at: m.index, body: e > 0 ? code.slice(b, e + 1) : null, init: '' });
  }
  const constRe = new RegExp(`\\bexport\\s+(?:const|let|var)\\s+(${alt})\\b\\s*(?::[^=]{0,80})?=\\s*`, 'g');
  while ((m = constRe.exec(code))) {
    const at = m.index + m[0].length;
    const end = Math.min(code.length, at + 100000);
    out.push({ name: m[1], at: m.index, body: fnBodyAt(code, at, end), init: code.slice(at, code.indexOf('\n', at) < 0 ? end : code.indexOf('\n', at)) });
  }
  const listRe = /\bexport\s*\{([^}]*)\}/g;
  while ((m = listRe.exec(code))) {
    for (const part of m[1].split(',')) {
      const pm = /^\s*([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?\s*$/.exec(part);
      if (!pm) continue;
      const exported = pm[2] || pm[1];
      if (!names.includes(exported)) continue;
      out.push({ name: exported, at: m.index, body: localFnBody(code, pm[1]), init: pm[1] });
    }
  }
  return out;
}

function verbAuth(v) {
  if (looksAuth(v.init)) return true;
  if (v.body != null) return bodyChecksAuth(v.body);
  return null;
}

/** Route path from file-system routing segments. */
export function fsRoute(segs, { stripIndex = true } = {}) {
  const out = [];
  for (let s of segs) {
    if (!s) continue;
    if (/^\(.*\)$/.test(s) || s.startsWith('@')) continue;              // route groups, parallel slots
    if (stripIndex && (s === 'index' || s === '_index')) continue;
    s = s.replace(/^\[\[\.\.\.[^\]]+\]\]$/, '*').replace(/^\[\.\.\.[^\]]+\]$/, '*').replace(/^\[\[([^\]]+)\]\]$/, ':$1').replace(/^\[([^\]]+)\]$/, ':$1');
    out.push(s);
  }
  return '/' + out.join('/');
}

const stripExt = (p) => p.replace(/\.[^./]+$/, '');

/** Routes from file conventions. Returns { routes, frameworks }. */
export function fileRoutes(X) {
  const { path, code, line, ctx } = X;
  const routes = [];
  const fws = [];
  let m;
  const add = (method, p, at, auth, framework, handler) => routes.push({ method, path: p, line: at == null ? 1 : line(at), handler, auth, framework });

  // Supabase Edge Functions
  if ((m = /(?:^|\/)supabase\/functions\/([^/_.][^/]*)\/index\.[mc]?[jt]sx?$/.exec(path))) {
    const name = m[1];
    const supaDir = path.slice(0, path.indexOf('supabase/') + 'supabase'.length);
    const cfg = ctx.read(supaDir + '/config.toml') || '';
    const sect = new RegExp(`\\[functions\\.${name.replace(/[-.]/g, '\\$&')}\\]([^\\[]*)`).exec(cfg);
    const off = sect && /verify_jwt\s*=\s*false/.test(sect[1]);
    const auth = off ? bodyChecksAuth(code) : true;
    const at = /\b(?:Deno\.serve|serve)\s*\(/.exec(code);
    add('ANY', '/functions/v1/' + name, at ? at.index : null, auth, 'supabase');
    fws.push('supabase');
    return { routes, frameworks: fws };
  }

  // Next.js App Router route handlers
  if ((m = /(?:^|\/)app\/((?:[^/]+\/)*)route\.[mc]?[jt]sx?$/.exec(path)) && !X.deps.has('expo-router')) {
    const p = fsRoute(m[1].split('/'));
    for (const v of exportedVerbs(X)) add(v.name, p, v.at, verbAuth(v), 'nextjs', v.name);
    if (routes.length) fws.push('nextjs');
    return { routes, frameworks: fws };
  }

  // Next.js pages/api
  if ((m = /(?:^|\/)pages\/(api\/.+)\.[mc]?[jt]sx?$/.exec(path)) && X.isNext && !/\.(test|spec)\./.test(path)) {
    const p = fsRoute(m[1].split('/'));
    const methods = new Set();
    let neg = null;
    const cmp = /\b(?:req|request)\s*\.\s*method\s*(===?|!==?)\s*/g;
    let c;
    while ((c = cmp.exec(code))) {
      const s = X.lex.at.get(c.index + c[0].length);
      if (!s) continue;
      if (c[1].startsWith('!')) neg = s.value.toUpperCase(); else methods.add(s.value.toUpperCase());
    }
    const sw = /\bswitch\s*\(\s*(?:req|request)\s*\.\s*method\s*\)\s*\{/.exec(code);
    if (sw) {
      const o = sw.index + sw[0].length - 1;
      const e = matchBracket(code, o);
      const caseRe = /\bcase\s+/g;
      caseRe.lastIndex = o;
      while ((c = caseRe.exec(code)) && (e < 0 || c.index < e)) { const s = X.lex.at.get(c.index + c[0].length); if (s) methods.add(s.value.toUpperCase()); }
    }
    if (!methods.size && neg) methods.add(neg);
    const auth = bodyChecksAuth(code) || looksAuth((/export\s+default\s+([^\n]*)/.exec(code) || [])[1] || '');
    const at = /export\s+default\b/.exec(code);
    for (const meth of methods.size ? methods : ['ANY']) add(meth, p, at ? at.index : null, auth, 'nextjs');
    fws.push('nextjs');
    return { routes, frameworks: fws };
  }

  // SvelteKit +server.ts
  if ((m = /(?:^|\/)src\/routes\/((?:[^/]+\/)*)\+server\.[jt]s$/.exec(path))) {
    const p = fsRoute(m[1].split('/'));
    for (const v of exportedVerbs(X, [...HTTP_EXPORTS, 'fallback'])) add(v.name === 'fallback' ? 'ANY' : v.name, p, v.at, verbAuth(v), 'sveltekit', v.name);
    fws.push('sveltekit');
    return { routes, frameworks: fws };
  }

  // Astro endpoints
  if ((m = /(?:^|\/)src\/pages\/(.+)\.[mc]?[jt]s$/.exec(path)) && (X.deps.has('astro') || X.pkgs.has('astro'))) {
    const p = fsRoute(m[1].split('/'));
    for (const v of exportedVerbs(X, [...HTTP_EXPORTS, 'ALL', 'get', 'post', 'put', 'patch', 'del', 'all'])) {
      const meth = { ALL: 'ANY', all: 'ANY', del: 'DELETE' }[v.name] || v.name.toUpperCase();
      add(meth, p, v.at, verbAuth(v), 'astro', v.name);
    }
    if (routes.length) fws.push('astro');
    return { routes, frameworks: fws };
  }

  // Expo Router API routes: app/**/+api.ts or name+api.ts
  if ((m = /(?:^|\/)app\/(.*)\+api\.[jt]sx?$/.exec(path))) {
    const segs = m[1].split('/');
    if (segs[segs.length - 1] === '') segs.pop();
    const p = fsRoute(segs);
    for (const v of exportedVerbs(X)) add(v.name, p, v.at, verbAuth(v), 'expo', v.name);
    if (routes.length) fws.push('expo');
    return { routes, frameworks: fws };
  }

  // Remix resource routes (no default export): loader -> GET, action -> POST
  if ((m = /(?:^|\/)app\/routes\/(.+)\.[jt]sx?$/.exec(path)) && X.isRemix && !/\bexport\s+default\b/.test(code)) {
    const p = remixRoute(m[1]);
    for (const v of exportedVerbs(X, ['loader', 'action'])) add(v.name === 'loader' ? 'GET' : 'POST', p, v.at, verbAuth(v), 'remix', v.name);
    if (routes.length) fws.push('remix');
    return { routes, frameworks: fws };
  }
  return { routes, frameworks: fws };
}

/** Remix flat / folder route naming: api.users.$id -> /api/users/:id */
export function remixRoute(rel) {
  let p = rel;
  p = p.replace(/\/(route|index)$/, '').replace(/\/_index$/, '/_index');
  const segs = [];
  for (const part of p.split('/')) {
    for (let s of part.replace(/\[\.\]/g, '\u0000').split('.')) {
      s = s.replace(/\u0000/g, '.');
      if (!s || s === '_index' || s === 'index' || s === 'route') continue;
      if (s.startsWith('_') ) continue;                         // pathless layout
      s = s.replace(/_$/, '');
      if (s === '$') { segs.push('*'); continue; }
      if (s.startsWith('($') && s.endsWith(')')) { segs.push(':' + s.slice(2, -1)); continue; }
      if (s.startsWith('(') && s.endsWith(')')) { segs.push(s.slice(1, -1)); continue; }
      segs.push(s.startsWith('$') ? ':' + s.slice(1) : s);
    }
  }
  return '/' + segs.join('/');
}

/** Firebase Cloud Functions: export const x = onRequest(...) / exports.x = functions.https.onCall(...) */
export function firebaseRoutes(X) {
  const { code, line } = X;
  const routes = [];
  const re = /(?:\bexport\s+const\s+|\bexports\s*\.\s*)([A-Za-z_$][\w$]*)\s*=\s*/g;
  let m;
  while ((m = re.exec(code))) {
    const at = m.index + m[0].length;
    const seg = code.slice(at, at + 300);
    const stop = seg.search(/;|\n\s*\n/);
    const head = stop >= 0 ? seg.slice(0, stop) : seg;
    const c = /\bon(Request|Call)\s*\(/.exec(head);
    if (!c) continue;
    if (!/^[\w$.\s()'"`,{}:\-]*$/.test(head.slice(0, c.index))) continue;
    const open = at + c.index + c[0].length - 1;
    const close = matchBracket(code, open);
    let auth = null;
    if (close > 0) {
      const args = splitArgs(code, open, close);
      const h = args[args.length - 1];
      const body = h ? fnBodyAt(code, h.start, h.end) : null;
      if (body != null) auth = c[1] === 'Call' ? /\b(?:context|request|req)\s*\.\s*auth\b|\bauth\s*\?*\.\s*uid\b/.test(body) || bodyChecksAuth(body) : bodyChecksAuth(body);
    }
    routes.push({ method: c[1] === 'Call' ? 'CALL' : 'ANY', path: '/' + m[1], line: line(m.index), handler: m[1], auth, framework: 'firebase' });
  }
  return routes;
}

export { stripExt };
