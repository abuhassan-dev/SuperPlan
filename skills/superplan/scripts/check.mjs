#!/usr/bin/env node
// The health check on its own, for a terminal or CI. It needs no map and no agent, so it costs no tokens.
//   node check.mjs [root] [--base <git ref>] [--fail-on high|medium|low|none] [--save-baseline] [--sarif <file>] [--lang <code>] [--json]
// With a baseline (superplan/baseline.json) only findings that are not in it count as new.
// With --base only findings in files changed since that ref count as new. Exit 1 when a new finding
// is at or above --fail-on (default: high).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scanRoot } from './scan.mjs';
import { collectHealth, saveBaseline, BASELINE_FILE } from './lib/findings.mjs';
import { toSarif, findingText } from './lib/sarif.mjs';
import { loadLocales } from './lib/i18n.mjs';
import { SEVERITIES } from './lib/health/index.mjs';
import { OUT_DIR, parseArgs, readJson, posix, fail } from './lib/util.mjs';

/** Files that differ from a git ref, committed or not. Null when git cannot say. */
export function changedSince(root, ref) {
  const git = (args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });
  try {
    const prefix = git(['rev-parse', '--show-prefix']).trim();
    const names = new Set();
    for (const args of [['diff', '--name-only', '-z', `${ref}...HEAD`], ['diff', '--name-only', '-z', 'HEAD'], ['ls-files', '--others', '--exclude-standard', '-z', '--full-name']]) {
      for (const p of git(args).split('\0').filter(Boolean)) if (p.startsWith(prefix)) names.add(p.slice(prefix.length));
    }
    return names;
  } catch { return null; }
}

export async function check(root, { base = null, failOn = 'high' } = {}) {
  const out = path.join(root, OUT_DIR);
  const { scan, ctx } = await scanRoot(root);
  const health = await collectHealth({ out, ctx, scan, arch: readJson(path.join(out, 'architecture.json')) || {} });
  const changed = base ? changedSince(root, base) : null;
  const warnings = [];
  if (base && !changed) warnings.push(`git could not compare with "${base}", so every file was treated as changed`);
  const real = health.findings.filter((f) => !f.overflow);
  // New means: not in the baseline (when there is one), and in a changed file (when a base ref was given).
  const fresh = real.filter((f) => (health.baseline ? f.new : true) && (!changed || !f.file || changed.has(f.file)));
  const limit = SEVERITIES.indexOf(failOn);
  const blocking = limit < 0 ? [] : fresh.filter((f) => SEVERITIES.indexOf(f.severity) <= limit);
  return { health, fresh, blocking, changed, warnings, known: real.length - fresh.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs();
  const root = path.resolve(args._[0] || '.');
  if (!fs.existsSync(root)) fail(`no such folder: ${root}`);
  const failOn = args['fail-on'] === true || args['fail-on'] == null ? 'high' : String(args['fail-on']);
  if (failOn !== 'none' && !SEVERITIES.includes(failOn)) fail(`--fail-on must be one of ${SEVERITIES.slice(0, 3).join(', ')}, none`);
  const locales = loadLocales();
  const lang = typeof args.lang === 'string' && locales[args.lang] ? args.lang : 'en';
  const r = await check(root, { base: typeof args.base === 'string' ? args.base : null, failOn });
  const out = path.join(root, OUT_DIR);

  if (args['save-baseline']) {
    const b = saveBaseline(out, r.health);
    console.log(`BASELINE saved to ${OUT_DIR}/${BASELINE_FILE} · ${b.findings.length} findings accepted as known · from now on only new ones are reported`);
    process.exit(0);
  }
  if (typeof args.sarif === 'string') {
    const file = path.resolve(args.sarif);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(toSarif(r.health, locales, { lang }), null, 2));
  }
  const view = (f) => ({ id: f.id, rule: f.rule, severity: f.severity, file: f.file, line: f.line, title: findingText(locales, f, lang).title });
  if (args.json) {
    console.log(JSON.stringify({ ok: !r.blocking.length, score: r.health.score, counts: r.health.counts, new: r.fresh.map(view), known: r.known, fixed: r.health.baseline?.fixed ?? null, warnings: r.warnings }));
  } else {
    const L = [];
    const b = r.health.baseline;
    L.push(`CHECK ${r.blocking.length ? 'FAILED' : 'PASSED'} · ${r.fresh.length} new · ${r.known} known${b ? ` · ${b.fixed} fixed since the baseline of ${String(b.savedAt || '').slice(0, 10)}` : ''} · health ${r.health.score}/100 (${r.health.grade})`);
    if (r.changed) L.push(`SCOPE ${r.changed.size} files changed since ${posix(String(args.base))}`);
    else if (!b) L.push(`SCOPE the whole project (no baseline: run with --save-baseline to report only what is new from now on)`);
    for (const f of r.fresh.slice(0, 60)) L.push(`  ${f.severity.padEnd(6)} ${findingText(locales, f, lang).title}  ${f.file || ''}${f.line ? ':' + f.line : ''}  [${f.rule}]`);
    if (r.fresh.length > 60) L.push(`  … +${r.fresh.length - 60} more`);
    if (typeof args.sarif === 'string') L.push(`SARIF ${posix(path.relative(process.cwd(), path.resolve(args.sarif)))}`);
    for (const w of [...r.warnings, ...r.health.errors]) L.push(`  ! ${w}`);
    if (r.blocking.length) L.push(`BLOCKED by ${r.blocking.length} new finding${r.blocking.length === 1 ? '' : 's'} at ${failOn} or above`);
    console.log(L.join('\n'));
  }
  process.exit(r.blocking.length ? 1 : 0);
}
