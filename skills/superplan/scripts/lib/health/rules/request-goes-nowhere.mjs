// A call from the app to one of its own addresses (/api/…) that no endpoint in the project answers.
import { isSkipped, baseName, textOf, memo } from './_shared.mjs';
import { hostOf } from '../../match.mjs';

const firstSeg = (url) => '/' + (String(url).replace(/^\/+/, '').split(/[/?#]/)[0] || '');

/** Prefixes a dev proxy or rewrite sends somewhere else (vite proxy, next rewrites, netlify/vercel…). */
function proxied(h) {
  return memo(h, 'proxiedPrefixes', () => {
    const texts = h.ctx.paths
      .filter((p) => /^(next|vite|nuxt|svelte|astro|vue|angular|remix|webpack)\.config\.[cm]?[jt]s$|^(vercel|netlify)\.(json|toml)$|^_redirects$|^proxy\.conf\.json$|^setupProxy\.js$|^package\.json$|^nginx[^/]*\.conf$|^Caddyfile$|^firebase\.json$|^angular\.json$/.test(baseName(p)) && !isSkipped(p))
      .map((p) => textOf(h, p))
      .filter((t) => /rewrites?|proxy|redirects?|"destination"|proxy_pass|reverse_proxy/i.test(t));
    // only prefixes sent to an outside host: a proxy to localhost usually points at this project's own server
    const out = new Set();
    for (const t of texts) {
      for (const m of t.matchAll(/['"`](\/[\w-]+)[^'"`\n]*['"`]/g)) {
        const near = t.slice(m.index, m.index + 300);
        const urls = near.match(/https?:\/\/[^\s'"`]+/g) || [];
        if (urls.some((u) => hostOf(u))) out.add(m[1].toLowerCase());
      }
    }
    return out;
  });
}

export default {
  id: 'request-goes-nowhere',
  category: 'reliability',
  severity: 'medium',
  run(h) {
    const routes = h.routes.filter((r) => r?.file && !isSkipped(r.file));
    if (routes.length < 3) return [];
    const reqs = h.requests.filter((q) => q?.file && !isSkipped(q.file) && typeof q.url === 'string');
    const local = (u) => u.startsWith('/') && !u.startsWith('//') && !hostOf(u);
    const prefixes = new Set(['/api']);
    for (const q of reqs) if (q.matched && local(q.url)) { const s = firstSeg(q.url); if (s.length > 1 && !s.startsWith('/:')) prefixes.add(s.toLowerCase()); }
    const skip = proxied(h);
    const out = [];
    for (const q of reqs) {
      if (q.matched || !local(q.url)) continue;
      const seg = firstSeg(q.url).toLowerCase();
      if (!prefixes.has(seg) || skip.has(seg)) continue;
      const rest = q.url.split(/[?#]/)[0].split('/').filter(Boolean);
      if (rest.some((s) => /.:/.test(s))) continue;                          // "/api/v1:param": built from pieces
      if (rest.length < 2 && seg === '/api') continue;                          // just "/api"
      if (rest.slice(1).every((s) => s.startsWith(':') || s === '*')) continue;   // nothing literal after the prefix
      out.push({ file: q.file, line: q.line, params: { method: q.method, url: q.url } });
    }
    return out;
  },
};
