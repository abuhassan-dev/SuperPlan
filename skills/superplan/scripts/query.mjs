#!/usr/bin/env node
// Look things up in the map from the command line, so an agent can check the map before searching code.
//   node query.mjs overview [root]
//   node query.mjs find <text> [root]
//   node query.mjs show <path | part id | "METHOD /path"> [root]
//   node query.mjs impact <path | part id> [root]       what relies on it
//   node query.mjs path <from> <to> [root]              how one reaches the other
//   node query.mjs health [root]
import path from 'node:path';
import { loadLocales, translate, localized } from './lib/i18n.mjs';
import { OUT_DIR, parseArgs, readJson, fail } from './lib/util.mjs';

const args = parseArgs();
const [cmd, ...rest] = args._;
const arity = { overview: 0, health: 0, find: 1, show: 1, impact: 1, path: 2 }[cmd];
if (arity == null) fail('usage: query.mjs overview | find <text> | show <ref> | impact <ref> | path <from> <to> | health   [root]');
const root = path.resolve(rest[arity] || '.');
const G = readJson(path.join(root, OUT_DIR, 'graph.json'));
if (!G) fail(`no map in ${root}: build one first`);
const lang = args.lang || G.lang;
const tx = (v) => localized(v, lang, G.lang);

const idx = new Map(G.files.map((f, i) => [f.p, i]));
const nodes = new Map(G.nodes.map((n) => [n.id, n]));
const OUT = G.files.map(() => []), IN = G.files.map(() => []);
for (const [a, b, kind, label] of G.edges) { OUT[a].push([b, kind, label]); IN[b].push([a, kind, label]); }
const inNode = (id) => G.files.map((f, i) => [f, i]).filter(([f]) => { for (let n = nodes.get(f.node); n; n = nodes.get(n.parent)) if (n.id === id) return true; return false; }).map(([, i]) => i);
const line = (i) => { const f = G.files[i]; return `${f.p}${f.n ? `  — ${tx(f.n)}` : ''}  [${f.node}]`; };
function resolve(ref) {
  if (idx.has(ref)) return { files: [idx.get(ref)], what: 'file' };
  if (nodes.has(ref)) return { files: inNode(ref), what: 'part', node: nodes.get(ref) };
  const i = G.files.findIndex((f) => (f.rt || []).some((r) => `${r.m} ${r.p}` === ref));
  if (i >= 0) return { files: [i], what: 'endpoint', route: G.files[i].rt.find((r) => `${r.m} ${r.p}` === ref) };
  const loose = G.files.map((f, k) => [f, k]).filter(([f]) => f.p.endsWith('/' + ref) || f.p.endsWith(ref));
  if (loose.length === 1) return { files: [loose[0][1]], what: 'file' };
  fail(`"${ref}" is not a file, part or endpoint on the map${loose.length > 1 ? `; did you mean one of: ${loose.slice(0, 6).map(([f]) => f.p).join(', ')}` : ''}`);
}
const L = [];

if (cmd === 'overview') {
  L.push(`${tx(G.project.name)} — ${tx(G.project.summary)}`, `${G.stats.files} files · ${G.stats.routes} endpoints · ${G.stats.screens} screens · stack: ${G.stacks.join(', ') || '?'}`, '');
  const walk = (parent, depth) => { for (const n of G.nodes.filter((x) => (x.parent || null) === parent)) { L.push(`${'  '.repeat(depth)}${n.id}  (${n.kind})  ${tx(n.label)}: ${tx(n.summary)}  [${inNode(n.id).length} files]`); walk(n.id, depth + 1); } };
  walk(null, 0);
  if (G.flows.length) { L.push('', 'FLOWS'); for (const f of G.flows) L.push(`  ${f.id}: ${tx(f.title)} — ${f.steps.map((s) => s.ref).join(' → ')}`); }
} else if (cmd === 'find') {
  const q = rest[0].toLowerCase();
  const hits = [];
  for (const n of G.nodes) if (`${n.id} ${tx(n.label)} ${tx(n.summary)}`.toLowerCase().includes(q)) hits.push(`part      ${n.id}  — ${tx(n.label)}: ${tx(n.summary)}`);
  G.files.forEach((f, i) => {
    if (`${f.p} ${tx(f.n)} ${tx(f.d)}`.toLowerCase().includes(q)) hits.push(`file      ${line(i)}`);
    for (const r of f.rt || []) if (`${r.m} ${r.p} ${tx(r.n)} ${tx(r.d)}`.toLowerCase().includes(q)) hits.push(`endpoint  ${r.m} ${r.p}${r.n ? `  — ${tx(r.n)}` : ''}  (${f.p}:${r.l})`);
    for (const s of f.sc || []) if (`${s.r} ${s.n}`.toLowerCase().includes(q)) hits.push(`screen    ${s.r}  ${s.n}  (${f.p})`);
  });
  L.push(hits.length ? `${hits.length} matches` : 'no matches', ...hits.slice(0, 60));
} else if (cmd === 'show') {
  const r = resolve(rest[0]);
  if (r.what === 'part') {
    L.push(`${r.node.id} (${r.node.kind}) — ${tx(r.node.label)}: ${tx(r.node.summary)}`, `${r.files.length} files:`, ...r.files.slice(0, 80).map((i) => '  ' + line(i)));
  } else {
    const i = r.files[0], f = G.files[i];
    L.push(line(i), tx(f.d) || '(no description)', `${f.lang || f.cat} · ${f.lines} lines`);
    if (r.route) L.push(`endpoint ${r.route.m} ${r.route.p} at line ${r.route.l}${r.route.a === false ? ' · no sign-in check' : r.route.a ? ' · sign-in required' : ''}`);
    for (const rt of f.rt || []) L.push(`  ${rt.m} ${rt.p}  (line ${rt.l})${rt.n ? `  — ${tx(rt.n)}` : ''}`);
    if (OUT[i].length) L.push('USES', ...OUT[i].map(([j, k, label]) => `  ${k}${label ? ` ${label}` : ''}  ${line(j)}`));
    if (IN[i].length) L.push('USED BY', ...IN[i].map(([j, k, label]) => `  ${k}${label ? ` ${label}` : ''}  ${line(j)}`));
    const fx = (G.health?.findings || []).filter((x) => x.file === f.p);
    if (fx.length) L.push('HEALTH', ...fx.map((x) => `  ${x.severity}  ${x.rule}${x.line ? `  line ${x.line}` : ''}`));
  }
} else if (cmd === 'impact') {
  const r = resolve(rest[0]);
  const depth = new Map(r.files.map((i) => [i, 0]));
  const queue = [...r.files];
  for (let q = 0; q < queue.length; q++) for (const [j] of IN[queue[q]]) if (!depth.has(j)) { depth.set(j, depth.get(queue[q]) + 1); queue.push(j); }
  const dep = [...depth].filter(([, d]) => d > 0).sort((a, b) => a[1] - b[1]);
  L.push(`${dep.length} files rely on ${rest[0]} (${dep.filter(([, d]) => d === 1).length} directly)`, ...dep.slice(0, 80).map(([i, d]) => `  ${d === 1 ? 'direct  ' : `via ${d - 1}   `} ${line(i)}`));
} else if (cmd === 'path') {
  const a = resolve(rest[0]).files, b = new Set(resolve(rest[1]).files);
  const prev = new Map(a.map((i) => [i, null]));
  const queue = [...a];
  let hit = null;
  for (let q = 0; q < queue.length && hit == null; q++) for (const [j, kind, label] of OUT[queue[q]]) if (!prev.has(j)) { prev.set(j, [queue[q], kind, label]); if (b.has(j)) { hit = j; break; } queue.push(j); }
  if (hit == null) L.push(`nothing on the map leads from ${rest[0]} to ${rest[1]} (try the other direction)`);
  else { const steps = []; for (let i = hit; i != null; i = prev.get(i)?.[0]) steps.unshift([i, prev.get(i)]); steps.forEach(([i, p]) => L.push(`${p ? `  ↓ ${p[1]}${p[2] ? ` ${p[2]}` : ''}\n` : ''}${line(i)}`)); }
} else if (cmd === 'health') {
  const h = G.health;
  const locales = loadLocales();
  L.push(`HEALTH ${h.score}/100 (${h.grade}) · ${h.counts.high} high · ${h.counts.medium} medium · ${h.counts.low} low · ${h.counts.info} notes`);
  for (const f of h.findings.filter((x) => !x.overflow)) L.push(`  ${f.severity.padEnd(6)} ${translate(locales, lang, `health.rules.${f.rule}.title`, f.params)}  ${f.file || ''}${f.line ? ':' + f.line : ''}`);
}
console.log(L.join('\n'));
