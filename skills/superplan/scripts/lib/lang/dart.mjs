// Dart / Flutter: package: and relative imports through pubspec.yaml, public declarations and widgets, Flutter
// navigation screens (routes map, go_router, auto_route, GetX, MaterialPageRoute), http / Dio / Supabase / Firebase
// requests, shelf_router and dart_frog server routes.
import { joinRoute, normRoute } from '../util.mjs';
import { lex, closeOf, argsOf, namedArg, exprValue, cleanUrl, docAbove, depthTracker, AUTH_RE, hide, cached } from './_shared-text.mjs';

const LEX = { sq: 'string', interp: 'dollar', interpSq: true, triple: ['"""', "'''"], dartRaw: true, nested: true };
const WIDGET_BASE = /^(StatelessWidget|StatefulWidget|ConsumerWidget|ConsumerStatefulWidget|HookWidget|HookConsumerWidget|StatelessHookWidget|StatefulHookWidget|GetView|GetWidget|StatelessObserverWidget)$/;
const WRAPPERS = new Set(['MaterialPage', 'CupertinoPage', 'NoTransitionPage', 'CustomTransitionPage', 'Page', 'BlocProvider', 'MultiBlocProvider', 'ProviderScope', 'ChangeNotifierProvider', 'MultiProvider', 'Provider', 'Builder', 'Consumer', 'ValueKey', 'Key', 'ObjectKey', 'UniqueKey', 'FadeTransition', 'SlideTransition', 'Directionality', 'Material', 'Theme', 'Uri', 'Duration', 'Offset', 'Tween', 'CurvedAnimation', 'RepositoryProvider', 'BlocListener', 'BlocBuilder']);
const KEYWORDS = /^(if|for|while|switch|return|catch|class|import|export|part|library|assert|super|this|new|await|throw|on|try|else|do|get|set|operator|factory|external)$/;

function pubspec(ctx, p) {
  return cached(ctx, 'pubspec:' + p, () => ({ name: /^name:\s*['"]?([\w-]+)/m.exec(ctx.read(p) || '')?.[1] || null, dir: ctx.dirname(p) }));
}
function allPubspecs(ctx) {
  return cached(ctx, 'dart:pubspecs', () => ctx.paths.filter((p) => p === 'pubspec.yaml' || p.endsWith('/pubspec.yaml')).map((p) => pubspec(ctx, p)));
}

/** First widget-like constructor call in [s, e), skipping wrappers like MaterialPage / BlocProvider. */
function widgetIn(code, s, e) {
  for (const m of code.slice(s, e).matchAll(/(?<![\w.])([A-Z]\w*)\s*(?:<[^<>()]*>)?\s*(?:\.\w+\s*)?\(/g)) {
    if (!WRAPPERS.has(m[1])) return m[1];
  }
  return null;
}

export default {
  id: 'dart',
  exts: ['.dart'],

  extract(file, ctx) {
    const src = lex(file.text, LEX);
    const { code, text, lineOf } = src;
    const imports = [], exports = [], routes = [], requests = [], screens = [];
    const frameworks = new Set();
    const depth = depthTracker(code);

    // ---- imports / exports / parts
    for (const m of code.matchAll(/(^|\n)[ \t]*(import|export|part)\s+(?!of\b)/g)) {
      const l = src.litAt(m.index + m[0].length);
      if (l) imports.push({ spec: l.v, line: lineOf(l.s) });
    }
    const specs = imports.map((i) => i.spec).join('\n');
    if (/^package:flutter\//m.test(specs)) frameworks.add('flutter');
    if (/^package:(flutter_riverpod|riverpod|hooks_riverpod|riverpod_annotation)\//m.test(specs)) frameworks.add('riverpod');
    if (/^package:(flutter_bloc|bloc)\//m.test(specs)) frameworks.add('bloc');
    if (/^package:get\//m.test(specs)) frameworks.add('getx');
    if (/^package:(firebase_\w+|cloud_firestore|cloud_functions)\//m.test(specs)) frameworks.add('firebase');
    if (/^package:(supabase_flutter|supabase)\//m.test(specs)) frameworks.add('supabase');
    if (/^package:shelf(_router)?\//m.test(specs)) frameworks.add('shelf');
    if (/^package:dart_frog\//m.test(specs)) frameworks.add('dart_frog');

    // ---- exports
    for (const m of code.matchAll(/(^|\n)[ \t]*((?:(?:abstract|sealed|base|final|interface|mixin)\s+)*)(class|mixin|enum|extension|typedef)\s+([A-Za-z]\w*)([^{;=]*)/g)) {
      const at = m.index + m[1].length;
      if (depth(at) !== 0) continue;
      if (m[3] === 'extension' && /^on\b/.test(m[4])) continue;
      const sup = /\bextends\s+([\w.]+)/.exec(m[5] || '')?.[1]?.split('.').pop();
      const kind = sup && WIDGET_BASE.test(sup) ? 'component' : m[3] === 'class' ? 'class' : m[3] === 'mixin' && /\bclass\b/.test(m[5]) ? 'class' : 'type';
      exports.push({ name: m[4], kind, line: lineOf(at), doc: docAbove(text, at) });
    }
    for (const m of code.matchAll(/(^|\n)([A-Za-z_][\w<>?,[\] ]{0,80}?\s)?([a-zA-Z]\w*)\s*(?:<[^<>()]*>)?\s*\(/g)) {
      const at = m.index + m[1].length;
      if (depth(at) !== 0 || KEYWORDS.test(m[3]) || /\b(class|import|export|part|return|=|new|const|final|var)\b/.test(m[2] || '')) continue;
      const pc = closeOf(code, m.index + m[0].length - 1);
      if (pc < 0) continue;
      if (!/^\s*(async\*?|sync\*)?\s*(\{|=>)/.test(code.slice(pc + 1, pc + 20))) continue;
      exports.push({ name: m[3], kind: 'function', line: lineOf(at), doc: docAbove(text, at) });
    }
    for (const m of code.matchAll(/(^|\n)(?:const|final)\s+(?:[\w<>?,]+\s+)?([a-zA-Z]\w*)\s*=/g)) {
      const at = m.index + m[1].length;
      if (depth(at) !== 0) continue;
      exports.push({ name: m[2], kind: 'const', line: lineOf(at), doc: docAbove(text, at) });
    }
    exports.sort((a, b) => a.line - b.line);

    // ---- screens: MaterialApp routes map
    const screenNames = new Set();
    const addScreen = (route, name, at, fw) => {
      if (!route || !name) return;
      screens.push({ route, name, line: lineOf(at), framework: fw });
      screenNames.add(name);
    };
    for (const m of code.matchAll(/\broutes\s*:\s*(?:<[^{};()]{0,200}?>\s*)?\{/g)) {
      const open = m.index + m[0].length - 1;
      for (const a of argsOf(code, open)) {
        const l = src.litAt(a.s);
        if (!l || l.s !== a.s || !/^\s*:/.test(code.slice(l.e, l.e + 5))) continue;
        addScreen(normRoute(l.v), widgetIn(code, l.e, a.e), a.s, 'flutter');
      }
    }
    // go_router
    const goRoutes = [];
    for (const m of code.matchAll(/(?<![\w.])(GoRoute|ShellRoute|StatefulShellRoute(?:\.indexedStack)?|StatefulShellBranch)\s*\(/g)) {
      const open = m.index + m[0].length - 1;
      const args = argsOf(code, open);
      const pa = namedArg(src, args, 'path', ':');
      const path = pa ? src.litAt(pa.s)?.v ?? null : null;
      const ba = namedArg(src, args, 'builder', ':') || namedArg(src, args, 'pageBuilder', ':');
      const ra = namedArg(src, args, 'routes', ':') || namedArg(src, args, 'branches', ':');
      goRoutes.push({ kind: m[1], at: m.index, path, name: ba ? widgetIn(code, ba.s, ba.e) : null, kids: ra });
    }
    for (const r of goRoutes) {
      if (r.kind !== 'GoRoute' || r.path == null) continue;
      const parts = [];
      for (const p of goRoutes) if (p !== r && p.kids && p.kids.s <= r.at && r.at < p.kids.e && p.path != null) parts.push([p.at, p.path]);
      parts.sort((a, b) => a[0] - b[0]);
      const full = r.path.startsWith('/') && !parts.length ? r.path : joinRoute(...parts.map((x) => x[1]), r.path);
      addScreen(normRoute(full), r.name || r.path, r.at, 'flutter');
    }
    // GetX
    for (const m of code.matchAll(/(?<![\w.])GetPage\s*\(/g)) {
      const args = argsOf(code, m.index + m[0].length - 1);
      const na = namedArg(src, args, 'name', ':');
      const pa = namedArg(src, args, 'page', ':');
      const l = na && src.litAt(na.s);
      if (l) addScreen(normRoute(l.v), pa ? widgetIn(code, pa.s, pa.e) : l.v, m.index, 'getx');
      frameworks.add('getx');
    }
    // auto_route: @RoutePage() classes and AutoRoute(page: XRoute.page, path: '/x') config
    const autoRoutes = [];
    const autoList = [];
    for (const m of code.matchAll(/(?<![\w.])(AutoRoute|CustomRoute|AdaptiveRoute|MaterialRoute|CupertinoRoute|RedirectRoute)\s*\(/g)) {
      const args = argsOf(code, m.index + m[0].length - 1);
      const pg = namedArg(src, args, 'page', ':');
      const pa = namedArg(src, args, 'path', ':');
      const ch = namedArg(src, args, 'children', ':');
      autoList.push({ at: m.index, page: pg ? /(\w+)\s*\.\s*page/.exec(code.slice(pg.s, pg.e))?.[1] : null, path: pa ? src.litAt(pa.s)?.v ?? null : null, kids: ch });
    }
    for (const r of autoList) {
      if (!r.page || r.path == null) continue;
      const parts = autoList.filter((p) => p !== r && p.kids && p.kids.s <= r.at && r.at < p.kids.e && p.path != null).sort((a, b) => a.at - b.at).map((p) => p.path);
      autoRoutes.push({ route: r.page, path: normRoute(joinRoute(...parts, r.path)) });
    }
    for (const m of code.matchAll(/@RoutePage\s*(?:<[^{};()]{0,200}?>)?\s*\([^)]*\)\s*(?:@\w+(?:\([^)]*\))?\s*)*class\s+(\w+)/g)) {
      const s = { route: m[1], name: m[1], line: lineOf(m.index + m[0].lastIndexOf('class')), framework: 'flutter' };
      hide(s, '_auto', m[1].replace(/(Page|Screen)$/, '') + 'Route');
      screens.push(s);
      screenNames.add(m[1]);
    }
    // Navigator pushes: MaterialPageRoute(builder: (_) => OrderPage())
    for (const m of code.matchAll(/(?<![\w.])(MaterialPageRoute|CupertinoPageRoute|PageRouteBuilder)\s*(?:<[^{};()]{0,200}?>)?\s*\(/g)) {
      const args = argsOf(code, m.index + m[0].length - 1);
      const ba = namedArg(src, args, 'builder', ':') || namedArg(src, args, 'pageBuilder', ':');
      const name = ba && widgetIn(code, ba.s, ba.e);
      if (name && !screenNames.has(name)) addScreen(name, name, m.index, 'flutter');
    }

    // ---- requests
    let dioBase = '';
    const bm = /\bBaseOptions\s*\(/.exec(code);
    if (bm) { const a = namedArg(src, argsOf(code, bm.index + bm[0].length - 1), 'baseUrl', ':'); if (a) dioBase = exprValue(src, a.s, a.e) || ''; }
    const bm2 = /\.options\.baseUrl\s*=\s*/.exec(code);
    if (!dioBase && bm2) { const l = src.litAt(bm2.index + bm2[0].length); if (l) dioBase = l.v; }
    const uriValue = (a) => {
      if (!a) return null;
      const t = code.slice(a.s, a.e);
      let m = /^Uri\.parse\s*\(/.exec(t);
      if (m) { const inner = argsOf(code, a.s + m[0].length - 1)[0]; return inner ? exprValue(src, inner.s, inner.e) : null; }
      m = /^Uri\.(https?)\s*\(/.exec(t);
      if (m) {
        const ua = argsOf(code, a.s + m[0].length - 1);
        const host = ua[0] && exprValue(src, ua[0].s, ua[0].e);
        const path = ua[1] ? exprValue(src, ua[1].s, ua[1].e) : '';
        if (host == null) return path || null;
        return `${m[1]}://${host}${path && !path.startsWith('/') ? '/' : ''}${path || ''}`;
      }
      return exprValue(src, a.s, a.e);
    };
    const addReq = (method, url, at, client) => {
      const u = cleanUrl(url);
      if (u) requests.push({ method, url: u, line: lineOf(at), client });
    };
    for (const m of code.matchAll(/(?<![\w.])([\w.]{0,60}?(?:http|[cC]lient|dio|Dio|api|_api)\w{0,40})\s*\.\s*(get|post|put|patch|delete|head|read|request|fetch)\s*(?:<(?:[^<>()]|<[^<>()]*>)*>)?\s*\(/g)) {
      const args = argsOf(code, m.index + m[0].length - 1);
      if (!args[0]) continue;
      const isDio = /dio/i.test(m[1]) || !/^Uri\./.test(code.slice(args[0].s, args[0].e).trim()) && /Dio\s*\(/.test(code);
      let method = m[2] === 'read' ? 'GET' : m[2].toUpperCase();
      if (m[2] === 'request' || m[2] === 'fetch') {
        const oa = namedArg(src, args, 'options', ':');
        const mm = oa ? /method\s*:\s*['"](\w+)['"]/.exec(text.slice(oa.s, oa.e)) : null;
        method = mm ? mm[1].toUpperCase() : m[2] === 'request' ? 'GET' : 'ANY';
      }
      let url = uriValue(args[0]);
      if (url == null) continue;
      if (isDio && dioBase && !/^https?:/.test(url)) url = dioBase.replace(/\/+$/, '') + (url.startsWith('/') ? url : '/' + url);
      if (!/^(https?:|\/|:param\/)/.test(url) && !/\//.test(url)) continue;
      addReq(method, url, m.index, isDio ? 'dio' : 'http');
    }
    for (const m of code.matchAll(/\.(getUrl|postUrl|putUrl|deleteUrl|patchUrl|headUrl)\s*\(/g)) {
      const a = argsOf(code, m.index + m[0].length - 1)[0];
      addReq(m[1].replace(/Url$/, '').toUpperCase(), uriValue(a), m.index, 'dart:io');
    }
    for (const m of code.matchAll(/\.functions\s*\.\s*invoke\s*\(/g)) {
      const l = src.litAt(m.index + m[0].length);
      if (l) { requests.push({ method: 'POST', url: '/functions/v1/' + l.v, line: lineOf(m.index), client: 'supabase' }); frameworks.add('supabase'); }
    }
    for (const m of code.matchAll(/\.rpc\s*\(/g)) {
      const l = src.litAt(m.index + m[0].length);
      if (l && /supabase|client/i.test(code.slice(Math.max(0, m.index - 40), m.index))) requests.push({ method: 'POST', url: '/rest/v1/rpc/' + l.v, line: lineOf(m.index), client: 'supabase' });
    }
    for (const m of code.matchAll(/\bhttpsCallable\s*\(/g)) {
      const l = src.litAt(m.index + m[0].length);
      if (l) { requests.push({ method: 'CALL', url: '/' + l.v, line: lineOf(m.index), client: 'firebase' }); frameworks.add('firebase'); }
    }

    // ---- server: shelf_router
    if (/^package:shelf_router\//m.test(specs)) {
      const routerVars = new Set(['router', 'app', '_router', 'api', 'r']);
      for (const m of code.matchAll(/\b(?:final|var|Router)\s+(\w+)\s*=\s*Router\s*\(/g)) routerVars.add(m[1]);
      for (const m of code.matchAll(/(?:\.\.|\b(\w+)\.)(get|post|put|patch|delete|head|options|all)\s*\(/g)) {
        if (m[1] && !routerVars.has(m[1])) continue;
        const l = src.litAt(m.index + m[0].length);
        if (!l || !l.v.startsWith('/')) continue;
        const path = l.v.replace(/<(\w+)\|[^>]*>/g, ':$1');
        routes.push({ method: m[2] === 'all' ? 'ANY' : m[2].toUpperCase(), path, line: lineOf(m.index), auth: null, framework: 'shelf' });
        frameworks.add('shelf');
      }
    }
    // ---- server: dart_frog file routes
    const pub = ctx.nearest(file.path, 'pubspec.yaml');
    const root = pub ? ctx.dirname(pub) : '';
    const routesDir = (root ? root + '/' : '') + 'routes/';
    if (file.path.startsWith(routesDir) && /\bonRequest\s*\(/.test(code)) {
      const rel = file.path.slice(routesDir.length).replace(/\.dart$/, '');
      if (!rel.split('/').some((s) => s.startsWith('_'))) {
        const path = '/' + rel.replace(/(^|\/)index$/, '').replace(/\[\.\.\.(\w+)\]/g, '*');
        const methods = [...new Set([...code.matchAll(/HttpMethod\.(get|post|put|patch|delete|head|options)\b/g)].map((x) => x[1].toUpperCase()))];
        let auth = null;
        for (let d = ctx.dirname(file.path); d.length >= routesDir.length - 1; d = ctx.dirname(d)) {
          const mw = ctx.read(d + '/_middleware.dart');
          if (mw && /bearerAuthentication|basicAuthentication|\bauth/i.test(mw) && AUTH_RE.test(mw)) { auth = true; break; }
          if (!d.includes('/')) break;
        }
        for (const meth of methods.length ? methods : ['ANY']) routes.push({ method: meth, path, line: lineOf(code.search(/\bonRequest\s*\(/)), auth, framework: 'dart_frog' });
        frameworks.add('dart_frog');
      }
    }

    const facts = { frameworks: [...frameworks].sort() };
    hide(facts, '_autoRoutes', autoRoutes);
    return { imports, exports, routes, requests, screens, facts };
  },

  resolve(spec, fromPath, ctx) {
    if (spec.startsWith('dart:')) return null;
    const pm = /^package:([\w-]+)\/(.*)$/.exec(spec);
    if (pm) {
      const near = ctx.nearest(fromPath, 'pubspec.yaml');
      const own = near ? pubspec(ctx, near) : null;
      const local = own?.name === pm[1] ? own : allPubspecs(ctx).find((p) => p.name === pm[1]);
      if (local) {
        const f = ctx.join(local.dir, 'lib', pm[2]);
        return f && ctx.has(f) ? { file: f } : null;
      }
      return { pkg: 'pub:' + pm[1] };
    }
    if (/^[a-z]+:/.test(spec)) return null;
    const f = ctx.join(ctx.dirname(fromPath), spec);
    return f && ctx.has(f) ? { file: f } : null;
  },

  link(files) {
    const map = new Map();
    for (const f of files) for (const r of f.facts?._autoRoutes || []) if (!map.has(r.route)) map.set(r.route, r.path);
    if (!map.size) return;
    for (const f of files) for (const s of f.screens) if (s._auto && map.has(s._auto)) s.route = map.get(s._auto);
  },
};
