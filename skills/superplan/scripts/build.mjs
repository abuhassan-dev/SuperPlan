#!/usr/bin/env node
// Step 2: build the map. Reads the scan and what the agent wrote, checks it, runs the health check,
// and writes superplan/graph.json and the self-contained superplan/index.html.
//   node build.mjs [root] [--agent claude|codex|opencode] [--json] [--no-scan]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanRoot } from './scan.mjs';
import { listFiles } from './lib/walk.mjs';
import { diskContext } from './lib/context.mjs';
import { buildGraph, mergeDescriptions } from './lib/graph.mjs';
import { collectHealth } from './lib/findings.mjs';
import { loadTranslations, applyTranslations } from './lib/texts.mjs';
import { readSettings } from './lib/settings.mjs';
import { loadLocales } from './lib/i18n.mjs';
import { detectAgent } from './lib/agent.mjs';
import { OUT_DIR, VERSION, parseArgs, readJson, writeJson, fail } from './lib/util.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const VIEWER = path.resolve(here, '../viewer');

export function renderHtml(graph, locales) {
  const tpl = fs.readFileSync(path.join(VIEWER, 'index.html'), 'utf8');
  const css = fs.readdirSync(VIEWER).filter((f) => f.endsWith('.css')).sort().map((f) => fs.readFileSync(path.join(VIEWER, f), 'utf8')).join('\n');
  const js = fs.readdirSync(VIEWER).filter((f) => f.endsWith('.js')).sort().map((f) => `// ---- ${f}\n` + fs.readFileSync(path.join(VIEWER, f), 'utf8')).join('\n');
  // "<" never appears raw inside the data block, so nothing in a file name or description can close the script tag.
  const safe = (obj) => JSON.stringify(obj).replace(/</g, '\\u003c').replace(/[\u2028\u2029]/g, (c) => '\\u' + c.charCodeAt(0).toString(16));
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const meta = locales[graph.lang]?.meta || locales.en.meta;
  const title = typeof graph.project.name === 'string' ? graph.project.name : graph.project.name[graph.lang] || Object.values(graph.project.name)[0];
  // Function replacements, so "$&" and friends in the inserted text are never read as patterns.
  return tpl
    .replace('__LANG__', () => esc(graph.lang))
    .replace('__DIR__', () => (meta.dir === 'rtl' ? 'rtl' : 'ltr'))
    .replace('__TITLE__', () => esc(title) + ' · SuperPlan')
    .replace('/*__CSS__*/', () => css)
    .replace('"__DATA__"', () => safe(graph))
    .replace('"__LOCALES__"', () => safe(locales))
    .replace('/*__JS__*/', () => js.replace(/<\/script/gi, '<\\/script'));
}

export async function build(root, { agent, rescan = true } = {}) {
  const out = path.join(root, OUT_DIR);
  const scanFile = path.join(out, '.cache', 'scan.json');
  let scan, ctx;
  if (rescan || !fs.existsSync(scanFile)) {
    ({ scan, ctx } = await scanRoot(root));
    writeJson(scanFile, scan);
  } else {
    scan = readJson(scanFile);
    const listed = listFiles(root);
    ctx = diskContext(root, listed.paths, listed.all);
  }
  const archFile = path.join(out, 'architecture.json');
  if (!fs.existsSync(archFile)) return { ok: false, errors: [`${OUT_DIR}/architecture.json does not exist yet: write it first (references/schema.md)`], warnings: [] };
  let arch;
  try { arch = JSON.parse(fs.readFileSync(archFile, 'utf8')); } catch (err) { return { ok: false, errors: [`architecture.json is not valid JSON: ${err.message}`], warnings: [] }; }

  const descDir = path.join(out, 'descriptions');
  const descList = [];
  const parseErrors = [];
  if (fs.existsSync(descDir)) {
    for (const f of fs.readdirSync(descDir).sort()) {
      if (!f.endsWith('.json')) continue;
      try { descList.push({ file: `descriptions/${f}`, data: JSON.parse(fs.readFileSync(path.join(descDir, f), 'utf8')) }); } catch (err) { parseErrors.push(`descriptions/${f} is not valid JSON: ${err.message}`); }
    }
  }
  const { descriptions, problems } = mergeDescriptions(descList);
  const recent = readJson(path.join(out, 'recent-work.json'));
  const locales = loadLocales();
  if (arch.language && !locales[arch.language]) parseErrors.push(`language "${arch.language}" has no folder in locales/ (available: ${Object.keys(locales).join(', ')}). Text can still be written in it, but the map's own buttons will be in English.`);

  const health = await collectHealth({ out, ctx, scan, arch });

  const res = buildGraph({ scan, arch, descriptions, recent, health, agent: detectAgent(process.env, agent) });
  res.errors.unshift(...parseErrors.filter((e) => e.includes('not valid JSON')), ...problems);
  res.warnings.unshift(...parseErrors.filter((e) => !e.includes('not valid JSON')), ...health.errors.map((e) => `health rule failed: ${e}`));
  if (res.errors.length || !res.graph) return { ok: false, ...res };

  // Other languages laid over the text: superplan/translations/<lang>/*.json.
  const loaded = loadTranslations(out);
  res.warnings.push(...loaded.errors);
  const translated = applyTranslations(res.graph, loaded.translations);
  const settings = readSettings();
  const wanted = [...new Set([settings.language, ...settings.languages, ...(Array.isArray(arch.languages) ? arch.languages : [])].filter((l) => l && l !== res.graph.lang))];
  const toTranslate = wanted.filter((l) => !res.graph.langs.includes(l) || (res.graph.coverage[l] ?? 100) < 100);

  // Keep what the last build looked like, so the next refresh can tell what changed.
  writeJson(path.join(out, '.cache', 'built.json'), { builtAt: res.graph.builtAt, files: Object.fromEntries(scan.files.map((f) => [f.path, [f.hash, f.sig]])) });
  writeJson(path.join(out, 'graph.json'), res.graph);
  fs.writeFileSync(path.join(out, 'index.html'), renderHtml(res.graph, locales));
  const gi = path.join(out, '.gitignore');
  if (!fs.existsSync(gi)) fs.writeFileSync(gi, '.cache/\n');
  return { ok: true, ...res, health, translated, toTranslate };
}

function printReport(r) {
  const L = [];
  if (!r.ok) {
    L.push(`BUILD FAILED · ${r.errors.length} error${r.errors.length === 1 ? '' : 's'}`);
    for (const e of r.errors) L.push(`  ✗ ${e}`);
  } else {
    const { report, graph, health } = r;
    L.push(`BUILT ${OUT_DIR}/index.html · SuperPlan ${VERSION} · language ${graph.lang} · ${graph.agent}`);
    L.push(`MAP ${report.mapped} files in ${graph.nodes.length} parts · ${graph.edges.length} connections · ${graph.stats.routes} endpoints · ${graph.stats.screens} screens`);
    const nm = Object.entries(report.notMapped);
    if (nm.length) L.push(`NOT MAPPED ${nm.map(([k, v]) => `${k} ${v}`).join(' · ')}  (add to "include" to map a category)`);
    if (report.unassigned) {
      L.push(`UNASSIGNED ${report.unassigned}`);
      for (const [d, n] of report.unassignedDirs) L.push(`  ${d}/  ${n}`);
    }
    const hosts = Object.entries(report.unknownHosts).sort((a, b) => b[1] - a[1]);
    if (hosts.length) L.push(`OUTSIDE HOSTS with no external node: ${hosts.slice(0, 12).map(([h, n]) => `${h} ${n}`).join(' · ')}`);
    L.push(`HEALTH ${health.score}/100 (${health.grade}) · ${health.counts.high} high · ${health.counts.medium} medium · ${health.counts.low} low · ${health.counts.info} notes`);
    const src = health.sources || {};
    if (src.audit || src.refuted) L.push(`AUDIT ${src.audit} notes from the deep audit · ${src.confirmed} confirmed by a second check${src.refuted ? ` · ${src.refuted} refuted and dropped` : ''}`);
    if (src.advisories) L.push(`ADVISORIES ${src.advisories} known vulnerabilities in locked dependencies (checked ${String(src.advisoriesAt || '').slice(0, 10)})`);
    if (health.baseline) L.push(`SINCE BASELINE of ${String(health.baseline.savedAt || '').slice(0, 10)} · ${health.baseline.new} new · ${health.baseline.fixed} fixed · ${health.baseline.known} still there`);
    const m = report.missing;
    if (m.files || m.routes) L.push(`TO DESCRIBE ${m.files} files · ${m.routes} endpoints  → run describe.mjs`);
    else L.push('DESCRIBED everything has a name');
    for (const tr of r.translated || []) L.push(`TRANSLATED ${tr.lang} ${tr.done} of ${tr.total} texts (${graph.coverage[tr.lang]}%)`);
    for (const l of r.toTranslate || []) L.push(`TO TRANSLATE ${l}  → run translate.mjs --to ${l}`);
  }
  if (r.warnings?.length) {
    L.push(`WARNINGS ${r.warnings.length}`);
    for (const w of r.warnings.slice(0, 40)) L.push(`  ! ${w}`);
    if (r.warnings.length > 40) L.push(`  … +${r.warnings.length - 40} more`);
  }
  console.log(L.join('\n'));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs();
  const root = path.resolve(args._[0] || '.');
  if (!fs.existsSync(root)) fail(`no such folder: ${root}`);
  const r = await build(root, { agent: args.agent, rescan: !args['no-scan'] });
  if (args.json) console.log(JSON.stringify({ ok: r.ok, errors: r.errors, warnings: r.warnings, report: r.report, health: r.health && { score: r.health.score, counts: r.health.counts } }));
  else printReport(r);
  process.exit(r.ok ? 0 : 1);
}
