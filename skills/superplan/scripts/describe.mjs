#!/usr/bin/env node
// Step 3: worksheets. For every part with files or endpoints that still need a name, writes a digest
// the agent reads to name and describe them, without opening each file.
//   node describe.mjs [root] [--all] [--json]
import fs from 'node:fs';
import path from 'node:path';
import { buildGraph, mergeDescriptions } from './lib/graph.mjs';
import { loadLocales } from './lib/i18n.mjs';
import { OUT_DIR, parseArgs, readJson, fail } from './lib/util.mjs';

const args = parseArgs();
const root = path.resolve(args._[0] || '.');
const out = path.join(root, OUT_DIR);
const scan = readJson(path.join(out, '.cache', 'scan.json'));
const arch = readJson(path.join(out, 'architecture.json'));
if (!scan) fail('no scan yet: run scan.mjs first');
if (!arch) fail(`${OUT_DIR}/architecture.json is missing or not valid JSON`);

const descDir = path.join(out, 'descriptions');
const descList = fs.existsSync(descDir) ? fs.readdirSync(descDir).filter((f) => f.endsWith('.json')).map((f) => ({ file: f, data: readJson(path.join(descDir, f), {}) })) : [];
const { descriptions } = mergeDescriptions(descList);
const { graph, errors } = buildGraph({ scan, arch, descriptions });
if (!graph) fail('architecture.json has problems; run build.mjs and fix them first:\n  ' + errors.join('\n  '));

const MAX_QUOTED = 120;           // quoted code lines per worksheet
const SECRET = /((?:key|secret|token|password|passwd|pwd|credential|auth)\w*\s*[:=]\s*)(['"`])([^'"`\n]{6,})\2/gi;
const neverQuote = (p) => /(^|\/)\.env|\.pem$|\.key$|secret|credential/i.test(p);
const maskLine = (l) => l.replace(SECRET, (m, a, q) => `${a}${q}••••••${q}`).slice(0, 200);

const byPath = new Map(scan.files.map((f) => [f.path, f]));
const importers = new Map();
for (const f of scan.files) for (const i of f.imports) if (i.to) (importers.get(i.to) || importers.set(i.to, []).get(i.to)).push(f.path);
for (const l of scan.links || []) (importers.get(l.to) || importers.set(l.to, []).get(l.to)).push(`${l.from} (web request ${l.route})`);

const lang = arch.language || 'en';
const locales = loadLocales();
const langName = locales[lang]?.meta?.englishName || lang;
const nodeLabel = (id) => { const n = graph.nodes.find((x) => x.id === id); const l = n?.label; return typeof l === 'string' ? l : l?.[lang] || l?.en || id; };

const pending = new Map();        // nodeId -> [{ file, needsFile, routes[] }]
for (const f of graph.files) {
  const needsFile = args.all || !f.n || f.review;
  const routes = (f.rt || []).filter((r) => args.all || !r.n);
  if (!needsFile && !routes.length) continue;
  (pending.get(f.node) || pending.set(f.node, []).get(f.node)).push({ f, needsFile, routes });
}

const wsDir = path.join(out, '.cache', 'worksheets');
fs.rmSync(wsDir, { recursive: true, force: true });
fs.mkdirSync(wsDir, { recursive: true });
fs.mkdirSync(descDir, { recursive: true });
const index = [];

for (const [nodeId, list] of [...pending].sort((a, b) => b[1].length - a[1].length)) {
  const node = graph.nodes.find((n) => n.id === nodeId);
  const L = [];
  let quoted = 0;
  const outFile = `${OUT_DIR}/descriptions/${nodeId}.json`;
  L.push(`# Worksheet: ${nodeLabel(nodeId)} (${nodeId})`, '');
  if (node?.summary) L.push(`Part summary: ${typeof node.summary === 'string' ? node.summary : node.summary[lang] || ''}`, '');
  L.push(`Write names and descriptions in **${langName}** for every item below and save them to \`${outFile}\``);
  L.push('as one JSON object. Keys are the file path, or "METHOD /path" for an endpoint, exactly as shown:', '');
  L.push('```json', '{', '  "src/pay/checkout.ts": { "name": "…2-4 words…", "desc": "…one plain sentence: what it does today…" },', '  "POST /api/orders": { "name": "…", "desc": "…" }', '}', '```', '');
  L.push(arch.audience === 'developers'
    ? 'Audience: developers. Be precise and technical; name the patterns and libraries.'
    : 'Audience: the app\'s owner, who does not read code. Say what each thing does for the people using the app, in everyday words. No jargon, no framework names, no file names in descriptions.');
  L.push('If the file already has an entry there, keep the other entries and merge yours in. Remove any `"review": true` once you have checked an entry.', '', '---', '');

  for (const { f, needsFile, routes } of list) {
    const src = byPath.get(f.p);
    L.push(`## ${f.p}${needsFile ? '' : '  (file already described; only its endpoints below are needed)'}`);
    L.push(`${f.lang || f.cat} · ${f.lines} lines${f.review ? ' · CHANGED since it was described: check the old text still fits' : ''}`);
    if (needsFile) {
      if (src.exports.length) L.push('Defines: ' + src.exports.slice(0, 14).map((e) => `${e.name} (${e.kind})${e.doc ? ` — ${e.doc}` : ''}`).join('; ') + (src.exports.length > 14 ? `; +${src.exports.length - 14} more` : ''));
      const uses = [...new Set(src.imports.filter((i) => i.to).map((i) => i.to))];
      const pkgs = [...new Set(src.imports.filter((i) => i.pkg).map((i) => i.pkg))];
      if (uses.length) L.push('Uses: ' + uses.slice(0, 12).join(', ') + (uses.length > 12 ? `, +${uses.length - 12}` : ''));
      if (pkgs.length) L.push('Packages: ' + pkgs.slice(0, 12).join(', '));
      const by = [...new Set(importers.get(f.p) || [])];
      if (by.length) L.push('Used by: ' + by.slice(0, 10).join(', ') + (by.length > 10 ? `, +${by.length - 10}` : ''));
      if (src.screens.length) L.push('Screens: ' + src.screens.map((s) => `${s.route} (${s.name || ''})`).join(', '));
      if (src.requests.length) L.push('Sends: ' + src.requests.slice(0, 8).map((q) => `${q.method} ${q.url}`).join(', '));
      if (src.facts?.unity) L.push(`Unity: ${src.facts.unity.role}${src.facts.unity.messages?.length ? ' · ' + src.facts.unity.messages.join(', ') : ''}`);
    }
    const text = neverQuote(f.p) ? null : safeRead(f.p);
    const lines = text ? text.split('\n') : [];
    // Very short files are quoted whole, so a placeholder is seen for what it is.
    if (needsFile && lines.length && lines.length <= 25 && quoted + lines.length <= MAX_QUOTED) {
      quoted += lines.length;
      L.push('```', ...lines.map(maskLine), '```');
    }
    for (const r of routes.length ? routes : []) {
      L.push(`### ${r.m} ${r.p}   (line ${r.l}${r.a === true ? ', sign-in required' : r.a === false ? ', no sign-in check' : ''})`);
      if (lines.length > 25 && quoted + 10 <= MAX_QUOTED) {
        quoted += 10;
        L.push('```', ...lines.slice(Math.max(0, r.l - 1), r.l + 9).map(maskLine), '```');
      }
    }
    L.push('');
  }
  const wsPath = path.join(wsDir, nodeId + '.md');
  fs.writeFileSync(wsPath, L.join('\n'));
  index.push({ node: nodeId, worksheet: path.relative(root, wsPath).split(path.sep).join('/'), output: outFile, files: list.filter((x) => x.needsFile).length, endpoints: list.reduce((n, x) => n + x.routes.length, 0) });
}

function safeRead(p) { try { return fs.readFileSync(path.join(root, p), 'utf8'); } catch { return null; } }

if (args.json) console.log(JSON.stringify({ ok: true, language: lang, worksheets: index }));
else if (!index.length) console.log('DESCRIBED everything already has a name. Nothing to do.');
else {
  console.log(`WORKSHEETS ${index.length} · write in ${langName}`);
  for (const w of index) console.log(`  ${w.worksheet}  →  ${w.output}   (${w.files} files, ${w.endpoints} endpoints)`);
  console.log('\nNEXT read each worksheet, write its descriptions file, then run build.mjs again.');
  if (index.length > 3) console.log('     Worksheets are independent: with sub-agents available, hand one to each and run them side by side.');
}
