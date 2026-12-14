// Endpoints and exported functions that are visibly unfinished stubs: "not implemented", a TODO with
// no real code, or a handler that only answers "ok" without doing anything.
import { stripped, textOf, offsetOfLine, familyOf, isSkipped, closeOf, linesText } from './_shared.mjs';
import { segmentsOf } from './_routes.mjs';

const NOT_IMPL = /not\s+implemented|NotImplemented(?:Error|Exception)?|unimplemented!\s*\(|todo!\s*\(|TODO\s*\(\s*\)|throw\s+new\s+Error\s*\(\s*['"`](?:todo|stub|implement me)/i;
const TODO = /\b(TODO|FIXME)\b/;
const TRIVIAL_JS = /^(?:return\s+)?(?:res|reply|response|ctx|c)?\.?(?:status\(\s*20[04]\s*\)\.)?(?:json|send|end|sendStatus)\s*\(\s*(?:\{\s*(?:ok|success|status|message)\s*:\s*(?:true|['"`](?:ok|success|todo)['"`])\s*\}|['"`](?:ok|todo)['"`]|\{\s*\}|200|204)?\s*\)\s*;?$|^return\s+(?:NextResponse|Response|new\s+Response|json)\S*\s*\(\s*(?:\{\s*(?:ok|success)\s*:\s*true\s*\}|['"`]ok['"`]|null)?\s*\)\s*;?$|^return\s+(?:\{\s*\}|null|undefined)\s*;?$|^ctx\.body\s*=\s*\{\s*ok\s*:\s*true\s*\}\s*;?$/;
const HEALTH = /^(health|healthz|healthcheck|ping|status|ready|readyz|live|livez|version|alive)$/;

/** Code statements (comment-free, non-empty lines) of a body. */
const codeLines = (s) => s.split('\n').map((l) => l.trim()).filter((l) => l && l !== '{' && l !== '}');

/** Body of a brace-language function starting near `line`: text between its braces, raw and stripped. */
function braceBody(h, p, line) {
  const t = stripped(h, p);
  const start = offsetOfLine(h, p, line);
  const win = t.slice(start, start + 1200);
  const m = /(?:=>\s*|\)\s*(?::\s*[^{=;]{1,80})?|\bfunction\b[^{]*|\bfunc\b[^{]*)\{/.exec(win);
  if (!m) return null;
  const open = start + m.index + m[0].length - 1;
  const close = closeOf(t, open, 6000);
  if (close < 0 || t.slice(open, close).split('\n').length > 40) return null;
  return { code: t.slice(open + 1, close), raw: textOf(h, p).slice(open + 1, close) };
}

/** Body of a Python function decorated/defined at or just below `line`. */
function pyBody(h, p, line) {
  const t = stripped(h, p);
  const raw = textOf(h, p);
  const lines = t.split('\n');
  const rawLines = raw.split('\n');
  let i = line - 1;
  while (i < lines.length && i < line + 6 && !/^\s*(async\s+)?def\s/.test(lines[i])) i++;
  if (i >= lines.length || !/^\s*(async\s+)?def\s/.test(lines[i])) return null;
  const indent = lines[i].match(/^\s*/)[0].length;
  while (i < lines.length && !/:\s*$/.test(lines[i])) i++;
  const body = [];
  const rawBody = [];
  for (let j = i + 1; j < lines.length && j < i + 40; j++) {
    if (lines[j].trim() && lines[j].match(/^\s*/)[0].length <= indent) break;
    body.push(lines[j]);
    rawBody.push(rawLines[j]);
  }
  let code = body.join('\n');
  code = code.replace(/^\s*[rRbBuU]?("""|''')[\s\S]*?\1/, '');      // docstring
  return { code, raw: rawBody.join('\n') };
}

function isStub(body, { mutating, family }) {
  if (!body) return false;
  const lines = codeLines(body.code);
  if (NOT_IMPL.test(body.code) && lines.length <= 4) return true;
  if (family === 'py') {
    if (lines.length === 1 && /^(pass|\.\.\.)$/.test(lines[0])) return true;
    if (lines.length === 0 && TODO.test(body.raw)) return true;
  } else {
    if (lines.length === 0 && TODO.test(body.raw)) return true;
    if (mutating && lines.length === 1 && TRIVIAL_JS.test(lines[0])) return true;
  }
  if (TODO.test(body.raw) && lines.length === 1 && (TRIVIAL_JS.test(lines[0]) || /^(pass|return\s*;?|return\s+None)$/.test(lines[0]))) return true;
  return false;
}

export default {
  id: 'placeholder-code',
  category: 'reliability',
  severity: 'medium',
  run(h) {
    const out = [];
    for (const r of h.routes) {
      if (!r?.file || !r.line || isSkipped(r.file)) continue;
      if (segmentsOf(r.path).some((s) => HEALTH.test(s))) continue;
      const family = familyOf(r.file);
      const body = family === 'py' ? pyBody(h, r.file, r.line) : braceBody(h, r.file, r.line);
      if (isStub(body, { mutating: /^(POST|PUT|PATCH|DELETE)$/.test(r.method), family })) {
        out.push({ file: r.file, line: r.line, params: { name: `${r.method} ${r.path}` } });
      }
    }
    for (const f of h.files) {
      if (!f.exports?.length || isSkipped(f.path)) continue;
      const family = familyOf(f.path);
      if (!family || family === 'tpl' || family === 'sql') continue;
      const text = textOf(h, f.path);
      if (/\babstract\b|\bABC\b|@abstractmethod|\binterface\s+\w+|\bprotocol\b/.test(text)) continue;
      for (const e of f.exports) {
        if (!e?.line || !['function', 'default', 'component', 'hook'].includes(e.kind)) continue;
        const head = linesText(h, f.path, e.line, e.line, stripped(h, f.path));
        if (family !== 'py' && !/\bfunction\b|=>|\bfunc\b|\bfun\b|\bdef\b|\(.*\)\s*[:{]/.test(head)) continue;
        const body = family === 'py' ? pyBody(h, f.path, e.line) : braceBody(h, f.path, e.line);
        if (!body) continue;
        const lines = codeLines(body.code);
        const stub = (NOT_IMPL.test(body.code) && lines.length <= 2) || (TODO.test(body.raw) && (lines.length === 0 || (lines.length === 1 && /^(pass|\.\.\.|return\s*;?|return\s+(null|None|undefined)\s*;?)$/.test(lines[0]))));
        if (stub) out.push({ file: f.path, line: e.line, params: { name: e.name || 'default' }, severity: 'low' });
      }
    }
    return out;
  },
};
