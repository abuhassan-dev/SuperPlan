// Swift: module imports and type references, SwiftUI views and UIKit view controllers as screens, URLSession /
// Alamofire requests, Vapor routes.
import { joinRoute } from '../util.mjs';
import { lex, braceTree, closeOf, argsOf, namedArg, exprValue, cleanUrl, docAbove, depthTracker, pascalRefs, AUTH_RE, verb, hide, declIndex } from './_shared-text.mjs';

const LEX = { sq: false, triple: ['"""'], interp: 'swift', swiftRaw: true, nested: true };
const APPLE = new Set(['Foundation', 'UIKit', 'SwiftUI', 'Combine', 'CoreData', 'CoreGraphics', 'CoreLocation', 'MapKit', 'AVFoundation', 'AVKit', 'Photos', 'PhotosUI',
  'StoreKit', 'WebKit', 'Security', 'CryptoKit', 'os', 'OSLog', 'Darwin', 'Dispatch', 'XCTest', 'AppKit', 'Cocoa', 'CoreML', 'Vision', 'ARKit', 'RealityKit',
  'SceneKit', 'SpriteKit', 'GameKit', 'GameplayKit', 'HealthKit', 'CloudKit', 'UserNotifications', 'LocalAuthentication', 'Network', 'SafariServices', 'MessageUI',
  'Contacts', 'ContactsUI', 'EventKit', 'EventKitUI', 'CoreBluetooth', 'CoreMotion', 'CoreImage', 'CoreText', 'QuartzCore', 'Metal', 'MetalKit', 'Charts',
  'SwiftData', 'Observation', 'WidgetKit', 'ActivityKit', 'AppIntents', 'Intents', 'IntentsUI', 'AuthenticationServices', 'UniformTypeIdentifiers', 'Accelerate',
  'Testing', 'Swift', '_Concurrency', 'Glibc', 'FoundationNetworking', 'CoreFoundation', 'ImageIO', 'MobileCoreServices', 'CoreServices', 'PDFKit', 'QuickLook',
  'NaturalLanguage', 'Speech', 'SoundAnalysis', 'CoreHaptics', 'GameController', 'MultipeerConnectivity', 'NetworkExtension', 'PassKit', 'CarPlay', 'ClockKit',
  'WatchKit', 'WatchConnectivity', 'TabularData', 'RegexBuilder', 'BackgroundTasks', 'AdSupport', 'AppTrackingTransparency', 'CoreTelephony', 'SystemConfiguration',
  'Distributed', 'Synchronization', 'CoreSpotlight', 'FamilyControls', 'DeviceActivity', 'ManagedSettings', 'TipKit', 'VisionKit', 'CoreTransferable']);
const VC_BASE = /^(UIViewController|UITableViewController|UICollectionViewController|UIPageViewController|UITabBarController|UISplitViewController|NSViewController|\w+ViewController)$/;
const TYPE_DECL = /^[ \t]*(?:@\w+(?:\([^)\n]*\))?\s+)*(?:(?:public|open|internal|fileprivate|private|final|indirect|nonisolated)\s+)*(?:class|struct|enum|protocol|actor)\s+([A-Z]\w*)/m;

function firstCall(code, s, e) {
  let depth = 0;
  for (let i = s; i < e; i++) {
    const c = code[i];
    if (c === '(' || c === '[') { depth++; continue; }
    if (c === ')' || c === ']') { depth--; continue; }
    if (depth === 0 && /[A-Z]/.test(c) && !/[\w.]/.test(code[i - 1] || '')) {
      const m = /^([A-Z]\w*)\s*(?:<[^<>()]*>)?\s*[({]/.exec(code.slice(i, i + 80));
      if (m) return m[1];
    }
  }
  return null;
}

/** Top-level view calls inside a closure body [s, e): A().tabItem{}, B() ... */
function topCalls(code, s, e) {
  const out = [];
  let depth = 0;
  for (let i = s; i < e; i++) {
    const c = code[i];
    if (c === '(' || c === '[' || c === '{') { depth++; continue; }
    if (c === ')' || c === ']' || c === '}') { depth--; continue; }
    if (depth === 0 && /[A-Z]/.test(c) && !/[\w.]/.test(code[i - 1] || '')) {
      const m = /^([A-Z]\w*)\s*(?:<[^<>()]*>)?\s*[({]/.exec(code.slice(i, i + 80));
      if (m) { out.push(m[1]); i += m[1].length - 1; }
    }
  }
  return out;
}

export default {
  id: 'swift',
  exts: ['.swift'],

  extract(file, ctx) {
    const src = lex(file.text, LEX);
    const { code, text, lineOf } = src;
    const imports = [], exports = [], routes = [], requests = [], screens = [];
    const frameworks = new Set();
    const depth = depthTracker(code);

    // ---- imports
    for (const m of code.matchAll(/(^|\n)[ \t]*(?:@\w+\s+)*import\s+(?:(?:typealias|struct|class|enum|protocol|let|var|func)\s+)?([A-Za-z_]\w*)/g)) {
      imports.push({ spec: m[2], line: lineOf(m.index + m[1].length) });
    }
    const mods = new Set(imports.map((i) => i.spec));
    if (mods.has('SwiftUI')) frameworks.add('swiftui');
    if (mods.has('UIKit')) frameworks.add('uikit');
    if (mods.has('Vapor')) frameworks.add('vapor');
    if (mods.has('Alamofire')) frameworks.add('alamofire');

    // type references -> the one file declaring the type
    const index = declIndex(ctx, 'swift', ['.swift'], TYPE_DECL);
    const local = new Set([...code.matchAll(/\b(?:class|struct|enum|protocol|actor)\s+([A-Z]\w*)/g)].map((m) => m[1]));
    if (index) {
      for (const [name, at] of pascalRefs(code)) {
        if (local.has(name)) continue;
        const files = index.get(name);
        if (files?.length === 1 && files[0] !== file.path) imports.push({ spec: 'type:' + name, line: lineOf(at) });
      }
    }

    // ---- exports and screens of this file
    for (const m of code.matchAll(/(^|\n)[ \t]*((?:@\w+(?:\([^)\n]*\))?\s+)*)((?:(?:public|open|internal|fileprivate|private|final|indirect|nonisolated)\s+)*)(class|struct|enum|protocol|actor)\s+([A-Z]\w*)(?:<[^{};()]{0,200}?>)?\s*(?::\s*([^{]*))?\{/g)) {
      const at = m.index + m[1].length + /^[ \t]*/.exec(m[0].slice(m[1].length))[0].length + m[2].length;
      if (depth(at) !== 0 || /\b(private|fileprivate)\b/.test(m[3])) continue;
      const bases = (m[6] || '').split(',').map((b) => b.trim().replace(/<.*$/, '').split('.').pop()).filter(Boolean);
      const isView = m[4] === 'struct' && bases.includes('View');
      exports.push({ name: m[5], kind: isView ? 'component' : /^(class|struct|actor)$/.test(m[4]) ? 'class' : 'type', line: lineOf(at), doc: docAbove(text, at) });
      if (m[4] === 'class' && bases[0] && VC_BASE.test(bases[0])) {
        screens.push({ route: m[5], name: m[5], line: lineOf(at), framework: 'uikit' });
        frameworks.add('uikit');
      }
    }
    for (const m of code.matchAll(/(^|\n)[ \t]*((?:(?:public|internal|private|fileprivate|@\w+)\s+)*)func\s+(\w+)/g)) {
      const at = m.index + m[1].length;
      if (depth(at) !== 0 || /\b(private|fileprivate)\b/.test(m[2])) continue;
      exports.push({ name: m[3], kind: 'function', line: lineOf(at), doc: docAbove(text, at) });
    }
    exports.sort((a, b) => a.line - b.line);

    // ---- SwiftUI destinations (screens are attached to the view's own file in link)
    const dests = [];
    const trailing = (k) => {
      while (k < code.length && /\s/.test(code[k])) k++;
      if (code[k] !== '{') return null;
      const c = closeOf(code, k);
      return c < 0 ? null : { s: k + 1, e: c };
    };
    for (const m of code.matchAll(/(?<![\w.])NavigationLink\s*(\()?/g)) {
      let name = null;
      let k = m.index + m[0].length;
      if (m[1]) {
        const args = argsOf(code, k - 1);
        const d = namedArg(src, args, 'destination', ':');
        if (d) name = firstCall(code, d.s, d.e);
        k = args.close + 1;
      }
      if (!name) { const t = trailing(k); if (t) name = firstCall(code, t.s, t.e); }
      if (name) dests.push({ name, kind: 'link', line: lineOf(m.index) });
    }
    for (const m of code.matchAll(/\.(navigationDestination|sheet|fullScreenCover|popover)\s*\(/g)) {
      const args = argsOf(code, m.index + m[0].length - 1);
      let name = null;
      const c = namedArg(src, args, 'content', ':') || namedArg(src, args, 'destination', ':');
      if (c) name = firstCall(code, c.s, c.e);
      if (!name) { const t = trailing(args.close + 1); if (t) name = firstCall(code, t.s, t.e); }
      if (name) dests.push({ name, kind: m[1], line: lineOf(m.index) });
    }
    for (const m of code.matchAll(/(?<![\w.])(TabView|WindowGroup)\s*(?:\([^)]*\))?\s*\{/g)) {
      const open = m.index + m[0].length - 1;
      const c = closeOf(code, open);
      if (c < 0) continue;
      for (const name of topCalls(code, open + 1, c)) dests.push({ name, kind: m[1] === 'WindowGroup' ? 'root' : 'tab', line: lineOf(m.index) });
    }

    // ---- requests
    const usesSession = /\bURLSession\b|\bdataTask\b|\bURLRequest\b|\.data\(\s*(from|for)\s*:/.test(code);
    if (usesSession) {
      for (const m of code.matchAll(/(?<![\w.])URL\s*\(\s*string\s*:\s*/g)) {
        const args = argsOf(code, code.indexOf('(', m.index));
        const a = args[0];
        if (!a) continue;
        const v = exprValue(src, a.s + (code.slice(a.s, a.e).indexOf(':') + 1), a.e);
        const url = cleanUrl(v);
        if (!url) continue;
        const after = text.slice(m.index, Math.min(text.length, m.index + 800));
        const endFn = after.search(/\n\s*(?:(?:private|public|internal|static|@\w+)\s+)*func\s/);
        const mm = /\.httpMethod\s*=\s*"(\w+)"/.exec(endFn > 0 ? after.slice(0, endFn) : after);
        requests.push({ method: mm ? mm[1].toUpperCase() : 'GET', url, line: lineOf(m.index), client: 'urlsession' });
      }
    }
    for (const m of code.matchAll(/(?<![\w.])(AF|Alamofire|[\w.]*[sS]ession)\.(request|upload|download|streamRequest)\s*\(/g)) {
      if (m[1] !== 'AF' && m[1] !== 'Alamofire' && !mods.has('Alamofire')) continue;
      const args = argsOf(code, m.index + m[0].length - 1);
      const urlArg = m[2] === 'upload' ? args.find((a) => /^to\s*:/.test(code.slice(a.s, a.e))) || args[1] : args[0];
      if (!urlArg) continue;
      const off = /^to\s*:/.test(code.slice(urlArg.s, urlArg.e)) ? code.slice(urlArg.s, urlArg.e).indexOf(':') + 1 : 0;
      const url = cleanUrl(exprValue(src, urlArg.s + off, urlArg.e));
      if (!url) continue;
      const ma = namedArg(src, args, 'method', ':');
      let method = m[2] === 'upload' ? 'POST' : 'GET';
      if (ma) method = verb(code.slice(ma.s, ma.e)) || method;
      requests.push({ method, url, line: lineOf(m.index), client: 'alamofire' });
      frameworks.add('alamofire');
    }

    // ---- Vapor
    const collections = [];
    if (mods.has('Vapor')) {
      const binds = [];
      const tree = braceTree(code);
      const blockEnd = (idx) => tree.enclosingClose(idx);
      const lookup = (name, i) => { let b = null; for (const x of binds) if (x.name === name && x.s <= i && i < x.e && (!b || x.s > b.s)) b = x; return b; };
      const segsOf = (args) => {
        const segs = [];
        for (const a of args) {
          const t = code.slice(a.s, a.e).trim();
          if (/^\w+\s*:/.test(t)) break;
          const l = src.litAt(a.s);
          if (l && l.s === a.s) segs.push(l.v === '**' ? '*' : l.v);
          else if (t === '.catchall') segs.push('*');
          else if (t === '.anything') segs.push(':param');
          else if (/^\.parameter\s*\(\s*"(\w+)"/.test(text.slice(a.s, a.e))) segs.push(':' + /"(\w+)"/.exec(text.slice(a.s, a.e))[1]);
          else if (/^\.constant\s*\(/.test(t)) { const l2 = src.litsIn(a.s, a.e)[0]; if (l2) segs.push(l2.v); }
          else segs.push(':param');
        }
        return segs;
      };
      // RouteCollection boot(routes:)
      for (const m of code.matchAll(/\b(?:struct|class|final\s+class)\s+(\w+)\s*:\s*[^{]*\bRouteCollection\b[^{]*\{/g)) {
        const bo = m.index + m[0].length - 1;
        const bc = closeOf(code, bo);
        const body = code.slice(bo, bc < 0 ? code.length : bc);
        const bm = /func\s+boot\s*\(\s*(?:routes|_)?\s*(\w+)\s*:\s*(?:any\s+)?RoutesBuilder\s*\)[^{]*\{/.exec(body);
        if (bm) { const s = bo + bm.index + bm[0].length - 1; binds.push({ name: bm[1], s, e: closeOf(code, s), prefix: '', auth: false, coll: m[1] }); }
      }
      // root builders
      for (const m of code.matchAll(/\b(app|routes|builder)\b/g)) if (!lookup(m[1], m.index)) binds.push({ name: m[1], s: 0, e: code.length, prefix: '', auth: false, root: true });
      // let x = y.grouped(...)...
      for (const m of code.matchAll(/\blet\s+(\w+)\s*=\s*(\w+)((?:\s*\.\s*grouped\s*\([^)]*(?:\([^)]*\)[^)]*)*\))+)/g)) {
        const parent = lookup(m[2], m.index);
        if (!parent) continue;
        let prefix = parent.prefix, auth = parent.auth;
        for (const g of m[3].matchAll(/\.\s*grouped\s*\(/g)) {
          const open = m.index + m[0].indexOf(m[3]) + g.index + g[0].length - 1;
          const args = argsOf(code, open);
          const lits = args.filter((a) => src.litAt(a.s)?.s === a.s);
          if (lits.length) prefix = joinRoute(prefix, ...segsOf(args));
          else if (args.some((a) => AUTH_RE.test(code.slice(a.s, a.e)))) auth = true;
        }
        binds.push({ name: m[1], s: m.index, e: blockEnd(m.index), prefix, auth, coll: parent.coll });
      }
      // y.group("x") { x in ... }  /  y.grouped(Auth()).group("x") { x in }
      for (const m of code.matchAll(/\b(\w+)((?:\s*\.\s*grouped\s*\([^)]*(?:\([^)]*\)[^)]*)*\))*)\s*\.\s*group\s*\(/g)) {
        const parent = lookup(m[1], m.index);
        if (!parent) continue;
        const open = m.index + m[0].length - 1;
        const args = argsOf(code, open);
        let k = args.close + 1;
        while (/\s/.test(code[k] || '')) k++;
        if (code[k] !== '{') continue;
        const pm = /^\{\s*(\w+)\s+in\b/.exec(code.slice(k, k + 60));
        if (!pm) continue;
        let auth = parent.auth || AUTH_RE.test(m[2] || '');
        const segs = segsOf(args);
        if (!segs.length && args.some((a) => AUTH_RE.test(code.slice(a.s, a.e)))) auth = true;
        binds.push({ name: pm[1], s: k, e: closeOf(code, k), prefix: joinRoute(parent.prefix, ...segs), auth, coll: parent.coll });
      }
      for (const m of code.matchAll(/\b(\w+)((?:\s*\.\s*grouped\s*\([^)]*(?:\([^)]*\)[^)]*)*\))*)\s*\.\s*(get|post|put|patch|delete|on|webSocket)\s*([({])/g)) {
        const b = lookup(m[1], m.index);
        if (!b) continue;
        const open = m.index + m[0].length - 1;
        let args = m[4] === '(' ? argsOf(code, open) : [];
        let method = m[3] === 'webSocket' ? 'WS' : m[3].toUpperCase();
        if (m[3] === 'on') { if (!args[0]) continue; method = verb(code.slice(args[0].s, args[0].e)) || 'ANY'; args = args.slice(1); }
        let prefix = b.prefix, auth = b.auth;
        if (m[2]) for (const g of m[2].matchAll(/\.\s*grouped\s*\(/g)) {
          const gOpen = m.index + m[1].length + g.index + g[0].length - 1;
          const ga = argsOf(code, gOpen);
          if (ga.some((a) => src.litAt(a.s)?.s === a.s)) prefix = joinRoute(prefix, ...segsOf(ga));
          else if (ga.some((a) => AUTH_RE.test(code.slice(a.s, a.e)))) auth = true;
        }
        const ua = namedArg(src, args, 'use', ':');
        const r = { method, path: joinRoute(prefix, ...segsOf(args)), line: lineOf(m.index), auth: auth ? true : null, framework: 'vapor' };
        if (ua) r.handler = code.slice(ua.s, ua.e).trim();
        if (b.coll) hide(r, '_coll', b.coll);
        routes.push(r);
        frameworks.add('vapor');
      }
      for (const m of code.matchAll(/\b(\w+)((?:\s*\.\s*grouped\s*\([^)]*(?:\([^)]*\)[^)]*)*\))*)\s*\.\s*register\s*\(\s*collection\s*:\s*(\w+)/g)) {
        const b = lookup(m[1], m.index);
        let prefix = b?.prefix || '', auth = b?.auth || false;
        for (const g of (m[2] || '').matchAll(/\.\s*grouped\s*\(/g)) {
          const ga = argsOf(code, m.index + m[1].length + g.index + g[0].length - 1);
          if (ga.some((a) => src.litAt(a.s)?.s === a.s)) prefix = joinRoute(prefix, ...segsOf(ga));
          else if (ga.some((a) => AUTH_RE.test(code.slice(a.s, a.e)))) auth = true;
        }
        collections.push({ name: m[3], prefix, auth });
      }
    }

    const facts = { frameworks: [...frameworks].sort() };
    hide(facts, '_dests', dests);
    hide(facts, '_collections', collections);
    return { imports, exports, routes, requests, screens, facts };
  },

  resolve(spec, fromPath, ctx) {
    if (spec.startsWith('type:')) {
      const files = declIndex(ctx, 'swift', ['.swift'], TYPE_DECL)?.get(spec.slice(5));
      return files?.length === 1 ? { file: files[0] } : null;
    }
    if (APPLE.has(spec)) return null;
    const local = ctx.paths.filter((p) => p.endsWith('.swift') && (p.startsWith('Sources/' + spec + '/') || p.includes('/Sources/' + spec + '/'))).sort();
    if (local.length) return { file: local[0] };
    return { pkg: 'swiftpm:' + spec };
  },

  link(files) {
    const views = new Map();
    for (const f of files) for (const e of f.exports) if (e.kind === 'component' && !views.has(e.name)) views.set(e.name, { f, line: e.line });
    const seen = new Set();
    for (const f of files) {
      for (const d of f.facts?._dests || []) {
        const v = views.get(d.name);
        if (!v) continue;
        const route = d.kind === 'root' ? '/' : d.name;
        const key = v.f.path + '|' + route;
        if (seen.has(key)) continue;
        seen.add(key);
        v.f.screens.push({ route, name: d.name, line: v.line, framework: 'swiftui' });
      }
    }
    const colls = [];
    for (const f of files) colls.push(...(f.facts?._collections || []));
    if (colls.length) {
      for (const f of files) for (const r of f.routes) {
        if (!r._coll) continue;
        const c = colls.find((x) => x.name === r._coll);
        if (!c) continue;
        r.path = joinRoute(c.prefix, r.path);
        if (c.auth) r.auth = true;
      }
    }
  },
};
