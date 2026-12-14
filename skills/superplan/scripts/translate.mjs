#!/usr/bin/env node
// Add a language to a map that is already written, without rewriting it.
//   node translate.mjs [root] --to ar [--size 120]
// Writes worksheets of the text still missing in that language to superplan/.cache/translate/<lang>/NN.json.
// Fill each value and save the same object as superplan/translations/<lang>/NN.json, then run build.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { collectTexts, loadTranslations } from './lib/texts.mjs';
import { loadLocales } from './lib/i18n.mjs';
import { isLang } from './lib/settings.mjs';
import { OUT_DIR, parseArgs, readJson, writeJson, fail } from './lib/util.mjs';

const args = parseArgs();
const root = path.resolve(args._[0] || '.');
const out = path.join(root, OUT_DIR);
const to = String(args.to || '');
if (!isLang(to)) fail('say which language: translate.mjs [root] --to ar');
const graph = readJson(path.join(out, 'graph.json'));
if (!graph) fail(`no map in ${root} yet: build it first`);
if (to === graph.lang) fail(`the map is already written in "${to}"`);

const { texts } = collectTexts(graph);
const { translations, errors } = loadTranslations(out);
for (const e of errors) console.log(`PROBLEM ${e}`);
const have = translations[to] || {};
const missing = [...texts.entries()].filter(([src]) => have[src] == null && have[src.trim()] == null);
const done = texts.size - missing.length;

const wsDir = path.join(out, '.cache', 'translate', to);
fs.rmSync(wsDir, { recursive: true, force: true });
const used = new Set();
try { for (const f of fs.readdirSync(path.join(out, 'translations', to))) used.add(f); } catch {}
const size = Math.max(10, Math.min(400, Number(args.size) || 120));
// Keep a part's text together, so each worksheet is about one thing.
missing.sort((a, b) => (a[1] === b[1] ? 0 : a[1] < b[1] ? -1 : 1));
const sheets = [];
let n = 0;
for (let i = 0; i < missing.length; i += size) {
  let name;
  do { name = String(++n).padStart(3, '0') + '.json'; } while (used.has(name));
  const chunk = missing.slice(i, i + size);
  writeJson(path.join(wsDir, name), Object.fromEntries(chunk.map(([src]) => [src, ''])));
  sheets.push({ name, count: chunk.length, about: [...new Set(chunk.map((c) => c[1]))].slice(0, 4).join(', ') });
}

const locales = loadLocales();
const langName = locales[to]?.meta.englishName || to;
console.log(`TRANSLATE to ${to} (${langName}) · from ${graph.lang} · ${done} of ${texts.size} texts done · ${missing.length} to do`);
if (!locales[to]) console.log(`NOTE "${to}" has no folder in locales/: the text will show, the map's own buttons stay in English.`);
if (!missing.length) console.log('Nothing left to translate. Run build.mjs if you have not since the last translation file was written.');
else {
  console.log(`WORKSHEETS ${sheets.length} in ${OUT_DIR}/.cache/translate/${to}/`);
  for (const s of sheets.slice(0, 40)) console.log(`  ${s.name}  ${s.count} texts  (${s.about})`);
  if (sheets.length > 40) console.log(`  … and ${sheets.length - 40} more`);
  console.log(`NEXT for each worksheet: fill every "" with the ${langName} text and save the whole object as ${OUT_DIR}/translations/${to}/<same name>. Keep the keys exactly as they are. Leave paths, identifiers, product names and HTTP methods in Latin script. Then run build.mjs.`);
}
