// Errors caught and silently thrown away (an empty catch block / `except: pass`).
// A block holding only a comment is treated as a deliberate, explained choice and is not reported.
// In typed languages only catch-alls are reported (catching one specific, expected error is idiomatic).
import { codeFiles, stripped, textOf, lineOf, familyOf, unsuppressed } from './_shared.mjs';

const PER_FILE = 3;
const BROAD_TYPED = /^\s*(?:(?:final\s+)?(?:System\.)?\\?(?:Exception|Throwable|Error|RuntimeException)\s*\$?\w*|\w+\s*:\s*(?:Exception|Throwable)|[a-z_]\w*(?:\s*,\s*[a-z_]\w*)?)?\s*$/;

/** Rough check: an odd number of quotes before `idx` on its line means we are inside a string. */
function inString(t, idx) {
  const line = t.slice(t.lastIndexOf('\n', idx - 1) + 1, idx).replace(/\\./g, '');
  return ['"', "'", '`'].some((q) => line.split(q).length % 2 === 0);
}

export default {
  id: 'empty-catch',
  category: 'reliability',
  severity: 'low',
  run(h) {
    const out = [];
    for (const p of codeFiles(h)) {
      const f = familyOf(p);
      const t = stripped(h, p);
      if (!/catch|except|rescue/.test(t)) continue;
      const raw = textOf(h, p);
      let n = 0;
      const add = (idx) => { if (n++ < PER_FILE) out.push({ file: p, line: lineOf(h, p, idx), params: {} }); };
      if (f === 'py') {
        for (const m of t.matchAll(/^([ \t]*)except(\s*(?:\(\s*)?(?:BaseException|Exception)(?:\s*\))?(?:\s+as\s+\w+)?)?\s*:[ \t]*(?:\n[ \t]*)?(pass|\.\.\.)[ \t]*$/gm)) {
          const span = raw.slice(m.index, m.index + m[0].length + 1);
          if (span.includes('#')) continue;
          const next = t.slice(m.index + m[0].length).split('\n').find((l, i) => i > 0 && l.trim());
          if (next && next.match(/^[ \t]*/)[0].length > m[1].length && !/^\s*(except|else|finally)\b/.test(next)) continue;
          add(m.index);
        }
        continue;
      }
      if (f === 'rb') {
        for (const m of t.matchAll(/^[ \t]*rescue(?:\s+(?:StandardError|Exception))?(?:\s*=>\s*\w+)?[ \t]*\n[ \t]*end\b/gm)) {
          if (raw.slice(m.index, m.index + m[0].length).includes('#')) continue;
          add(m.index);
        }
        continue;
      }
      const typed = !(f === 'js' || f === 'sfc');
      for (const m of t.matchAll(/(?<![.\w])catch\s*(\([^()]*(?:\([^()]*\)[^()]*)*\))?\s*\{\s*\}/g)) {
        if (raw.slice(m.index, m.index + m[0].length) !== m[0]) continue;      // a comment was inside
        if (inString(t, m.index)) continue;
        if (m[1] && /^\(\s*_+\s*(,\s*_+\s*)?\)$/.test(m[1])) continue;      // catch (_) {}: an explicit, deliberate ignore
        if (typed && m[1] && !BROAD_TYPED.test(m[1].slice(1, -1))) continue;
        // Dart: `on FormatException catch (e) {}` names a specific error
        if (/\.dart$/.test(p) && /\bon\s+\w+\s*$/.test(t.slice(Math.max(0, m.index - 60), m.index))) continue;
        add(m.index);
      }
    }
    return unsuppressed(h, out);
  },
};
