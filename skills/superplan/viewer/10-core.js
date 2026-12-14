'use strict';
// Data, language, state and small helpers shared by the rest of the viewer.
const G = JSON.parse(document.getElementById('sp-data').textContent);
const LOCALES = JSON.parse(document.getElementById('sp-locales').textContent);
const $ = (id) => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem('superplan.' + k); return v == null ? d : v; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('superplan.' + k, v); } catch {} },
};

const S = {
  lang: LOCALES[store.get('lang', '')] ? store.get('lang') : (LOCALES[G.lang] ? G.lang : 'en'),
  clang: store.get('clang', ''),      // language of the map's own text; '' follows the interface
  numerals: store.get('numerals', ''),  // '' the language's own default · 'latn' 123 · a numbering system the language offers
  theme: store.get('theme', 'auto'),
  dev: store.get('dev', G.audience === 'developers' ? '1' : '0') === '1',
  board: '',            // '' root · 'n:<nodeId>' · 'd:<nodeId>|<dir>' · 't:<traceId>'
  sel: null,            // selected item id on the board
  impact: null,         // Map itemId -> count, while impact mode is on
  zoom: 1, x: 0, y: 0,
  trace: null,          // { title, files:Set<idx>, nodes:Set<id> } for a 't:' board
};

// ---- language -----------------------------------------------------------------------------------
const rtl = () => (LOCALES[S.lang]?.meta?.dir === 'rtl');
function t(key, params = {}) {
  const pick = (code) => {
    const m = LOCALES[code]?.messages;
    if (!m) return undefined;
    if (params.count != null) {
      let form = 'other';
      try { form = new Intl.PluralRules(code).select(Number(params.count)); } catch {}
      if (m[key + '_' + form] != null) return m[key + '_' + form];
      if (m[key + '_other'] != null) return m[key + '_other'];
    }
    return m[key];
  };
  const msg = pick(S.lang) ?? pick('en') ?? key;
  return String(msg).replace(/\{(\w+)\}/g, (all, name) => (params[name] != null ? String(params[name]) : all));
}
const has = (key) => LOCALES[S.lang]?.messages?.[key] != null || LOCALES.en?.messages?.[key] != null;
/** Text from the map's own files: a string, or { ar: '…', en: '…' }. */
function tx(v) {
  if (v == null) return '';
  const want = textLang();
  if (typeof v === 'string') {
    const dict = want !== G.lang && G.tr ? G.tr[want] : null;
    return dict ? (dict[textKey(v)] ?? v) : v;
  }
  return v[want] ?? v[G.lang] ?? v.en ?? Object.values(v)[0] ?? '';
}
/** The language the map's own text is shown in. */
const textLang = () => (S.clang && MAP_LANGS.includes(S.clang) ? S.clang : S.lang);
const MAP_LANGS = Array.isArray(G.langs) && G.langs.length ? G.langs : [G.lang];
/** Same function as scripts/lib/texts.mjs: keep them identical. */
const KEYS = new Map();
function textKey(s) {
  let k = KEYS.get(s);
  if (k) return k;
  let a = 0x811c9dc5, b = 0x01000193 ^ 0x9e3779b9;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x85ebca6b) ^ (b >>> 13);
  }
  k = (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
  KEYS.set(s, k);
  return k;
}
/** A language's name in its own words, then in the reader's. */
function langName(code) {
  if (LOCALES[code]) return LOCALES[code].meta.name;
  try { return new Intl.DisplayNames([code], { type: 'language' }).of(code) || code; } catch { return code; }
}
function langNameHere(code) {
  try { return new Intl.DisplayNames([S.lang], { type: 'language' }).of(code) || langName(code); } catch { return langName(code); }
}
const numLocale = () => (S.numerals && (LOCALES[S.lang]?.meta?.numerals || []).includes(S.numerals) ? `${S.lang}-u-nu-${S.numerals}` : S.lang);
const num = (n) => { try { return new Intl.NumberFormat(numLocale()).format(n); } catch { return String(n); } };
const AGENT = ({ claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode' })[G.agent] || 'Claude Code';

// ---- DOM ----------------------------------------------------------------------------------------
/** el('div.card', { title: 'x', onclick: fn }, child, 'text', [more]) — text is never parsed as HTML. */
function el(spec, attrs, ...kids) {
  const [tag, ...cls] = spec.split('.');
  const node = document.createElement(tag || 'div');
  if (cls.length) node.className = cls.join(' ');
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) { kids.unshift(attrs); attrs = null; }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k === 'style') node.style.cssText = v;
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  const add = (k) => { if (k == null || k === false) return; if (Array.isArray(k)) k.forEach(add); else node.append(k instanceof Node ? k : String(k)); };
  kids.forEach(add);
  return node;
}
/** A path, address or identifier: always left-to-right, whatever the page direction. */
const code = (text, cls = '') => el('bdi.mono' + (cls ? '.' + cls : ''), { dir: 'ltr' }, text);
const SVGNS = 'http://www.w3.org/2000/svg';
function svg(tag, attrs) { const n = document.createElementNS(SVGNS, tag); for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, v); return n; }
const clear = (node) => { while (node.firstChild) node.firstChild.remove(); return node; };

let toastTimer;
function toast(msg) {
  const n = $('toast');
  n.textContent = msg; n.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { n.hidden = true; }, 2600);
}
async function copy(text, done) {
  try { await navigator.clipboard.writeText(text); } catch {
    const ta = el('textarea', { style: 'position:fixed;opacity:0' }); ta.value = text; document.body.append(ta); ta.select();
    try { document.execCommand('copy'); } catch {} ta.remove();
  }
  toast(done || t('ui.copied'));
}

// ---- indexes over the graph ---------------------------------------------------------------------
const nodeById = new Map(G.nodes.map((n) => [n.id, n]));
const kids = new Map();                                   // parentId|'' -> node[]
for (const n of G.nodes) { const k = n.parent || ''; (kids.get(k) || kids.set(k, []).get(k)).push(n); }
const fileIdx = new Map(G.files.map((f, i) => [f.p, i]));
const ownFiles = new Map();                               // nodeId -> idx[]
G.files.forEach((f, i) => (ownFiles.get(f.node) || ownFiles.set(f.node, []).get(f.node)).push(i));
const chainCache = new Map();
/** [top ancestor, …, node] */
function chain(id) {
  if (!chainCache.has(id)) { const c = []; for (let n = nodeById.get(id); n; n = nodeById.get(n.parent)) c.unshift(n.id); chainCache.set(id, c); }
  return chainCache.get(id);
}
const deepCache = new Map();
/** Every file in a node or anything inside it. */
function deepFiles(id) {
  if (!deepCache.has(id)) {
    const out = [...(ownFiles.get(id) || [])];
    for (const c of kids.get(id) || []) out.push(...deepFiles(c.id));
    deepCache.set(id, out);
  }
  return deepCache.get(id);
}
const OUT = G.files.map(() => []);                        // idx -> [[to, kind, label?]]
const IN = G.files.map(() => []);
for (const [a, b, kind, label] of G.edges) { OUT[a].push([b, kind, label]); IN[b].push([a, kind, label]); }

const findings = (G.health?.findings || []);
const findingsByFile = new Map();
for (const f of findings) if (f.file != null && fileIdx.has(f.file)) { const i = fileIdx.get(f.file); (findingsByFile.get(i) || findingsByFile.set(i, []).get(i)).push(f); }
const SEV = ['high', 'medium', 'low', 'info'];
const worst = (list) => SEV.find((s) => list.some((f) => f.severity === s)) || null;

const recentByFile = new Map();                           // idx -> { change, note, task }
const recentByNode = new Map();
for (const task of G.recent?.tasks || []) for (const it of task.items) {
  const rec = { change: it.change, note: it.note, task: task.title, ref: it.ref };
  if (it.file && fileIdx.has(it.file)) recentByFile.set(fileIdx.get(it.file), rec);
  else if (nodeById.has(it.ref)) recentByNode.set(it.ref, rec);
}
const notesByRef = new Map();
for (const n of G.notes || []) (notesByRef.get(n.ref) || notesByRef.set(n.ref, []).get(n.ref)).push(n);

const fileName = (f) => f.p.slice(f.p.lastIndexOf('/') + 1);
const fileTitle = (f) => (S.dev ? fileName(f) : tx(f.n) || fileName(f));
const kindLabel = (k) => t('kinds.' + k);

function editorUrl(path, line) {
  const abs = (G.root || '').replace(/\\/g, '/').replace(/\/$/, '') + '/' + path;
  const schemes = { vscode: 'vscode://file', 'vscode-insiders': 'vscode-insiders://file', vscodium: 'vscodium://file', cursor: 'cursor://file', windsurf: 'windsurf://file', zed: 'zed://file' };
  const ed = G.editor || 'vscode';
  if (ed.includes('{path}')) return ed.replace('{path}', encodeURI(abs)).replace('{line}', line || 1).replace('{column}', 1);
  if (ed === 'idea' || ed === 'phpstorm' || ed === 'webstorm' || ed === 'pycharm' || ed === 'rider' || ed === 'android-studio') return `${ed}://open?file=${encodeURIComponent(abs)}&line=${line || 1}`;
  return `${schemes[ed] || schemes.vscode}${encodeURI(abs.startsWith('/') ? abs : '/' + abs)}${line ? ':' + line : ''}`;
}

// ---- credit -------------------------------------------------------------------------------------
const CREDIT_URL = 'https://mayon.dev';
/** "by mayon.dev", as a link that opens in a new tab and tells the site nothing about this map. */
function credit(cls) {
  return el('a' + (cls ? '.' + cls : ''), { href: CREDIT_URL, target: '_blank', rel: 'noopener noreferrer' }, 'by ', el('b', 'mayon.dev'));
}
