// Ruby: require / require_relative / Gemfile gems / constant references, Rails routes (placed on the controller that
// answers them, with before_action auth), Sinatra and Grape routes, Net::HTTP / HTTParty / Faraday / RestClient
// requests, Rails views as screens.
import { joinRoute } from '../util.mjs';
import { lex, lineIndex, exprValue, cleanUrl, isUrlish, docAbove, pascalRefs, hide, cached, filesWith, singular, declIndex } from './_shared-text.mjs';

const LEX = { slash: false, hash: true, sq: 'string', interp: 'ruby', heredoc: 'ruby', rubyPercent: true, beginEnd: true, bt: 'string', dqMulti: true, sqMulti: true };
const STDLIB = new Set(['json', 'net/http', 'net/https', 'uri', 'set', 'date', 'time', 'fileutils', 'securerandom', 'digest', 'digest/md5', 'digest/sha1', 'digest/sha2', 'openssl', 'yaml', 'psych', 'csv', 'erb', 'logger', 'open-uri', 'pathname', 'tempfile', 'tmpdir', 'optparse', 'benchmark', 'socket', 'base64', 'stringio', 'ostruct', 'English', 'pp', 'forwardable', 'singleton', 'observer', 'timeout', 'zlib', 'bigdecimal', 'bigdecimal/util', 'open3', 'shellwords', 'io/console', 'etc', 'find', 'monitor', 'thread', 'weakref', 'objspace', 'ripper', 'coverage', 'irb', 'rbconfig', 'delegate', 'abbrev', 'cgi', 'net/smtp', 'net/ftp', 'resolv', 'ipaddr', 'matrix', 'prime', 'racc', 'readline', 'strscan', 'syslog', 'win32ole', 'drb', 'rdoc', 'mkmf', 'fiddle', 'expect', 'pstore', 'nkf', 'kconv', 'securerandom', 'rubygems', 'bundler', 'bundler/setup', 'test/unit', 'minitest', 'minitest/autorun']);
const GEM_ALIAS = { active_support: 'activesupport', active_record: 'activerecord', action_controller: 'actionpack', action_dispatch: 'actionpack', action_view: 'actionview', active_model: 'activemodel', action_mailer: 'actionmailer', active_job: 'activejob', action_cable: 'actioncable', active_storage: 'activestorage', rails: 'rails' };
const AUTH_FILTER = /authenticat|require_(login|user|admin|auth|signin|sign_in|logged)|logged_in|login_required|signed_in|ensure_(user|login|signed|authenticated|admin|logged)|authoriz|check_(user|login|admin|auth)|verify_(user|token|jwt|api_key|authenticity_token_or)|current_user|admin_only|restrict_access|doorkeeper_authorize|http_basic_authenticate|validate_(token|session|user)/i;
const VERB_RE = /^(get|post|put|patch|delete|match|options|head)$/;

/** do/end blocks from blanked Ruby code: [{ kw, at, head: { s, e }, e }] where e is the index of 'end'. */
export function rubyBlocks(code) {
  const out = [];
  const stack = [];
  const re = /(?<![\w.:$@])(do|end|class|module|def|if|unless|while|until|case|begin|for)(?![\w?!:])/g;
  let m;
  let loopLine = -1;
  while ((m = re.exec(code))) {
    const kw = m[1];
    const ls = code.lastIndexOf('\n', m.index - 1) + 1;
    const before = code.slice(ls, m.index);
    if (kw === 'end') {
      if (/[:.]\s*$/.test(before)) continue;
      const b = stack.pop();
      if (b) { b.e = m.index; out.push(b); }
      continue;
    }
    if (kw === 'do') {
      if (loopLine === ls) { loopLine = -1; continue; }
      stack.push({ kw, at: m.index, head: { s: ls, e: m.index }, parent: stack[stack.length - 1] || null });
      continue;
    }
    if (/^(if|unless|while|until|for)$/.test(kw)) {
      if (!/^\s*$|(?:=|\(|,|\|\||&&|\breturn|\bthen|\belse|<<|\?|:)\s*$/.test(before)) continue;   // modifier form
      if (/^(while|until|for)$/.test(kw)) loopLine = ls;
    }
    if (kw === 'def') {
      const rest = code.slice(m.index, code.indexOf('\n', m.index) < 0 ? code.length : code.indexOf('\n', m.index));
      if (/^def\s+[\w.?!=\[\]+\-*/<>]+\s*(\([^)]*\))?\s*=(?!=)/.test(rest)) continue;   // endless def
    }
    if (kw === 'class' && /^class\s*<</.test(code.slice(m.index, m.index + 10)) === false && !/^class\s+[A-Z]/.test(code.slice(m.index, m.index + 40))) continue;
    if (kw === 'module' && !/^module\s+[A-Z]/.test(code.slice(m.index, m.index + 40))) continue;
    stack.push({ kw, at: m.index, head: { s: ls, e: m.index }, parent: stack[stack.length - 1] || null });
  }
  return out.sort((a, b) => a.at - b.at);
}

/** Innermost block containing index i, found by binary search plus a walk up the parents. */
function innermostFn(blocks) {
  const starts = blocks.map((b) => b.at);
  return (i) => {
    let lo = 0, hi = starts.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (starts[mid] < i) lo = mid + 1; else hi = mid; }
    for (let b = blocks[lo - 1]; b; b = b.parent) if (b.at < i && i < (b.e ?? Infinity)) return b;
    return null;
  };
}
const ancestors = (b) => { const out = []; for (let p = b; p; p = p.parent) out.push(p); return out; };

/** Split Ruby call arguments in [s, e) at top-level commas. */
function splitTop(code, s, e) {
  const out = [];
  let depth = 0, start = s;
  const add = (a, b) => { while (a < b && /\s/.test(code[a])) a++; while (b > a && /\s/.test(code[b - 1])) b--; if (b > a) out.push({ s: a, e: b }); };
  for (let i = s; i < e; i++) {
    const c = code[i];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (c === ',' && depth === 0) { add(start, i); start = i + 1; }
  }
  add(start, e);
  return out;
}

/** Ruby value of an argument: string / symbol -> string, array -> list, else raw text. */
function rbValue(src, a) {
  const t = src.code.slice(a.s, a.e).trim();
  const l = src.litAt(a.s);
  if (l && l.s === a.s && l.e >= a.e - 1) {
    if (/^%[wi]/.test(t)) return l.v.trim().split(/\s+/).filter(Boolean);
    return l.v;
  }
  if (/^:\w+[?!]?$/.test(t)) return t.slice(1);
  if (/^:["']/.test(t)) return src.litAt(a.s + 1)?.v ?? t;
  if (/^\[/.test(t)) return splitTop(src.code, a.s + 1, a.e - 1).map((x) => rbValue(src, x)).flat();
  return t;
}

/** Positional args and keyword args of a call whose arguments span [s, e). */
function rbArgs(src, s, e) {
  const pos = [], kw = new Map();
  for (const a of splitTop(src.code, s, e)) {
    const t = src.code.slice(a.s, a.e);
    const km = /^(\w+):\s+(?!:)|^(\w+):(?=[\s'"[%:\w-])/.exec(t);
    const hm = /^:(\w+)\s*=>\s*/.exec(t);
    const sm = /^(['"]).*?\1\s*=>\s*/.exec(src.text.slice(a.s, a.e));
    if (km && !/^\w+::/.test(t)) { const k = km[1] || km[2]; kw.set(k, rbValue(src, { s: a.s + km[0].length, e: a.e })); }
    else if (hm) kw.set(hm[1], rbValue(src, { s: a.s + hm[0].length, e: a.e }));
    else if (sm) { const l = src.litAt(a.s); kw.set('=>', { key: l?.v, value: rbValue(src, { s: a.s + sm[0].length, e: a.e }) }); }
    else pos.push(rbValue(src, a));
  }
  return { pos, kw };
}

/** Logical statements: a line, joined with the next while it ends in ',' '\' '(' or an operator. */
function statements(code) {
  const out = [];
  const lines = code.split('\n');
  let off = 0, cur = null;
  for (const l of lines) {
    if (cur) cur.e = off + l.length; else cur = { s: off, e: off + l.length };
    off += l.length + 1;
    if (/(,|\\|\(|\[|\{|=>|\|\||&&)\s*$/.test(l) && !/\bdo\s*(\|[^|]*\|)?\s*$/.test(l)) continue;
    out.push(cur);
    cur = null;
  }
  if (cur) out.push(cur);
  return out;
}

function gemfileGems(ctx, from) {
  const p = ctx.nearest(from, 'Gemfile');
  if (!p) return new Set();
  return cached(ctx, 'gemfile:' + p, () => new Set([...(ctx.read(p) || '').matchAll(/^\s*gem\s+['"]([\w.-]+)['"]/gm)].map((m) => m[1])));
}

function libFiles(ctx) {
  return cached(ctx, 'rb:lib', () => {
    const m = new Map();
    for (const p of filesWith(ctx, ['.rb'])) {
      const k = p.indexOf('lib/');
      if (k === 0 || (k > 0 && p[k - 1] === '/')) { const rel = p.slice(k + 4).replace(/\.rb$/, ''); if (!m.has(rel)) m.set(rel, p); }
    }
    return m;
  });
}

const cleanScope = (p) => String(p || '').replace(/\([^)]*\)/g, '').replace(/\*(\w+)/g, '*');

export default {
  id: 'ruby',
  exts: ['.rb', '.erb', '.rake', '.gemspec', '.ru'],
  filenames: ['Gemfile', 'Rakefile', 'Guardfile', 'Capfile'],

  extract(file, ctx) {
    if (file.path.endsWith('.erb')) return extractErb(file);
    const src = lex(file.text, LEX);
    const { code, text, lineOf } = src;
    const imports = [], exports = [], routes = [], requests = [], screens = [];
    const frameworks = new Set();
    const base = file.path.slice(file.path.lastIndexOf('/') + 1);

    // ---- imports
    if (base === 'Gemfile' || base.endsWith('.gemspec')) {
      for (const m of code.matchAll(/(^|\n)[ \t]*(?:gem|\w+\.add_(?:runtime_|development_)?dependency)\s*\(?\s*(?=['"])/g)) {
        const l = src.litAt(m.index + m[0].length);
        if (l) imports.push({ spec: 'gem:' + l.v, line: lineOf(l.s) });
      }
    }
    for (const m of code.matchAll(/(?<![\w.])(require_relative|require|load|autoload)\s*\(?\s*(?::\w+\s*,\s*)?(?=['"])/g)) {
      const l = src.litAt(m.index + m[0].length);
      if (!l) continue;
      imports.push({ spec: m[1] === 'require_relative' ? './' + l.v.replace(/^\.\//, '') : l.v, line: lineOf(m.index) });
    }
    const gems = imports.filter((i) => i.spec.startsWith('gem:')).map((i) => i.spec.slice(4));
    if (gems.includes('rails') || /\bRails\.application\b|<\s*(ApplicationController|ApplicationRecord|ActiveRecord::Base|ActionController::(Base|API))\b/.test(code)) frameworks.add('rails');
    if (gems.includes('sinatra') || /require\s+['"]sinatra/.test(text) || /<\s*Sinatra::(Base|Application)\b/.test(code)) frameworks.add('sinatra');
    if (gems.includes('sidekiq') || /\bSidekiq::(Worker|Job|Web)\b|include\s+Sidekiq/.test(code)) frameworks.add('sidekiq');
    if (gems.includes('grape') || /<\s*Grape::API\b/.test(code)) frameworks.add('grape');

    // constant references -> the single file declaring that class/module (Zeitwerk-style autoloading)
    const index = declIndex(ctx, 'rb', ['.rb'], /^[ \t]*(?:class|module)\s+(?:[A-Z]\w*::)*([A-Z]\w*)/m);
    const local = new Set([...code.matchAll(/\b(?:class|module)\s+(?:[A-Z]\w*::)*([A-Z]\w*)/g)].map((m) => m[1]));
    if (index) {
      for (const [name, at] of pascalRefs(code)) {
        if (local.has(name)) continue;
        const files = index.get(name);
        if (files?.length === 1 && files[0] !== file.path) imports.push({ spec: 'const:' + name, line: lineOf(at) });
      }
    }

    // ---- blocks, exports
    const blocks = rubyBlocks(code);
    const innermost = innermostFn(blocks);
    const enclosing = (i, kinds) => ancestors(innermost(i)).filter((b) => b.e != null && (!kinds || kinds.includes(b.kw)));
    for (const b of blocks) {
      if (b.kw !== 'class' && b.kw !== 'module') continue;
      const m = /^(?:class|module)\s+((?:[A-Z]\w*::)*([A-Z]\w*))/.exec(code.slice(b.at, b.at + 200));
      if (!m) continue;
      if (enclosing(b.at, ['def']).length) continue;
      exports.push({ name: m[2], kind: b.kw === 'class' ? 'class' : 'type', line: lineOf(b.at), doc: docAbove(text, b.at, { hash: true }) });
    }
    for (const b of blocks) {
      if (b.kw !== 'def' || enclosing(b.at, ['class', 'module', 'def', 'do']).length) continue;
      const m = /^def\s+(?:self\.)?([\w?!]+)/.exec(code.slice(b.at, b.at + 100));
      if (m) exports.push({ name: m[1], kind: 'function', line: lineOf(b.at), doc: docAbove(text, b.at, { hash: true }) });
    }
    exports.sort((a, b) => a.line - b.line);

    // ---- controllers: filters and actions (used by link)
    let ctrl = null;
    const cm = /(?:^|\n)[ \t]*class\s+((?:[A-Z]\w*::)*[A-Z]\w*Controller)\s*<\s*((?:::)?[A-Z][\w:]*)/.exec(code);
    if (cm) {
      const filters = [];
      for (const m of code.matchAll(/(?:^|\n)[ \t]*(prepend_before_action|before_action|before_filter|skip_before_action|skip_before_filter|http_basic_authenticate_with|append_before_action)\b([^\n]*)/g)) {
        const s = m.index + m[0].length - m[2].length;
        const args = rbArgs(src, s, s + m[2].length);
        const kind = /^skip/.test(m[1]) ? 'skip' : 'before';
        let names = args.pos.filter((x) => typeof x === 'string');
        if (m[1] === 'http_basic_authenticate_with') names = ['http_basic_authenticate_with'];
        if (!names.length && /->|\bdo\b|\{/.test(m[2])) names = [m[2]];
        const only = args.kw.has('only') ? [].concat(args.kw.get('only')) : null;
        const except = args.kw.has('except') ? [].concat(args.kw.get('except')) : [];
        filters.push({ kind, names, only, except });
      }
      const defs = {};
      for (const m of code.matchAll(/(?:^|\n)[ \t]*def\s+([\w?!]+)/g)) if (!(m[1] in defs)) defs[m[1]] = lineOf(m.index + (m[0][0] === '\n' ? 1 : 0));
      const ns = enclosing(cm.index + 1, ['module']).map((b) => /^module\s+([\w:]+)/.exec(code.slice(b.at, b.at + 100))?.[1]).filter(Boolean);
      ctrl = { name: [...ns, cm[1]].join('::'), parent: cm[2].replace(/^::/, ''), filters, defs, line: lineOf(cm.index + (cm[0][0] === '\n' ? 1 : 0)) };
    }

    // ---- Rails routes
    const isRoutes = /(^|\/)config\/routes(\.rb|\/.*\.rb)$/.test(file.path) || /\.routes\.draw\b/.test(code);
    if (isRoutes) {
      frameworks.add('rails');
      railsRoutes(src, blocks, routes);
    }

    // ---- Sinatra / Grape
    if (frameworks.has('sinatra') || frameworks.has('grape')) {
      const grape = frameworks.has('grape');
      const classPrefix = (() => {
        const parts = [];
        const pm = /(?:^|\n)[ \t]*prefix\s*\(?\s*(?::(\w+)|['"]([^'"]*)['"])/.exec(text);
        if (pm) parts.push(pm[1] || pm[2]);
        const vm = /(?:^|\n)[ \t]*version\s+['"]([^'"]+)['"][^\n]*using:\s*:path/.exec(text);
        if (vm) parts.push(vm[1]);
        return joinRoute(...parts);
      })();
      const classAuth = grape && /(?:^|\n)[ \t]*before\s*(?:do|\{)[^}]*?authenticat/.test(code.replace(/\n[ \t]*end\b/, '}')) ? true : null;
      for (const st of statements(code)) {
        const t = code.slice(st.s, st.e);
        const m = /^\s*(get|post|put|patch|delete|options|head)\b\s*\(?\s*/.exec(t);
        if (!m) continue;
        if (!/\b(do|\{)\s*(\|[^|]*\|)?\s*$/.test(t) && !/\bdo\b|\{/.test(t)) continue;
        const l = src.litAt(st.s + m[0].length);
        const sym = /^:(\w+)/.exec(t.slice(m[0].length));
        let p = l ? l.v : sym ? sym[1] : '';
        if (!grape && !l) continue;
        const frames = enclosing(st.s, ['do']).reverse();
        const parts = [];
        for (const f of frames) {
          const h = code.slice(f.head.s, f.head.e);
          const fm = /^\s*(namespace|resource|resources|group|segment|route_param|scope)\s*\(?\s*(?::(\w+)|(?=['"]))/.exec(h);
          if (!fm) continue;
          const v = fm[2] || src.litAt(f.head.s + fm[0].length)?.v || '';
          parts.push(fm[1] === 'route_param' ? ':' + v : v);
        }
        const path = joinRoute(grape ? classPrefix : '', ...parts, p);
        routes.push({ method: m[1].toUpperCase(), path, line: lineOf(st.s + m[0].length - m[0].trimStart().length + (t.length - t.trimStart().length)), auth: classAuth, framework: grape ? 'grape' : 'sinatra' });
      }
    }

    // ---- requests
    const uriVars = new Map();
    for (const m of code.matchAll(/(?:^|\n)[ \t]*(@?\w+)\s*=\s*URI(?:\.parse)?\s*\(\s*/g)) {
      const e = code.indexOf(')', m.index + m[0].length);
      const v = exprValue(src, m.index + m[0].length, e < 0 ? m.index + m[0].length : e);
      if (v) uriVars.set(m[1], v);
    }
    const argText = (s) => {
      // the first argument expression after an opening paren / space
      let e = s, depth = 0;
      while (e < code.length) {
        const c = code[e];
        if (c === '(' || c === '[' || c === '{') depth++;
        else if (c === ')' || c === ']' || c === '}') { if (!depth) break; depth--; }
        else if ((c === ',' || c === '\n') && !depth) break;
        e++;
      }
      return { s, e };
    };
    const urlOf = (a) => {
      const t = code.slice(a.s, a.e).trim();
      const um = /^URI(?:\.parse)?\s*\(/.exec(t);
      if (um) { const inner = a.s + (code.slice(a.s, a.e).length - code.slice(a.s, a.e).trimStart().length) + um[0].length; return exprValue(src, inner, a.e - 1); }
      if (/^@?\w+$/.test(t) && uriVars.has(t)) return uriVars.get(t);
      return exprValue(src, a.s, a.e);
    };
    const addReq = (method, s, at, client, { urlish = false, prefix = '' } = {}) => {
      const a = argText(s);
      let v = urlOf(a);
      if (v != null && prefix && !/^https?:/.test(v)) v = prefix.replace(/\/+$/, '') + (v.startsWith('/') ? v : '/' + v);
      const url = cleanUrl(v);
      if (!url || (urlish && !isUrlish(url))) return;
      requests.push({ method, url, line: lineOf(at), client });
    };
    for (const m of code.matchAll(/\bNet::HTTP\.(get|get_response|post|post_form|put|patch|delete)\s*\(?\s*/g)) addReq(m[1].replace(/_.*$/, '').toUpperCase(), m.index + m[0].length, m.index, 'net/http');
    for (const m of code.matchAll(/\bNet::HTTP::(Get|Post|Put|Patch|Delete|Head)\.new\s*\(?\s*/g)) addReq(m[1].toUpperCase(), m.index + m[0].length, m.index, 'net/http');
    const httpartyBase = /\bbase_uri\s+['"]([^'"]+)['"]/.exec(text)?.[1] || '';
    for (const m of code.matchAll(/(?<![\w:])(HTTParty|RestClient|Faraday|Typhoeus|HTTP|Excon)\.(get|post|put|patch|delete|head)\s*\(?\s*/g)) addReq(m[2].toUpperCase(), m.index + m[0].length, m.index, m[1].toLowerCase());
    if (/include\s+HTTParty/.test(code)) {
      for (const m of code.matchAll(/(?<![\w.])(?:self\.class\.|self\.)?(get|post|put|patch|delete)\s*\(\s*(?=['"])/g)) addReq(m[1].toUpperCase(), m.index + m[0].length, m.index, 'httparty', { urlish: true, prefix: httpartyBase });
    }
    const faradayBase = /Faraday\.new\s*\(?\s*(?:url:\s*)?['"]([^'"]+)['"]/.exec(text)?.[1] || '';
    for (const m of code.matchAll(/(?<![\w@])(@?\w{0,40}?(?:conn|connection|faraday|client|http|api)\w{0,40})\.(get|post|put|patch|delete)\s*\(?\s*(?=['"])/gi)) {
      if (/^(HTTParty|RestClient|Faraday|Typhoeus|HTTP|Excon)$/.test(m[1])) continue;
      addReq(m[2].toUpperCase(), m.index + m[0].length, m.index, 'faraday', { urlish: true, prefix: /faraday|conn/i.test(m[1]) || /Faraday/.test(code) ? faradayBase : '' });
    }
    for (const m of code.matchAll(/\bRestClient::Request\.execute\s*\(/g)) {
      const close = code.indexOf(')', m.index);
      const args = rbArgs(src, m.index + m[0].length, close < 0 ? code.length : close);
      const url = args.kw.get('url');
      if (typeof url === 'string') requests.push({ method: String(args.kw.get('method') || 'ANY').toUpperCase(), url, line: lineOf(m.index), client: 'rest-client' });
    }

    const facts = { frameworks: [...frameworks].sort() };
    if (ctrl) hide(facts, '_ctrl', ctrl);
    return { imports, exports, routes, requests, screens, facts };
  },

  resolve(spec, fromPath, ctx) {
    if (spec.startsWith('gem:')) return { pkg: spec };
    if (spec.startsWith('const:')) {
      const files = declIndex(ctx, 'rb', ['.rb'], /^[ \t]*(?:class|module)\s+(?:[A-Z]\w*::)*([A-Z]\w*)/m)?.get(spec.slice(6));
      return files?.length === 1 ? { file: files[0] } : null;
    }
    if (spec.startsWith('partial:')) {
      const name = spec.slice(8);
      const viewsRoot = fromPath.includes('app/views/') ? fromPath.slice(0, fromPath.indexOf('app/views/') + 10) : ctx.dirname(fromPath) + '/';
      const rel = name.includes('/') ? name : ctx.dirname(fromPath).slice(viewsRoot.length) + '/' + name;
      const dir = ctx.dirname(rel), b = rel.slice(rel.lastIndexOf('/') + 1);
      const stem = viewsRoot + (dir ? dir + '/' : '') + '_' + b;
      const f = ctx.firstExisting(['.html.erb', '.erb', '.html.haml', '.html.slim', '.turbo_stream.erb'].map((x) => ctx.join(stem + x)).filter(Boolean));
      return f ? { file: f } : null;
    }
    if (spec.startsWith('./') || spec.startsWith('../')) {
      const p = ctx.join(ctx.dirname(fromPath), spec);
      if (p == null) return null;
      const f = ctx.firstExisting([p.endsWith('.rb') ? p : p + '.rb', p]);
      return f ? { file: f } : null;
    }
    const lf = libFiles(ctx).get(spec.replace(/\.rb$/, ''));
    if (lf) return { file: lf };
    if (STDLIB.has(spec) || STDLIB.has(spec.split('/')[0])) return null;
    const gems = gemfileGems(ctx, fromPath);
    const first = spec.split('/')[0];
    for (const c of [spec, spec.replace(/\//g, '-'), first, first.replace(/_/g, '-'), GEM_ALIAS[first]]) if (c && gems.has(c)) return { pkg: 'gem:' + c };
    return { pkg: 'gem:' + (GEM_ALIAS[first] || first) };
  },

  link(files, ctx, all) {
    const ctrlByName = new Map();
    for (const f of files) {
      const c = f.facts?._ctrl;
      if (!c) continue;
      ctrlByName.set(c.name, f);
      const short = c.name.split('::').pop();
      if (!ctrlByName.has(short)) ctrlByName.set(short, f);
    }
    const byPath = new Map(all.map((f) => [f.path, f]));
    const authFor = (cf, action) => {
      // walk the inheritance chain, oldest ancestor first
      const chain = [];
      let cur = cf, guard = 0, known = false;
      while (cur && guard++ < 8) {
        chain.unshift(cur.facts._ctrl);
        const parent = cur.facts._ctrl.parent;
        if (/^ActionController::(Base|API)$/.test(parent)) { known = true; break; }
        cur = ctrlByName.get(parent) || ctrlByName.get(parent.split('::').pop());
      }
      let state = null;
      for (const c of chain) {
        for (const flt of c.filters) {
          if (flt.only && !flt.only.includes(action)) continue;
          if (flt.except.includes(action)) continue;
          if (!flt.names.some((n) => AUTH_FILTER.test(n))) continue;
          state = flt.kind === 'skip' ? false : true;
        }
      }
      if (state != null) return state;
      return known ? false : null;
    };
    const screenSeen = new Set();
    for (const f of files) {
      if (!f.routes.some((r) => r._ctrl)) continue;
      const root = f.path.replace(/config\/routes(\.rb|\/.*\.rb)$/, '');
      const keep = [];
      for (const r of f.routes) {
        if (!r._ctrl) { keep.push(r); continue; }
        const cpath = root + 'app/controllers/' + r._ctrl + '_controller.rb';
        const cf = byPath.get(cpath);
        if (cf && cf.facts?._ctrl) {
          const c = cf.facts._ctrl;
          r.line = c.defs[r._action] || c.line;
          if (r.auth !== true) { const a = authFor(cf, r._action); if (a != null) r.auth = a; }
          cf.routes.push(r);
        } else keep.push(r);
        if (r.method === 'GET' && r._action) {
          for (const ext of ['.html.erb', '.html.haml', '.html.slim', '.erb', '.haml', '.slim', '.html.slim', '.json.jbuilder']) {
            const vf = byPath.get(root + 'app/views/' + r._ctrl + '/' + r._action + ext);
            if (!vf || ext === '.json.jbuilder') continue;
            const key = vf.path + '|' + r.path;
            if (screenSeen.has(key)) break;
            screenSeen.add(key);
            vf.screens.push({ route: r.path, name: r._ctrl + '/' + r._action, line: 1, framework: 'rails' });
            break;
          }
        }
      }
      f.routes.length = 0;
      f.routes.push(...keep);
    }
  },
};

function railsRoutes(src, blocks, routes) {
  const { code, lineOf } = src;
  const innermost = innermostFn(blocks);
  const memo = new Map();
  const headCall = (b) => {
    if (!memo.has(b)) memo.set(b, headCallRaw(b));
    return memo.get(b);
  };
  const headCallRaw = (b) => {
    const h = code.slice(b.head.s, b.head.e);
    const m = /^\s*([\w.]+)\s*\(?\s*/.exec(h);
    if (!m) return null;
    let e = b.head.e;
    while (e > b.head.s && /[\s)]/.test(code[e - 1])) e--;
    if (code[b.head.e - 1] === ')' || /\)\s*$/.test(h)) e = b.head.s + h.lastIndexOf(')');
    return { name: m[1], args: rbArgs(src, b.head.s + m[0].length, Math.max(b.head.s + m[0].length, e)) };
  };
  const contextAt = (i) => {
    const c = { path: '', module: '', controller: null, auth: false, resBase: null, resName: null, singularRes: false };
    for (const b of ancestors(innermost(i)).reverse()) {
      if (b.kw !== 'do' || b.e == null) continue;
      const h = headCall(b);
      if (!h) continue;
      const first = h.args.pos[0];
      const name = Array.isArray(first) ? first[0] : first;
      switch (h.name) {
        case 'namespace': c.path = joinRoute(c.path, h.args.kw.get('path') ?? name); c.module += (h.args.kw.get('module') ?? name) + '/'; c.controller = null; c.resBase = null; break;
        case 'scope': {
          const p = h.args.kw.get('path') ?? (typeof name === 'string' && !/^:?\w+$/.test(name) || (typeof first === 'string' && h.args.pos.length) ? name : null);
          if (p != null) c.path = joinRoute(c.path, cleanScope(p));
          if (h.args.kw.has('module')) c.module += h.args.kw.get('module') + '/';
          if (h.args.kw.has('controller')) c.controller = h.args.kw.get('controller');
          break;
        }
        case 'resources': case 'resource': {
          const segName = h.args.kw.get('path') ?? name;
          c.resBase = joinRoute(c.path, segName);
          c.resName = String(name);
          c.singularRes = h.name === 'resource';
          c.controller = c.module + (h.args.kw.get('controller') ?? (h.name === 'resource' ? name + 's' : name));
          c.path = h.name === 'resource' ? c.resBase : joinRoute(c.resBase, ':' + singular(String(name)) + '_id');
          break;
        }
        case 'member': if (c.resBase) c.path = c.singularRes ? c.resBase : joinRoute(c.resBase, ':id'); break;
        case 'collection': if (c.resBase) c.path = c.resBase; break;
        case 'controller': c.controller = c.module + name; break;
        case 'authenticate': case 'authenticated': c.auth = true; break;
        case 'devise_scope': c.controller = null; break;
        default: break;
      }
    }
    return c;
  };
  const add = (method, path, line, ctrl, action, auth, extra = {}) => {
    const r = { method, path, line, auth: auth ? true : null, framework: 'rails', ...extra };
    if (ctrl && action) { r.handler = ctrl + '#' + action; hide(r, '_ctrl', ctrl); hide(r, '_action', action); }
    routes.push(r);
  };
  for (const st of statements(code)) {
    const t = code.slice(st.s, st.e);
    const m = /^\s*(get|post|put|patch|delete|match|options|head|root|resources|resource|devise_for|mount)\b\s*\(?\s*/.exec(t);
    if (!m) continue;
    const kw = m[1];
    let argEnd = st.e;
    const dm = /\s(do)\s*(\|[^|]*\|)?\s*$/.exec(t);
    if (dm) argEnd = st.s + dm.index;
    const args = rbArgs(src, st.s + m[0].length, argEnd);
    const c = contextAt(st.s);
    const line = lineOf(st.s + (t.length - t.trimStart().length));
    if (VERB_RE.test(kw)) {
      let path = args.pos[0];
      let to = args.kw.get('to');
      const hashForm = args.kw.get('=>');
      if (hashForm) { path = hashForm.key; to = hashForm.value; }
      let action = null, ctrl = null;
      if (typeof to === 'string' && to.includes('#')) { const [cc, aa] = to.split('#'); ctrl = c.module + cc; action = aa; }
      else if (typeof to === 'string' && /^\w+$/.test(to)) action = to;
      if (args.kw.has('action')) action = args.kw.get('action');
      if (args.kw.has('controller')) ctrl = c.module + args.kw.get('controller');
      if (path == null && typeof args.pos[0] === 'undefined') continue;
      if (typeof path !== 'string') continue;
      const isSym = /^:/.test(code.slice(st.s + m[0].length, st.s + m[0].length + 2).trim());
      if (!action && (isSym || c.controller) && /^[\w]+$/.test(path)) action = path;
      if (!ctrl) ctrl = c.controller;
      if (!ctrl && !to && /^\/?[\w]+\/[\w]+$/.test(path)) { const [cc, aa] = path.replace(/^\//, '').split('/'); ctrl = c.module + cc; action = action || aa; }
      let methods = [kw.toUpperCase()];
      if (kw === 'match') {
        const via = args.kw.get('via');
        methods = via == null || via === 'all' ? ['ANY'] : [].concat(via).map((x) => String(x).toUpperCase());
      }
      const full = joinRoute(c.path, cleanScope(path));
      for (const meth of methods) add(meth, full, line, ctrl, action, c.auth);
      continue;
    }
    if (kw === 'root') {
      let to = args.kw.get('to') ?? args.pos[0];
      if (typeof to !== 'string') continue;
      const [cc, aa] = to.includes('#') ? to.split('#') : [c.controller, to];
      add('GET', joinRoute(c.path, '/'), line, cc ? (to.includes('#') ? c.module + cc : cc) : null, aa || 'index', c.auth);
      continue;
    }
    if (kw === 'resources' || kw === 'resource') {
      const only = args.kw.has('only') ? [].concat(args.kw.get('only')) : null;
      const except = args.kw.has('except') ? [].concat(args.kw.get('except')) : [];
      const names = args.pos.flat().filter((x) => typeof x === 'string');
      for (const name of names) {
        const plural = kw === 'resources';
        const resBase = joinRoute(c.path, args.kw.get('path') ?? name);
        const ctrl = c.module + (args.kw.get('controller') ?? (plural ? name : name + 's'));
        const id = ':' + (args.kw.get('param') ?? 'id');
        const acts = plural
          ? [['index', 'GET', ''], ['create', 'POST', ''], ['new', 'GET', '/new'], ['edit', 'GET', '/' + id + '/edit'], ['show', 'GET', '/' + id], ['update', 'PATCH', '/' + id], ['update', 'PUT', '/' + id], ['destroy', 'DELETE', '/' + id]]
          : [['show', 'GET', ''], ['create', 'POST', ''], ['new', 'GET', '/new'], ['edit', 'GET', '/edit'], ['update', 'PATCH', ''], ['update', 'PUT', ''], ['destroy', 'DELETE', '']];
        for (const [action, meth, suffix] of acts) {
          if (only && !only.includes(action)) continue;
          if (except.includes(action)) continue;
          add(meth, joinRoute(resBase, suffix), line, ctrl, action, c.auth);
        }
      }
      continue;
    }
    if (kw === 'devise_for') {
      for (const name of args.pos.flat().filter((x) => typeof x === 'string')) {
        const b = joinRoute(c.path, args.kw.get('path') ?? name);
        for (const [meth, suffix, ctl, act] of [['GET', '/sign_in', 'sessions', 'new'], ['POST', '/sign_in', 'sessions', 'create'], ['DELETE', '/sign_out', 'sessions', 'destroy'], ['GET', '/sign_up', 'registrations', 'new'], ['POST', '', 'registrations', 'create'], ['GET', '/password/new', 'passwords', 'new'], ['POST', '/password', 'passwords', 'create']]) {
          const r = { method: meth, path: joinRoute(b, suffix), line, handler: 'devise/' + ctl + '#' + act, auth: false, framework: 'rails' };
          routes.push(r);
        }
      }
      continue;
    }
    if (kw === 'mount') {
      const hashForm = args.kw.get('=>');
      const at = args.kw.get('at') ?? (hashForm ? null : null);
      const mm = /^\s*mount\s+([\w:]+(?:\.\w+)?)\s*(?:=>\s*['"]([^'"]+)['"])?/.exec(src.text.slice(st.s, st.e));
      const p = at ?? mm?.[2];
      if (p) routes.push({ method: 'ANY', path: joinRoute(c.path, p, '*'), line, handler: mm?.[1], auth: c.auth ? true : null, framework: 'rails' });
    }
  }
}

/** ERB templates: partials they render. */
function extractErb(file) {
  const text = file.text;
  const lineOf = lineIndex(text);
  const imports = [];
  for (const m of text.matchAll(/<%=?[^%]*?\brender\s*\(?\s*(?:partial:\s*)?['"]([\w/]+)['"]/g)) imports.push({ spec: 'partial:' + m[1], line: lineOf(m.index) });
  return { imports, exports: [], routes: [], requests: [], screens: [], facts: { frameworks: /(^|\/)app\/views\//.test(file.path) ? ['rails'] : [] } };
}
