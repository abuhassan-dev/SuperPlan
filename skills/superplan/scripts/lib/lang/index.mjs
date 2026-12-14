// Extractor registry. Every .mjs file in this folder (except this one and files starting with "_")
// is a language extractor; dropping a new file in is all it takes to support another language.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
let loaded = null;

export async function loadExtractors() {
  if (loaded) return loaded;
  const list = [];
  for (const f of fs.readdirSync(here).sort()) {
    if (!f.endsWith('.mjs') || f === 'index.mjs' || f.startsWith('_')) continue;
    const mod = (await import(pathToFileURL(path.join(here, f)).href)).default;
    if (!mod?.id || typeof mod.extract !== 'function') throw new Error(`lang/${f}: default export needs { id, extract }`);
    list.push(mod);
  }
  const byExt = new Map();
  const byName = new Map();
  for (const x of list) {
    for (const e of x.exts || []) byExt.set(e.toLowerCase(), x);
    for (const n of x.filenames || []) byName.set(n, x);
  }
  loaded = {
    list,
    /** The extractor for a path, or null. */
    for(p) {
      const base = p.slice(p.lastIndexOf('/') + 1);
      if (byName.has(base)) return byName.get(base);
      const lower = base.toLowerCase();
      // longest extension first, so ".blade.php" beats ".php"
      for (let i = lower.indexOf('.'); i >= 0; i = lower.indexOf('.', i + 1)) {
        const x = byExt.get(lower.slice(i));
        if (x) return x;
      }
      return null;
    },
  };
  return loaded;
}

const EMPTY = () => ({ imports: [], exports: [], routes: [], requests: [], screens: [], facts: {} });

/** Run one extractor safely and fill in missing arrays. Never throws: a broken file must not stop a scan. */
export function runExtract(extractor, file, ctx) {
  const out = EMPTY();
  try {
    const got = extractor.extract(file, ctx) || {};
    for (const k of Object.keys(out)) if (got[k] != null) out[k] = got[k];
  } catch (err) {
    out.facts.error = String(err?.message || err);
  }
  return out;
}
