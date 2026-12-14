// Python: imports, top-level functions and classes, Flask / FastAPI / Django / DRF / aiohttp / Starlette / Sanic
// routes, outgoing HTTP calls and server-rendered pages. Text only: comments and strings are blanked first.
import { lexPy, liner, skipWs, matchBracket, splitArgs, firstSentence } from './_py-lex.mjs';
import { resolvePy } from './_py-resolve.mjs';
import { findPyRequests } from './_py-client.mjs';
import { computePaths, childTarget } from './_py-link.mjs';

const FRAMEWORKS = {
  flask: 'flask', flask_sqlalchemy: 'sqlalchemy', flask_login: 'flask', flask_jwt_extended: 'flask', fastapi: 'fastapi', django: 'django',
  rest_framework: 'drf', ninja: 'django-ninja', sqlalchemy: 'sqlalchemy', sqlmodel: 'sqlmodel', celery: 'celery', streamlit: 'streamlit',
  pydantic: 'pydantic', aiohttp: 'aiohttp', starlette: 'starlette', sanic: 'sanic', quart: 'quart', tornado: 'tornado', bottle: 'bottle',
  falcon: 'falcon', litestar: 'litestar', gradio: 'gradio', dash: 'dash', pandas: 'pandas', numpy: 'numpy', torch: 'pytorch',
  tensorflow: 'tensorflow', langchain: 'langchain', openai: 'openai', anthropic: 'anthropic', scrapy: 'scrapy', pytest: 'pytest',
  alembic: 'alembic', supabase: 'supabase', firebase_admin: 'firebase', stripe: 'stripe', boto3: 'aws', redis: 'redis',
  pymongo: 'mongodb', motor: 'mongodb', mongoengine: 'mongodb', graphene: 'graphql', strawberry: 'graphql', peewee: 'peewee',
  tortoise: 'tortoise-orm', jinja2: 'jinja2', typer: 'typer', click: 'click', playwright: 'playwright', selenium: 'selenium',
};

const RECV_CTORS = {
  Flask: ['flask', 'override'], Quart: ['quart', 'override'], Blueprint: ['flask', 'override'], APIBlueprint: ['flask', 'override'],
  FastAPI: ['fastapi', 'concat'], APIRouter: ['fastapi', 'concat'], Sanic: ['sanic', 'override'], RouteTableDef: ['aiohttp', 'concat'],
  NinjaAPI: ['django-ninja', 'concat'], Router: ['django-ninja', 'concat'], Starlette: ['starlette', 'concat'], Litestar: ['litestar', 'concat'],
};
const ROUTE_ATTR = { route: null, get: 'GET', post: 'POST', put: 'PUT', patch: 'PATCH', delete: 'DELETE', head: 'HEAD', options: 'OPTIONS', api_route: null, websocket: 'WS', ws: 'WS', websocket_route: 'WS' };
const AUTH_DECOR = /login_required|jwt_required|auth_required|permission_required|requires_auth|token_required|admin_required|roles_required|roles_accepted|requires_login|authenticated|staff_member_required|user_passes_test|superuser_required|verify_jwt|requires_scope|auth\.login_required|protected|requires_roles|is_authenticated/i;
const AUTH_DEP = /current_user|get_user|auth|token|verify|require|api_key/i;
const BODY_AUTH = /\bcurrent_user\b|verify_jwt_in_request\s*\(|get_jwt_identity\s*\(|request\.user\.is_authenticated|\bis_authenticated\b|\bcheck_auth\s*\(|\brequire_auth\s*\(|\bverify_token\s*\(|\bauthenticate\s*\(|\bget_current_user\s*\(/;
const AUTH_MIXIN = /LoginRequiredMixin|PermissionRequiredMixin|UserPassesTestMixin|StaffRequiredMixin|SuperuserRequiredMixin|AccessMixin/;
const DRF_BASE = /APIView|ViewSet|GenericAPIView|ListAPIView|RetrieveAPIView|CreateAPIView|UpdateAPIView|DestroyAPIView|ListCreateAPIView|RetrieveUpdateDestroyAPIView|RetrieveUpdateAPIView|RetrieveDestroyAPIView/;

/** The indented block after the colon at `colon`: [start, end). */
function blockAfter(code, colon, indent) {
  const eol = code.indexOf('\n', colon);
  if (eol < 0) return [colon + 1, code.length];
  if (code.slice(colon + 1, eol).trim()) return [colon + 1, eol];
  let p = eol + 1;
  let end = code.length;
  while (p < code.length) {
    let e = code.indexOf('\n', p);
    if (e < 0) e = code.length;
    const ln = code.slice(p, e);
    if (ln.trim()) {
      const ind = /^[ \t]*/.exec(ln)[0].replace(/\t/g, '    ').length;
      if (ind <= indent) { end = p; break; }
    }
    p = e + 1;
  }
  return [eol + 1, Math.min(end, code.length)];
}

/** Every def and class, with the decorators right above it. */
function parseDefs(X) {
  const { code, lex } = X;
  const defs = [];
  let pending = [];
  let pendingEnd = -1;
  const re = /^([ \t]*)(@|(?:async[ \t]+)?def[ \t]+([A-Za-z_]\w*)|class[ \t]+([A-Za-z_]\w*))/gm;
  let m;
  while ((m = re.exec(code))) {
    const indent = m[1].replace(/\t/g, '    ').length;
    const at = m.index + m[1].length;
    if (pending.length && code.slice(pendingEnd, m.index).trim()) pending = [];
    if (m[2] === '@') {
      const nm = /^@[ \t]*([A-Za-z_][\w.]*)/.exec(code.slice(at, at + 300));
      if (!nm) { pending = []; continue; }
      let end = at + nm[0].length;
      let open = -1, close = -1;
      if (code[end] === '(') {
        open = end; close = matchBracket(code, open);
        if (close < 0) { pending = []; continue; }
        end = close + 1;
      }
      pending.push({ name: nm[1], open, close, at, indent });
      pendingEnd = end;
      re.lastIndex = end;
      continue;
    }
    const isClass = !!m[4];
    const name = m[3] || m[4];
    const p = m.index + m[0].length;
    let po = -1, pc = -1;
    const q = skipWs(code, p);
    if (code[q] === '(') { po = q; pc = matchBracket(code, po); }
    const colon = code.indexOf(':', pc > 0 ? pc : p);
    if (colon < 0) { pending = []; continue; }
    const [bodyStart, bodyEnd] = blockAfter(code, colon, indent);
    const docAt = skipWs(code, colon + 1);
    const docStr = lex.at.get(docAt);
    defs.push({
      kind: isClass ? 'class' : 'def', name, at, indent,
      decorators: pending.filter((d) => d.indent === indent),
      params: po >= 0 && pc > 0 ? code.slice(po + 1, pc) : '',
      body: code.slice(bodyStart, bodyEnd), bodyStart, bodyEnd,
      doc: docStr && docAt < bodyEnd ? firstSentence(docStr.value) : undefined,
    });
    pending = [];
  }
  return defs;
}

function findImports(X, ctx) {
  const { code, line, path } = X;
  const imports = [];
  const bindings = {};
  const re = /^[ \t]*(?:from[ \t]+(\.*[\w.]*)[ \t]+import[ \t]+(\([^)]*\)|[^\n]*(?:\\\n[^\n]*)*)|import[ \t]+([^\n]*(?:\\\n[^\n]*)*))/gm;
  let m;
  while ((m = re.exec(code))) {
    const at = m.index + m[0].length - m[0].trimStart().length;
    const ln = line(at);
    if (m[3] != null) {
      for (const part of m[3].replace(/\\\n/g, ' ').split(';')[0].split(',')) {
        const pm = /^\s*([\w.]+)(?:\s+as\s+(\w+))?\s*$/.exec(part);
        if (!pm) continue;
        imports.push({ spec: pm[1], line: ln });
        bindings[pm[2] || pm[1].split('.')[0]] = { spec: pm[2] ? pm[1] : pm[1].split('.')[0], name: null };
      }
      continue;
    }
    const base = m[1];
    const names = m[2].replace(/\\\n/g, ' ').replace(/[()]/g, ' ').split(';')[0].split(',');
    const emitted = new Set();
    const emit = (spec) => { if (!emitted.has(spec)) { emitted.add(spec); imports.push({ spec, line: ln }); } };
    let baseUsed = false;
    for (const part of names) {
      const pm = /^\s*(\*|\w+)(?:\s+as\s+(\w+))?\s*$/.exec(part);
      if (!pm) continue;
      if (pm[1] === '*') { emit(base); baseUsed = true; continue; }
      const sub = /^\.+$/.test(base) ? base + pm[1] : base + '.' + pm[1];
      const r = ctx ? resolvePy(sub, path, ctx) : null;
      if (r?.file) { emit(sub); bindings[pm[2] || pm[1]] = { spec: sub, name: null }; }
      else { if (!baseUsed) { emit(base); baseUsed = true; } bindings[pm[2] || pm[1]] = { spec: base, name: pm[1] }; }
    }
  }
  return { imports, bindings };
}

function strArg(X, a) { return a ? X.lex.at.get(skipWs(X.code, a.start)) || null : null; }
function strList(X, a) {
  if (!a) return [];
  const k = skipWs(X.code, a.start);
  if (X.code[k] === '[' || X.code[k] === '(' || X.code[k] === '{') {
    const e = matchBracket(X.code, k);
    return X.lex.strings.filter((s) => s.start > k && s.end <= e).map((s) => s.value);
  }
  const s = X.lex.at.get(k);
  return s ? [s.value] : [];
}

const depsAuth = (text) => {
  if (!text) return false;
  const re = /\b(?:Depends|Security)\s*\(\s*(?:dependency\s*=\s*)?([\w.]+)/g;
  let m;
  while ((m = re.exec(text))) if (AUTH_DEP.test(m[1])) return true;
  return false;
};

function reToPath(r) {
  let p = r.replace(/^\^/, '').replace(/\$$/, '');
  let out = '';
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === '\\') { out += p[i + 1] === 'd' || p[i + 1] === 'w' ? '' : (p[i + 1] ?? ''); i++; continue; }
    if (c === '(') {
      let d = 1, j = i + 1;
      while (j < p.length && d > 0) { if (p[j] === '\\') j++; else if (p[j] === '(') d++; else if (p[j] === ')') d--; j++; }
      const g = p.slice(i, j);
      const named = /^\(\?P<(\w+)>/.exec(g);
      if (/^\(\?:/.test(g) && !/[[\]+*]/.test(g.slice(3, -1))) out += g.slice(3, -1);
      else out += named ? ':' + named[1] : ':param';
      i = j - 1;
      if (/[?*+]/.test(p[i + 1] || '')) i++;
      continue;
    }
    if ('?*+^$'.includes(c)) continue;
    if (c === '[') { const e = p.indexOf(']', i); out += ':param'; i = e < 0 ? p.length : e; if (/[?*+]/.test(p[i + 1] || '')) i++; continue; }
    out += c;
  }
  return out;
}

function hidden(obj, key, value) { Object.defineProperty(obj, key, { value, enumerable: false, writable: true }); return obj; }

export default {
  id: 'python',
  exts: ['.py'],

  extract(file, ctx) {
    const src = file.text || '';
    const lex = lexPy(src);
    const X = { path: file.path, src, lex, code: lex.code, line: liner(src) };
    const { code, line } = X;
    const { imports, bindings } = findImports(X, ctx);
    const tops = new Set(imports.filter((i) => !i.spec.startsWith('.')).map((i) => i.spec.split('.')[0]));
    const fws = new Set();
    for (const t of tops) if (FRAMEWORKS[t]) fws.add(FRAMEWORKS[t]);
    const fileFw = fws.has('fastapi') ? 'fastapi' : fws.has('flask') ? 'flask' : fws.has('sanic') ? 'sanic' : fws.has('quart') ? 'quart'
      : fws.has('django-ninja') ? 'django-ninja' : fws.has('aiohttp') ? 'aiohttp' : fws.has('starlette') ? 'starlette' : fws.has('litestar') ? 'litestar' : null;

    const defs = parseDefs(X);
    const exports = [];
    for (const d of defs) {
      if (d.indent !== 0 || d.name.startsWith('_')) continue;
      const e = { name: d.name, kind: d.kind === 'class' ? 'class' : 'function', line: line(d.at) };
      if (d.doc) e.doc = d.doc;
      exports.push(e);
    }

    // receivers: app = Flask(__name__), bp = Blueprint(..., url_prefix='/x'), router = APIRouter(prefix=..., dependencies=[...])
    const recv = { '': { prefix: '', auth: false } };
    const recvFw = {};
    let m;
    const recvRe = /^[ \t]*([A-Za-z_]\w*)[ \t]*(?::[^=\n]{1,80})?=[ \t]*([A-Za-z_][\w.]*)[ \t]*\(/gm;
    const drfRouters = new Set();
    while ((m = recvRe.exec(code))) {
      const ctor = m[2].split('.').pop();
      if (/^(?:DefaultRouter|SimpleRouter|ExtendedSimpleRouter|NestedSimpleRouter|ExtendedDefaultRouter)$/.test(ctor)) { drfRouters.add(m[1]); continue; }
      const kind = RECV_CTORS[ctor] && [...RECV_CTORS[ctor]];
      if (!kind) continue;
      if (ctor === 'Router' && !fws.has('django-ninja')) continue;
      if (ctor === 'Blueprint' && fws.has('sanic')) kind[0] = 'sanic';
      const open = m.index + m[0].length - 1;
      const close = matchBracket(code, open);
      const args = close > 0 ? splitArgs(code, open, close) : [];
      const pre = args.find((a) => a.key === 'url_prefix' || a.key === 'prefix');
      const ps = pre ? strArg(X, pre) : null;
      recv[m[1]] = { prefix: ps ? ps.value : '', auth: depsAuth(args.find((a) => a.key === 'dependencies')?.text), mode: kind[1] };
      recvFw[m[1]] = kind[0];
    }

    // mounts: register_blueprint / include_router / mount / sanic blueprint
    const mounts = [];
    const mountRe = /(?<![\w.])([A-Za-z_][\w.]*)\s*\.\s*(register_blueprint|include_router|mount|blueprint)\s*\(/g;
    while ((m = mountRe.exec(code))) {
      const open = m.index + m[0].length - 1;
      const close = matchBracket(code, open);
      if (close < 0) continue;
      const args = splitArgs(code, open, close);
      const pos = args.filter((a) => !a.key);
      let child = pos[0], prefixArg = args.find((a) => a.key === 'url_prefix' || a.key === 'prefix');
      let prefix = prefixArg ? strArg(X, prefixArg)?.value ?? null : null;
      if (m[2] === 'mount') { const s = strArg(X, pos[0]); if (!s) continue; prefix = s.value; child = pos[1] || args.find((a) => a.key === 'app'); }
      if (!child || !/^[A-Za-z_][\w.]*$/.test(child.text)) continue;
      mounts.push({ parentRecv: m[1], child: child.text, prefix, auth: depsAuth(args.find((a) => a.key === 'dependencies')?.text), mode: m[2] === 'register_blueprint' || m[2] === 'blueprint' ? 'override' : 'concat', line: line(m.index) });
    }

    // before_request hooks that check sign-in protect the whole app/blueprint
    for (const d of defs) for (const dec of d.decorators) {
      const pm = /^(.+)\.(before_request|before_app_request)$/.exec(dec.name);
      if (pm && (BODY_AUTH.test(d.body) || /\blogin\b|\bauth|token|jwt/i.test(d.body))) { if (!recv[pm[1]]) recv[pm[1]] = { prefix: '', auth: false }; recv[pm[1]].auth = true; }
    }

    const routes = [];
    const screens = [];
    const symbols = {};
    const funcAuth = (d) => d.decorators.some((x) => AUTH_DECOR.test(x.name) || (x.name === 'method_decorator' && x.open > 0 && AUTH_DECOR.test(code.slice(x.open, x.close))));
    for (const d of defs) {
      // symbol info for Django views (filled into urls files by link)
      if (d.indent === 0) {
        let auth, tpl = null;
        if (d.kind === 'def') {
          auth = funcAuth(d) || BODY_AUTH.test(d.body);
          const tm = /\b(?:render|render_to_response|TemplateResponse|render_template)\s*\(/.exec(d.body);
          if (tm) tpl = firstTemplate(X, d.bodyStart + tm.index);
        } else {
          const pm = /permission_classes\s*=\s*[[(]([^\])]*)/.exec(d.body);
          if (AUTH_MIXIN.test(d.params) || funcAuth(d) || /@method_decorator\s*\(\s*[\w.]*(?:login_required|permission_required|staff_member_required)/.test(code.slice(d.bodyStart, d.bodyEnd))) auth = true;
          else if (pm) auth = /IsAuthenticated|IsAdminUser|DjangoModelPermissions\b|IsOwner|HasAPIKey/.test(pm[1]);
          else auth = DRF_BASE.test(d.params) ? 'drf-default' : false;
          const tn = /\btemplate_name\s*=\s*/.exec(d.body);
          if (tn) tpl = X.lex.at.get(skipWs(code, d.bodyStart + tn.index + tn[0].length))?.value || null;
        }
        symbols[d.name] = { auth, template: tpl };
      }
      for (const dec of d.decorators) {
        if (dec.open < 0) continue;
        const parts = dec.name.split('.');
        const attr = parts.pop();
        const rname = parts.join('.');
        if (!rname || !(attr in ROUTE_ATTR)) continue;
        const args = splitArgs(code, dec.open, dec.close);
        const pos = args.filter((a) => !a.key);
        let pathArg = pos[0] || args.find((a) => a.key === 'path' || a.key === 'rule' || a.key === 'uri');
        let methods = null;
        const first = strArg(X, pathArg);
        if (attr === 'route' && first && /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|\*)$/.test(first.value) && pos[1]) { methods = [first.value === '*' ? 'ANY' : first.value]; pathArg = pos[1]; }
        const s = strArg(X, pathArg);
        if (!s || s.parts.some((p) => p === null) || !(s.value === '' || s.value.startsWith('/'))) continue;
        if (!methods) {
          if (ROUTE_ATTR[attr]) methods = [ROUTE_ATTR[attr]];
          else {
            const ml = strList(X, args.find((a) => a.key === 'methods'));
            methods = ml.length ? ml.map((x) => x.toUpperCase()) : ['GET'];
          }
        }
        let auth = d.decorators.some((x) => x !== dec && AUTH_DECOR.test(x.name)) || depsAuth(args.find((a) => a.key === 'dependencies')?.text) ||
          depsAuth(d.params) || /\bcurrent_user\b|CurrentUser\b/.test(d.params) || BODY_AUTH.test(d.body);
        const fw = recvFw[rname] || fileFw || 'flask';
        for (const meth of methods) {
          const r = { method: meth === '*' ? 'ANY' : meth, path: s.value, line: line(dec.at), handler: d.name, auth, framework: fw };
          hidden(r, '_recv', rname); hidden(r, '_sub', s.value);
          routes.push(r);
        }
        if (methods.some((x) => x === 'GET' || x === 'ANY')) {
          const tm = /\b(?:render_template|TemplateResponse)\s*\(/.exec(d.body);
          const tpl = tm ? firstTemplate(X, d.bodyStart + tm.index) : null;
          if (tpl) {
            const sc = { route: s.value, name: tpl, line: line(d.at), framework: fw };
            hidden(sc, '_recv', rname); hidden(sc, '_sub', s.value);
            screens.push(sc);
          }
        }
      }
    }

    // Flask add_url_rule, aiohttp router.add_get, Starlette Route()
    const aur = /(?<![\w.])([A-Za-z_][\w.]*)\s*\.\s*(add_url_rule|add_get|add_post|add_put|add_patch|add_delete|add_route)\s*\(/g;
    while ((m = aur.exec(code))) {
      const open = m.index + m[0].length - 1;
      const close = matchBracket(code, open);
      if (close < 0) continue;
      const args = splitArgs(code, open, close);
      const pos = args.filter((a) => !a.key);
      let methods, pathArg, view;
      if (m[2] === 'add_url_rule') {
        pathArg = pos[0];
        view = args.find((a) => a.key === 'view_func') || pos[2];
        const ml = strList(X, args.find((a) => a.key === 'methods'));
        methods = ml.length ? ml.map((x) => x.toUpperCase()) : ['GET'];
      } else if (m[2] === 'add_route') {
        const v = strArg(X, pos[0]);
        methods = [v ? (v.value === '*' ? 'ANY' : v.value.toUpperCase()) : 'ANY'];
        pathArg = pos[1]; view = pos[2];
      } else { methods = [m[2].slice(4).toUpperCase()]; pathArg = pos[0]; view = pos[1]; }
      const s = strArg(X, pathArg);
      if (!s || !s.value.startsWith('/')) continue;
      const vname = view && /^[\w.]+/.exec(view.text)?.[0];
      const vd = vname && defs.find((d) => d.name === vname.split('.').pop() && d.kind === 'def');
      const auth = vd ? funcAuth(vd) || BODY_AUTH.test(vd.body) : null;
      const rname = m[1].replace(/\.router$/, '');
      for (const meth of methods) {
        const r = { method: meth, path: s.value, line: line(m.index), handler: vname || undefined, auth, framework: recvFw[rname] || (m[2] === 'add_url_rule' ? 'flask' : 'aiohttp') };
        hidden(r, '_recv', rname); hidden(r, '_sub', s.value);
        routes.push(r);
      }
    }
    const starRe = /(?<![\w.])(Route|WebSocketRoute)\s*\(/g;
    if (fws.has('starlette') || fws.has('fastapi')) while ((m = starRe.exec(code))) {
      const open = m.index + m[0].length - 1;
      const close = matchBracket(code, open);
      if (close < 0) continue;
      const args = splitArgs(code, open, close);
      const s = strArg(X, args[0]);
      if (!s || !s.value.startsWith('/')) continue;
      const ml = strList(X, args.find((a) => a.key === 'methods'));
      const methods = m[1] === 'WebSocketRoute' ? ['WS'] : ml.length ? ml.map((x) => x.toUpperCase()) : ['GET'];
      const view = args.find((a) => a.key === 'endpoint') || args[1];
      const vd = view && defs.find((d) => d.name === view.text.trim());
      for (const meth of methods) {
        const r = { method: meth, path: s.value, line: line(m.index), handler: view?.text.trim(), auth: vd ? funcAuth(vd) || BODY_AUTH.test(vd.body) : null, framework: 'starlette' };
        hidden(r, '_recv', ''); hidden(r, '_sub', s.value);
        routes.push(r);
      }
    }

    // Django urlpatterns and DRF routers
    const isUrls = /(?:^|\/)urls\.py$/.test(file.path) || /\burlpatterns\s*[+]?=/.test(code);
    if (isUrls) {
      const pre = /(?<![\w.])(path|re_path|url)\s*\(/g;
      while ((m = pre.exec(code))) {
        const open = m.index + m[0].length - 1;
        const close = matchBracket(code, open);
        if (close < 0) continue;
        const args = splitArgs(code, open, close);
        const pos = args.filter((a) => !a.key);
        const s = strArg(X, pos[0]);
        if (!s || !pos[1]) continue;
        const sub = m[1] === 'path' ? s.value : reToPath(s.value);
        const view = pos[1].text.trim();
        const inc = /^include\s*\(/.exec(view);
        if (inc) {
          const io = skipWs(code, pos[1].start + inc[0].length - 1);
          const ic = matchBracket(code, io);
          const iargs = ic > 0 ? splitArgs(code, io, ic) : [];
          let target = iargs[0];
          if (target && code[target.start] === '(') { const tc = matchBracket(code, target.start); const t2 = tc > 0 ? splitArgs(code, target.start, tc) : []; target = t2[0]; }
          if (!target) continue;
          const ts = strArg(X, target);
          if (ts) mounts.push({ parentRecv: '', child: null, childSpec: ts.value, prefix: sub, auth: false, mode: 'concat', line: line(m.index) });
          else {
            const tt = target.text.trim();
            const tm = /^([A-Za-z_]\w*)\.urls$/.exec(tt);
            if (tm && drfRouters.has(tm[1])) mounts.push({ parentRecv: '', child: tm[1], prefix: sub, auth: false, mode: 'concat', line: line(m.index) });
            else if (/^[A-Za-z_][\w.]*$/.test(tt)) mounts.push({ parentRecv: '', child: tt, prefix: sub, auth: false, mode: 'concat', line: line(m.index) });
          }
          continue;
        }
        const wrapped = /^(\w+)\s*\(/.exec(view);
        const auth = wrapped && AUTH_DECOR.test(wrapped[1]) ? true : null;
        const tv = /TemplateView\s*\.\s*as_view\s*\(/.exec(view);
        const r = { method: 'ANY', path: sub, line: line(m.index), handler: view.replace(/\s*\.as_view\s*\([\s\S]*$/, '').replace(/^\w+\s*\(\s*([\w.]+)[\s\S]*$/, (x, y) => (AUTH_DECOR.test(x) ? y : x)), auth, framework: 'django' };
        hidden(r, '_recv', ''); hidden(r, '_sub', sub); hidden(r, '_view', view);
        if (tv) { const t = X.lex.strings.find((q) => q.start > pos[1].start && q.start < pos[1].end); if (t) hidden(r, '_template', t.value); }
        routes.push(r);
        fws.add('django');
      }
      for (const rn of drfRouters) {
        const rr = new RegExp(`(?<![\\w.])${rn}\\s*\\.\\s*register\\s*\\(`, 'g');
        while ((m = rr.exec(code))) {
          const open = m.index + m[0].length - 1;
          const close = matchBracket(code, open);
          if (close < 0) continue;
          const args = splitArgs(code, open, close);
          const pos = args.filter((a) => !a.key);
          const s = strArg(X, pos[0]);
          if (!s) continue;
          const base = reToPath(s.value);
          const vs = pos[1] ? pos[1].text.trim() : undefined;
          for (const sub of [base, base.replace(/\/$/, '') + '/<pk>']) {
            const r = { method: 'ANY', path: sub, line: line(m.index), handler: vs, auth: null, framework: 'drf' };
            hidden(r, '_recv', rn); hidden(r, '_sub', sub); hidden(r, '_view', vs);
            routes.push(r);
          }
        }
        if (!mounts.some((x) => x.child === rn)) mounts.push({ parentRecv: '', child: rn, prefix: '', auth: false, mode: 'concat', local: true, line: 1 });
        recv[rn] = { prefix: '', auth: false };
        fws.add('drf');
      }
    }

    // same-file view symbols resolve now; the rest wait for link()
    for (const r of routes) {
      if (r._view === undefined || r.auth === true) continue;
      const sym = symbols[viewSymbol(r._view)];
      if (sym) r.auth = sym.auth === 'drf-default' ? false : sym.auth;
    }

    const requests = findPyRequests(X, tops);
    const drfDefaultAuth = /DEFAULT_PERMISSION_CLASSES[\s\S]{0,300}?IsAuthenticated/.test(src);

    const facts = { frameworks: [...fws] };
    hidden(facts, '_py', { recv, mounts, bindings, symbols, drfDefaultAuth });
    const out = { imports, exports, routes, requests, screens, facts };
    computePaths([{ path: file.path, ...out }], null, null, true);
    return out;
  },

  resolve(spec, fromPath, ctx) {
    return resolvePy(spec, fromPath, ctx);
  },

  link(files, ctx) {
    computePaths(files, ctx, resolvePy, false);
    const byPath = new Map(files.map((f) => [f.path, f]));
    const drfDefault = files.some((f) => f.facts?._py?.drfDefaultAuth);
    for (const f of files) {
      const h = f.facts?._py;
      if (!h) continue;
      for (const r of f.routes) {
        if (r._view === undefined) continue;
        const name = viewSymbol(r._view);
        const head = name.split('.')[0];
        let sym = null;
        const b = h.bindings[head];
        if (!name.includes('.') && h.symbols[name]) sym = h.symbols[name];
        else if (b) {
          const t = childTarget(f, h, name, ctx, resolvePy);
          const tf = t && byPath.get(t.file);
          const symName = t?.recv || (b.name ?? name.split('.').pop());
          sym = tf?.facts?._py?.symbols?.[symName] || null;
        }
        if (sym && r.auth !== true) r.auth = sym.auth === 'drf-default' ? drfDefault : sym.auth;
        const tpl = r._template || sym?.template;
        if (tpl && r.method === 'ANY' && !f.screens.some((s) => s.route === r.path && s.line === r.line)) f.screens.push({ route: r.path, name: tpl, line: r.line, framework: 'django' });
      }
    }
  },
};

/** 'views.detail' from 'login_required(views.detail)' or 'OrderView.as_view()' -> 'OrderView'. */
function viewSymbol(view) {
  let v = String(view || '').trim();
  const w = /^(\w+)\s*\(\s*([\w.]+)/.exec(v);
  if (w && !/^include$/.test(w[1]) && AUTH_DECOR.test(w[1])) v = w[2];
  return v.replace(/\s*\.as_view\s*\([\s\S]*$/, '').replace(/\s*\([\s\S]*$/, '');
}

function firstTemplate(X, from) {
  for (const t of X.lex.strings) {
    if (t.start < from) continue;
    if (t.start > from + 400) break;
    if (/\.[a-z0-9]+$/i.test(t.value) && !/\s/.test(t.value)) return t.value;
  }
  return null;
}
