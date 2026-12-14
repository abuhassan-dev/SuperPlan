// The text a person wrote for a map (names, descriptions, notes), found in a built graph, and translations laid over it.
import fs from 'node:fs';
import path from 'node:path';

const TEXT_KEYS = new Set(['label', 'summary', 'details', 'n', 'd', 'title', 'description', 'note', 'request']);
const SKIP = new Set(['tool', 'stacks', 'health', 'stats', 'edges', 'root', 'ex', 'tr', 'langs', 'coverage']);

/**
 * Short, stable key for a piece of text. The viewer has the same function (viewer/10-core.js): keep them identical.
 * Two 32-bit FNV-1a hashes over UTF-16 code units, as 16 hex characters.
 */
export function textKey(s) {
  let a = 0x811c9dc5, b = 0x01000193 ^ 0x9e3779b9;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x85ebca6b) ^ (b >>> 13);
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

/**
 * @returns {{ texts: Map<string, string>, langs: Set<string> }}
 * texts: every plain-string text, in reading order, with the part it was first seen in. langs: languages given inline as { ar: …, en: … }.
 */
export function collectTexts(graph) {
  const texts = new Map();
  const langs = new Set();
  const add = (v, where) => {
    if (typeof v === 'string') { const s = v.trim(); if (s && !texts.has(v)) texts.set(v, where); }
    else if (v && typeof v === 'object' && !Array.isArray(v)) for (const [k, x] of Object.entries(v)) if (typeof x === 'string' && x.trim()) langs.add(k);
  };
  const walk = (o, where) => {
    if (Array.isArray(o)) { for (const x of o) walk(x, where); return; }
    if (!o || typeof o !== 'object') return;
    for (const [k, v] of Object.entries(o)) {
      if (SKIP.has(k)) continue;
      if (TEXT_KEYS.has(k)) add(v, where);
      else if (v && typeof v === 'object') walk(v, where);
    }
  };
  add(graph.project?.name, 'project'); add(graph.project?.summary, 'project');
  walk(graph.nodes, 'parts');
  walk({ xedges: graph.xedges, flows: graph.flows, tour: graph.tour, notes: graph.notes, recent: graph.recent }, 'flows and notes');
  for (const f of graph.files || []) walk(f, f.node || 'files');
  return { texts, langs };
}

/** Read superplan/translations/<lang>/*.json: each file is { "original text": "translation" }. */
export function loadTranslations(outDir) {
  const dir = path.join(outDir, 'translations');
  const result = {};
  const errors = [];
  let langs = [];
  try { langs = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort(); } catch {}
  for (const lang of langs) {
    const dict = {};
    for (const f of fs.readdirSync(path.join(dir, lang)).filter((x) => x.endsWith('.json')).sort()) {
      let data;
      try { data = JSON.parse(fs.readFileSync(path.join(dir, lang, f), 'utf8')); } catch (err) { errors.push(`translations/${lang}/${f} is not valid JSON: ${err.message}`); continue; }
      if (!data || typeof data !== 'object' || Array.isArray(data)) { errors.push(`translations/${lang}/${f} must be an object of { "original text": "translation" }`); continue; }
      for (const [src, tr] of Object.entries(data)) if (typeof tr === 'string' && tr.trim()) dict[src] = tr;
    }
    result[lang] = dict;
  }
  return { translations: result, errors };
}

/** Put translations on a graph: graph.tr[lang][textKey] = text, graph.langs, graph.coverage. Returns a per-language count. */
export function applyTranslations(graph, translations) {
  const { texts, langs } = collectTexts(graph);
  const total = texts.size;
  const tr = {};
  const coverage = {};
  const report = [];
  for (const [lang, dict] of Object.entries(translations || {})) {
    if (lang === graph.lang) continue;
    const out = {};
    let done = 0;
    for (const src of texts.keys()) {
      const v = dict[src] ?? dict[src.trim()];
      if (v != null) { out[textKey(src)] = v; done++; }
    }
    if (!done) continue;
    tr[lang] = out;
    coverage[lang] = total ? Math.round((done / total) * 100) : 100;
    report.push({ lang, done, total });
  }
  graph.tr = tr;
  graph.coverage = coverage;
  graph.langs = [...new Set([graph.lang, ...langs, ...Object.keys(tr)])];
  return report;
}
