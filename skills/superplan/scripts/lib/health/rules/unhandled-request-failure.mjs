// A network call (fetch/axios) whose failure nobody handles: no try/catch around it, no .catch(),
// and no check of the response status. At most one finding per file.
import { filesOf, stripped, lineOf, linesText, closeOf, callArgs, unsuppressed } from './_shared.mjs';

const CALL = /\b(await\s+)?(fetch|axios(?:\.(?:get|post|put|patch|delete|request|head))?)\s*\(/g;
const HANDLED_BY_LIBRARY = /\buse(?:Query|SWR|Mutation|InfiniteQuery|SuspenseQuery)\b|createAsyncThunk|createApi\s*\(|queryFn|fetcher\s*[:=]|ErrorBoundary|interceptors\.response/;
// framework data loaders whose errors the framework turns into an error page
const LOADER_FILE = /(^|\/)\+(page|layout)(\.server)?\.[jt]s$|(^|\/)app\/routes\/|(^|\/)routes\/.*\.[jt]sx?$/;
const LOADER = /export\s+(?:async\s+)?function\s+(?:loader|action|load)\b|export\s+const\s+(?:loader|action|load)\s*=/;

/** Does the promise chain after the call (…).then(…).catch(…) handle the error? */
function chainHandled(t, close) {
  let i = close + 1;
  for (let k = 0; k < 12; k++) {
    const m = /^\s*\.(then|catch|finally|json|text|blob)\s*\(/.exec(t.slice(i, i + 300));
    if (!m) return false;
    if (m[1] === 'catch') return true;
    const open = i + m[0].length - 1;
    const a = callArgs(t, open, 20000);
    if (!a) return false;
    if (m[1] === 'then' && a.args.length >= 2) return true;
    i = a.end + 1;
  }
  return false;
}

function tryRanges(t) {
  const ranges = [];
  for (const m of t.matchAll(/\btry\s*\{/g)) {
    const open = m.index + m[0].length - 1;
    const close = closeOf(t, open, 200000);
    if (close > 0) ranges.push([open, close]);
  }
  return ranges;
}

export default {
  id: 'unhandled-request-failure',
  category: 'reliability',
  severity: 'low',
  run(h) {
    const out = [];
    for (const p of filesOf(h, 'js', 'sfc')) {
      if (/(^|\/)(scripts|tools|bin|e2e|benchmarks?)\//.test(p)) continue;   // developer tooling, not the app
      const t = stripped(h, p);
      if (!/\bfetch\s*\(|\baxios\b/.test(t) || HANDLED_BY_LIBRARY.test(t) || (LOADER_FILE.test(p) && LOADER.test(t))) continue;
      let tries = null;
      CALL.lastIndex = 0;
      let m;
      while ((m = CALL.exec(t))) {
        const before = t.slice(Math.max(0, m.index - 1), m.index);
        if (/[.\w$]/.test(before)) continue;                                // someObj.fetch(...), prefetch(
        const open = m.index + m[0].length - 1;
        const close = closeOf(t, open, 20000);
        if (close < 0) continue;
        const after = t.slice(close + 1, close + 1 + 400);
        const awaited = !!m[1] || /^\s*\.then\s*\(/.test(after);
        if (!awaited) continue;
        if (chainHandled(t, close)) continue;
        // assigned to a promise that is handled later, returned to the caller, or part of Promise.all
        const lineStart = t.lastIndexOf('\n', m.index) + 1;
        const head = t.slice(lineStart, m.index);
        if (/\breturn\b|Promise\.(all|allSettled|race|any)\s*\(|=>\s*$/.test(head)) continue;
        tries ||= tryRanges(t);
        if (tries.some(([a, b]) => a < m.index && m.index < b)) continue;
        const line = lineOf(h, p, m.index);
        const endLine = lineOf(h, p, close);
        const next = linesText(h, p, endLine, endLine + 8, t);
        if (/\.ok\b|\.status\b|statusCode|\.statusText|throw\s|\.error\b|response\.status|\bif\s*\(\s*!\s*\w+\s*\)/.test(next)) continue;
        out.push({ file: p, line, params: {} });
        break;
      }
    }
    return unsuppressed(h, out);
  },
};
