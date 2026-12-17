// PHP: use + PSR-4 resolution, require/include, Laravel / Lumen / Slim / Symfony / WordPress routes,
// Laravel Http / Guzzle / curl / wp_remote requests, Blade and Inertia views as screens.
import { joinRoute } from '../util.mjs';
import { lex, lineIndex, closeOf, argsOf, chainEnd, exprValue, cleanUrl, isUrlish, docAbove, depthTracker, AUTH_RE, hide, cached, singular } from './_shared-text.mjs';

const LEX = { hash: true, hashAttr: true, sq: 'string', interp: 'php', heredoc: 'php', html: 'php' };
const VERBS = /^(get|post|put|patch|delete|options|any|match)$/;
const CTRL_AUTH = /^(auth(:.*)?|auth\.basic(:.*)?|auth\.session|sanctum|verified|can:.*|role:.*|roles:.*|permission:.*|password\.confirm|abilities:.*|ability:.*|admin|jwt\.auth|jwt\.verify|auth\.jwt)$/i;
const KNOWN_PKG = [
  [/^Illuminate\\/, 'laravel/framework'], [/^Laravel\\Sanctum\\/, 'laravel/sanctum'], [/^Laravel\\Socialite\\/, 'laravel/socialite'],
  [/^Laravel\\Cashier\\/, 'laravel/cashier'], [/^Inertia\\/, 'inertiajs/inertia-laravel'], [/^Livewire\\/, 'livewire/livewire'],
  [/^GuzzleHttp\\/, 'guzzlehttp/guzzle'], [/^Monolog\\/, 'monolog/monolog'], [/^Carbon\\/, 'nesbot/carbon'], [/^PHPUnit\\/, 'phpunit/phpunit'],
  [/^Doctrine\\ORM\\/, 'doctrine/orm'], [/^Slim\\/, 'slim/slim'], [/^Psr\\Http\\Message\\/, 'psr/http-message'], [/^Stripe\\/, 'stripe/stripe-php'],
];
const RESOURCE_ACTIONS = [
  ['index', 'GET', ''], ['create', 'GET', '/create'], ['store', 'POST', ''], ['show', 'GET', '/{p}'],
  ['edit', 'GET', '/{p}/edit'], ['update', 'PUT', '/{p}'], ['update', 'PATCH', '/{p}'], ['destroy', 'DELETE', '/{p}'],
];

function composer(ctx, p) {
  return cached(ctx, 'composer:' + p, () => {
    const j = ctx.json(p) || {};
    const psr4 = [];
    for (const sec of [j.autoload, j['autoload-dev']]) {
      for (const [prefix, dirs] of Object.entries(sec?.['psr-4'] || {})) for (const d of [].concat(dirs)) psr4.push({ prefix, dir: ctx.join(ctx.dirname(p), d) });
    }
    psr4.sort((a, b) => b.prefix.length - a.prefix.length);
    return { psr4, require: Object.keys({ ...(j.require || {}), ...(j['require-dev'] || {}) }) };
  });
}

function allComposers(ctx) {
  return cached(ctx, 'php:composers', () => ctx.paths.filter((p) => p === 'composer.json' || p.endsWith('/composer.json')).filter((p) => !p.includes('vendor/')));
}

function viewFile(ctx, name, from) {
  const rel = name.replace(/::/g, '/').replace(/\./g, '/');
  const all = cached(ctx, 'php:views', () => ctx.paths.filter((p) => /(^|\/)resources\/views\/.*\.blade\.php$/.test(p)));
  const hits = all.filter((p) => p.endsWith('resources/views/' + rel + '.blade.php'));
  if (hits.length <= 1) return hits[0] || null;
  const fromRoot = from.split('/')[0];
  return hits.find((p) => p.split('/')[0] === fromRoot) || hits[0];
}

function inertiaFile(ctx, name) {
  const all = cached(ctx, 'php:inertia', () => ctx.paths.filter((p) => /(^|\/)resources\/js\/Pages\//.test(p)));
  return all.find((p) => p.replace(/\.(vue|jsx|tsx|js|ts|svelte)$/, '').endsWith('Pages/' + name)) || null;
}

/** Calls of a PHP chain: Route::prefix('x')->middleware('y')->group(...) -> [{ name, open, close }] */
function phpChain(code, start, end) {
  const out = [];
  let k = start;
  while (k < end) {
    const m = /^\s*(?:::|->|\?->)?\s*(\w+)\s*\(/.exec(code.slice(k, k + 200));
    if (!m) break;
    const open = k + m[0].length - 1;
    const close = closeOf(code, open);
    if (close < 0) break;
    out.push({ name: m[1], open, close, at: k });
    k = close + 1;
  }
  return out;
}

/** 'key' => value pairs of a PHP array literal starting at `open` ('[' or 'array('). */
function arrayPairs(src, open) {
  const out = new Map();
  for (const a of argsOf(src.code, open)) {
    const t = src.code.slice(a.s, a.e);
    const arrow = t.indexOf('=>');
    if (arrow < 0) continue;
    const key = src.litAt(a.s)?.v;
    if (key) out.set(key, { s: a.s + arrow + 2, e: a.e });
  }
  return out;
}

function handlerOf(src, a, controller) {
  if (!a) return undefined;
  const t = src.code.slice(a.s, a.e).trim();
  const arr = /^\[\s*\\?([\w\\]+)::class\s*,/.exec(t);
  if (arr) { const m = src.litsIn(a.s, a.e)[0]; return arr[1].split('\\').pop() + '@' + (m?.v || '__invoke'); }
  const inv = /^\\?([\w\\]+)::class$/.exec(t);
  if (inv) return inv[1].split('\\').pop() + '@__invoke';
  const l = src.litAt(a.s);
  if (l && l.s === a.s) {
    if (l.v.includes('@')) return l.v.split('\\').pop();
    if (controller) return controller + '@' + l.v;
  }
  return undefined;
}

function authOfMiddleware(names) {
  if (!names.length) return null;
  if (names.some((n) => /^guest$/i.test(n))) return false;
  if (names.some((n) => CTRL_AUTH.test(n) || AUTH_RE.test(n.replace(/::class$/, '')))) return true;
  return null;
}

export default {
  id: 'php',
  exts: ['.php', '.blade.php'],

  extract(file, ctx) {
    if (file.path.endsWith('.blade.php')) return extractBlade(file);
    const src = lex(file.text, LEX);
    const { code, text, lineOf } = src;
    const imports = [], exports = [], routes = [], requests = [], screens = [];
    const frameworks = new Set();
    const depth = depthTracker(code);
    const nsBlocks = [];
    for (const m of code.matchAll(/\bnamespace\s+[\w\\]+\s*\{/g)) { const o = m.index + m[0].length - 1; nsBlocks.push([o, closeOf(code, o)]); }
    const topDepth = (i) => depth(i) - nsBlocks.filter(([s, e]) => s < i && (e < 0 || i < e)).length;

    // ---- use / require
    for (const m of code.matchAll(/(^|[\n;{}])[ \t]*use\s+(function\s+|const\s+)?\\?([\w\\]+?)\\?(?:\s*\{([^}]*)\})?(?:\s+as\s+\w+)?\s*(?:,[^;]*)?;/g)) {
      const at = m.index + m[1].length;
      if (topDepth(at) !== 0 || m[2]) continue;
      const line = lineOf(at);
      if (m[4] != null) { for (const part of m[4].split(',')) { const nm = part.trim().split(/\s+as\s+/)[0].trim(); if (nm) imports.push({ spec: m[3].replace(/\\$/, '') + '\\' + nm, line }); } }
      else {
        imports.push({ spec: m[3], line });
        const rest = /,([^;]*)$/.exec(m[0].replace(/;$/, ''));
        if (rest) for (const part of rest[1].split(',')) { const nm = part.trim().split(/\s+as\s+/)[0].replace(/^\\/, ''); if (/^[\w\\]+$/.test(nm)) imports.push({ spec: nm, line }); }
      }
    }
    // ---- traits used inside a class body: `use A, B;` or `use A { … }`. An action a route points at may
    // live in one of them, so link() looks there too. Each is also a dependency of this file.
    const ns = /(?:^|[\n;{}])[ \t]*namespace\s+([\w\\]+)/.exec(code)?.[1] || '';
    const traits = [];
    for (const m of code.matchAll(/(^|[\n;{}])[ \t]*use\s+(\\?[\w\\]+(?:\s*,\s*\\?[\w\\]+)*)\s*[;{]/g)) {
      const at = m.index + m[1].length;
      if (topDepth(at) !== 1) continue;
      for (const raw of m[2].split(',').map((x) => x.trim()).filter(Boolean)) {
        const first = raw.split('\\')[0];
        const known = imports.find((i) => !i.kind && i.spec.split('\\').pop() === first);
        const full = raw.startsWith('\\') ? raw.slice(1) : known ? known.spec + raw.slice(first.length) : (ns ? ns + '\\' : '') + raw;
        if (traits.includes(full)) continue;
        traits.push(full);
        if (!imports.some((i) => i.spec === full)) imports.push({ spec: full, line: lineOf(at) });
      }
    }
    for (const m of code.matchAll(/\b(require|require_once|include|include_once)\b\s*\(?\s*/g)) {
      const s = m.index + m[0].length;
      const semi = code.indexOf(';', s);
      const e = semi < 0 ? Math.min(code.length, s + 200) : semi;
      const t = code.slice(s, e).replace(/\)\s*$/, '');
      const lits = src.litsIn(s, e);
      if (!lits.length) continue;
      let spec = null;
      if (/^(__DIR__|dirname\s*\(\s*__FILE__\s*\))\s*\.\s*["']/.test(t)) spec = '__DIR__' + lits[0].v;
      else if (lits[0].s === s && lits.length === 1) spec = lits[0].v;
      if (spec) imports.push({ spec, line: lineOf(m.index), kind: 'include' });
    }
    const specs = imports.map((i) => i.spec).join('\n');
    const isLaravel = /^Illuminate\\/m.test(specs) || /\bRoute::/.test(code) && /(^|\/)routes\//.test(file.path);
    if (isLaravel) frameworks.add('laravel');
    if (/^Symfony\\/m.test(specs)) frameworks.add('symfony');
    if (/^Slim\\/m.test(specs)) frameworks.add('slim');
    if (/\b(add_action|add_filter|register_rest_route|wp_enqueue_script|register_post_type)\s*\(/.test(code)) frameworks.add('wordpress');

    // ---- exports
    for (const m of code.matchAll(/(^|\n)[ \t]*((?:(?:abstract|final|readonly)\s+)*)(class|interface|trait|enum)\s+(\w+)/g)) {
      const at = m.index + m[1].length;
      if (topDepth(at) !== 0) continue;
      exports.push({ name: m[4], kind: m[3] === 'class' ? 'class' : 'type', line: lineOf(at), doc: docAbove(text, at) });
    }
    for (const m of code.matchAll(/(^|\n)[ \t]*function\s+&?\s*(\w+)\s*\(/g)) {
      const at = m.index + m[1].length;
      if (topDepth(at) !== 0) continue;
      exports.push({ name: m[2], kind: 'function', line: lineOf(at), doc: docAbove(text, at) });
    }

    // ---- function ranges (for views and controller middleware)
    const fns = [];
    for (const m of code.matchAll(/\bfunction\s+&?\s*(\w+)\s*\(/g)) {
      const pc = closeOf(code, m.index + m[0].length - 1);
      const bo = pc < 0 ? -1 : code.indexOf('{', pc);
      const semi = pc < 0 ? -1 : code.indexOf(';', pc);
      if (bo < 0 || (semi >= 0 && semi < bo)) continue;
      fns.push({ name: m[1], s: bo, e: closeOf(code, bo) });
    }
    const fnAt = (i) => { let f = null; for (const x of fns) if (x.s < i && (x.e < 0 || i < x.e)) f = x; return f; };

    // ---- Laravel / Lumen / Slim routes
    const apiPrefix = isLaravel && /(^|\/)routes\/api\.php$/.test(file.path) ? '/api' : '';
    const groups = [];
    const verbChains = [];
    const chainRe = /(?<![\w$>:])(Route::|\$(app|router|group|route|routes|r|api|admin|v\d)->)(\w+)\s*\(/g;
    let cm;
    while ((cm = chainRe.exec(code))) {
      const start = cm.index + cm[1].length;
      const calls = phpChain(code, start, code.length);
      if (!calls.length) continue;
      const end = calls[calls.length - 1].close + 1;
      const viaVar = !!cm[2];
      const mods = { prefix: '', mw: [], controller: null, without: [] };
      let isGroup = null;
      const verbsHere = [];
      for (const c of calls) {
        const args = argsOf(code, c.open);
        const lit = args[0] ? src.litAt(args[0].s) : null;
        if (c.name === 'prefix' && lit) mods.prefix = joinRoute(mods.prefix, lit.v);
        else if (c.name === 'middleware' || (viaVar && c.name === 'add')) { for (const a of args) { const ls = src.litsIn(a.s, a.e); if (ls.length) mods.mw.push(...ls.map((l) => l.v)); else mods.mw.push(code.slice(a.s, a.e).replace(/^new\s+/, '').replace(/\(.*$/s, '').trim()); } }
        else if (c.name === 'withoutMiddleware') mods.without.push(...src.litsIn(c.open, c.close).map((l) => l.v));
        else if (c.name === 'controller' && args[0]) mods.controller = /([\w\\]+)::class/.exec(code.slice(args[0].s, args[0].e))?.[1]?.split('\\').pop() || lit?.v || null;
        else if (c.name === 'group') {
          let body = null;
          for (const a of args) {
            const t = code.slice(a.s, a.e);
            if (/^(static\s+)?function\b/.test(t)) { const bo = code.indexOf('{', a.s); body = [bo, closeOf(code, bo)]; }
            else if (/^\[|^array\s*\(/.test(t)) {
              const op = t.startsWith('[') ? a.s : a.s + t.indexOf('(');
              const pairs = arrayPairs(src, op);
              const pf = pairs.get('prefix');
              if (pf) { const l = src.litAt(pf.s); if (l) mods.prefix = joinRoute(mods.prefix, l.v); }
              const mw = pairs.get('middleware');
              if (mw) mods.mw.push(...src.litsIn(mw.s, mw.e).map((l) => l.v));
            } else if (viaVar && lit && lit.s === a.s) mods.prefix = joinRoute(mods.prefix, lit.v);
          }
          isGroup = body;
        } else if (VERBS.test(c.name) || /^(resource|apiResource|view|redirect|permanentRedirect|map)$/.test(c.name)) verbsHere.push({ c, args });
      }
      if (isGroup && isGroup[1] > 0) groups.push({ s: isGroup[0], e: isGroup[1], ...mods });
      if (verbsHere.length) verbChains.push({ at: cm.index, mods, verbs: verbsHere, viaVar });
      chainRe.lastIndex = Math.max(chainRe.lastIndex, isGroup ? start : end);
    }
    const scopeAt = (i) => {
      const hits = groups.filter((g) => g.s < i && i < g.e).sort((a, b) => a.s - b.s);
      return { prefix: joinRoute(apiPrefix, ...hits.map((h) => h.prefix)), mw: hits.flatMap((h) => h.mw), controller: [...hits].reverse().find((h) => h.controller)?.controller || null, without: hits.flatMap((h) => h.without) };
    };
    for (const vc of verbChains) {
      const sc = scopeAt(vc.at);
      const controller = vc.mods.controller || sc.controller;
      const mw = [...sc.mw, ...vc.mods.mw];
      const without = [...sc.without, ...vc.mods.without];
      let auth = authOfMiddleware(mw.filter((x) => !without.includes(x)));
      if (without.some((x) => /^auth/.test(x))) auth = false;
      const fw = vc.viaVar ? (frameworks.has('slim') ? 'slim' : 'lumen') : 'laravel';
      const prefix = joinRoute(sc.prefix, vc.mods.prefix);
      for (const { c, args } of vc.verbs) {
        const line = lineOf(c.at);
        if (c.name === 'resource' || c.name === 'apiResource') {
          const name = args[0] && src.litAt(args[0].s)?.v;
          if (!name) continue;
          const ctl = args[1] ? /([\w\\]+)::class/.exec(code.slice(args[1].s, args[1].e))?.[1]?.split('\\').pop() : null;
          const chainOpts = phpChain(code, c.close + 1, code.length);
          let only = null, except = [];
          for (const o of chainOpts) {
            if (o.name === 'only') only = src.litsIn(o.open, o.close).map((l) => l.v);
            if (o.name === 'except') except = src.litsIn(o.open, o.close).map((l) => l.v);
          }
          if (args[2]) {
            const t = code.slice(args[2].s, args[2].e);
            const pairs = /^\[|^array/.test(t) ? arrayPairs(src, t.startsWith('[') ? args[2].s : args[2].s + t.indexOf('(')) : new Map();
            if (pairs.get('only')) only = src.litsIn(pairs.get('only').s, pairs.get('only').e).map((l) => l.v);
            if (pairs.get('except')) except = src.litsIn(pairs.get('except').s, pairs.get('except').e).map((l) => l.v);
          }
          const parts = name.split('.');
          let base = '';
          parts.forEach((p, i) => { base += '/' + p + (i < parts.length - 1 ? '/{' + singular(p.replace(/-/g, '_')) + '}' : ''); });
          const param = singular(parts[parts.length - 1].replace(/-/g, '_'));
          for (const [action, meth, suffix] of RESOURCE_ACTIONS) {
            if (c.name === 'apiResource' && (action === 'create' || action === 'edit')) continue;
            if (only && !only.includes(action)) continue;
            if (except.includes(action)) continue;
            const r = { method: meth, path: joinRoute(prefix, base + suffix.replace('{p}', '{' + param + '}')), line, auth, framework: fw };
            if (ctl) r.handler = ctl + '@' + action;
            routes.push(r);
          }
          continue;
        }
        const lit = args[0] && src.litAt(args[0].s);
        let methods, pathLit = lit, hArg = args[1];
        if (c.name === 'match') {
          methods = args[0] ? src.litsIn(args[0].s, args[0].e).map((l) => l.v.toUpperCase()) : [];
          pathLit = args[1] && src.litAt(args[1].s);
          hArg = args[2];
        } else if (c.name === 'map' && vc.viaVar) {
          methods = args[0] ? src.litsIn(args[0].s, args[0].e).map((l) => l.v.toUpperCase()) : [];
          pathLit = args[1] && src.litAt(args[1].s);
          hArg = args[2];
        } else if (c.name === 'view' || c.name === 'redirect' || c.name === 'permanentRedirect') methods = ['GET'];
        else methods = [c.name === 'any' ? 'ANY' : c.name.toUpperCase()];
        if (!pathLit) continue;
        if (!methods.length) methods = ['ANY'];
        const handler = c.name === 'view' ? undefined : handlerOf(src, hArg, controller);
        const path = joinRoute(prefix, pathLit.v);
        for (const meth of methods) {
          const r = { method: meth, path, line, auth, framework: fw };
          if (handler) r.handler = handler;
          routes.push(r);
        }
        if (c.name === 'view') {
          const v = args[1] && src.litAt(args[1].s);
          if (v) screens.push({ route: path, name: v.v, line, framework: 'laravel' });
        }
      }
    }

    // ---- Symfony attributes and annotations
    const symRoutes = [];
    for (const m of code.matchAll(/#\[\s*(?:\\?[\w\\]*\\)?Route\s*\(/g)) {
      const args = argsOf(code, m.index + m[0].length - 1);
      let path = null, methods = [];
      for (const a of args) {
        const t = code.slice(a.s, a.e);
        if (/^(path|methods|name|requirements|defaults|host|schemes|condition|priority|format|locale|stateless|env)\s*:/.test(t)) {
          if (/^path\s*:/.test(t)) path = src.litsIn(a.s, a.e)[0]?.v ?? path;
          if (/^methods\s*:/.test(t)) methods = src.litsIn(a.s, a.e).map((l) => l.v.toUpperCase());
        } else if (path == null) { const l = src.litAt(a.s); if (l) path = l.v; }
      }
      const br = code.indexOf(']', args.close);
      symRoutes.push({ at: m.index, end: br < 0 ? args.close + 1 : br + 1, path: path ?? '', methods });
    }
    for (const m of text.matchAll(/@Route\(\s*"([^"]*)"([^)]*)\)/g)) {
      const mm = /methods\s*=\s*\{([^}]*)\}/.exec(m[2]);
      symRoutes.push({ at: m.index, end: m.index + m[0].length, path: m[1], methods: mm ? [...mm[1].matchAll(/"(\w+)"/g)].map((x) => x[1].toUpperCase()) : [], doc: true });
    }
    if (symRoutes.length) {
      frameworks.add('symfony');
      const declAfter = (r) => {
        let k = r.doc ? text.indexOf('*/', r.end) + 2 : r.end;
        if (k < 2) return null;
        for (let guard = 0; guard < 20; guard++) {
          while (k < code.length && /\s/.test(code[k])) k++;
          if (code[k] === '#' && code[k + 1] === '[') { const c = closeOf(code, k + 1); if (c < 0) return null; k = c + 1; continue; }
          break;
        }
        const dm = /^(?:(?:abstract|final|readonly)\s+)*(class)\b|^(?:(?:public|protected|private|static|final)\s+)*function\s+(\w+)/.exec(code.slice(k, k + 300));
        return dm ? { cls: !!dm[1], fn: dm[2], at: k } : null;
      };
      let classPrefix = '', classAuth = false;
      const isGranted = (from, to) => /#\[\s*(?:\\?[\w\\]*\\)?(IsGranted|Security)\s*\(/.test(code.slice(from, to)) || /@(IsGranted|Security)\(/.test(text.slice(from, to));
      symRoutes.sort((a, b) => a.at - b.at);
      let lastEnd = 0;
      for (const r of symRoutes) {
        const d = declAfter(r);
        if (!d) continue;
        const declPos = d.at;
        const zoneStart = lastEnd;
        if (d.cls) { classPrefix = r.path; classAuth = isGranted(zoneStart, declPos); lastEnd = declPos; continue; }
        const auth = isGranted(zoneStart, declPos) || classAuth ? true : null;
        const fnName = d.fn;
        lastEnd = declPos;
        for (const meth of r.methods.length ? r.methods : ['ANY']) routes.push({ method: meth, path: joinRoute(classPrefix, r.path), line: lineOf(r.at), handler: fnName, auth, framework: 'symfony' });
      }
    }

    // ---- WordPress REST routes
    for (const m of code.matchAll(/\bregister_rest_route\s*\(/g)) {
      const args = argsOf(code, m.index + m[0].length - 1);
      const ns = args[0] && src.litAt(args[0].s);
      const rt = args[1] && src.litAt(args[1].s);
      if (!ns || !rt || !args[2]) continue;
      const optText = code.slice(args[2].s, args[2].e);
      const lits = src.litsIn(args[2].s, args[2].e);
      let methods = [];
      const mi = lits.findIndex((l) => l.v === 'methods');
      if (mi >= 0 && lits[mi + 1] && /^\s*=>\s*["']/.test(code.slice(lits[mi].e, lits[mi + 1].s + 1))) methods = lits[mi + 1].v.split(/[,\s]+/).filter(Boolean).map((x) => x.toUpperCase());
      const cm2 = /WP_REST_Server::(READABLE|CREATABLE|EDITABLE|DELETABLE|ALLMETHODS)/.exec(optText);
      if (!methods.length && cm2) methods = { READABLE: ['GET'], CREATABLE: ['POST'], EDITABLE: ['POST', 'PUT', 'PATCH'], DELETABLE: ['DELETE'], ALLMETHODS: ['ANY'] }[cm2[1]];
      if (!methods.length) methods = ['GET'];
      let auth = null;
      const pi = lits.findIndex((l) => l.v === 'permission_callback');
      if (pi >= 0) auth = lits[pi + 1]?.v === '__return_true' && /^\s*=>\s*["']/.test(code.slice(lits[pi].e, lits[pi + 1].s + 1)) ? false : true;
      const path = joinRoute('/wp-json', ns.v, rt.v.replace(/\(\?P<(\w+)>[^)]*\)/g, ':$1'));
      for (const meth of methods) routes.push({ method: meth, path, line: lineOf(m.index), auth, framework: 'wordpress' });
    }

    // ---- requests
    const addReq = (method, a, at, client, urlish = false) => {
      if (!a) return;
      const url = cleanUrl(exprValue(src, a.s, a.e, { concat: ['.'] }));
      if (!url || (urlish && !isUrlish(url))) return;
      requests.push({ method, url, line: lineOf(at), client });
    };
    for (const m of code.matchAll(/(?<![\w\\])\\?(?:Illuminate\\Support\\Facades\\)?Http::/g)) {
      const end = chainEnd(code, m.index + m[0].length, { arrows: true, colons: true });
      for (const c of phpChain(code, m.index + m[0].length, end)) {
        if (/^(get|post|put|patch|delete|head)$/.test(c.name)) { addReq(c.name.toUpperCase(), argsOf(code, c.open)[0], c.at, 'laravel-http'); break; }
        if (c.name === 'send') { const args = argsOf(code, c.open); const ml = args[0] && src.litAt(args[0].s); addReq(ml ? ml.v.toUpperCase() : 'ANY', args[1], c.at, 'laravel-http'); break; }
      }
    }
    for (const m of code.matchAll(/\$(?:this->)?(\w{0,40}?(?:client|guzzle|http)\w{0,40})->(request|requestAsync|get|post|put|patch|delete|head|getAsync|postAsync)\s*\(/gi)) {
      const args = argsOf(code, m.index + m[0].length - 1);
      if (/^request/.test(m[2])) { const ml = args[0] && src.litAt(args[0].s); addReq(ml ? ml.v.toUpperCase() : 'ANY', args[1], m.index, 'guzzle', true); }
      else addReq(m[2].replace(/Async$/, '').toUpperCase(), args[0], m.index, 'guzzle', true);
    }
    for (const m of code.matchAll(/\bcurl_init\s*\(/g)) {
      const args = argsOf(code, m.index + m[0].length - 1);
      const after = code.slice(m.index, Math.min(code.length, m.index + 2000));
      const textAfter = text.slice(m.index, Math.min(text.length, m.index + 2000));
      let urlArg = args[0];
      if (!urlArg || !src.litsIn(urlArg.s, urlArg.e).length) {
        const um = /CURLOPT_URL\s*,\s*/.exec(after);
        if (um) { const s = m.index + um.index + um[0].length; const close = code.indexOf(')', s); urlArg = { s, e: close < 0 ? s : close }; }
      }
      let meth = 'GET';
      const cr = /CURLOPT_CUSTOMREQUEST\s*,\s*["'](\w+)["']/.exec(textAfter);
      if (cr) meth = cr[1].toUpperCase();
      else if (/CURLOPT_POST(?:FIELDS)?\b/.test(after)) meth = 'POST';
      addReq(meth, urlArg, m.index, 'curl', true);
    }
    for (const m of code.matchAll(/\bwp_(?:safe_)?remote_(get|post|head|request)\s*\(/g)) {
      const args = argsOf(code, m.index + m[0].length - 1);
      let meth = m[1] === 'request' ? 'ANY' : m[1].toUpperCase();
      if (m[1] === 'request' && args[1]) { const mm = /["']method["']\s*=>\s*["'](\w+)/.exec(text.slice(args[1].s, args[1].e)); if (mm) meth = mm[1].toUpperCase(); }
      addReq(meth, args[0], m.index, 'wordpress', true);
    }
    for (const m of code.matchAll(/\bfile_get_contents\s*\(/g)) {
      const a = argsOf(code, m.index + m[0].length - 1)[0];
      const v = a && exprValue(src, a.s, a.e, { concat: ['.'] });
      if (v && /^https?:\/\//.test(v)) requests.push({ method: 'GET', url: v, line: lineOf(m.index), client: 'file_get_contents' });
    }

    // ---- views rendered by controller methods (screens are placed in link, once routes are known)
    const views = [];
    for (const m of code.matchAll(/(?<![\w>$:])(view|View::make|inertia|Inertia::render|Inertia::lazy)\s*\(/g)) {
      const l = src.litAt(m.index + m[0].length);
      if (!l) continue;
      views.push({ name: l.v, fn: fnAt(m.index)?.name || null, line: lineOf(m.index), inertia: /nertia/.test(m[1]) });
    }
    // constructor middleware: $this->middleware('auth')->except(['index'])
    const ctorMw = [];
    for (const m of code.matchAll(/\$this->middleware\s*\(/g)) {
      const args = argsOf(code, m.index + m[0].length - 1);
      const names = args[0] ? src.litsIn(args[0].s, args[0].e).map((l) => l.v) : [];
      const rest = phpChain(code, args.close + 1, code.length);
      const only = rest.find((c) => c.name === 'only');
      const except = rest.find((c) => c.name === 'except');
      ctorMw.push({ names, only: only ? src.litsIn(only.open, only.close).map((l) => l.v) : null, except: except ? src.litsIn(except.open, except.close).map((l) => l.v) : [] });
    }

    const facts = { frameworks: [...frameworks].sort() };
    hide(facts, '_views', views);
    hide(facts, '_ctorMw', ctorMw);
    hide(facts, '_traits', traits);
    return { imports, exports, routes, requests, screens, facts };
  },

  resolve(spec, fromPath, ctx) {
    if (spec.startsWith('view:')) { const f = viewFile(ctx, spec.slice(5), fromPath); return f ? { file: f } : null; }
    if (/\.php$|\/|^__DIR__/.test(spec) && !spec.includes('\\')) {
      const dir = ctx.dirname(fromPath);
      const rel = spec.replace(/^__DIR__\/?/, '');
      const cands = spec.startsWith('__DIR__') ? [ctx.join(dir, rel)] : [ctx.join(dir, rel), ctx.join(rel)];
      const f = ctx.firstExisting(cands.filter(Boolean));
      return f ? { file: f } : null;
    }
    const cls = spec.replace(/^\\/, '');
    // PSR-4, nearest composer.json first
    const comps = allComposers(ctx).slice().sort((a, b) => {
      const da = ctx.dirname(a), db = ctx.dirname(b);
      const sa = fromPath.startsWith(da ? da + '/' : '') ? da.length : -1;
      const sb = fromPath.startsWith(db ? db + '/' : '') ? db.length : -1;
      return sb - sa;
    });
    for (const c of comps) {
      for (const { prefix, dir } of composer(ctx, c).psr4) {
        if (dir == null || !cls.startsWith(prefix)) continue;
        const f = ctx.join(dir, cls.slice(prefix.length).replace(/\\/g, '/') + '.php');
        if (f != null && ctx.has(f)) return { file: f };
      }
    }
    const segs = cls.split('\\');
    const last = segs[segs.length - 1];
    const tail = segs.slice(-2).join('/') + '.php';
    const cands = ctx.byBase(last).filter((p) => p.endsWith('.php') && !p.includes('vendor/'));
    const hit = cands.find((p) => p.endsWith(tail)) || (segs.length > 1 && cands.length === 1 && !KNOWN_PKG.some(([re]) => re.test(cls)) ? cands[0] : null);
    if (hit) return { file: hit };
    if (segs.length === 1) return null;   // a built-in class (Exception, DateTime)
    for (const [re, pkg] of KNOWN_PKG) if (re.test(cls)) return { pkg: 'composer:' + pkg };
    const kebab = (s) => s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
    if (segs[0] === 'Symfony' && segs[1] === 'Component' && segs[2]) return { pkg: 'composer:symfony/' + kebab(segs[2]) };
    if (segs[0] === 'Symfony' && segs[1]) return { pkg: 'composer:symfony/' + kebab(segs[1]) };
    const nearest = ctx.nearest(fromPath, 'composer.json');
    const req = nearest ? composer(ctx, nearest).require : [];
    const vendor = segs[0].toLowerCase();
    const byVendor = req.filter((r) => r.split('/')[0].replace(/[-_]/g, '') === vendor);
    if (byVendor.length) return { pkg: 'composer:' + (byVendor.find((r) => r.split('/')[1]?.replace(/[-_]/g, '') === segs[1].toLowerCase()) || byVendor[0]) };
    return { pkg: 'composer:' + vendor + '/' + kebab(segs[1]) };
  },

  link(files, ctx) {
    // controller class -> file
    const classFile = new Map();
    for (const f of files) for (const e of f.exports) if (e.kind === 'class' && (!classFile.has(e.name) || /Controllers?\//.test(f.path))) classFile.set(e.name, f);
    const byPath = new Map(files.map((f) => [f.path, f]));
    // trait name -> the files that declare it; the full name picks between two traits of one short name
    const typeFiles = new Map();
    for (const f of files) for (const e of f.exports) if (e.kind === 'type') (typeFiles.get(e.name) || typeFiles.set(e.name, []).get(e.name)).push(f);
    const traitFile = (full) => {
      const segs = full.split('\\');
      const list = typeFiles.get(segs[segs.length - 1]) || [];
      let best = list[0] || null, score = 0;
      for (const f of list) {
        const parts = f.path.replace(/\.php$/, '').split('/');
        let n = 0;
        while (n < segs.length && n < parts.length && parts[parts.length - 1 - n] === segs[segs.length - 1 - n]) n++;
        if (n > score) { best = f; score = n; }
      }
      return best;
    };
    /** The class's own file, then every trait it uses, traits of traits included. */
    const withTraits = (cf) => {
      const out = [cf];
      for (let i = 0; i < out.length; i++) for (const t of out[i].facts?._traits || []) { const tf = traitFile(t); if (tf && !out.includes(tf)) out.push(tf); }
      return out;
    };
    const seen = new Set();
    for (const f of files) {
      for (const r of f.routes) {
        if (!r.handler || !r.handler.includes('@')) continue;
        const [cls, action] = r.handler.split('@');
        const cf = classFile.get(cls);
        if (!cf) continue;
        if (r.auth == null) {
          for (const mw of cf.facts?._ctorMw || []) {
            if (mw.only && !mw.only.includes(action)) continue;
            if (mw.except.includes(action)) continue;
            const a = authOfMiddleware(mw.names);
            if (a != null) { r.auth = a; break; }
          }
        }
        if (r.method !== 'GET' && r.method !== 'ANY') continue;
        // The first file that defines the action wins: a method in the class overrides the trait's.
        const owner = withTraits(cf).find((x) => (x.facts?._views || []).some((v) => v.fn === action)) || cf;
        for (const v of owner.facts?._views || []) {
          if (v.fn !== action) continue;
          const target = v.inertia ? inertiaFile(ctx, v.name) : viewFile(ctx, v.name, owner.path);
          const host = (target && byPath.get(target)) || null;
          const rec = host || owner;
          const key = rec.path + '|' + r.path + '|' + v.name;
          if (seen.has(key)) continue;
          seen.add(key);
          rec.screens.push({ route: r.path, name: v.name, line: host ? 1 : v.line, framework: v.inertia ? 'inertia' : 'laravel' });
        }
      }
    }
  },
};

/** Blade templates: layouts, includes and components as imports. */
function extractBlade(file) {
  const text = file.text;
  const lineOf = lineIndex(text);
  const imports = [];
  for (const m of text.matchAll(/@(extends|include|includeIf|includeWhen|includeFirst|component|each|livewire)\s*\(\s*(?:[^,'")]*,\s*)?['"]([\w.:/-]+)['"]/g)) {
    if (m[1] === 'livewire') continue;
    imports.push({ spec: 'view:' + m[2], line: lineOf(m.index) });
  }
  for (const m of text.matchAll(/<x-([\w.-]+)/g)) {
    if (/^slot\b/.test(m[1])) continue;
    imports.push({ spec: 'view:components.' + m[1].replace(/::/g, '.'), line: lineOf(m.index) });
  }
  const frameworks = /@(extends|section|yield|csrf|auth|foreach)\b|\{\{/.test(text) ? ['laravel'] : [];
  return { imports, exports: [], routes: [], requests: [], screens: [], facts: { frameworks } };
}
