// The scan itself, independent of the disk: give it a context, get back scan.json's contents.
import { loadExtractors, runExtract } from './lang/index.mjs';
import { categorize } from './walk.mjs';
import { matchRequests } from './match.mjs';
import { hash, normRoute } from './util.mjs';

export async function scanContext(ctx, { repos = ['.'], skipped = { binary: 0, large: 0 } } = {}) {
  const reg = await loadExtractors();
  const files = [];
  const byExtractor = new Map();

  for (const p of ctx.paths) {
    const text = ctx.read(p);
    if (text == null) continue;
    if (text.includes('\u0000')) continue;                         // binary that slipped past the extension list
    const x = reg.for(p);
    const rec = {
      path: p,
      lang: x ? x.id : null,
      category: categorize(p, !!x && !x.config),
      lines: text ? text.split('\n').length - (text.endsWith('\n') ? 1 : 0) : 0,
      bytes: Buffer.byteLength(text),
      hash: hash(text),
      sig: '',
      ...(x ? runExtract(x, { path: p, text, lang: x.id }, ctx) : { imports: [], exports: [], routes: [], requests: [], screens: [], facts: {} }),
    };
    for (const r of rec.routes) { r.method = String(r.method || 'ANY').toUpperCase(); r.path = normRoute(r.path); if (r.auth === undefined) r.auth = null; }
    for (const q of rec.requests) q.method = String(q.method || 'ANY').toUpperCase();
    if (x?.resolve) {
      for (const imp of rec.imports) {
        let got = null;
        try { got = x.resolve(imp.spec, p, ctx); } catch { got = null; }
        if (got?.file && ctx.has(got.file) && got.file !== p) imp.to = got.file;
        else if (got?.pkg) imp.pkg = got.pkg;
      }
    }
    files.push(rec);
    if (x) (byExtractor.get(x) || byExtractor.set(x, []).get(x)).push(rec);
  }

  for (const [x, list] of byExtractor) {
    if (!x.link) continue;
    try { x.link(list, ctx, files); } catch (err) { for (const f of list.slice(0, 1)) f.facts.linkError = String(err?.message || err); }
  }

  // A router file lists screens that really live in the page files it imports: put each screen on its page.
  const byPath = new Map(files.map((f) => [f.path, f]));
  const plain = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '').replace(/(page|screen|view|route)$/, '');
  for (const f of files) {
    if (f.screens.length < 2 && !f.imports.some((i) => i.to)) continue;
    const keep = [];
    for (const s of f.screens) {
      const want = plain(s.component || s.name);
      const hit = want && f.imports.find((i) => i.to && byPath.has(i.to) && plain(i.to.slice(i.to.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '')) === want);
      if (hit) byPath.get(hit.to).screens.push({ ...s, line: 1, declaredIn: f.path });
      else keep.push(s);
    }
    f.screens = keep;
  }

  const stacks = new Set();
  const packages = new Set();
  for (const f of files) {
    for (const r of f.routes) r.path = normRoute(r.path);
    for (const fw of f.facts?.frameworks || []) stacks.add(fw);
    for (const i of f.imports) if (i.pkg) packages.add(i.pkg);
    // What the outside world can see of a file. Edits inside function bodies leave it unchanged.
    f.sig = hash(JSON.stringify([f.exports.map((e) => [e.name, e.kind]), f.routes.map((r) => [r.method, r.path]), f.screens.map((s) => s.route)]));
  }

  return {
    version: 1,
    root: ctx.root,
    scannedAt: new Date().toISOString(),
    repos,
    stacks: [...stacks].sort(),
    packages: [...packages].sort(),
    skipped,
    files,
    links: matchRequests(files),
  };
}
