// JavaScript / TypeScript (and the script parts of Vue, Svelte and Astro files).
// Reads source as text: comments and string contents are blanked before any structural match.
import { joinRoute } from '../util.mjs';
import { lexJs, liner, skipWs, docBefore } from './_js-lex.mjs';
import { resolveJs, npmName } from './_js-resolve.mjs';
import { serverRoutes, nestRoutes, fileRoutes, firebaseRoutes, fnBodyAt, localFnBody } from './_js-routes.mjs';
import { findRequests } from './_js-client.mjs';
import { fileScreens, codeScreens } from './_js-screens.mjs';

const FRAMEWORK_OF = [
  [/^(react|react-dom)$/, 'react'], [/^next$/, 'nextjs'], [/^express$/, 'express'], [/^fastify$/, 'fastify'], [/^hono$/, 'hono'],
  [/^(koa|@koa\/router|koa-router)$/, 'koa'], [/^@nestjs\//, 'nestjs'], [/^vue$/, 'vue'], [/^(nuxt|#app|#imports)$/, 'nuxt'],
  [/^svelte$/, 'svelte'], [/^@sveltejs\/kit$|^\$app$/, 'sveltekit'], [/^astro$/, 'astro'], [/^@remix-run\//, 'remix'],
  [/^(expo|expo-router)$|^expo-/, 'expo'], [/^react-native$/, 'react-native'], [/^@supabase\//, 'supabase'],
  [/^(firebase|firebase-admin|firebase-functions)$/, 'firebase'], [/^@prisma\/client$|^prisma$/, 'prisma'],
  [/^(stripe|@stripe\/[\w-]+)$/, 'stripe'], [/^electron$/, 'electron'], [/^@angular\//, 'angular'], [/^solid-js$/, 'solid'],
  [/^preact$/, 'preact'], [/^elysia$/, 'elysia'], [/^mongoose$/, 'mongoose'], [/^drizzle-orm$/, 'drizzle'],
  [/^sequelize$/, 'sequelize'], [/^typeorm$/, 'typeorm'], [/^@trpc\//, 'trpc'], [/^socket\.io$/, 'socket.io'],
  [/^(graphql|@apollo\/[\w-]+)$/, 'graphql'], [/^react-router(-dom)?$/, 'react-router'], [/^vue-router$/, 'vue-router'],
  [/^@tanstack\/react-query$/, 'react-query'], [/^redux$|^@reduxjs\/toolkit$/, 'redux'], [/^tailwindcss$/, 'tailwind'],
];

const depsCache = new WeakMap();
function depsOf(ctx, path) {
  let per = depsCache.get(ctx);
  if (!per) { per = new Map(); depsCache.set(ctx, per); }
  const pj = ctx.nearest(path, 'package.json');
  if (per.has(pj)) return per.get(pj);
  const j = pj ? ctx.json(pj) : null;
  const set = new Set(Object.keys({ ...(j?.dependencies || {}), ...(j?.devDependencies || {}), ...(j?.peerDependencies || {}) }));
  per.set(pj, set);
  return set;
}

/** Keep only the script parts of single-file components (same length, so lines stay right). */
function scriptView(path, text) {
  const ext = path.slice(path.lastIndexOf('.')).toLowerCase();
  if (ext !== '.vue' && ext !== '.svelte' && ext !== '.astro') return text;
  const keep = [];
  if (ext === '.astro') {
    const fm = /^\s*---[^\n]*\n([\s\S]*?)\n---/.exec(text);
    if (fm) keep.push([fm.index + fm[0].indexOf(fm[1]), fm.index + fm[0].indexOf(fm[1]) + fm[1].length]);
  }
  const re = /<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi;
  let m;
  while ((m = re.exec(text))) { const s = m.index + m[0].indexOf('>') + 1; keep.push([s, s + m[1].length]); }
  let out = '';
  let last = 0;
  for (const [a, b] of keep) {
    out += text.slice(last, a).replace(/[^\n]/g, ' ') + text.slice(a, b);
    last = b;
  }
  out += text.slice(last).replace(/[^\n]/g, ' ');
  return out;
}

function findImports(X) {
  const { code, lex, line } = X;
  const imports = [];
  const bindings = new Map();
  for (const s of lex.strings) {
    if (s.parts.some((p) => p === null) || !s.value) continue;
    const before = code.slice(Math.max(0, s.start - 60), s.start);
    let kind = null;
    if (/(?:^|[^\w$.])from\s*$/.test(before)) kind = 'from';
    else if (/(?:^|[^\w$.])import\s*$/.test(before)) kind = 'side';
    else if (/(?:^|[^\w$.])import\s*\(\s*$/.test(before)) kind = 'dynamic';
    else if (/(?:^|[^\w$.])require\s*\(\s*$/.test(before)) kind = 'require';
    else continue;
    if ((kind === 'dynamic' || kind === 'require') && !/^[),]/.test(code[skipWs(code, s.end)] || ')')) continue;
    imports.push(kind === 'dynamic' ? { spec: s.value, line: line(s.start), kind: 'dynamic' } : { spec: s.value, line: line(s.start) });
    if (kind === 'from') {
      const head = code.slice(Math.max(0, s.start - 3000), s.start);
      const im = Math.max(head.lastIndexOf('import'), head.lastIndexOf('export'));
      if (im < 0) continue;
      const clause = head.slice(im + 6).replace(/\bfrom\s*$/, '').replace(/^\s*type\s+/, '').trim();
      if (head.slice(im, im + 6) === 'export') continue;
      const named = /\{([^}]*)\}/.exec(clause);
      if (named) {
        for (const part of named[1].split(',')) {
          const pm = /^\s*(?:type\s+)?([\w$]+)(?:\s+as\s+([\w$]+))?\s*$/.exec(part);
          if (pm) bindings.set(pm[2] || pm[1], { spec: s.value, name: pm[1] });
        }
      }
      const star = /\*\s*as\s+([\w$]+)/.exec(clause);
      if (star) bindings.set(star[1], { spec: s.value, name: '*' });
      const def = /^([\w$]+)\s*(?:,|$)/.exec(clause);
      if (def) bindings.set(def[1], { spec: s.value, name: 'default' });
    } else if (kind === 'require') {
      const head = code.slice(Math.max(0, s.start - 300), s.start);
      const rm = /(?:const|let|var)\s+([\w$]+|\{[^}]*\})\s*=\s*(?:await\s+)?require\s*\(\s*$/.exec(head) || /\bimport\s+([\w$]+)\s*=\s*require\s*\(\s*$/.exec(head);
      if (rm) {
        if (rm[1].startsWith('{')) {
          for (const part of rm[1].slice(1, -1).split(',')) {
            const pm = /^\s*([\w$]+)(?:\s*:\s*([\w$]+))?\s*$/.exec(part);
            if (pm) bindings.set(pm[2] || pm[1], { spec: s.value, name: pm[1] });
          }
        } else bindings.set(rm[1], { spec: s.value, name: 'default' });
      }
    }
  }
  return { imports, bindings };
}

function localDeclAt(code, name) {
  const m = new RegExp(`\\b(?:function\\s*\\*?\\s*|(?:const|let|var)\\s+)${name.replace(/\$/g, '\\$')}\\b`).exec(code);
  return m ? m.index : null;
}

const returnsJsx = (text) => text != null && (/\breturn\s*\(?\s*<[A-Za-z>]/.test(text) || /^\s*\(?\s*<[A-Za-z>]/.test(text) || /=>\s*\(?\s*<[A-Za-z>]/.test(text));

function fnKind(name, body, X) {
  if (/^use[A-Z0-9]/.test(name)) return 'hook';
  if (/^[A-Z]/.test(name) && X.jsxOk && returnsJsx(body)) return 'component';
  return 'function';
}

function findExports(X) {
  const { code, src, line } = X;
  const out = [];
  const seen = new Set();
  const add = (name, kind, at, docAt = at) => {
    if (!name || seen.has(name)) return;
    seen.add(name);
    const rec = { name, kind, line: line(at) };
    const doc = docBefore(src, docAt);
    if (doc) rec.doc = doc;
    out.push(rec);
  };
  let m;
  const fnRe = /\bexport\s+(default\s+)?(?:declare\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)?\s*(?:<[^>()]{0,200}>)?\s*\(/g;
  while ((m = fnRe.exec(code))) {
    const open = m.index + m[0].length - 1;
    const body = fnBodyAt(code, m.index + m[0].indexOf('function'), Math.min(code.length, open + 200000));
    if (!m[2]) { add('default', 'default', m.index); continue; }
    add(m[2], fnKind(m[2], body, X), m.index);
  }
  const clsRe = /\bexport\s+(default\s+)?(?:declare\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)?(\s+extends\s+[\w$.]+)?/g;
  while ((m = clsRe.exec(code))) {
    if (!m[2]) { add('default', 'default', m.index); continue; }
    add(m[2], m[3] && /Component|PureComponent/.test(m[3]) ? 'component' : 'class', m.index);
  }
  const varRe = /\bexport\s+(?:declare\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*|\{[^}]*\}|\[[^\]]*\])\s*(?::[^=;]{0,200})?=?\s*/g;
  while ((m = varRe.exec(code))) {
    const at = m.index + m[0].length;
    if (/^[{[]/.test(m[1])) {
      for (const part of m[1].slice(1, -1).split(',')) { const pm = /([A-Za-z_$][\w$]*)\s*$/.exec(part.split('=')[0]); if (pm) add(pm[1], 'const', m.index); }
      continue;
    }
    const init = code.slice(at, at + 400);
    const isFn = /^(?:async\s+)?(?:function\b|\([^)]*\)\s*(?::[^=]{0,80})?=>|[A-Za-z_$][\w$]*\s*=>)/.test(init) ||
      /^(?:React\s*\.\s*)?(?:memo|forwardRef)\s*\(/.test(init);
    if (!isFn) { add(m[1], /^use[A-Z0-9]/.test(m[1]) && /^\w*\(/.test(init) ? 'hook' : 'const', m.index); continue; }
    const body = fnBodyAt(code, at, Math.min(code.length, at + 200000)) ?? init;
    add(m[1], fnKind(m[1], body, X), m.index);
  }
  const typeRe = /\bexport\s+(?:declare\s+)?(?:type|interface|(?:const\s+)?enum)\s+([A-Za-z_$][\w$]*)/g;
  while ((m = typeRe.exec(code))) add(m[1], 'type', m.index);
  const defRe = /\bexport\s+default\s+(?!(?:async\s+)?function\b|(?:abstract\s+)?class\b)/g;
  while ((m = defRe.exec(code))) {
    const k = m.index + m[0].length;
    const id = /^([A-Za-z_$][\w$]*)\s*(?:;|\n|$)/.exec(code.slice(k, k + 100));
    if (id && !/^(?:async|await|new)$/.test(id[1])) {
      if (seen.has(id[1])) continue;
      const body = localFnBody(code, id[1]);
      if (body != null) { add(id[1], fnKind(id[1], body, X), m.index, localDeclAt(code, id[1]) ?? m.index); continue; }
    }
    add('default', 'default', m.index);
  }
  const listRe = /\bexport\s+(type\s+)?\{([^}]*)\}(\s*from\b)?/g;
  while ((m = listRe.exec(code))) {
    for (const part of m[2].split(',')) {
      const pm = /^\s*(?:type\s+)?([\w$]+)(?:\s+as\s+([\w$]+))?\s*$/.exec(part);
      if (!pm) continue;
      const name = pm[2] || pm[1];
      if (name === 'default') { add('default', 'default', m.index); continue; }
      let kind = m[1] ? 'type' : 'const';
      if (!m[3] && !m[1]) {
        const local = new RegExp(`\\b(function\\s*\\*?\\s*|class\\s+|(?:type|interface|enum)\\s+|(?:const|let|var)\\s+)${pm[1].replace(/\$/g, '\\$')}\\b`).exec(code);
        if (local) {
          if (local[1].startsWith('function')) kind = fnKind(pm[1], localFnBody(code, pm[1]), X);
          else if (local[1].startsWith('class')) kind = 'class';
          else if (/^(type|interface|enum)/.test(local[1])) kind = 'type';
          else { const b = localFnBody(code, pm[1]); kind = b != null ? fnKind(pm[1], b, X) : 'const'; }
        }
      } else if (/^use[A-Z0-9]/.test(name)) kind = 'hook';
      else if (/^[A-Z]/.test(name) && X.jsxProject && kind !== 'type') kind = 'component';
      add(name, kind, m.index);
    }
  }
  // CommonJS
  const cjsObj = /\bmodule\s*\.\s*exports\s*=\s*/g;
  while ((m = cjsObj.exec(code))) {
    const k = m.index + m[0].length;
    if (code[k] === '{') {
      const end = code.indexOf('}', k);
      for (const part of code.slice(k + 1, end < 0 ? k + 1 : end).split(',')) {
        const pm = /^\s*([A-Za-z_$][\w$]*)\s*(?::\s*([\s\S]*))?$/.exec(part);
        if (pm) add(pm[1], localFnBody(code, (pm[2] || pm[1]).trim()) != null ? 'function' : 'const', m.index);
      }
    } else {
      const id = /^([A-Za-z_$][\w$]*)/.exec(code.slice(k, k + 80));
      add(id && !/^(?:function|class|async|require)$/.test(id[1]) ? id[1] : 'default', id && localFnBody(code, id[1]) != null ? fnKind(id[1], localFnBody(code, id[1]), X) : 'default', m.index);
    }
  }
  const cjsProp = /(?<![\w$.])(?:module\s*\.\s*)?exports\s*\.\s*([A-Za-z_$][\w$]*)\s*=(?!=)\s*/g;
  while ((m = cjsProp.exec(code))) {
    const init = code.slice(m.index + m[0].length, m.index + m[0].length + 200);
    const isFn = /^(?:async\s+)?(?:function\b|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/.test(init);
    add(m[1], isFn ? fnKind(m[1], init, X) : 'const', m.index);
  }
  return out;
}

function frameworksOf(X) {
  const fws = new Set();
  for (const p of X.pkgs) for (const [re, fw] of FRAMEWORK_OF) if (re.test(p)) fws.add(fw);
  if (X.ext === '.vue') fws.add('vue');
  if (X.ext === '.svelte') fws.add('svelte');
  if (X.ext === '.astro') fws.add('astro');
  if (/(?:^|\/)src\/routes\/(?:.*\/)?\+(?:page|layout|server)/.test(X.path)) fws.add('sveltekit');
  if (X.isNext && /(?:^|\/)(?:app\/(?:.*\/)?(?:page|layout|route)\.[jt]sx?|pages\/)/.test(X.path)) fws.add('nextjs');
  if (X.ext === '.vue' && X.deps.has('nuxt') && /(?:^|\/)(pages|layouts|components)\//.test(X.path)) fws.add('nuxt');
  return fws;
}

export default {
  id: 'javascript',
  exts: ['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts', '.vue', '.svelte', '.astro'],

  extract(file, ctx) {
    const path = file.path;
    if (/\.d\.[cm]?ts$/.test(path)) {
      // declaration files: types only
      const src = file.text || '';
      const lex = lexJs(src);
      const X = { path, src, lex, code: lex.code, line: liner(src), jsxOk: false, jsxProject: false };
      return { imports: findImports(X).imports, exports: findExports(X) };
    }
    const src = scriptView(path, file.text || '');
    const lex = lexJs(src);
    const ext = path.slice(path.lastIndexOf('.')).toLowerCase();
    const X = { path, ext, src, lex, code: lex.code, line: liner(src), ctx };
    const { imports, bindings } = findImports(X);
    X.bindings = bindings;
    X.pkgs = new Set(imports.filter((i) => !/^[./#~$]/.test(i.spec) && !i.spec.startsWith('@/')).map((i) => npmName(i.spec.replace(/^node:/, ''))));
    for (const i of imports) if (/^[#$]/.test(i.spec)) X.pkgs.add(i.spec.split('/')[0]);
    X.deps = depsOf(ctx, path);
    X.isNext = X.deps.has('next') || X.pkgs.has('next') || [...X.pkgs].some((p) => p.startsWith('next/'));
    X.isRemix = [...X.deps, ...X.pkgs].some((d) => d.startsWith('@remix-run/') || d === '@react-router/dev');
    X.jsxProject = X.deps.has('react') || X.deps.has('preact') || X.deps.has('react-native') || X.pkgs.has('react');
    X.jsxOk = /\.(jsx|tsx)$/.test(path) || (/\.[mc]?js$/.test(path) && X.jsxProject);
    X.isLocalSpec = (spec) => { try { return !!resolveJs(spec, path, ctx)?.file; } catch { return false; } };

    const exports = findExports(X);
    if (ext === '.vue' || ext === '.svelte' || ext === '.astro') {
      const base = path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '');
      if (!exports.some((e) => e.kind === 'component')) exports.unshift({ name: base.replace(/^\+/, ''), kind: 'component', line: 1 });
    }

    const routes = [];
    const fws = frameworksOf(X);
    const fr = fileRoutes(X);
    routes.push(...fr.routes);
    for (const f of fr.frameworks) fws.add(f);
    let mounts = [];
    if (!fr.routes.length) {
      const sr = serverRoutes(X);
      routes.push(...sr.routes);
      mounts = sr.mounts;
      if (X.pkgs.has('@nestjs/common') || /@Controller\s*\(/.test(X.code)) routes.push(...nestRoutes(X));
      if (/\bon(?:Request|Call)\s*\(/.test(X.code)) {
        const fb = firebaseRoutes(X);
        if (fb.length) { routes.push(...fb); fws.add('firebase'); }
      }
    }
    for (const r of routes) if (r.framework) fws.add(r.framework);
    // the offsets of route calls, so a router's .get('/x', h) is not also read as a client request
    X.routeAt = new Set();
    for (const recvName of new Set(routes.map((r) => r._recv).filter(Boolean))) {
      let mm;
      const rx = new RegExp(`(?<![\\w$.])${recvName.replace(/\$/g, '\\$')}\\s*\\.`, 'g');
      while ((mm = rx.exec(X.code))) X.routeAt.add(mm.index);
    }
    const requests = findRequests(X);
    const screens = [...fileScreens(X), ...codeScreens(X)];
    for (const s of screens) if (s.framework && s.framework !== 'react-router') fws.add(s.framework);

    const facts = { frameworks: [...fws].filter((f) => f !== 'react-router' && f !== 'vue-router').concat([...fws].filter((f) => f === 'react-router' || f === 'vue-router')) };
    const gp = /\.\s*setGlobalPrefix\s*\(\s*/.exec(X.code);
    const globalPrefix = gp ? lex.at.get(gp.index + gp[0].length)?.value : null;
    Object.defineProperty(facts, '_js', { value: { mounts, globalPrefix }, enumerable: false });
    return { imports, exports, routes, requests, screens, facts };
  },

  resolve(spec, fromPath, ctx) {
    return resolveJs(spec, fromPath, ctx);
  },

  link(files) {
    const parents = new Map();
    let globalPrefix = null;
    for (const f of files) {
      const h = f.facts?._js;
      if (!h) continue;
      if (h.globalPrefix) globalPrefix = h.globalPrefix;
      for (const mt of h.mounts || []) {
        if (!mt.spec) continue;
        const to = f.imports.find((i) => i.spec === mt.spec && i.to)?.to;
        if (!to || to === f.path) continue;
        if (!parents.has(to)) parents.set(to, []);
        parents.get(to).push({ from: f.path, prefix: mt.prefix, auth: mt.auth });
      }
    }
    const memo = new Map();
    const chain = (file, seen = new Set()) => {
      if (memo.has(file)) return memo.get(file);
      const p = (parents.get(file) || [])[0];
      if (!p || seen.has(file)) return { prefix: '', auth: false };
      seen.add(file);
      const up = chain(p.from, seen);
      const r = { prefix: joinRoute(up.prefix, p.prefix), auth: up.auth || p.auth };
      memo.set(file, r);
      return r;
    };
    for (const f of files) {
      if (parents.has(f.path)) {
        const { prefix, auth } = chain(f.path);
        for (const r of f.routes) {
          if (!r._recv) continue;
          r.path = joinRoute(prefix, r.path);
          if (auth) r.auth = true;
        }
      }
      if (globalPrefix) for (const r of f.routes) if (r.framework === 'nestjs') r.path = joinRoute(globalPrefix, r.path);
    }
  },
};
