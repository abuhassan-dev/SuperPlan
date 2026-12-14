#!/usr/bin/env node
// The facts behind "recent work": what changed on disk and in git lately, matched to the map.
// The agent adds the why and writes superplan/recent-work.json.
//   node recent.mjs [root] [--commits N]
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { OUT_DIR, parseArgs, readJson, fail } from './lib/util.mjs';

const args = parseArgs();
const root = path.resolve(args._[0] || '.');
const graph = readJson(path.join(root, OUT_DIR, 'graph.json'));
if (!graph) fail('no map yet: build one first');

const git = (a) => { try { return execFileSync('git', ['-C', root, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return ''; } };
const onMap = new Map(graph.files.map((f) => [f.p, f]));
const label = (p) => { const f = onMap.get(p); return f ? `${p}  [${f.node}]${f.n ? '' : '  (not described yet)'}` : `${p}  (not on the map)`; };

const L = [];
const dirty = git(['status', '--porcelain', '--untracked-files=all']).split('\n').filter(Boolean)
  .map((l) => ({ code: l.slice(0, 2).trim(), path: l.slice(3).replace(/^.* -> /, '').replace(/^"|"$/g, '') }))
  .filter((x) => !x.path.startsWith(OUT_DIR + '/'));
L.push(`UNCOMMITTED ${dirty.length}`);
for (const d of dirty.slice(0, 40)) L.push(`  ${d.code === '??' || d.code === 'A' ? 'new    ' : d.code === 'D' ? 'deleted' : 'changed'}  ${label(d.path)}`);

const n = Math.min(20, Number(args.commits) || 5);
const log = git(['log', `-${n}`, '--name-status', '--pretty=format:@@%h %ad %s', '--date=short']);
if (log) {
  L.push('', `LAST ${n} COMMITS`);
  for (const block of log.split('@@').filter(Boolean)) {
    const [head, ...rest] = block.trim().split('\n');
    L.push(`  ${head}`);
    for (const r of rest.filter(Boolean).slice(0, 12)) { const [code, ...p] = r.split('\t'); const file = p[p.length - 1]; if (!file.startsWith(OUT_DIR + '/')) L.push(`    ${code[0] === 'A' ? 'new    ' : code[0] === 'D' ? 'deleted' : 'changed'}  ${label(file)}`); }
  }
}
L.push('', `NEXT write ${OUT_DIR}/recent-work.json (schema.md, "Recent work"): one task per thing the user asked for, in the map's language (${graph.lang}),`);
L.push('     each item a file path, part id or "METHOD /path" with a note on how the change serves the request. Then run build.mjs.');
console.log(L.join('\n'));
