// CORS that lets every website make signed-in requests: "any origin" together with credentials.
// A plain "*" without credentials is normal for public APIs and is not reported.
import { codeFiles, stripped, lineOf, callArgs, unsuppressed } from './_shared.mjs';

const ANY_JS = /\borigin\s*:\s*(?:['"]\*['"]|true\b|\(\s*\w*\s*,\s*(?:cb|callback|done)\s*\)\s*=>\s*(?:cb|callback|done)\s*\(\s*null\s*,\s*true\s*\))/;
const CRED_JS = /\bcredentials\s*:\s*true\b/;

/** One window of text around an index (an object literal or a call's arguments, roughly). */
const around = (t, i, before = 300, after = 400) => t.slice(Math.max(0, i - before), i + after);

function checks(t, p) {
  const hits = [];
  const hit = (idx) => hits.push(idx);
  const lower = p.toLowerCase();
  if (/\.(m|c)?[jt]sx?$/.test(lower)) {
    // cors({ origin: '*', credentials: true }) and friends (express, fastify, hono, koa, nest enableCors)
    for (const m of t.matchAll(/\borigin\s*:/g)) {
      const w = around(t, m.index, 250, 300);
      const local = t.slice(m.index, m.index + 200);
      if (ANY_JS.test(local) && CRED_JS.test(w)) hit(m.index);
    }
    // res.setHeader('Access-Control-Allow-Origin', '*' or req.headers.origin) + Allow-Credentials true
    const ao = /Access-Control-Allow-Origin['"]\s*[,:]\s*(?:['"]\*['"]|req(?:uest)?\.headers(?:\.origin|\[['"]origin['"]\])|req\.get\(\s*['"]origin['"]\s*\)|request\.headers\.get\(\s*['"]origin['"]\s*\))/i.exec(t);
    if (ao && /Access-Control-Allow-Credentials['"]\s*[,:]\s*['"]?true/i.test(t)) hit(ao.index);
  }
  if (lower.endsWith('.py')) {
    // FastAPI / Starlette
    for (const m of t.matchAll(/add_middleware\s*\(/g)) {
      const a = callArgs(t, m.index + m[0].length - 1);
      if (!a) continue;
      const s = a.args.join(',');
      if (/CORSMiddleware/.test(s) && /allow_credentials\s*=\s*True/.test(s) && (/allow_origins\s*=\s*\[\s*['"]\*['"]\s*\]/.test(s) || /allow_origin_regex\s*=\s*r?['"]\.\*['"]/.test(s))) hit(m.index);
    }
    // Flask-CORS: CORS(app, supports_credentials=True) with no origin list (defaults to *) or '*'
    for (const m of t.matchAll(/\bCORS\s*\(/g)) {
      const a = callArgs(t, m.index + m[0].length - 1);
      if (!a) continue;
      const s = a.args.join(',');
      if (!/supports_credentials\s*=\s*True/.test(s)) continue;
      const origins = /\borigins\s*=\s*([^,]+(?:\[[^\]]*\])?)/.exec(s);
      const resources = /\bresources\s*=/.test(s);
      if ((!origins && !resources) || (origins && /['"]\*['"]/.test(origins[1]))) hit(m.index);
    }
    // Django: CORS_ALLOW_ALL_ORIGINS / CORS_ORIGIN_ALLOW_ALL with CORS_ALLOW_CREDENTIALS
    const dj = /^\s*CORS_(?:ALLOW_ALL_ORIGINS|ORIGIN_ALLOW_ALL)\s*=\s*True/m.exec(t);
    if (dj && /^\s*CORS_ALLOW_CREDENTIALS\s*=\s*True/m.test(t)) hit(dj.index);
  }
  if (lower.endsWith('.php')) {
    const lo = /['"]allowed_origins['"]\s*=>\s*\[\s*['"]\*['"]\s*\]/.exec(t);
    if (lo && /['"]supports_credentials['"]\s*=>\s*true/i.test(t)) hit(lo.index);
    const hd = /Access-Control-Allow-Origin:\s*(?:\*|['"]\s*\.\s*\$_SERVER\[['"]HTTP_ORIGIN['"]\])/i.exec(t);
    if (hd && /Access-Control-Allow-Credentials:\s*true/i.test(t)) hit(hd.index);
  }
  if (lower.endsWith('.cs')) {
    for (const m of t.matchAll(/\.(AllowAnyOrigin\s*\(\s*\)|SetIsOriginAllowed\s*\(\s*\(?\s*_?\w*\s*\)?\s*=>\s*true\s*\))/g)) {
      if (/AllowCredentials\s*\(\s*\)/.test(around(t, m.index, 400, 400))) hit(m.index);
    }
  }
  if (/\.(java|kt)$/.test(lower)) {
    for (const m of t.matchAll(/allowedOrigin(?:Pattern)?s\s*\(\s*"\*"\s*\)|addAllowedOrigin(?:Pattern)?\s*\(\s*"\*"\s*\)|setAllowedOrigin(?:Pattern)?s\s*\(\s*(?:List\.of|Arrays\.asList|listOf)\s*\(\s*"\*"\s*\)\s*\)/g)) {
      if (/allowCredentials\s*\(\s*true\s*\)|setAllowCredentials\s*\(\s*true\s*\)|allowCredentials\s*=\s*true/.test(around(t, m.index, 500, 500))) hit(m.index);
    }
    for (const m of t.matchAll(/@CrossOrigin\s*\(([^)]*)\)/g)) {
      if (/origins\s*=\s*(?:\{\s*)?"\*"/.test(m[1]) && /allowCredentials\s*=\s*"true"/.test(m[1])) hit(m.index);
    }
  }
  if (lower.endsWith('.go')) {
    for (const m of t.matchAll(/AllowAllOrigins\s*:\s*true|AllowedOrigins\s*:\s*\[\]string\s*\{\s*"\*"\s*\}|AllowOrigins\s*:\s*\[\]string\s*\{\s*"\*"\s*\}|AllowOriginFunc\s*:\s*func\s*\([^)]*\)\s*bool\s*\{\s*return\s+true\s*\}/g)) {
      if (/AllowCredentials\s*:\s*true/.test(around(t, m.index, 400, 400))) hit(m.index);
    }
  }
  if (lower.endsWith('.rb')) {
    const ro = /origins\s+['"]\*['"]/.exec(t);
    if (ro && /credentials:\s*true/.test(around(t, ro.index, 100, 400))) hit(ro.index);
  }
  return hits;
}

export default {
  id: 'cors-wide-open',
  category: 'security',
  severity: 'medium',
  run(h) {
    const out = [];
    for (const p of codeFiles(h)) {
      const t = stripped(h, p);
      if (!/origin/i.test(t)) continue;
      const hits = checks(t, p);
      if (hits.length) out.push({ file: p, line: lineOf(h, p, hits[0]), params: {} });
    }
    return unsuppressed(h, out);
  },
};
