#!/usr/bin/env node
// Step 1: read the codebase. Writes superplan/.cache/scan.json and prints a summary for the agent.
//   node scan.mjs [root] [--json] [--quiet]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listFiles } from './lib/walk.mjs';
import { diskContext } from './lib/context.mjs';
import { scanContext } from './lib/scanner.mjs';
import { hostOf } from './lib/match.mjs';
import { OUT_DIR, parseArgs, writeJson, fail } from './lib/util.mjs';

export async function scanRoot(root) {
  const listed = listFiles(root);
  const ctx = diskContext(root, listed.paths, listed.all);
  const scan = await scanContext(ctx, { repos: listed.repos.length ? listed.repos : ['.'], skipped: listed.skipped });
  return { scan, ctx };
}

export function summarize(scan) {
  const L = [];
  const count = (arr, key) => { const m = {}; for (const x of arr) { const k = key(x); if (k != null) m[k] = (m[k] || 0) + 1; } return Object.entries(m).sort((a, b) => b[1] - a[1]); };
  const fmt = (pairs, n = 12) => pairs.slice(0, n).map(([k, v]) => `${k} ${v}`).join(' · ') + (pairs.length > n ? ` · +${pairs.length - n} more` : '');
  const code = scan.files.filter((f) => f.category === 'code' || f.category === 'test');
  L.push(`SCAN ${scan.root}`);
  L.push(`REPOS ${scan.repos.join(', ')}`);
  L.push(`FILES ${scan.files.length} read (${code.length} code) · ${scan.files.reduce((n, f) => n + f.lines, 0)} lines · skipped ${scan.skipped.binary} binary, ${scan.skipped.large} oversized`);
  L.push(`LANGUAGES ${fmt(count(code, (f) => f.lang || 'other'))}`);
  L.push(`CATEGORIES ${fmt(count(scan.files, (f) => f.category))}`);
  if (scan.stacks.length) L.push(`STACK ${scan.stacks.join(', ')}`);

  // Folder tree, two levels deep, code files only.
  L.push('', 'FOLDERS (code files)');
  const tree = count(code, (f) => f.path.split('/').slice(0, -1).slice(0, 3).join('/') || '.');
  const top = {};
  for (const [dir, n] of tree) { const t = dir.split('/')[0]; (top[t] ||= []).push([dir, n]); }
  for (const [t, list] of Object.entries(top).sort((a, b) => sum(b[1]) - sum(a[1])).slice(0, 30)) {
    L.push(`  ${t}/  ${sum(list)}`);
    for (const [dir, n] of list.filter(([d]) => d !== t).slice(0, 12)) L.push(`    ${dir}/  ${n}`);
  }

  const routes = scan.files.flatMap((f) => f.routes.map((r) => ({ ...r, file: f.path })));
  if (routes.length) {
    L.push('', `ENDPOINTS ${routes.length}`);
    for (const [file, n] of count(routes, (r) => r.file).slice(0, 25)) L.push(`  ${file}  ${n}  e.g. ${routes.filter((r) => r.file === file).slice(0, 3).map((r) => `${r.method} ${r.path}`).join(', ')}`);
    const open = routes.filter((r) => r.auth === false && /POST|PUT|PATCH|DELETE/.test(r.method)).length;
    if (open) L.push(`  ${open} change data with no sign-in check visible`);
  }
  const screens = scan.files.flatMap((f) => f.screens.map((s) => ({ ...s, file: f.path })));
  if (screens.length) {
    L.push('', `SCREENS ${screens.length}`);
    for (const s of screens.slice(0, 20)) L.push(`  ${s.route}  ${s.name || ''}  (${s.file})`);
    if (screens.length > 20) L.push(`  … +${screens.length - 20} more`);
  }
  const reqs = scan.files.flatMap((f) => f.requests.map((q) => ({ ...q, file: f.path })));
  if (reqs.length) {
    const hosts = count(reqs, (q) => hostOf(q.url));
    L.push('', `WEB REQUESTS ${reqs.length} · ${scan.links.length} matched to an endpoint in this project`);
    if (hosts.length) L.push(`  outside hosts: ${fmt(hosts, 15)}`);
  }
  if (scan.packages.length) {
    const used = count(scan.files.flatMap((f) => f.imports.filter((i) => i.pkg).map((i) => i.pkg)), (p) => p);
    L.push('', `PACKAGES ${scan.packages.length} · most used: ${fmt(used, 25)}`);
  }
  const unresolved = scan.files.reduce((n, f) => n + f.imports.filter((i) => !i.to && !i.pkg).length, 0);
  const resolved = scan.files.reduce((n, f) => n + f.imports.filter((i) => i.to).length, 0);
  L.push('', `IMPORTS ${resolved} between project files · ${unresolved} unresolved`);
  const unity = scan.files.filter((f) => f.facts?.unity);
  if (unity.length) L.push(`UNITY ${unity.length} scripts · ${fmt(count(unity, (f) => f.facts.unity.role))}`);
  const errors = scan.files.filter((f) => f.facts?.error);
  if (errors.length) L.push(`EXTRACTOR ERRORS ${errors.length}: ${errors.slice(0, 5).map((f) => f.path).join(', ')}`);
  return L.join('\n');
}
const sum = (list) => list.reduce((n, [, v]) => n + v, 0);

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs();
  const root = path.resolve(args._[0] || '.');
  if (!fs.existsSync(root)) fail(`no such folder: ${root}`);
  const { scan } = await scanRoot(root);
  writeJson(path.join(root, OUT_DIR, '.cache', 'scan.json'), scan);
  if (args.json) console.log(JSON.stringify({ ok: true, files: scan.files.length, stacks: scan.stacks, routes: scan.files.reduce((n, f) => n + f.routes.length, 0), links: scan.links.length }));
  else if (!args.quiet) {
    console.log(summarize(scan));
    console.log(`\nSaved ${OUT_DIR}/.cache/scan.json`);
    console.log(`NEXT write ${OUT_DIR}/architecture.json (see references/schema.md), then run build.mjs`);
  }
}
