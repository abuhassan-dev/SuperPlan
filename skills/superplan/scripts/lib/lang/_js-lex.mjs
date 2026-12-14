// JavaScript / TypeScript text helpers: a single-pass lexer that blanks comments and string contents
// (same length, newlines kept, so offsets and line numbers stay right) and records every string literal.

const KEYWORDS_BEFORE_REGEX = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'yield', 'await', 'instanceof']);
const REGEX_AFTER = new Set(['', '(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '~', '^', '>']);
const isIdent = (c) => (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57) || c === 95 || c === 36 || c > 127;

/**
 * @returns {{ code: string, strings: Array<{start,end,q,value,parts}>, at: Map<number,object> }}
 *   code: the source with comments blanked and string/template/regex contents blanked (quotes kept)
 *   strings[].parts: literal chunks and null for every `${…}` (templates); value joins literal chunks
 */
export function lexJs(src) {
  const n = src.length;
  const buf = new Uint16Array(n);
  for (let i = 0; i < n; i++) buf[i] = src.charCodeAt(i);
  const blank = (a, b) => { for (let k = a; k < b && k < n; k++) if (buf[k] !== 10 && buf[k] !== 13) buf[k] = 32; };
  const strings = [];
  const tplStack = [];       // { rec, depth } open templates whose `${` we are inside
  let depth = 0;             // curly depth in code
  let lastSig = '';          // last significant code char ('a' for a word)
  let lastWord = '';
  let i = 0;
  if (src.startsWith('#!')) { const e = src.indexOf('\n'); blank(0, e < 0 ? n : e); i = e < 0 ? n : e; }

  // Read template text from i (just after ` or after the } closing an interpolation). Returns new index.
  const readTemplate = (rec, from) => {
    let k = from, chunk = '';
    let litStart = from;
    while (k < n) {
      const c = src[k];
      if (c === '\\') { chunk += src.slice(k, k + 2); k += 2; continue; }
      if (c === '`') {
        blank(litStart, k);
        rec.parts.push(chunk);
        rec.end = k + 1;
        finish(rec);
        lastSig = '"';
        return k + 1;
      }
      if (c === '$' && src[k + 1] === '{') {
        blank(litStart, k);
        rec.parts.push(chunk, null);
        tplStack.push({ rec, depth });
        depth++;
        lastSig = '{';
        return k + 2;
      }
      chunk += c;
      k++;
    }
    blank(litStart, n);
    rec.parts.push(chunk);
    rec.end = n;
    finish(rec);
    return n;
  };
  const finish = (rec) => { rec.value = rec.parts.filter((p) => p != null).join(''); };

  while (i < n) {
    const c = src.charCodeAt(i);
    if (c === 47 /* / */) {
      const d = src.charCodeAt(i + 1);
      if (d === 47) { let e = src.indexOf('\n', i); if (e < 0) e = n; blank(i, e); i = e; continue; }
      if (d === 42) { let e = src.indexOf('*/', i + 2); e = e < 0 ? n : e + 2; blank(i, e); i = e; continue; }
      const allowed = REGEX_AFTER.has(lastSig) || (lastSig === 'a' && KEYWORDS_BEFORE_REGEX.has(lastWord));
      if (allowed) {
        let k = i + 1, inClass = false;
        while (k < n) {
          const ch = src[k];
          if (ch === '\n') break;
          if (ch === '\\') { k += 2; continue; }
          if (ch === '[') inClass = true;
          else if (ch === ']') inClass = false;
          else if (ch === '/' && !inClass) break;
          k++;
        }
        if (k < n && src[k] === '/') { blank(i + 1, k); i = k + 1; while (i < n && isIdent(src.charCodeAt(i))) i++; lastSig = 'a'; lastWord = ''; continue; }
      }
      lastSig = '/'; i++; continue;
    }
    if (c === 34 || c === 39) {
      const q = src[i];
      let k = i + 1, val = '';
      while (k < n) {
        const ch = src[k];
        if (ch === '\\') { const nx = src[k + 1]; val += nx === 'n' ? '\n' : nx === 't' ? '\t' : (nx ?? ''); k += 2; continue; }
        if (ch === q || ch === '\n') break;
        val += ch;
        k++;
      }
      const closed = k < n && src[k] === q;
      // an unterminated quote is almost always an apostrophe in JSX text ("Don't"): leave it as code
      if (!closed) { lastSig = q; i++; continue; }
      const end = k + 1;
      blank(i + 1, k);
      strings.push({ start: i, end, q, value: val, parts: [val] });
      i = end; lastSig = '"';
      continue;
    }
    if (c === 96 /* ` */) {
      const rec = { start: i, end: n, q: '`', value: '', parts: [] };
      strings.push(rec);
      i = readTemplate(rec, i + 1);
      continue;
    }
    if (c === 123) { depth++; lastSig = '{'; i++; continue; }
    if (c === 125) {
      const top = tplStack[tplStack.length - 1];
      if (top && top.depth === depth - 1) {
        tplStack.pop(); depth--;
        i = readTemplate(top.rec, i + 1);
        continue;
      }
      if (depth > 0) depth--;
      lastSig = '}'; i++; continue;
    }
    if (isIdent(c)) {
      let k = i + 1;
      while (k < n && isIdent(src.charCodeAt(k))) k++;
      lastWord = src.slice(i, k); lastSig = 'a'; i = k; continue;
    }
    if (c !== 32 && c !== 9 && c !== 10 && c !== 13) lastSig = src[i];
    i++;
  }
  let code = '';
  for (let k = 0; k < n; k += 8192) code += String.fromCharCode.apply(null, buf.subarray(k, Math.min(n, k + 8192)));
  const at = new Map();
  for (const s of strings) at.set(s.start, s);
  return { code, strings, at };
}

/** Line lookup by binary search. */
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
    if (c === 32 || c === 9 || c === 10 || c === 13) i++; else break;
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

/** Depth-0 comma separated ranges between open+1 and close. */
export function splitArgs(code, open, close) {
  const out = [];
  let d = 0, s = open + 1;
  for (let i = open + 1; i < close; i++) {
    const c = code[i];
    if (c === '(' || c === '[' || c === '{') d++;
    else if (c === ')' || c === ']' || c === '}') d--;
    else if (c === ',' && d === 0) { out.push(trimRange(code, s, i)); s = i + 1; }
  }
  const last = trimRange(code, s, close);
  if (last.end > last.start) out.push(last);
  return out;
}
function trimRange(code, s, e) {
  while (s < e && /\s/.test(code[s])) s++;
  while (e > s && /\s/.test(code[e - 1])) e--;
  return { start: s, end: e, text: code.slice(s, e) };
}

/**
 * Read a URL-ish expression at `i`: string literals, templates and identifiers joined with `+`.
 * Returns { url, literal, end } where url turns every non-literal operand into :param,
 * a leading base-URL variable is dropped, and literal tells whether any literal text was found.
 */
export function readUrlExpr(lex, i, stopAt = Infinity) {
  const { code, at } = lex;
  const parts = [];
  let k = skipWs(code, i);
  let guard = 0;
  while (k < code.length && k < stopAt && guard++ < 50) {
    const s = at.get(k);
    if (s) { for (const p of s.parts) parts.push(p); k = s.end; }
    else {
      const m = /^(?:new\s+)?[A-Za-z_$][\w$]*(?:\s*(?:\?\.|\.)\s*[A-Za-z_$][\w$]*)*/.exec(code.slice(k, k + 200));
      if (!m) break;
      k += m[0].length;
      let j = skipWs(code, k);
      while (code[j] === '(' || code[j] === '[') { const e = matchBracket(code, j, 5000); if (e < 0) break; k = e + 1; j = skipWs(code, k); }
      parts.push(null);
    }
    const j = skipWs(code, k);
    if (code[j] === '+' && code[j + 1] !== '+' && code[j + 1] !== '=') { k = j + 1; k = skipWs(code, k); continue; }
    break;
  }
  return { ...urlFromParts(parts), end: k };
}

export function urlFromParts(parts) {
  const p = parts.slice();
  // drop a leading base-URL variable: `${API}/orders`, BASE + '/orders'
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

/** "orderDetails" / "order-details" / "OrderDetailsPage" -> "Order Details" */
export function humanize(s) {
  if (!s) return '';
  const words = String(s)
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[-_.\s]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  return words.map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
}

/** Readable name for a page at a route: '/' -> 'Home', '/orders/:id' -> 'Orders Detail'. */
export function pageName(route) {
  const segs = String(route || '/').split('/').filter(Boolean);
  if (!segs.length) return 'Home';
  const last = segs[segs.length - 1];
  if (last === '*') return segs.length > 1 ? humanize(segs[segs.length - 2]) : 'Not Found';
  if (last.startsWith(':')) {
    const lit = segs.slice(0, -1).reverse().find((s) => !s.startsWith(':') && s !== '*');
    return lit ? humanize(lit) + ' Detail' : humanize(last.slice(1));
  }
  return humanize(last);
}

/** First sentence of a block comment ending right before `pos` (JSDoc). */
export function docBefore(src, pos) {
  let k = pos - 1;
  while (k >= 0 && /\s/.test(src[k])) k--;
  if (k < 1 || src[k] !== '/' || src[k - 1] !== '*') return undefined;
  const open = src.lastIndexOf('/*', k - 1);
  if (open < 0 || src[open + 2] !== '*') return undefined;
  const body = src.slice(open + 3, k - 1).split('\n').map((l) => l.replace(/^\s*\*?\s?/, '')).join(' ');
  const text = body.split(/\s@\w/)[0].replace(/^@\w[\s\S]*/, '').replace(/\s+/g, ' ').trim();
  return firstSentence(text);
}

export function firstSentence(text) {
  if (!text) return undefined;
  const t = text.replace(/\s+/g, ' ').trim();
  if (!t) return undefined;
  const m = /^(.+?[.!?])(\s|$)/.exec(t);
  const s = (m ? m[1] : t).slice(0, 200);
  return s || undefined;
}
