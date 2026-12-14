// JVM languages (Java, Kotlin, Scala, Groovy): package/import resolution by class name, Spring / JAX-RS / Micronaut /
// Ktor routes, RestTemplate / WebClient / OkHttp / Retrofit / Feign / Ktor-client requests, Android screens.
import { joinRoute, normRoute } from '../util.mjs';
import { lex, closeOf, argsOf, namedArg, chainEnd, exprValue, cleanUrl, isUrlish, docAbove, depthTracker, pascalRefs, verb, hide, cached, filesWith } from './_shared-text.mjs';

const EXTS = ['.java', '.kt', '.kts', '.scala', '.groovy'];
const LEX = {
  java: { sq: 'char', triple: ['"""'] },
  kotlin: { sq: 'char', triple: ['"""'], tripleEscape: false, interp: 'dollar', nested: true },
  scala: { sq: 'char', triple: ['"""'], tripleEscape: false, interp: 'dollar', nested: true },
  groovy: { sq: 'string', triple: ['"""', "'''"], interp: 'dollar' },
};
const dialect = (p) => (/\.kts?$/.test(p) ? 'kotlin' : p.endsWith('.scala') ? 'scala' : p.endsWith('.groovy') ? 'groovy' : 'java');

const STD = /^(java|javax\.(?:annotation|swing|crypto|net|xml|sql|naming|management|imageio|sound|print|script|security|tools|lang|accessibility|rmi)|kotlin|scala|groovy|android|dalvik|sun|jdk|org\.w3c|org\.xml|org\.ietf|com\.sun)(\.|$)/;
const MODIFIER = /^(public|private|protected|static|final|abstract|open|override|suspend|internal|inline|operator|synchronized|default|native|data|sealed|enum|inner|value|lateinit|const|strictfp|transient|volatile|infix|tailrec|external|implicit|lazy|case|annotation|actual|expect)\b/;
const SPRING_MAP = { GetMapping: 'GET', PostMapping: 'POST', PutMapping: 'PUT', PatchMapping: 'PATCH', DeleteMapping: 'DELETE', RequestMapping: null };
const MICRONAUT_MAP = { Get: 'GET', Post: 'POST', Put: 'PUT', Patch: 'PATCH', Delete: 'DELETE', Head: 'HEAD', Options: 'OPTIONS' };
const JAXRS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);
const AUTH_ANN = /^(PreAuthorize|PostAuthorize|Secured|RolesAllowed|Authenticated|RequiresAuthentication|RequiresRoles|RequiresPermissions|IsAuthenticated)$/;
const ANON_ANN = /^(PermitAll|AnonymousAllowed|Anonymous)$/;
const ANDROID_BASE = /^(AppCompatActivity|ComponentActivity|FragmentActivity|Activity|ListActivity|PreferenceActivity|Fragment|DialogFragment|BottomSheetDialogFragment|PreferenceFragmentCompat|ListFragment|AppCompatDialogFragment)$/;

function jvmIndex(ctx) {
  return cached(ctx, 'jvm:index', () => {
    const fq = new Map(), byPkg = new Map(), pkgOf = new Map();
    for (const p of filesWith(ctx, EXTS)) {
      const t = ctx.read(p);
      if (!t || t.length > 1_500_000) continue;
      const pkg = /^\s*package\s+([\w.]+)/m.exec(t)?.[1] || '';
      pkgOf.set(p, pkg);
      const names = new Set();
      const base = p.slice(p.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '');
      if (/^[A-Z]/.test(base)) names.add(base);
      for (const m of t.matchAll(/^[ \t]*(?:(?:public|protected|internal|abstract|final|open|sealed|data|enum|annotation|inner|value|static|case|implicit|strictfp)\s+)*(?:class|interface|object|record|trait|@interface)\s+([A-Z]\w*)/gm)) names.add(m[1]);
      if (/\.kts?$/.test(p)) for (const m of t.matchAll(/^(?:(?:public|inline|suspend)\s+)*fun\s+(?:<[^{};()]{0,200}?>\s*)?(\w+)\s*\(/gm)) names.add(m[1]);
      const list = byPkg.get(pkg) || byPkg.set(pkg, []).get(pkg);
      for (const n of names) {
        const key = pkg ? pkg + '.' + n : n;
        if (!fq.has(key)) fq.set(key, p);
        list.push({ name: n, file: p });
      }
    }
    return { fq, byPkg, pkgOf };
  });
}

function buildGroups(ctx, from) {
  const files = ['build.gradle', 'build.gradle.kts', 'pom.xml', 'build.sbt'];
  const groups = new Set();
  for (const name of files) {
    let p = ctx.nearest(from, name);
    // walk up: multi-module builds keep dependencies in several files
    for (let guard = 0; p && guard < 4; guard++) {
      const t = cached(ctx, 'jvm:build:' + p, () => ctx.read(p) || '');
      for (const m of t.matchAll(/["']([\w.-]+):([\w.-]+)(?::[^"']*)?["']/g)) if (m[1].includes('.')) groups.add(m[1]);
      for (const m of t.matchAll(/<groupId>\s*([\w.-]+)\s*<\/groupId>/g)) groups.add(m[1]);
      for (const m of t.matchAll(/"([\w.-]+)"\s*%%?\s*"[\w.-]+"/g)) groups.add(m[1]);
      for (const m of t.matchAll(/\b(?:implementation|api|compile)\s*\(?\s*group\s*[:=]\s*["']([\w.-]+)/g)) groups.add(m[1]);
      const dir = ctx.dirname(p);
      if (!dir) break;
      const up = ctx.dirname(dir);
      p = ctx.has(up ? up + '/' + name : name) ? (up ? up + '/' + name : name) : null;
    }
  }
  return groups;
}

function mavenOf(ctx, spec, from) {
  const groups = cached(ctx, 'jvm:groups:' + ctx.dirname(from), () => buildGroups(ctx, from));
  let best = null;
  for (const g of groups || []) if ((spec === g || spec.startsWith(g + '.')) && (!best || g.length > best.length)) best = g;
  if (best) return 'maven:' + best;
  const segs = spec.replace(/\.\*$/, '').split('.');
  // drop class names (Capitalised) and keep a group-like prefix
  const pkgSegs = [];
  for (const s of segs) { if (/^[A-Z]/.test(s)) break; pkgSegs.push(s); }
  const n = /^(com|org|io)$/.test(pkgSegs[0]) && /^(google|github|apache|eclipse|jetbrains|fasterxml|amazonaws|netflix)$/.test(pkgSegs[1] || '') ? 3 : /^[a-z]{2,4}$/.test(pkgSegs[0]) || /^(androidx|kotlinx|jakarta|javax)$/.test(pkgSegs[0]) ? 2 : 1;
  return 'maven:' + pkgSegs.slice(0, n).join('.');
}

/** Annotation records: { name, at, open, close, declAt } with declAt = where the annotated declaration starts. */
function annotations(code) {
  const out = [];
  const re = /(?<![\w@.$])@([A-Za-z_][\w.]*)/g;
  let m;
  while ((m = re.exec(code))) {
    if (m[1] === 'interface') continue;
    const name = m[1].split('.').pop();
    let k = m.index + m[0].length;
    let open = -1, close = -1;
    let j = k;
    while (j < code.length && (code[j] === ' ' || code[j] === '\t')) j++;
    if (code[j] === '(') { open = j; close = closeOf(code, j); if (close < 0) close = code.length - 1; k = close + 1; }
    out.push({ name, at: m.index, open, close, end: k });
  }
  // decl position: skip following annotations and modifiers
  for (let i = 0; i < out.length; i++) {
    let k = out[i].end;
    let next = i + 1;
    for (let guard = 0; guard < 40; guard++) {
      while (k < code.length && /\s/.test(code[k])) k++;
      if (code[k] === '@' && next < out.length && out[next].at === k) { k = out[next].end; next++; continue; }
      const mm = MODIFIER.exec(code.slice(k, k + 16));
      if (mm && !/^(enum|annotation|data|value|sealed|case)$/.test(mm[1])) { k += mm[0].length; continue; }
      if (mm && /^\s*(class|interface|object|record|trait)\b|^\s+\w+\s+(class|interface)/.test(code.slice(k + mm[0].length, k + mm[0].length + 30))) { k += mm[0].length; continue; }
      break;
    }
    out[i].declAt = k;
  }
  return out;
}

function declAt(code, k) {
  const s = code.slice(k, k + 400);
  let m = /^(?:class|interface|object|record|trait|@interface|enum\s+class|annotation\s+class|enum)\s+(\w+)/.exec(s);
  if (m) return { type: 'class', name: m[1] };
  m = /^fun\s+(?:<[^{};()]{0,200}?>\s*)?(?:[\w.]+\.)?(\w+)\s*\(/.exec(s);
  if (m) return { type: 'method', name: m[1] };
  m = /^def\s+(\w+)/.exec(s);
  if (m) return { type: 'method', name: m[1] };
  const p = s.search(/[(;{=]/);
  if (p > 0 && s[p] === '(') {
    const nm = /(\w+)\s*$/.exec(s.slice(0, p));
    if (nm && !/^(new|return|if|while|for|switch)$/.test(nm[1])) return { type: 'method', name: nm[1] };
  }
  return { type: 'other' };
}

function annPaths(src, a) {
  if (a.open < 0) return [''];
  const args = argsOf(src.code, a.open);
  const out = [];
  for (const x of args) {
    const t = src.code.slice(x.s, x.e);
    if (/^(value|path|uri|uris)\s*=/.test(t) || /^["'{[]/.test(t) || /^arrayOf\s*\(/.test(t)) {
      for (const l of src.litsIn(x.s, x.e)) out.push(l.v);
      if (/^["']/.test(t) && out.length) break;
    }
  }
  return out.length ? out : [''];
}

function annMethods(src, a) {
  if (a.open < 0) return [];
  const t = src.code.slice(a.open, a.close + 1);
  const mm = /\bmethod\s*=\s*([^,)]*(?:\[[^\]]*\]|\{[^}]*\})?)/.exec(t);
  if (!mm) return [];
  return [...mm[1].matchAll(/(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g)].map((x) => x[1]);
}

export default {
  id: 'jvm',
  exts: EXTS,

  extract(file, ctx) {
    const d = dialect(file.path);
    const src = lex(file.text, LEX[d]);
    const { code, text, lineOf } = src;
    const imports = [], exports = [], routes = [], requests = [], screens = [];
    const frameworks = new Set();
    const depth = depthTracker(code);

    // ---- imports
    const explicit = new Set();
    const wildcards = [];
    for (const m of code.matchAll(/(^|\n)[ \t]*import\s+(?:static\s+)?([\w.]+?)(\.\*|\._|\.\{[^}\n]*\})?(?:\s+as\s+\w+)?[ \t]*;?[ \t]*(?=\n|$)/g)) {
      const at = m.index + m[1].length;
      const line = lineOf(at);
      const base = m[2], tail = m[3] || '';
      if (tail === '.*' || tail === '._') { wildcards.push(base); imports.push({ spec: base + '.*', line }); continue; }
      if (tail.startsWith('.{')) {
        for (const part of tail.slice(2, -1).split(',')) { const nm = part.trim().split(/\s*=>\s*/)[0]; if (nm === '_') { wildcards.push(base); imports.push({ spec: base + '.*', line }); } else if (nm) { imports.push({ spec: base + '.' + nm, line }); explicit.add(nm); } }
        continue;
      }
      imports.push({ spec: base, line });
      explicit.add(base.split('.').pop());
    }
    const specs = imports.map((i) => i.spec).join('\n');
    if (/^org\.springframework\./m.test(specs)) frameworks.add('spring');
    if (/^io\.ktor\.server\.|^io\.ktor\.(routing|application)/m.test(specs)) frameworks.add('ktor');
    if (/^(android|androidx)\./m.test(specs)) frameworks.add('android');
    if (/^androidx\.compose\./m.test(specs)) frameworks.add('compose');
    if (/^(javax|jakarta)\.ws\.rs\./m.test(specs)) frameworks.add('jaxrs');
    if (/^io\.micronaut\./m.test(specs)) frameworks.add('micronaut');
    if (/^retrofit2\./m.test(specs)) frameworks.add('retrofit');

    // same-package and wildcard-package references become imports of the declaring file
    let idx = null;
    try { idx = jvmIndex(ctx); } catch { idx = null; }
    if (idx) {
      const myPkg = idx.pkgOf.get(file.path) ?? (/^\s*package\s+([\w.]+)/m.exec(code)?.[1] || '');
      const refs = pascalRefs(code);
      const seen = new Set(imports.map((i) => i.spec));
      for (const pkg of [myPkg, ...wildcards]) {
        const list = idx.byPkg.get(pkg);
        if (!list) continue;
        const usedWildcard = pkg !== myPkg;
        let any = false;
        for (const { name, file: target } of list) {
          if (target === file.path || explicit.has(name) || !refs.has(name)) continue;
          const spec = (pkg ? pkg + '.' : '') + name;
          if (seen.has(spec)) continue;
          seen.add(spec);
          imports.push({ spec, line: lineOf(refs.get(name)) });
          any = true;
        }
        if (usedWildcard && any) { const k = imports.findIndex((i) => i.spec === pkg + '.*'); if (k >= 0) imports.splice(k, 1); }
      }
    }

    // ---- exports
    for (const m of code.matchAll(/(^|\n)[ \t]*((?:(?:public|private|protected|internal|abstract|final|open|sealed|data|enum|annotation|inner|value|static|case|implicit|strictfp)\s+)*)(class|interface|object|record|trait|@interface)\s+([A-Za-z_]\w*)/g)) {
      const at = m.index + m[1].length;
      if (depth(at) !== 0) continue;
      const mods = m[2] || '';
      if (/\b(private|internal)\b/.test(mods)) continue;
      if (d === 'java' && !/\bpublic\b/.test(mods)) continue;
      const kind = /^(class|object|record)$/.test(m[3]) && !/\benum\b|\bannotation\b/.test(mods) ? 'class' : 'type';
      exports.push({ name: m[4], kind, line: lineOf(at), doc: docAbove(text, at) });
    }
    if (d === 'kotlin') {
      for (const m of code.matchAll(/(^|\n)[ \t]*((?:@\w+(?:\([^)\n]*\))?\s*)*)((?:(?:public|private|internal|inline|suspend|operator|infix|tailrec)\s+)*)fun\s+(?:<[^{};()]{0,200}?>\s*)?(?:[\w.]+\.)?(\w+)\s*\(/g)) {
        const at = m.index + m[1].length + /^[ \t]*/.exec(m[0].slice(m[1].length))[0].length + m[2].length;
        if (depth(at) !== 0 || /\b(private|internal)\b/.test(m[3])) continue;
        const kind = /@Composable\b/.test(m[2]) && /^[A-Z]/.test(m[4]) ? 'component' : 'function';
        exports.push({ name: m[4], kind, line: lineOf(at), doc: docAbove(text, at) });
      }
      for (const m of code.matchAll(/(^|\n)[ \t]*((?:(?:public|private|internal|const)\s+)*)val\s+(\w+)/g)) {
        const at = m.index + m[1].length;
        if (depth(at) !== 0 || /\b(private|internal)\b/.test(m[2])) continue;
        exports.push({ name: m[3], kind: 'const', line: lineOf(at), doc: docAbove(text, at) });
      }
    }

    // ---- classes and annotations
    const classes = [];
    for (const m of code.matchAll(/(?<![:.\w])(class|interface|object|record|trait)\s+([A-Za-z_]\w*)/g)) {
      let k = m.index + m[0].length;
      // class body: first '{' before a ';' or a new declaration (Kotlin classes may have no body)
      const after = code.slice(k, k + 3000);
      let bo = -1, dpar = 0;
      for (let i = 0; i < after.length; i++) {
        const c = after[i];
        if (c === '(' || c === '<' || c === '[') dpar++;
        else if (c === ')' || c === '>' || c === ']') dpar--;
        else if (dpar <= 0 && c === '{') { bo = k + i; break; }
        else if (dpar <= 0 && (c === ';' || (c === '\n' && /^\s*(class|interface|object|fun|val|var|@|private|public|internal|data)\b/.test(after.slice(i + 1, i + 40)) && d === 'kotlin'))) break;
      }
      const bc = bo >= 0 ? closeOf(code, bo) : -1;
      const head = code.slice(k, bo >= 0 ? bo : Math.min(code.length, k + 300));
      classes.push({ kw: m[1], name: m[2], at: m.index, s: bo, e: bc < 0 ? (bo < 0 ? m.index : code.length) : bc, head, anns: [] });
    }
    const classAt = (i) => { let best = null; for (const c of classes) if (c.s >= 0 && c.s < i && i < c.e && (!best || c.s > best.s)) best = c; return best; };
    const anns = annotations(code);
    const methods = new Map();   // declAt -> { name, anns, cls }
    for (const a of anns) {
      const dcl = declAt(code, a.declAt);
      if (dcl.type === 'class') {
        const c = classes.find((x) => x.name === dcl.name && x.at >= a.declAt - 1 && x.at <= a.declAt + 40);
        if (c) c.anns.push(a);
      } else if (dcl.type === 'method') {
        const key = a.declAt;
        const m = methods.get(key) || { name: dcl.name, anns: [], at: key, cls: classAt(key) };
        m.anns.push(a);
        methods.set(key, m);
      }
    }
    const has = (list, re) => list.find((a) => re.test(a.name));
    const authOf = (list) => {
      const deny = has(list, ANON_ANN);
      if (deny) return false;
      const sec = has(list, AUTH_ANN);
      if (!sec) return undefined;
      const lits = sec.open >= 0 ? src.litsIn(sec.open, sec.close).map((l) => l.v).join(' ') : '';
      if (/permitAll|isAnonymous|IS_ANONYMOUS/.test(lits + code.slice(Math.max(0, sec.open), sec.close + 1))) return false;
      return true;
    };

    // ---- Spring / Micronaut / JAX-RS / Feign / Retrofit
    const isMicronaut = frameworks.has('micronaut');
    const isRetrofit = frameworks.has('retrofit');
    for (const [, m] of methods) {
      const cls = m.cls;
      const cAnns = cls ? cls.anns : [];
      const feign = has(cAnns, /^FeignClient$/);
      const controller = has(cAnns, /^(RestController|Controller|Path|RepositoryRestController)$/);
      let methodsOut = [], paths = [], fw = null, at = null;
      const springAnn = m.anns.find((a) => a.name in SPRING_MAP);
      const mnAnn = isMicronaut && m.anns.find((a) => a.name in MICRONAUT_MAP);
      const jaxAnn = m.anns.find((a) => JAXRS.has(a.name) && a.open < 0);
      const retroAnn = m.anns.find((a) => (JAXRS.has(a.name) || a.name === 'HTTP') && a.open >= 0 && !isMicronaut);
      if (springAnn) {
        methodsOut = SPRING_MAP[springAnn.name] ? [SPRING_MAP[springAnn.name]] : annMethods(src, springAnn);
        if (!methodsOut.length) methodsOut = ['ANY'];
        paths = annPaths(src, springAnn);
        fw = 'spring'; at = springAnn.at;
      } else if (mnAnn) {
        methodsOut = [MICRONAUT_MAP[mnAnn.name]];
        paths = annPaths(src, mnAnn);
        fw = 'micronaut'; at = mnAnn.at;
      } else if (jaxAnn) {
        methodsOut = [jaxAnn.name];
        const pa = m.anns.find((a) => a.name === 'Path');
        paths = pa ? annPaths(src, pa) : [''];
        fw = 'jaxrs'; at = jaxAnn.at;
      } else if (retroAnn && (isRetrofit || cls?.kw === 'interface')) {
        // Retrofit: @GET("users/{id}") on an interface method is an outgoing request
        let meth = retroAnn.name, url = src.litsIn(retroAnn.open, retroAnn.close)[0]?.v;
        if (retroAnn.name === 'HTTP') {
          const args = argsOf(code, retroAnn.open);
          const ma = namedArg(src, args, 'method', '=');
          const pa = namedArg(src, args, 'path', '=');
          meth = ma ? src.litAt(ma.s)?.v?.toUpperCase() || 'ANY' : 'ANY';
          url = pa ? src.litAt(pa.s)?.v : null;
        }
        if (url != null) requests.push({ method: meth, url: url.startsWith('/') || /^https?:/.test(url) ? url : '/' + url, line: lineOf(retroAnn.at), client: 'retrofit' });
        continue;
      } else continue;
      // class prefix
      let prefixes = [''];
      const cm = has(cAnns, /^RequestMapping$/) || (fw === 'micronaut' && has(cAnns, /^Controller$/)) || (fw === 'jaxrs' && has(cAnns, /^Path$/));
      if (cm) prefixes = annPaths(src, cm);
      if (feign) {
        const fa = argsOf(code, feign.open >= 0 ? feign.open : 0);
        const pa = feign.open >= 0 ? namedArg(src, fa, 'path', '=') : null;
        const ua = feign.open >= 0 ? namedArg(src, fa, 'url', '=') : null;
        const fp = pa ? src.litAt(pa.s)?.v || '' : '';
        const fu = ua ? src.litAt(ua.s)?.v || '' : '';
        const host = /^https?:\/\/[^/$]+/.test(fu) && !/\$\{/.test(fu) ? fu.replace(/\/+$/, '') : '';
        for (const pre of prefixes) for (const p of paths) for (const meth of methodsOut) {
          const path = joinRoute(fp, pre, p);
          requests.push({ method: meth, url: host ? host + path : path, line: lineOf(at), client: 'feign' });
        }
        continue;
      }
      if (fw === 'spring' && !controller && !has(cAnns, /^(RestController|Controller)$/)) {
        // a mapping in an interface implemented by a controller still counts; plain classes too (meta-annotations)
        if (cls?.kw === 'interface' && !has(cAnns, /^(RequestMapping)$/)) { /* keep */ }
      }
      let auth = authOf(m.anns);
      if (auth === undefined) auth = authOf(cAnns);
      if (auth === undefined) auth = null;
      frameworks.add(fw);
      for (const pre of prefixes) for (const p of paths) for (const meth of methodsOut) {
        routes.push({ method: meth, path: joinRoute(pre, p), line: lineOf(at), handler: cls ? cls.name + '.' + m.name : m.name, auth, framework: fw });
      }
    }

    // ---- Ktor routing DSL
    let ktorOut = null;
    if (frameworks.has('ktor') || /\brouting\s*\{/.test(code) && /io\.ktor/.test(specs)) {
      const blocks = [];
      const re = /(?<![\w.])(get|post|put|patch|delete|head|options|route|authenticate|webSocket|webSocketRaw|sse|routing)\s*(?:<[\w.]+>)?\s*(\()?/g;
      let m;
      while ((m = re.exec(code))) {
        let k = m.index + m[0].length;
        let args = null;
        if (m[2]) { args = argsOf(code, k - 1); if (args.close < 0) continue; k = args.close + 1; }
        while (k < code.length && /\s/.test(code[k])) k++;
        if (code[k] !== '{') continue;
        const end = closeOf(code, k);
        blocks.push({ kind: m[1], at: m.index, s: k, e: end < 0 ? code.length : end, args });
      }
      const fnBodies = [];
      for (const fm of code.matchAll(/\bfun\s+(?:Route|Routing|Application)\.(\w+)\s*\([^)]*\)[^{=]*\{/g)) {
        const bo = fm.index + fm[0].length - 1;
        fnBodies.push({ name: fm[1], s: bo, e: closeOf(code, bo) });
      }
      const ctxOf = (i) => {
        let prefix = '', auth = false;
        for (const b of blocks) {
          if (!(b.s < i && i < b.e)) continue;
          if (b.kind === 'route' && b.args?.[0]) { const l = src.litAt(b.args[0].s); if (l) prefix = joinRoute(prefix, l.v); }
          if (b.kind === 'authenticate') {
            const opt = b.args && /optional\s*=\s*true/.test(code.slice(b.args[0]?.s ?? 0, b.args.close));
            if (!opt) auth = true;
          }
        }
        return { prefix, auth };
      };
      const ktorCalls = [];
      for (const b of blocks) {
        if (b.kind === 'route' || b.kind === 'authenticate' || b.kind === 'routing') {
          if (b.kind === 'route' && b.args?.[1]) {
            const meth = verb(/HttpMethod\.(\w+)/.exec(code.slice(b.args[1].s, b.args[1].e))?.[1] || '');
            if (meth) {
              const c = ctxOf(b.at);
              const l = src.litAt(b.args[0].s);
              routes.push({ method: meth, path: joinRoute(c.prefix, l?.v || ''), line: lineOf(b.at), auth: c.auth || null, framework: 'ktor' });
            }
          }
          continue;
        }
        const c = ctxOf(b.at);
        const l = b.args?.[0] ? src.litAt(b.args[0].s) : null;
        const meth = /^(webSocket|webSocketRaw)$/.test(b.kind) ? 'WS' : b.kind === 'sse' ? 'GET' : b.kind.toUpperCase();
        const r = { method: meth, path: joinRoute(c.prefix, l?.v || ''), line: lineOf(b.at), auth: c.auth ? true : null, framework: 'ktor' };
        const fn = fnBodies.find((f) => f.s < b.at && b.at < f.e);
        hide(r, '_fn', fn?.name || null);
        routes.push(r);
        frameworks.add('ktor');
      }
      // extension route functions called inside blocks: route("/api") { userRoutes() }
      for (const cm of code.matchAll(/(?<![\w.])([a-z]\w*)\s*\(\s*\)/g)) {
        const inside = blocks.some((b) => b.s < cm.index && cm.index < b.e);
        if (!inside || /^(get|post|put|patch|delete|route|authenticate|call|respond|install)$/.test(cm[1])) continue;
        const c = ctxOf(cm.index);
        if (c.prefix || c.auth) ktorCalls.push({ name: cm[1], prefix: c.prefix, auth: c.auth });
      }
      ktorOut = ktorCalls;
    }

    // ---- requests
    const addReq = (method, a, at, client, { urlish = false } = {}) => {
      if (!a) return;
      const v = cleanUrl(exprValue(src, a.s, a.e));
      if (!v || (urlish && !isUrlish(v))) return;
      requests.push({ method, url: v, line: lineOf(at), client });
    };
    for (const m of code.matchAll(/(?<![\w.])([\w.]{0,80})\.(getForObject|getForEntity|postForObject|postForEntity|postForLocation|patchForObject|put|delete|exchange)\s*\(/g)) {
      if ((m[2] === 'put' || m[2] === 'delete') && !/rest|template/i.test(m[1])) continue;
      if (m[2] === 'exchange' && !/rest|template/i.test(m[1])) continue;
      const args = argsOf(code, m.index + m[0].length - 1);
      let meth = verb(m[2].replace(/For\w+$/, '')) || 'ANY';
      if (m[2] === 'exchange') meth = verb(/HttpMethod\.(\w+)/.exec(code.slice(args[1]?.s ?? 0, args[1]?.e ?? 0))?.[1] || '') || 'ANY';
      addReq(meth, args[0], m.index, 'resttemplate', { urlish: true });
    }
    for (const m of code.matchAll(/\.(get|post|put|patch|delete|head|options|method)\s*\(([^()]*)\)\s*\.uri\s*\(/g)) {
      const meth = m[1] === 'method' ? verb(/HttpMethod\.(\w+)/.exec(m[2])?.[1] || '') || 'ANY' : m[1].toUpperCase();
      const args = argsOf(code, m.index + m[0].length - 1);
      addReq(meth, args[0], m.index, 'webclient');
    }
    for (const m of code.matchAll(/\bRequest\.Builder\s*\(\s*\)/g)) {
      const end = chainEnd(code, m.index);
      const seg = code.slice(m.index, end);
      const um = /\.url\s*\(/.exec(seg);
      if (!um) continue;
      const args = argsOf(code, m.index + um.index + um[0].length - 1);
      const mm = /\.(post|put|patch|delete|head)\s*\(/.exec(seg) || /\.method\s*\(\s*"(\w+)"/.exec(text.slice(m.index, end));
      addReq(mm ? mm[1].toUpperCase() : 'GET', args[0], m.index, 'okhttp');
    }
    for (const m of code.matchAll(/\bHttpRequest\.newBuilder\s*\(/g)) {
      const end = chainEnd(code, m.index);
      const seg = code.slice(m.index, end);
      const um = /URI\.create\s*\(/.exec(seg);
      if (!um) continue;
      const args = argsOf(code, m.index + um.index + um[0].length - 1);
      const mm = /\.(POST|PUT|DELETE|GET|HEAD)\s*\(/.exec(seg) || /\.method\s*\(\s*"(\w+)"/.exec(text.slice(m.index, end));
      addReq(mm ? mm[1].toUpperCase() : 'GET', args[0], m.index, 'java.net.http');
    }
    if (/^io\.ktor\.client/m.test(specs) || /HttpClient\s*\(/.test(code) && d === 'kotlin') {
      for (const m of code.matchAll(/(\w*[cC]lient\w*)\s*\.\s*(get|post|put|patch|delete|head)\s*\(/g)) {
        addReq(m[2].toUpperCase(), argsOf(code, m.index + m[0].length - 1)[0], m.index, 'ktor-client', { urlish: true });
      }
    }
    for (const m of code.matchAll(/\bFuel\.(get|post|put|patch|delete)\s*\(/g)) addReq(m[1].toUpperCase(), argsOf(code, m.index + m[0].length - 1)[0], m.index, 'fuel');

    // ---- Android screens
    for (const c of classes) {
      const sup = /^\s*(?:\([^)]*\))?\s*(?::|extends)\s*([\w.]+)/.exec(c.head)?.[1]?.split('.').pop();
      if (sup && ANDROID_BASE.test(sup)) {
        screens.push({ route: c.name, name: c.name, line: lineOf(c.at), framework: 'android' });
        frameworks.add('android');
      }
    }
    for (const m of code.matchAll(/(?<![\w.])composable\s*(?:<([\w.]+)>)?\s*\(/g)) {
      const args = argsOf(code, m.index + m[0].length - 1);
      let route = m[1] ? m[1].split('.').pop() : null;
      if (!route) {
        const ra = namedArg(src, args, 'route', '=') || args[0];
        const l = ra && src.litAt(ra.s);
        if (l) route = normRoute(l.v);
        else if (ra) { const t = code.slice(ra.s, ra.e).trim(); route = /^[\w.]+$/.test(t) ? t.split('.').pop() : null; }
      }
      if (!route) continue;
      let k = args.close + 1;
      while (k < code.length && /\s/.test(code[k])) k++;
      let body = '';
      if (code[k] === '{') body = code.slice(k, closeOf(code, k) + 1);
      else { const ca = namedArg(src, args, 'content', '='); if (ca) body = code.slice(ca.s, ca.e); }
      const name = /(?<![\w.])([A-Z]\w*)\s*\(/.exec(body)?.[1] || route;
      screens.push({ route, name, line: lineOf(m.index), framework: 'compose' });
      frameworks.add('compose');
    }

    const facts = { frameworks: [...frameworks].sort() };
    if (ktorOut) hide(facts, '_ktorCalls', ktorOut);
    return { imports, exports, routes, requests, screens, facts };
  },

  resolve(spec, fromPath, ctx) {
    const idx = jvmIndex(ctx);
    if (spec.endsWith('.*')) {
      const pkg = spec.slice(0, -2);
      const list = idx?.byPkg.get(pkg);
      if (list?.length) return { file: [...new Set(list.map((x) => x.file))].sort()[0] };
      if (idx?.fq.has(pkg)) return { file: idx.fq.get(pkg) };
      return STD.test(pkg) ? null : { pkg: mavenOf(ctx, pkg, fromPath) };
    }
    let s = spec;
    for (let k = 0; k < 3 && s.includes('.'); k++) {
      if (idx?.fq.has(s)) return { file: idx.fq.get(s) };
      s = s.slice(0, s.lastIndexOf('.'));
    }
    if (STD.test(spec)) return null;
    return { pkg: mavenOf(ctx, spec, fromPath) };
  },

  link(files) {
    const calls = [];
    for (const f of files) calls.push(...(f.facts?._ktorCalls || []));
    if (!calls.length) return;
    for (const f of files) for (const r of f.routes) {
      if (r.framework !== 'ktor' || !r._fn) continue;
      const c = calls.find((x) => x.name === r._fn);
      if (!c) continue;
      r.path = joinRoute(c.prefix, r.path);
      if (c.auth) r.auth = true;
    }
  },
};
