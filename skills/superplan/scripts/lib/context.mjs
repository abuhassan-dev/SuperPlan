// The read-only view of a codebase that extractors and health rules work against.
// Real projects use diskContext(); tests use memoryContext({ 'a/b.js': '...' }).
import fs from 'node:fs';
import path from 'node:path';

export function createContext({ root, paths, read, all }) {
  const set = new Set(paths);
  const everything = new Set(all || paths);
  const textCache = new Map();
  const jsonCache = new Map();
  const byBase = new Map();   // 'Button' -> ['src/ui/Button.tsx', ...]
  const byDir = new Map();    // 'src/ui'  -> ['src/ui/Button.tsx', ...]
  for (const p of paths) {
    const base = p.slice(p.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '');
    (byBase.get(base) || byBase.set(base, []).get(base)).push(p);
    const dir = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
    (byDir.get(dir) || byDir.set(dir, []).get(dir)).push(p);
  }
  const ctx = {
    root,
    /** Every mapped path: posix, relative to root, sorted. */
    paths,
    has: (p) => set.has(p),
    /** True for any file in the project, including binary and oversized ones that `paths` leaves out (lockfiles, images). */
    exists: (p) => everything.has(p),
    /** Every file in the project, including the ones `paths` leaves out. */
    all: all || paths,
    /** File text, or null when it is missing or unreadable. Cached. */
    read(p) {
      if (!textCache.has(p)) {
        let t = null;
        if (set.has(p)) { try { t = read(p); } catch { t = null; } }
        if (typeof t === 'string' && t.charCodeAt(0) === 0xfeff) t = t.slice(1);
        textCache.set(p, t);
      }
      return textCache.get(p);
    },
    /** Parsed JSON (comments and trailing commas tolerated), or null. */
    json(p) {
      if (!jsonCache.has(p)) {
        const t = ctx.read(p);
        let v = null;
        if (t != null) {
          try { v = JSON.parse(t); } catch {
            try { v = JSON.parse(t.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m, s) => s || '').replace(/,(\s*[}\]])/g, '$1')); } catch { v = null; }
          }
        }
        jsonCache.set(p, v);
      }
      return jsonCache.get(p);
    },
    /** Paths whose basename without extension equals `base`. */
    byBase: (base) => byBase.get(base) || [],
    /** Paths directly inside folder `dir` ('' for the root). */
    inDir: (dir) => byDir.get(dir) || [],
    /** Nearest file called `name` in the folder of `from` or any folder above it. Returns its path or null. */
    nearest(from, name) {
      let dir = from.includes('/') ? from.slice(0, from.lastIndexOf('/')) : '';
      for (;;) {
        const cand = dir ? dir + '/' + name : name;
        if (set.has(cand)) return cand;
        if (!dir) return null;
        dir = dir.includes('/') ? dir.slice(0, dir.lastIndexOf('/')) : '';
      }
    },
    /** First of `candidates` that exists, or null. */
    firstExisting: (candidates) => candidates.find((c) => set.has(c)) || null,
    /** Join and normalise posix path segments ('a/b', '../c') -> 'a/c'. Returns null when it escapes the root. */
    join(...parts) {
      const out = [];
      for (const seg of parts.join('/').split('/')) {
        if (!seg || seg === '.') continue;
        if (seg === '..') { if (!out.length) return null; out.pop(); } else out.push(seg);
      }
      return out.join('/');
    },
    dirname: (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''),
  };
  return ctx;
}

export function diskContext(root, paths, all) {
  return createContext({ root, paths, all, read: (p) => fs.readFileSync(path.join(root, p), 'utf8') });
}

export function memoryContext(files, root = '/virtual') {
  return createContext({ root, paths: Object.keys(files).sort(), read: (p) => files[p] });
}
