// C#: using + type-reference resolution, ASP.NET Core controllers and minimal APIs, SignalR hubs, HttpClient /
// RestSharp / UnityWebRequest requests, Razor Pages and Blazor screens, and Unity script facts.
import { joinRoute, normRoute } from '../util.mjs';
import { lex, lineIndex, closeOf, argsOf, exprValue, cleanUrl, docAbove, depthTracker, pascalRefs, verb, hide, cached, filesWith } from './_shared-text.mjs';

const LEX = { sq: 'char', csPrefix: true, hashLine: true, triple: ['"""'], tripleEscape: false };
const UNITY_BASES = /^(MonoBehaviour|ScriptableObject|NetworkBehaviour|EditorWindow|Editor|StateMachineBehaviour|PropertyDrawer)$/;
const UNITY_MESSAGES = new Set(['Awake', 'Start', 'Update', 'FixedUpdate', 'LateUpdate', 'OnEnable', 'OnDisable', 'OnDestroy', 'OnValidate', 'Reset',
  'OnTriggerEnter', 'OnTriggerExit', 'OnTriggerStay', 'OnTriggerEnter2D', 'OnTriggerExit2D', 'OnTriggerStay2D',
  'OnCollisionEnter', 'OnCollisionExit', 'OnCollisionStay', 'OnCollisionEnter2D', 'OnCollisionExit2D', 'OnCollisionStay2D',
  'OnGUI', 'OnDrawGizmos', 'OnDrawGizmosSelected', 'OnApplicationQuit', 'OnApplicationPause', 'OnApplicationFocus',
  'OnBecameVisible', 'OnBecameInvisible', 'OnMouseDown', 'OnMouseUp', 'OnMouseEnter', 'OnMouseExit', 'OnMouseOver', 'OnMouseDrag',
  'OnAnimatorMove', 'OnAnimatorIK', 'OnRenderObject', 'OnPreRender', 'OnPostRender', 'OnRenderImage', 'OnInspectorGUI', 'OnSceneGUI',
  'OnControllerColliderHit', 'OnParticleCollision', 'OnTransformParentChanged', 'OnStartServer', 'OnStartClient', 'OnStartLocalPlayer',
  'OnNetworkSpawn', 'OnNetworkDespawn', 'CreateGUI', 'OnSelectionChange', 'OnFocus', 'OnLostFocus', 'OnHierarchyChange', 'OnProjectChange']);
const SDK = /^(System|Microsoft|UnityEngine|UnityEditor|Unity|TMPro|Mono|Windows|Xamarin|Android|Foundation|UIKit|ObjCRuntime)(\.|$)/;
const HTTP_ATTR = { HttpGet: 'GET', HttpPost: 'POST', HttpPut: 'PUT', HttpDelete: 'DELETE', HttpPatch: 'PATCH', HttpHead: 'HEAD', HttpOptions: 'OPTIONS' };
const CLIENT_METHODS = 'GetAsync|GetStringAsync|GetStreamAsync|GetByteArrayAsync|GetFromJsonAsync|PostAsync|PostAsJsonAsync|PutAsync|PutAsJsonAsync|PatchAsync|PatchAsJsonAsync|DeleteAsync|DeleteFromJsonAsync';

function csIndex(ctx) {
  return cached(ctx, 'cs:index', () => {
    const typeFiles = new Map(), fq = new Map(), nsSet = new Set();
    for (const p of filesWith(ctx, ['.cs'])) {
      const t = ctx.read(p);
      if (!t || t.length > 1_500_000) continue;
      const ns = /^\s*namespace\s+([\w.]+)/m.exec(t)?.[1] || '';
      if (ns) for (let s = ns; s; s = s.includes('.') ? s.slice(0, s.lastIndexOf('.')) : '') nsSet.add(s);
      const names = new Set();
      for (const m of t.matchAll(/^[ \t]*(?:\[[^\]\n]*\]\s*)*(?:(?:public|internal|private|protected|static|sealed|abstract|partial|readonly|ref|unsafe|new|file)\s+)*(?:class|struct|interface|enum|record(?:\s+(?:class|struct))?)\s+([A-Z]\w*)/gm)) names.add(m[1]);
      for (const n of names) {
        (typeFiles.get(n) || typeFiles.set(n, []).get(n)).push(p);
        const key = ns ? ns + '.' + n : n;
        if (!fq.has(key)) fq.set(key, p);
      }
    }
    return { typeFiles, fq, nsSet };
  });
}

function nugetIds(ctx) {
  return cached(ctx, 'cs:nuget', () => {
    const ids = new Set();
    for (const p of ctx.paths) {
      if (!/\.(csproj|fsproj|vbproj|props)$|(^|\/)packages\.config$/.test(p)) continue;
      const t = ctx.read(p) || '';
      for (const m of t.matchAll(/<PackageReference\s+[^>]*?Include\s*=\s*"([^"]+)"/gi)) ids.add(m[1]);
      for (const m of t.matchAll(/<package\s+id\s*=\s*"([^"]+)"/gi)) ids.add(m[1]);
    }
    return ids;
  });
}

/** Attribute lists: [{ at, end, items: [{ name, open, close }], declAt }] */
function attributeLists(code) {
  const out = [];
  const re = /\[\s*(?:[a-z]+\s*:\s*)?[A-Z][\w.]*\s*[(,\]]/g;
  let m;
  while ((m = re.exec(code))) {
    let p = m.index - 1;
    while (p >= 0 && /[ \t\r]/.test(code[p])) p--;
    if (p >= 0 && !/[\n\]{};)]/.test(code[p])) continue;
    if (p >= 0 && code[p] === ')') {
      // a lambda attribute: ([Authorize] (int id) => ...) is preceded by '(' or ','; ')' means an indexer -> skip
      continue;
    }
    const close = closeOf(code, m.index);
    if (close < 0) continue;
    const items = [];
    for (const a of argsOf(code, m.index)) {
      const t = code.slice(a.s, a.e);
      const im = /^(?:[a-z]+\s*:\s*)?([A-Z][\w.]*)\s*(\()?/.exec(t);
      if (!im) continue;
      const open = im[2] ? a.s + im[0].length - 1 : -1;
      items.push({ name: im[1].split('.').pop().replace(/Attribute$/, ''), open, close: open >= 0 ? closeOf(code, open) : -1 });
    }
    out.push({ at: m.index, end: close + 1, items });
    re.lastIndex = close + 1;
  }
  for (let i = 0; i < out.length; i++) {
    let k = out[i].end, j = i + 1;
    for (;;) {
      while (k < code.length && /\s/.test(code[k])) k++;
      if (j < out.length && out[j].at === k) { k = out[j].end; j++; continue; }
      break;
    }
    out[i].declAt = k;
  }
  return out;
}

function declAt(code, k) {
  const s = code.slice(k, k + 400);
  let m = /^(?:(?:public|internal|private|protected|static|sealed|abstract|partial|readonly|unsafe|new|file)\s+)*(?:class|record|struct|interface)\s+(\w+)/.exec(s);
  if (m) return { type: 'class', name: m[1] };
  const p = s.search(/[(;{=]/);
  if (p > 0 && s[p] === '(') {
    const nm = /(\w+)\s*(?:<[^<>]*>)?\s*$/.exec(s.slice(0, p));
    if (nm) return { type: 'method', name: nm[1] };
  }
  return { type: 'other' };
}

// '{id?}' -> '{id}': util.normRoute splits on '?' before it rewrites braces, which would cut the path.
const optional = (s) => String(s).replace(/\?\}/g, '}');

const positional = (src, item) => {
  if (item.open < 0) return [];
  return argsOf(src.code, item.open).filter((a) => !/^\w+\s*=[^=>]/.test(src.code.slice(a.s, a.e))).map((a) => src.litAt(a.s)).filter(Boolean).map((l) => l.v);
};

function maskOutside(text, regions) {
  const parts = [];
  let last = 0;
  for (const [s, e] of regions) {
    parts.push(text.slice(last, s).replace(/[^\n]/g, ' '));
    parts.push(text.slice(s, e));
    last = e;
  }
  parts.push(text.slice(last).replace(/[^\n]/g, ' '));
  return parts.join('');
}

/** Code regions of a Razor file: @code / @functions blocks and @{ } blocks. */
function razorRegions(text) {
  const regions = [];
  for (const m of text.matchAll(/@(?:code|functions)?\s*\{/g)) {
    const open = m.index + m[0].length - 1;
    const L = lex(text.slice(open), LEX);
    const c = closeOf(L.code, 0);
    if (c > 0) regions.push([open + 1, open + c]);
  }
  regions.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const r of regions) if (!merged.length || r[0] >= merged[merged.length - 1][1]) merged.push(r);
  return merged;
}

export default {
  id: 'csharp',
  exts: ['.cs', '.cshtml', '.razor'],

  extract(file, ctx) {
    const isRazor = /\.(cshtml|razor)$/i.test(file.path);
    const text = isRazor ? maskOutside(file.text, razorRegions(file.text)) : file.text;
    const src = lex(text, LEX);
    const { code, lineOf } = src;
    const imports = [], exports = [], routes = [], requests = [], screens = [];
    const frameworks = new Set();
    const facts = {};

    // ---- Razor directives
    if (isRazor) {
      const raw = file.text;
      const rawLine = { lineOf: lineIndex(raw) };
      const pages = [...raw.matchAll(/^[ \t]*@page(?:[ \t]+"([^"]*)")?[ \t]*\r?$/gm)];
      const isBlazor = /\.razor$/i.test(file.path);
      const base = file.path.replace(/\.(cshtml|razor)$/i, '').split('/').pop();
      for (const pm of pages) {
        let route;
        const tpl = pm[1];
        if (isBlazor) { if (tpl == null) continue; route = tpl; }
        else {
          const pi = file.path.lastIndexOf('/Pages/') >= 0 ? file.path.lastIndexOf('/Pages/') + 7 : file.path.startsWith('Pages/') ? 6 : -1;
          let rel = pi >= 0 ? file.path.slice(pi).replace(/\.cshtml$/i, '') : base;
          rel = rel.replace(/(^|\/)Index$/, '');
          route = tpl && /^(\/|~\/)/.test(tpl) ? tpl.replace(/^~/, '') : joinRoute('/', rel, tpl || '');
        }
        screens.push({ route: normRoute(route), name: base, line: rawLine.lineOf(pm.index), framework: isBlazor ? 'blazor' : 'razor' });
      }
      frameworks.add(isBlazor ? 'blazor' : 'aspnet');
      for (const m of raw.matchAll(/^[ \t]*@(?:using)[ \t]+([\w.]+)/gm)) imports.push({ spec: m[1], line: rawLine.lineOf(m.index) });
      for (const m of raw.matchAll(/^[ \t]*@(?:model|inject|inherits)[ \t]+([\w.]+)/gm)) {
        const name = m[1].split('.').pop();
        const idx = csIndex(ctx);
        const files = idx?.typeFiles.get(name);
        if (files?.length === 1) imports.push({ spec: 'type:' + name, line: rawLine.lineOf(m.index) });
      }
    }

    // ---- usings
    for (const m of code.matchAll(/(^|\n)[ \t]*(?:global\s+)?using\s+(?:static\s+)?(?:\w+\s*=\s*)?([A-Za-z_][\w.]*)\s*;/g)) {
      imports.push({ spec: m[2], line: lineOf(m.index + m[1].length) });
    }
    const specs = imports.map((i) => i.spec).join('\n');
    if (/^UnityEngine\b|^UnityEditor\b/m.test(specs) || /\bUnityEngine\./.test(code)) frameworks.add('unity');
    if (/^Microsoft\.AspNetCore\b/m.test(specs)) frameworks.add('aspnet');

    // ---- type references -> imports of the one file that declares the type
    const idx = csIndex(ctx);
    const localTypes = new Set();
    for (const m of code.matchAll(/\b(?:class|struct|interface|enum|record)\s+([A-Z]\w*)/g)) localTypes.add(m[1]);
    if (idx && !isRazor) {
      for (const [name, at] of pascalRefs(code)) {
        if (localTypes.has(name)) continue;
        const files = idx.typeFiles.get(name);
        if (!files || files.length !== 1 || files[0] === file.path) continue;
        imports.push({ spec: 'type:' + name, line: lineOf(at) });
      }
    }

    // ---- classes, namespaces, exports
    const depth = depthTracker(code);
    const nsBlocks = [];
    for (const m of code.matchAll(/\bnamespace\s+[\w.]+\s*\{/g)) { const o = m.index + m[0].length - 1; nsBlocks.push([o, closeOf(code, o)]); }
    const nsDepth = (i) => nsBlocks.filter(([s, e]) => s < i && (e < 0 || i < e)).length;
    const classes = [];
    for (const m of code.matchAll(/(^|\n)[ \t]*((?:(?:public|internal|private|protected|static|sealed|abstract|partial|readonly|unsafe|new|file)\s+)*)(class|record(?:\s+(?:class|struct))?|struct|interface|enum)\s+([A-Z]\w*)([^{;]*)/g)) {
      const at = m.index + m[1].length;
      const bo = at + m[0].length - m[1].length;
      const bc = code[bo] === '{' ? closeOf(code, bo) : -1;
      const bases = /:\s*([^{]*)$/.exec(m[5] || '')?.[1]?.split(',').map((b) => b.replace(/<.*$/s, '').replace(/\bwhere\b.*$/s, '').trim().split('.').pop()).filter(Boolean) || [];
      const c = { name: m[4], kw: m[3].split(/\s+/)[0], mods: m[2] || '', at, s: bo, e: bc < 0 ? bo : bc, bases, top: depth(at) - nsDepth(at) === 0 };
      classes.push(c);
      const unity = bases.find((b) => UNITY_BASES.test(b));
      if (c.top && (/\bpublic\b/.test(c.mods) || unity)) {
        exports.push({ name: c.name, kind: /^(class|record|struct)$/.test(c.kw) ? 'class' : 'type', line: lineOf(at), doc: docAbove(text, at) });
      }
      if (unity && !facts.unity) {
        const body = bc > 0 ? code.slice(bo, bc) : '';
        const msgs = [];
        for (const mm of body.matchAll(/\b(?:void|IEnumerator|Task|async\s+void|async\s+Task|async\s+Awaitable|Awaitable)\s+([A-Z]\w*)\s*\(/g)) if (UNITY_MESSAGES.has(mm[1]) && !msgs.includes(mm[1])) msgs.push(mm[1]);
        let serialized = (body.match(/\[\s*(?:field\s*:\s*)?SerializeField\b/g) || []).length;
        const bodyDepth = depthTracker(body);
        for (const fm of body.matchAll(/(^|\n)[ \t]*public\s+(?!static\b|const\b|readonly\b|override\b|virtual\b|abstract\b|event\b|delegate\b|class\b|struct\b|enum\b|interface\b|void\b|async\b|partial\b)[\w<>[\],.? ]+?\s+\w+\s*(?:=[^;{]*)?;/g)) {
          if (bodyDepth(fm.index + fm[1].length) === 1) serialized++;
        }
        const scenes = [];
        for (const sm of code.matchAll(/\bSceneManager\.LoadScene(?:Async)?\s*\(/g)) { const l = src.litAt(sm.index + sm[0].length); if (l && !scenes.includes(l.v)) scenes.push(l.v); }
        facts.unity = { role: unity, messages: msgs, serializedFields: serialized, loadsScenes: scenes };
        frameworks.add('unity');
      }
    }
    const classAt = (i) => { let best = null; for (const c of classes) if (c.s < i && i < c.e && (!best || c.s > best.s)) best = c; return best; };

    // ---- ASP.NET attribute routing
    const lists = attributeLists(code);
    const classAttrs = new Map(), methodAttrs = new Map();
    for (const l of lists) {
      const d = declAt(code, l.declAt);
      if (d.type === 'class') (classAttrs.get(d.name) || classAttrs.set(d.name, []).get(d.name)).push(...l.items);
      else if (d.type === 'method') {
        const e = methodAttrs.get(l.declAt) || { name: d.name, items: [], at: l.at };
        e.items.push(...l.items);
        methodAttrs.set(l.declAt, e);
      }
    }
    const find = (items, name) => items.find((x) => x.name === name);
    for (const [pos, m] of methodAttrs) {
      const verbs = [];
      let templates = [];
      for (const it of m.items) {
        if (HTTP_ATTR[it.name]) { verbs.push(HTTP_ATTR[it.name]); templates.push(...positional(src, it)); }
        else if (it.name === 'AcceptVerbs') verbs.push(...positional(src, it).map((v) => v.toUpperCase()));
      }
      const routeAttrs = m.items.filter((x) => x.name === 'Route');
      if (!verbs.length && !routeAttrs.length) continue;
      if (!templates.length) for (const r of routeAttrs) templates.push(...positional(src, r));
      if (!templates.length) templates = [''];
      const cls = classAt(pos);
      if (!cls) continue;
      const cAttrs = classAttrs.get(cls.name) || [];
      let prefixes = cAttrs.filter((x) => x.name === 'Route').flatMap((x) => positional(src, x));
      if (!prefixes.length) prefixes = [''];
      const ctrl = cls.name.replace(/Controller$/, '');
      const action = m.name.replace(/Async$/, '');
      const area = find(cAttrs, 'Area') ? positional(src, find(cAttrs, 'Area'))[0] || '' : '';
      const tok = (s) => optional(s).replace(/\[controller\]/gi, ctrl).replace(/\[action\]/gi, action).replace(/\[area\]/gi, area);
      let auth = null;
      if (find(m.items, 'AllowAnonymous')) auth = false;
      else if (find(m.items, 'Authorize')) auth = true;
      else if (find(cAttrs, 'AllowAnonymous')) auth = false;
      else if (find(cAttrs, 'Authorize')) auth = true;
      for (const pre of prefixes) for (const t of templates) for (const v of verbs.length ? verbs : ['ANY']) {
        const abs = /^(~\/|\/)/.test(t);
        const path = abs ? tok(t.replace(/^~/, '')) : joinRoute(tok(pre), tok(t));
        routes.push({ method: v, path: path.replace(/\{\*\*/g, '{*'), line: lineOf(m.items.length ? m.at : pos), handler: cls.name + '.' + m.name, auth, framework: 'aspnet' });
      }
      frameworks.add('aspnet');
    }

    // ---- minimal APIs
    const binds = [];
    const lookup = (name, i) => { let b = null; for (const x of binds) if (x.name === name && x.s <= i && (!b || x.s > b.s)) b = x; return b; };
    const chainAfter = (close) => {
      const out = [];
      let k = close + 1;
      for (let guard = 0; guard < 12; guard++) {
        const mm = /^\s*\.\s*(\w+)\s*(?:<[^{};()]{0,200}?>)?\s*\(/.exec(code.slice(k, k + 200));
        if (!mm) break;
        const open = k + mm[0].length - 1;
        const c = closeOf(code, open);
        if (c < 0) break;
        out.push({ name: mm[1], open, close: c });
        k = c + 1;
      }
      return out;
    };
    const authFromChain = (chain) => {
      if (chain.some((c) => c.name === 'AllowAnonymous')) return false;
      if (chain.some((c) => c.name === 'RequireAuthorization')) return true;
      return null;
    };
    // extension methods taking a route builder: static RouteGroupBuilder MapTodos(this RouteGroupBuilder group)
    const extFns = [];
    for (const m of code.matchAll(/\b(\w+)\s*(?:<[^{};()]{0,200}?>)?\s*\(\s*this\s+(?:IEndpointRouteBuilder|RouteGroupBuilder|WebApplication|IApplicationBuilder)\s+(\w+)/g)) {
      const pc = closeOf(code, m.index + m[0].indexOf('('));
      const bo = code.indexOf('{', pc);
      const bc = bo >= 0 ? closeOf(code, bo) : -1;
      extFns.push({ name: m[1], param: m[2], s: bo, e: bc });
      binds.push({ name: m[2], s: bo, prefix: '', auth: null, fn: m[1] });
    }
    for (const m of code.matchAll(/\b(?:var|RouteGroupBuilder|IEndpointRouteBuilder)\s+(\w+)\s*=\s*([\w.]+)\.MapGroup\s*\(/g)) {
      const open = m.index + m[0].length - 1;
      const args = argsOf(code, open);
      const lit = args[0] && src.litAt(args[0].s);
      const parent = lookup(m[2], m.index);
      const chain = chainAfter(args.close);
      binds.push({ name: m[1], s: m.index, prefix: joinRoute(parent?.prefix || '', lit?.v || ''), auth: authFromChain(chain) ?? parent?.auth ?? null, fn: parent?.fn || null });
    }
    for (const m of code.matchAll(/\b(\w+)\.(RequireAuthorization|AllowAnonymous)\s*\(/g)) {
      const b = lookup(m[1], m.index);
      if (b) b.auth = m[2] === 'RequireAuthorization';
    }
    const extCalls = [];
    for (const m of code.matchAll(/(?<![\w.])([\w.]{1,80})\.Map(Get|Post|Put|Delete|Patch|Methods|Hub|Group)?\s*(<[^{};()]{0,200}?>)?\s*\(/g)) {
      const open = m.index + m[0].length - 1;
      const args = argsOf(code, open);
      const lit = args[0] && src.litAt(args[0].s);
      const recv = m[1];
      const b = lookup(recv, m.index);
      if (!lit || !(b || /^(app|endpoints|routes|builder|group|api|web|application|endpointRouteBuilder|e|r)$/i.test(recv.split('.').pop()))) continue;
      if (!/^[/~{]|^[\w-]+(\/|$)/.test(lit.v)) continue;
      const chain = chainAfter(args.close);
      const prefix = b?.prefix || '';
      if (m[2] === 'Group') {
        // app.MapGroup("/todos").MapTodosApi()  -> extension routes get the prefix
        for (const c of chain) if (!/^(Map(Get|Post|Put|Delete|Patch|Methods)|RequireAuthorization|AllowAnonymous|WithTags|WithName|WithOpenApi|WithDescription|AddEndpointFilter|RequireCors|RequireRateLimiting|CacheOutput|DisableAntiforgery|WithGroupName|WithMetadata|Produces|ProducesProblem)$/.test(c.name)) extCalls.push({ fn: c.name, prefix: joinRoute(prefix, lit.v), auth: authFromChain(chain) ?? b?.auth ?? null });
        continue;
      }
      let methods = m[2] ? [m[2].toUpperCase()] : ['ANY'];
      if (m[2] === 'Hub') methods = ['WS'];
      if (m[2] === 'Methods' && args[1]) { const ls = src.litsIn(args[1].s, args[1].e).map((l) => l.v.toUpperCase()); if (ls.length) methods = ls; }
      const handlerText = args[m[2] === 'Methods' ? 2 : 1] ? code.slice(args[m[2] === 'Methods' ? 2 : 1].s, args[m[2] === 'Methods' ? 2 : 1].e) : '';
      let auth = authFromChain(chain);
      if (auth == null && /\[\s*AllowAnonymous\b/.test(handlerText)) auth = false;
      if (auth == null && /\[\s*Authorize\b/.test(handlerText)) auth = true;
      if (auth == null) auth = b?.auth ?? null;
      const handler = m[2] === 'Hub' ? m[3]?.replace(/[<>\s]/g, '') : /^[\w.]+$/.test(handlerText.trim()) ? handlerText.trim() : undefined;
      for (const meth of methods) {
        const r = { method: meth, path: joinRoute(prefix, optional(lit.v)), line: lineOf(m.index), auth, framework: m[2] === 'Hub' ? 'signalr' : 'aspnet' };
        if (handler) r.handler = handler;
        if (b?.fn) hide(r, '_fn', b.fn);
        routes.push(r);
      }
      frameworks.add('aspnet');
      if (m[2] === 'Hub') frameworks.add('signalr');
    }
    for (const m of code.matchAll(/\b(\w+)\.(Map\w+Api|Map\w+Endpoints|Map\w+Routes|Register\w*)\s*\(\s*\)/g)) {
      const b = lookup(m[1], m.index);
      if (b && (b.prefix || b.auth != null)) extCalls.push({ fn: m[2], prefix: b.prefix, auth: b.auth });
    }

    // ---- requests
    const addReq = (method, a, at, client) => {
      if (!a) return;
      const url = cleanUrl(exprValue(src, a.s, a.e));
      if (url) requests.push({ method, url, line: lineOf(at), client });
    };
    for (const m of code.matchAll(new RegExp('\\.(' + CLIENT_METHODS + ')\\s*(?:<(?:[^<>()]|<(?:[^<>()]|<[^<>()]*>)*>)*>)?\\s*\\(', 'g'))) {
      const args = argsOf(code, m.index + m[0].length - 1);
      addReq(verb(m[1].replace(/(?:AsJson|FromJson|String|Stream|ByteArray)?Async$/, '')) || 'GET', args[0], m.index, 'httpclient');
    }
    for (const m of code.matchAll(/\bnew\s+HttpRequestMessage\s*\(/g)) {
      const args = argsOf(code, m.index + m[0].length - 1);
      if (args.length < 2) continue;
      const meth = verb(code.slice(args[0].s, args[0].e)) || (/new\s+HttpMethod\s*\(/.test(code.slice(args[0].s, args[0].e)) ? src.litsIn(args[0].s, args[0].e)[0]?.v?.toUpperCase() : null) || 'ANY';
      addReq(meth, args[1], m.index, 'httpclient');
    }
    for (const m of code.matchAll(/\bnew\s+RestRequest\s*\(/g)) {
      const args = argsOf(code, m.index + m[0].length - 1);
      const meth = args[1] ? verb(code.slice(args[1].s, args[1].e)) || 'GET' : 'GET';
      addReq(meth, args[0], m.index, 'restsharp');
    }
    for (const m of code.matchAll(/\bUnityWebRequest(?:Texture|AssetBundle|Multimedia)?\.(Get|Post|Put|Delete|Head|PostWwwForm|GetTexture|GetAssetBundle|GetAudioClip)\s*\(/g)) {
      const args = argsOf(code, m.index + m[0].length - 1);
      addReq(/^Get/.test(m[1]) ? 'GET' : m[1] === 'PostWwwForm' ? 'POST' : m[1].toUpperCase(), args[0], m.index, 'unitywebrequest');
      frameworks.add('unity');
    }
    for (const m of code.matchAll(/\bnew\s+UnityWebRequest\s*\(/g)) {
      const args = argsOf(code, m.index + m[0].length - 1);
      const ma = args[1] ? src.litAt(args[1].s)?.v || verb(code.slice(args[1].s, args[1].e).replace(/kHttpVerb/, '')) : 'GET';
      addReq(String(ma || 'GET').toUpperCase(), args[0], m.index, 'unitywebrequest');
    }

    facts.frameworks = [...frameworks].sort();
    hide(facts, '_extCalls', extCalls);
    return { imports, exports, routes, requests, screens, facts };
  },

  resolve(spec, fromPath, ctx) {
    const idx = csIndex(ctx);
    if (spec.startsWith('type:')) {
      const files = idx?.typeFiles.get(spec.slice(5));
      return files?.length === 1 ? { file: files[0] } : null;
    }
    if (idx?.fq.has(spec)) return { file: idx.fq.get(spec) };
    if (idx?.nsSet.has(spec)) return null;           // a project namespace: the type references carry the edges
    let best = null;
    for (const id of nugetIds(ctx) || []) if ((spec === id || spec.startsWith(id + '.')) && (!best || id.length > best.length)) best = id;
    if (best) return { pkg: 'nuget:' + best };
    if (SDK.test(spec)) return null;
    const segs = spec.split('.');
    return { pkg: 'nuget:' + segs.slice(0, Math.min(2, segs.length)).join('.') };
  },

  link(files) {
    const calls = [];
    for (const f of files) calls.push(...(f.facts?._extCalls || []));
    if (!calls.length) return;
    for (const f of files) for (const r of f.routes) {
      if (!r._fn) continue;
      const c = calls.find((x) => x.fn === r._fn);
      if (!c) continue;
      r.path = joinRoute(c.prefix, r.path);
      if (r.auth == null && c.auth != null) r.auth = c.auth;
    }
  },
};
