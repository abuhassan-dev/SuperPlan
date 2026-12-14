// Python text helpers: blank comments and string contents (same length, newlines kept) and record every
// string literal, with f-string `{…}` fields marked so URLs can turn them into :param.

const isIdent = (c) => (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57) || c === 95 || c > 127;
const PREFIX = /^(?:r|u|b|f|br|rb|fr|rf)$/i;

/** @returns {{ code, strings: Array<{start,end,value,parts,f,doc}>, at: Map<number,object> }} */
export function lexPy(src) {
  const n = src.length;
  const buf = new Uint16Array(n);
  for (let i = 0; i < n; i++) buf[i] = src.charCodeAt(i);
  const blank = (a, b) => { for (let k = a; k < b && k < n; k++) if (buf[k] !== 10 && buf[k] !== 13) buf[k] = 32; };
  const strings = [];
  let i = 0;

  const readString = (start, qAt, prefix) => {
    const q = src[qAt];
    const triple = src[qAt + 1] === q && src[qAt + 2] === q;
    const ql = triple ? 3 : 1;
    const raw = /r/i.test(prefix);
    const f = /f/i.test(prefix);
    let k = qAt + ql;
    let chunk = '';
    const parts = [];
    let closed = false;
    while (k < n) {
      const c = src[k];
      if (c === '\\') {
        const nx = src[k + 1];
        chunk += raw ? c + (nx ?? '') : nx === 'n' ? '\n' : nx === 't' ? '\t' : (nx ?? '');
        k += 2;
        continue;
      }
      if (!triple && c === '\n') break;
      if (c === q && (!triple || (src[k + 1] === q && src[k + 2] === q))) { closed = true; break; }
      if (f && c === '{') {
        if (src[k + 1] === '{') { chunk += '{'; k += 2; continue; }
        // skip the replacement field, honouring nested brackets and quotes
        let d = 1, j = k + 1;
        while (j < n && d > 0) {
          const ch = src[j];
          if (ch === '{' || ch === '[' || ch === '(') d++;
          else if (ch === '}' || ch === ']' || ch === ')') d--;
          else if ((ch === '"' || ch === "'") && ch !== q) { const e = src.indexOf(ch, j + 1); if (e > 0) j = e; }
          else if (ch === '\n' && !triple) break;
          if (d > 0) j++;
        }
        parts.push(chunk, null);
        chunk = '';
        k = j + 1;
        continue;
      }
      if (f && c === '}' && src[k + 1] === '}') { chunk += '}'; k += 2; continue; }
      chunk += c;
      k++;
    }
    parts.push(chunk);
    const end = closed ? k + ql : k;
    blank(qAt + ql, k);
    const rec = { start, end, value: parts.filter((p) => p != null).join(''), parts, f, triple };
    strings.push(rec);
    return end;
  };

  while (i < n) {
    const c = src.charCodeAt(i);
    if (c === 35 /* # */) { let e = src.indexOf('\n', i); if (e < 0) e = n; blank(i, e); i = e; continue; }
    if (c === 34 || c === 39) { i = readString(i, i, ''); continue; }
    if (isIdent(c)) {
      let k = i + 1;
      while (k < n && isIdent(src.charCodeAt(k))) k++;
      if ((src[k] === '"' || src[k] === "'") && PREFIX.test(src.slice(i, k))) { i = readString(i, k, src.slice(i, k)); continue; }
      i = k;
      continue;
    }
    i++;
  }
  let code = '';
  for (let k = 0; k < n; k += 8192) code += String.fromCharCode.apply(null, buf.subarray(k, Math.min(n, k + 8192)));
  const at = new Map();
  for (const s of strings) at.set(s.start, s);
  return { code, strings, at };
}

export function liner(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return (off) => {
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= off) lo = mid; else hi = mid - 1; }
    return lo + 1;
  };
}

export function skipWs(code, i) {
  while (i < code.length) {
    const c = code.charCodeAt(i);
    if (c === 32 || c === 9 || c === 10 || c === 13 || (c === 92 && code.charCodeAt(i + 1) === 10)) i++; else break;
  }
  return i;
}

const OPEN = { '(': ')', '[': ']', '{': '}' };
let pairCode = null;
let pairTable = null;
/** Matching-bracket table for a whole text, built once in O(n). A stray closer is skipped; an opener left open maps to -1. */
function pairsFor(code) {
  if (code === pairCode) return pairTable;
  const n = code.length;
  const pairs = new Int32Array(n).fill(-1);
  const stack = [];
  for (let i = 0; i < n; i++) {
    const c = code.charCodeAt(i);
    if (c === 40 || c === 91 || c === 123) stack.push(i);
    else if (c === 41 || c === 93 || c === 125) {
      const want = c === 41 ? 40 : c === 93 ? 91 : 123;
      let k = stack.length - 1;
      while (k >= 0 && stack.length - k <= 3 && code.charCodeAt(stack[k]) !== want) k--;
      if (k >= 0 && code.charCodeAt(stack[k]) === want) { pairs[stack[k]] = i; stack.length = k; }
    }
  }
  pairCode = code;
  pairTable = pairs;
  return pairs;
}
/** Index of the bracket closing the one at `open`, or -1. Strings are already blanked so only brackets count. */
export function matchBracket(code, open) {
  if (!OPEN[code[open]]) return -1;
  return pairsFor(code)[open];
}

/** Depth-0 comma separated args; each { start, end, text, key } where key is set for keyword arguments. */
export function splitArgs(code, open, close) {
  const out = [];
  let d = 0, s = open + 1;
  const push = (a, b) => {
    while (a < b && /\s/.test(code[a])) a++;
    while (b > a && /\s/.test(code[b - 1])) b--;
    if (b <= a) return;
    const kw = /^([A-Za-z_]\w*)\s*=(?!=)\s*/.exec(code.slice(a, b));
    out.push(kw ? { start: a + kw[0].length, end: b, text: code.slice(a + kw[0].length, b), key: kw[1] } : { start: a, end: b, text: code.slice(a, b), key: null });
  };
  for (let i = open + 1; i < close; i++) {
    const c = code[i];
    if (c === '(' || c === '[' || c === '{') d++;
    else if (c === ')' || c === ']' || c === '}') d--;
    else if (c === ',' && d === 0) { push(s, i); s = i + 1; }
  }
  push(s, close);
  return out;
}

const fmtParts = (value) => {
  // '{}' / '{id}' / '%s' / '%(id)s' -> null
  const out = [];
  const re = /\{\{|\}\}|\{[^{}]*\}|%\([^)]*\)[sdrf]|%[sdrf]/g;
  let last = 0, m;
  while ((m = re.exec(value))) {
    if (m[0] === '{{' || m[0] === '}}') continue;
    out.push(value.slice(last, m.index), null);
    last = m.index + m[0].length;
  }
  out.push(value.slice(last));
  return out;
};

/**
 * Read a URL-ish expression: string literals (f-strings, adjacent literals, .format(), % args) and names joined with +.
 * @returns { url, literal, end }
 */
export function readPyUrl(lex, i, stopAt = Infinity) {
  const { code, at } = lex;
  const parts = [];
  let k = skipWs(code, i);
  let paren = false;
  if (code[k] === '(' && at.get(skipWs(code, k + 1))) { paren = true; k = skipWs(code, k + 1); }
  for (let guard = 0; guard < 40 && k < code.length && k < stopAt; guard++) {
    let s = at.get(k);
    if (s) {
      const lits = [];
      while (s) { lits.push(s); k = s.end; const j = skipWs(code, k); s = at.get(j); if (s) k = j; }
      let segs = [];
      for (const l of lits) segs.push(...l.parts);
      const j = skipWs(code, k);
      const fm = /^\.\s*format\s*\(/.exec(code.slice(j, j + 20));
      if (fm) {
        segs = segs.flatMap((p) => (p == null ? [null] : fmtParts(p)));
        const o = j + fm[0].length - 1;
        const e = matchBracket(code, o);
        k = e > 0 ? e + 1 : j + fm[0].length;
      } else if (code[j] === '%' && code[j + 1] !== '=') {
        segs = segs.flatMap((p) => (p == null ? [null] : fmtParts(p)));
        let q = skipWs(code, j + 1);
        if (code[q] === '(' || code[q] === '[' || code[q] === '{') { const e = matchBracket(code, q); q = e > 0 ? e + 1 : q + 1; }
        else { const id = /^[\w.]+/.exec(code.slice(q, q + 100)); q += id ? id[0].length : 0; }
        k = q;
      }
      parts.push(...segs);
    } else {
      const m = /^[A-Za-z_]\w*(?:\s*\.\s*[A-Za-z_]\w*)*/.exec(code.slice(k, k + 200));
      if (!m || /^(?:if|else|for|in|and|or|not|lambda|await|return)$/.test(m[0])) break;
      k += m[0].length;
      let j = skipWs(code, k);
      while (code[j] === '(' || code[j] === '[') { const e = matchBracket(code, j, 5000); if (e < 0) break; k = e + 1; j = skipWs(code, k); }
      parts.push(null);
    }
    const j = skipWs(code, k);
    if (code[j] === '+' && code[j + 1] !== '=') { k = skipWs(code, j + 1); continue; }
    break;
  }
  if (paren) { const j = skipWs(code, k); if (code[j] === ')') k = j + 1; }
  return { ...urlFromParts(parts), end: k };
}

export function urlFromParts(parts) {
  const p = parts.slice();
  while (p.length && (p[0] === null || p[0] === '') && p.some((x) => typeof x === 'string' && x)) {
    const nextLit = p.find((x) => typeof x === 'string' && x !== '');
    if (p[0] === null && nextLit && !/^[/?]/.test(nextLit)) break;
    p.shift();
  }
  let url = '';
  let literal = false;
  for (const x of p) {
    if (x === null) { if (!url.endsWith(':param')) url += ':param'; }
    else { url += x; if (x.trim()) literal = true; }
  }
  return { url, literal };
}

export function firstSentence(text) {
  if (!text) return undefined;
  const t = text.replace(/\s+/g, ' ').trim();
  if (!t) return undefined;
  const m = /^(.+?[.!?])(\s|$)/.exec(t);
  return (m ? m[1] : t).slice(0, 200) || undefined;
}
