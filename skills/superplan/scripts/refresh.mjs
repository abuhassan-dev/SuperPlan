#!/usr/bin/env node
// Update an existing map: re-scan, carry descriptions over to moved files, drop deleted ones,
// flag the ones whose outside shape changed, rebuild, and say what is left for the agent to do.
//   node refresh.mjs [root] [--agent claude|codex|opencode] [--json]
import fs from 'node:fs';
import path from 'node:path';
import { scanRoot } from './scan.mjs';
import { build } from './build.mjs';
import { OUT_DIR, parseArgs, readJson, writeJson, fail } from './lib/util.mjs';

const args = parseArgs();
const root = path.resolve(args._[0] || '.');
const out = path.join(root, OUT_DIR);
if (!fs.existsSync(path.join(out, 'architecture.json'))) fail(`no map here yet (${OUT_DIR}/architecture.json is missing): make one first`);

const before = readJson(path.join(out, '.cache', 'built.json'), { files: {} });
const { scan } = await scanRoot(root);
writeJson(path.join(out, '.cache', 'scan.json'), scan);

const now = new Map(scan.files.map((f) => [f.path, f]));
const old = new Map(Object.entries(before.files));
const added = [], changed = [], reshaped = [], removed = [], moved = [];
const oldByHash = new Map();
for (const [p, [h]] of old) if (!now.has(p)) (oldByHash.get(h) || oldByHash.set(h, []).get(h)).push(p);
for (const f of scan.files) {
  const prev = old.get(f.path);
  if (prev) {
    if (prev[0] !== f.hash) { changed.push(f.path); if (prev[1] !== f.sig) reshaped.push(f.path); }
    continue;
  }
  const from = oldByHash.get(f.hash)?.shift();
  if (from) moved.push([from, f.path]); else added.push(f.path);
}
const movedFrom = new Set(moved.map(([a]) => a));
for (const p of old.keys()) if (!now.has(p) && !movedFrom.has(p)) removed.push(p);

// Bring the description files in line with what happened.
const routesNow = new Set(scan.files.flatMap((f) => f.routes.map((r) => `${r.method} ${r.path}`)));
const descDir = path.join(out, 'descriptions');
let carried = 0, dropped = 0, flagged = 0;
if (fs.existsSync(descDir)) {
  const moveMap = new Map(moved);
  for (const file of fs.readdirSync(descDir).filter((f) => f.endsWith('.json'))) {
    const data = readJson(path.join(descDir, file));
    if (!data || typeof data !== 'object') continue;
    let touched = false;
    for (const key of Object.keys(data)) {
      const isRoute = /^[A-Z]+ \//.test(key);
      if (!isRoute && moveMap.has(key)) { data[moveMap.get(key)] = data[key]; delete data[key]; carried++; touched = true; }
      else if (isRoute ? !routesNow.has(key) : !now.has(key)) { delete data[key]; dropped++; touched = true; }
      else if (!isRoute && reshaped.includes(key) && !data[key].review) { data[key].review = true; flagged++; touched = true; }
    }
    if (touched) writeJson(path.join(descDir, file), data);
  }
}

const result = await build(root, { agent: args.agent, rescan: false });
const summary = { ok: result.ok, added, changed, reshaped, removed, moved, carried, dropped, flagged, errors: result.errors, warnings: result.warnings, missing: result.report?.missing, unassigned: result.report?.unassigned };
if (args.json) { console.log(JSON.stringify(summary)); process.exit(result.ok ? 0 : 1); }

const L = [];
const since = before.builtAt ? new Date(before.builtAt).toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : 'unknown';
L.push(`REFRESH · last map ${since}`);
L.push(`CHANGES ${added.length} new · ${changed.length} edited (${reshaped.length} changed what they define) · ${moved.length} moved · ${removed.length} deleted`);
const show = (title, list, fmt = (x) => x) => { if (list.length) { L.push(title); for (const x of list.slice(0, 25)) L.push('  ' + fmt(x)); if (list.length > 25) L.push(`  … +${list.length - 25} more`); } };
show('NEW', added);
show('RESHAPED (described before; check the text still fits)', reshaped);
show('MOVED (descriptions carried over)', moved, ([a, b]) => `${a} → ${b}`);
show('DELETED', removed);
if (!result.ok) { L.push(`BUILD FAILED · ${result.errors.length} errors`); for (const e of result.errors) L.push('  ✗ ' + e); }
else {
  const h = result.health;
  L.push(`BUILT ${OUT_DIR}/index.html · health ${h.score}/100 · ${result.report.mapped} files`);
  const next = [];
  if (result.report.unassigned) next.push(`${result.report.unassigned} files are unassigned: add paths for ${result.report.unassignedDirs.slice(0, 5).map(([d]) => d + '/').join(', ')} in architecture.json`);
  const m = result.report.missing;
  if (m.files || m.routes || flagged) next.push(`run describe.mjs: ${m.files} files and ${m.routes} endpoints need a name${flagged ? `, ${flagged} need a second look` : ''}`);
  if (added.length + removed.length > 15) next.push('the change is large: check that the parts, their summaries and the flows in architecture.json still tell the truth');
  next.push('update recent-work.json with what was just worked on (recent.mjs lists the facts), then build.mjs');
  L.push('NEXT');
  next.forEach((n, i) => L.push(`  ${i + 1}. ${n}`));
}
for (const w of (result.warnings || []).slice(0, 15)) L.push('  ! ' + w);
console.log(L.join('\n'));
process.exit(result.ok ? 0 : 1);
