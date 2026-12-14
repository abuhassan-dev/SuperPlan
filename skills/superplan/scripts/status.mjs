#!/usr/bin/env node
// Is there a map here already, and is it up to date? Prints one short block. Never fails.
//   node status.mjs [root] [--locales]
import fs from 'node:fs';
import path from 'node:path';
import { loadLocales, missingKeys } from './lib/i18n.mjs';
import { readSettings } from './lib/settings.mjs';
import { detectAgent } from './lib/agent.mjs';
import { OUT_DIR, VERSION, parseArgs, readJson } from './lib/util.mjs';

try {
  const args = parseArgs();
  const root = path.resolve(args._[0] || '.');
  const out = path.join(root, OUT_DIR);
  const locales = loadLocales();
  if (args.locales) {
    for (const [code, l] of Object.entries(locales)) {
      const miss = missingKeys(locales, code);
      console.log(`${code}  ${l.meta.name} (${l.meta.dir})  ${Object.keys(l.messages).length} messages${miss.length ? ` · ${miss.length} missing: ${miss.slice(0, 8).join(', ')}` : ''}`);
    }
    process.exit(0);
  }
  const graph = readJson(path.join(out, 'graph.json'));
  const langs = Object.entries(locales).map(([c, l]) => `${c} (${l.meta.name})`).join(', ');
  if (!graph) {
    console.log(`NO MAP in ${root} · SuperPlan ${VERSION} · running in ${detectAgent()} · languages: ${langs}`);
    if (fs.existsSync(path.join(out, 'architecture.json'))) console.log('architecture.json exists but the map has not been built: run build.mjs');
  } else {
    const built = readJson(path.join(out, '.cache', 'built.json'), { files: {} });
    let stale = 0, checked = 0;
    const since = new Date(graph.builtAt).getTime();
    for (const p of Object.keys(built.files)) {
      if (++checked > 5000) break;
      try { if (fs.statSync(path.join(root, p)).mtimeMs > since) stale++; } catch { stale++; }
    }
    console.log(`MAP EXISTS · built ${graph.builtAt.slice(0, 16).replace('T', ' ')} UTC by ${graph.agent} · language ${graph.lang} · ${graph.stats.files} files · ${graph.nodes.length} parts · health ${graph.health?.score ?? '?'}/100`);
    console.log(stale ? `${stale} files changed since then: run refresh.mjs` : 'Nothing changed since then.');
    console.log(`languages available: ${langs}`);
    const others = (graph.langs || []).filter((l) => l !== graph.lang);
    if (others.length) console.log(`also translated into: ${others.map((l) => `${l} ${graph.coverage?.[l] ?? 100}%`).join(', ')}`);
  }
  const s = readSettings();
  if (s.language || s.languages.length) console.log(`USER LANGUAGE SETTING: write maps in ${s.language || 'the language of the request'}${s.languages.length ? ` · also translate into ${s.languages.join(', ')}` : ''}  (config.mjs changes it)`);
} catch (err) {
  console.log(`STATUS unavailable: ${err.message}`);
}
