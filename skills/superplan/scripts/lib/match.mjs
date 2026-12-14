// Connect the web requests code makes to the endpoints that answer them, across files and repos.
import { normRoute } from './util.mjs';

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|10\.0\.2\.2|\[::1\]|host\.docker\.internal)(:\d+)?$/i;

/** Host of a full URL, or null for a relative address or one whose host is a variable. */
export function hostOf(url) {
  const m = /^(?:[a-z][a-z0-9+.-]*:)?\/\/([^/?#]+)/i.exec(String(url).trim());
  if (!m) return null;
  const host = m[1].replace(/^[^@]*@/, '');
  if (/[:$]param|[${}]/.test(host) || LOCAL_HOST.test(host)) return null;
  return host.replace(/:\d+$/, '').toLowerCase();
}

const isParam = (s) => s.startsWith(':');
const segs = (p) => (p === '/' ? [] : p.slice(1).split('/'));

/** How well route segments `r` (from `ro`) answer request segments `q` (from `qo`): -1 for no match, else the count of literal matches. */
function fit(r, q, ro = 0, qo = 0) {
  let score = 0;
  const rn = r.length - ro, qn = q.length - qo;
  for (let i = 0; i < rn; i++) {
    const a = r[ro + i];
    if (a === '*') return score + 0.5;
    if (i >= qn) return -1;
    const b = q[qo + i];
    if (a.charCodeAt(0) === 58 || b.charCodeAt(0) === 58) continue;
    if (a === b) score += 1;
    else if (a.toLowerCase() === b.toLowerCase()) score += 0.9;
    else return -1;
  }
  return rn === qn ? score : -1;
}

/**
 * @param files scan file records (with routes and requests)
 * @returns links [{ from, line, to, route: 'METHOD /path' }]
 */
export function matchRequests(files) {
  const routes = [];
  for (const f of files) for (const r of f.routes || []) routes.push({ file: f.path, method: r.method, path: r.path, segs: segs(normRoute(r.path)) });
  const links = [];
  if (!routes.length) return links;
  // A match always shares at least one literal segment, so only routes that share one with the request are tried.
  // When the request has no parameters, the route's last literal segment must be one of the request's: a much shorter list.
  const bySeg = new Map(), byLast = new Map(), wild = [];
  routes.forEach((r, i) => {
    r.i = i;
    r.lead = [0, 1, 2].map((n) => r.segs.length > n && !r.segs.slice(0, n).some(isParam));
    if (r.segs.includes('*')) wild.push(r);
    const lits = r.segs.filter((x) => !isParam(x) && x !== '*');
    if (lits.length) { const k = lits[lits.length - 1].toLowerCase(); if (!byLast.has(k)) byLast.set(k, []); byLast.get(k).push(r); }
    for (const sgm of new Set(r.segs.filter((x) => !isParam(x) && x !== '*').map((x) => x.toLowerCase()))) { if (!bySeg.has(sgm)) bySeg.set(sgm, []); bySeg.get(sgm).push(r); }
  });
  const memo = new Map();
  let stamp = 0;
  for (const f of files) {
    for (const q of f.requests || []) {
      if (hostOf(q.url)) continue;                       // an outside service, not one of ours
      const qs = segs(normRoute(q.url));
      if (!qs.some((s) => !isParam(s))) continue;        // nothing literal to go on
      const key = `${f.path}\n${q.method}\n${qs.join('/')}`;
      if (memo.has(key)) { const b = memo.get(key); if (b) links.push({ from: f.path, line: q.line, to: b.file, route: `${b.method} ${b.path}` }); continue; }
      let best = null;
      const index = qs.some(isParam) ? bySeg : byLast;
      const seen = [];
      stamp++;
      for (const r of wild) { r.stamp = stamp; seen.push(r); }
      for (const x of new Set(qs.filter((y) => !isParam(y)).map((y) => y.toLowerCase()))) for (const r of (index.get(x) || [])) if (r.stamp !== stamp) { r.stamp = stamp; seen.push(r); }
      const qlead = [0, 1, 2].map((n) => qs.length > n && !qs.slice(0, n).some(isParam));
      for (const r of seen) {
        if (r.method !== 'ANY' && q.method !== 'ANY' && r.method !== q.method) continue;
        let score = fit(r.segs, qs);
        // The request leaves out a prefix the server adds ("/orders" -> "/api/orders"), or adds one a proxy strips.
        if (score < 0) {
          for (let cut = 1; cut <= 2 && score < 0; cut++) {
            if (r.lead[cut]) { const s = fit(r.segs, qs, cut, 0); if (s > 0) score = s - 0.4 * cut; }
            if (score < 0 && qlead[cut]) { const s = fit(r.segs, qs, 0, cut); if (s > 0) score = s - 0.4 * cut; }
          }
        }
        if (score <= 0) continue;
        if (r.file === f.path) score -= 0.05;            // prefer the server over a look-alike in the same file
        if (r.method === q.method) score += 0.1;
        if (!best || score > best.score || (score === best.score && r.i < best.r.i)) best = { score, r };
      }
      memo.set(key, best && best.r);
      if (best) links.push({ from: f.path, line: q.line, to: best.r.file, route: `${best.r.method} ${best.r.path}` });
    }
  }
  return links;
}
