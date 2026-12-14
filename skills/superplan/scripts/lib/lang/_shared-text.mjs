// Shared text helpers for the pattern-matching extractors (go, rust, jvm, csharp, php, ruby, dart, swift).
// Nothing here parses a language properly: it blanks comments and string contents (keeping every offset and
// newline, so line numbers stay right) and offers small tools for walking brackets, arguments and literals.

/** Build a fast 1-based line lookup for `text`. */
export function lineIndex(text) {
  const starts = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  const at = (idx) => {
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= idx) lo = mid; else hi = mid - 1;
    }
    return lo + 1;
  };
  at.starts = starts;
  return at;
}

const isIdent = (c) => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c > 127;
const isIdStart = (c) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;

/**
 * Blank comments and string contents. Options (all optional):
 *   slash        // and /* *\/ comments           nested   block comments nest (Rust, Swift, Kotlin, Scala, Dart)
 *   hash         # line comments                   hashAttr '#[' is an attribute, not a comment (PHP)
 *   hashLine     # only at the start of a line is a comment (C# preprocessor)
 *   sq           'string' | 'char' | false          dq       double-quoted strings (default true)
 *   bt           'raw' (Go) | 'string' (Ruby)       triple   ['"""', "'''"] multi-line quotes
 *   interp       'dollar' | 'ruby' | 'swift' | 'php' | 'cs'   interpSq  single quotes interpolate too (Dart)
 *   rustRaw, csPrefix, swiftRaw, dartRaw, rubyPercent, heredoc ('ruby' | 'php'), beginEnd (Ruby =begin), html ('php')
 * Returns { text, code, lits } where lits is a sorted list of { s, e, cs, ce, v } (token start/end, content start/end,
 * value with interpolations replaced by ':param').
 */
export function lex(text, o = {}) {
  const n = text.length;
  const parts = [];
  let last = 0;
  const lits = [];
  const slash = o.slash !== false;
  const dq = o.dq !== false;
  const blank = (a, b) => {
    if (b <= a || a < last) return;
    parts.push(text.slice(last, a));
    parts.push(text.slice(a, b).replace(/[^\n]/g, ' '));
    last = b;
  };
  const pending = [];
  let html = o.html === 'php';

  // Skip an interpolation body starting at `i` (just after the opener) until the bracket closes. Returns end index.
  const skipBalanced = (i, open, close) => {
    let depth = 1;
    while (i < n) {
      const ch = text[i];
      if (ch === '"' || ch === "'") {
        const q = ch;
        i++;
        while (i < n && text[i] !== q && text[i] !== '\n') { if (text[i] === '\\') i++; i++; }
        i++;
        continue;
      }
      if (ch === open) depth++;
      else if (ch === close) { depth--; if (!depth) return i + 1; }
      i++;
    }
    return n;
  };

  // Read string content from `i` until `close`. Returns [endOfContent, endOfToken, value].
  const readStr = (i, close, { escape = true, interp = null, multiline = true, doubled = false } = {}) => {
    let v = '';
    const cl = close.length;
    while (i < n) {
      const ch = text[i];
      if (text.startsWith(close, i)) {
        if (doubled && text.startsWith(close, i + cl)) { v += close; i += 2 * cl; continue; }
        return [i, i + cl, v];
      }
      if (ch === '\n' && !multiline) return [i, i, v];
      if (escape && ch === '\\') {
        const nx = text[i + 1];
        if (interp === 'swift' && nx === '(') { i = skipBalanced(i + 2, '(', ')'); v += ':param'; continue; }
        v += nx === 'n' ? '\n' : nx === 't' ? '\t' : (nx ?? '');
        i += 2;
        continue;
      }
      if (interp === 'dollar' && ch === '$') {
        if (text[i + 1] === '{') { i = skipBalanced(i + 2, '{', '}'); v += ':param'; continue; }
        if (i + 1 < n && isIdStart(text.charCodeAt(i + 1))) { i++; while (i < n && isIdent(text.charCodeAt(i)) && text[i] !== '$') i++; v += ':param'; continue; }
      }
      if (interp === 'ruby' && ch === '#' && text[i + 1] === '{') { i = skipBalanced(i + 2, '{', '}'); v += ':param'; continue; }
      if (interp === 'php') {
        if (ch === '{' && text[i + 1] === '$') { i = skipBalanced(i + 1, '{', '}'); v += ':param'; continue; }
        if (ch === '$' && i + 1 < n && isIdStart(text.charCodeAt(i + 1))) {
          i++;
          while (i < n && isIdent(text.charCodeAt(i))) i++;
          if (text[i] === '-' && text[i + 1] === '>' && isIdStart(text.charCodeAt(i + 2) || 0)) { i += 2; while (i < n && isIdent(text.charCodeAt(i))) i++; }
          else if (text[i] === '[') { const k = text.indexOf(']', i); if (k > 0 && k - i < 40) i = k + 1; }
          v += ':param';
          continue;
        }
      }
      if (interp === 'cs' && ch === '{') {
        if (text[i + 1] === '{') { v += '{'; i += 2; continue; }
        i = skipBalanced(i + 1, '{', '}'); v += ':param'; continue;
      }
      if (interp === 'cs' && ch === '}' && text[i + 1] === '}') { v += '}'; i += 2; continue; }
      v += ch;
      i++;
    }
    return [n, n, v];
  };

  const push = (s, cs, r) => {
    const [ce, e, v] = r;
    lits.push({ s, e, cs, ce, v });
    blank(cs, ce);
    return e;
  };

  let i = 0;
  let lineStart = true;
  while (i < n) {
    if (html) {
      const k = text.indexOf('<?', i);
      if (k < 0) { blank(i, n); i = n; break; }
      const tag = text.startsWith('<?php', k) ? 5 : text.startsWith('<?=', k) ? 3 : 2;
      blank(i, k + tag);
      i = k + tag;
      html = false;
      continue;
    }
    const c = text.charCodeAt(i);
    const ch = text[i];
    if (c === 10) {
      i++;
      lineStart = true;
      if (pending.length) {
        for (const h of pending) {
          // body runs until a line whose trimmed text is (or, for PHP, starts with) the terminator
          let j = i, found = -1;
          while (j < n) {
            let k = text.indexOf('\n', j);
            if (k < 0) k = n;
            const t = text.slice(j, k).trim();
            if (t === h.id || (h.php && (t.startsWith(h.id + ';') || t.startsWith(h.id + ',') || t.startsWith(h.id + ')')))) { found = j; break; }
            j = k + 1;
          }
          const end = found < 0 ? n : found;
          lits.push({ s: h.s, e: end, cs: i, ce: end, v: text.slice(i, end) });
          blank(i, end);
          i = found < 0 ? n : text.indexOf(h.id, found) + h.id.length;
        }
        pending.length = 0;
      }
      continue;
    }
    if (c === 32 || c === 9 || c === 13) { i++; continue; }
    const atLineStart = lineStart;
    lineStart = false;

    // PHP: leave PHP mode
    if (o.html === 'php' && ch === '?' && text[i + 1] === '>') { i += 2; html = true; continue; }

    // comments
    if (slash && ch === '/' && text[i + 1] === '/') {
      let k = text.indexOf('\n', i);
      if (k < 0) k = n;
      if (o.html === 'php') { const q = text.indexOf('?>', i); if (q >= 0 && q < k) k = q; }
      blank(i, k); i = k; continue;
    }
    if (slash && ch === '/' && text[i + 1] === '*') {
      let depth = 1, k = i + 2;
      while (k < n && depth) {
        if (text[k] === '*' && text[k + 1] === '/') { depth--; k += 2; continue; }
        if (o.nested && text[k] === '/' && text[k + 1] === '*') { depth++; k += 2; continue; }
        k++;
      }
      blank(i, k); i = k; continue;
    }
    if (ch === '#' && (o.hash || (o.hashLine && atLineStart)) && !(o.hashAttr && text[i + 1] === '[')) {
      let k = text.indexOf('\n', i);
      if (k < 0) k = n;
      if (o.html === 'php') { const q = text.indexOf('?>', i); if (q >= 0 && q < k) k = q; }
      blank(i, k); i = k; continue;
    }
    if (o.beginEnd && atLineStart && text.startsWith('=begin', i)) {
      const m = /\n=end\b[^\n]*/.exec(text.slice(i));
      const k = m ? i + m.index + m[0].length : n;
      blank(i, k); i = k; continue;
    }

    // heredocs
    if (o.heredoc && ch === '<' && text[i + 1] === '<') {
      if (o.heredoc === 'ruby') {
        const m = /^<<([~-]?)(['"`]?)([A-Z_][A-Za-z0-9_]*)\2/.exec(text.slice(i, i + 80));
        if (m && !(isIdent(text.charCodeAt(i - 1) || 0) && !m[1])) { pending.push({ s: i, id: m[3] }); i += m[0].length; continue; }
      } else if (text[i + 2] === '<') {
        const m = /^<<<[ \t]*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1/.exec(text.slice(i, i + 80));
        if (m) { pending.push({ s: i, id: m[2], php: true }); i += m[0].length; continue; }
      }
    }

    // raw / prefixed strings
    if (o.rustRaw && (ch === 'r' || (ch === 'b' && text[i + 1] === 'r')) && !isIdent(text.charCodeAt(i - 1) || 0)) {
      let k = i + (ch === 'b' ? 2 : 1), hashes = 0;
      while (text[k] === '#') { hashes++; k++; }
      if (text[k] === '"') { i = push(i, k + 1, readStr(k + 1, '"' + '#'.repeat(hashes), { escape: false })); continue; }
    }
    if (o.rustRaw && ch === 'b' && text[i + 1] === '"' && !isIdent(text.charCodeAt(i - 1) || 0)) { i = push(i, i + 2, readStr(i + 2, '"')); continue; }
    if (o.csPrefix && (ch === '@' || ch === '$')) {
      let k = i, verbatim = false, inter = false;
      while (text[k] === '@' || text[k] === '$') { if (text[k] === '@') verbatim = true; else inter = true; k++; }
      if (text[k] === '"' && k - i <= 4) {
        if (text.startsWith('"""', k)) { let q = k; while (text[q] === '"') q++; const close = text.slice(k, q); i = push(i, q, readStr(q, close, { escape: false, interp: inter ? 'cs' : null })); continue; }
        i = push(i, k + 1, readStr(k + 1, '"', { escape: !verbatim, doubled: verbatim, interp: inter ? 'cs' : null, multiline: verbatim }));
        continue;
      }
    }
    if (o.swiftRaw && ch === '#' && (text[i + 1] === '"' || text[i + 1] === '#')) {
      let k = i, hashes = 0;
      while (text[k] === '#') { hashes++; k++; }
      if (text[k] === '"') {
        const multi = text.startsWith('"""', k);
        const q = multi ? 3 : 1;
        i = push(i, k + q, readStr(k + q, '"'.repeat(q) + '#'.repeat(hashes), { escape: false }));
        continue;
      }
    }
    if (o.dartRaw && ch === 'r' && (text[i + 1] === '"' || text[i + 1] === "'") && !isIdent(text.charCodeAt(i - 1) || 0)) {
      const q = text[i + 1];
      const tri = text.startsWith(q + q + q, i + 1);
      const close = tri ? q + q + q : q;
      i = push(i, i + 1 + close.length, readStr(i + 1 + close.length, close, { escape: false, multiline: tri }));
      continue;
    }
    if (o.rubyPercent && ch === '%' && /[qQwWiIr]?[([{<|!/]/.test(text.slice(i + 1, i + 3))) {
      let p = i - 1;
      while (p >= 0 && (text[p] === ' ' || text[p] === '\t')) p--;
      const prev = p >= 0 ? text.charCodeAt(p) : 10;
      if (!(isIdent(prev) || text[p] === ')' || text[p] === ']' || text[p] === '}')) {
        let k = i + 1;
        if (/[qQwWiIr]/.test(text[k])) k++;
        const open = text[k];
        const close = { '(': ')', '[': ']', '{': '}', '<': '>' }[open] || open;
        let depth = 1, j = k + 1;
        while (j < n) {
          if (text[j] === '\\') { j += 2; continue; }
          if (text[j] === close && open !== close) { if (!--depth) break; } else if (text[j] === open && open !== close) depth++;
          else if (text[j] === close) break;
          j++;
        }
        i = push(i, k + 1, [Math.min(j, n), Math.min(j + 1, n), text.slice(k + 1, Math.min(j, n))]);
        continue;
      }
    }

    // triple quotes
    if (o.triple) {
      let done = false;
      for (const t of o.triple) {
        if (text.startsWith(t, i)) {
          const interp = t[0] === '"' || o.interpSq ? o.interp : null;
          i = push(i, i + 3, readStr(i + 3, t, { escape: o.tripleEscape !== false, interp }));
          done = true;
          break;
        }
      }
      if (done) continue;
    }
    if (dq && ch === '"') { i = push(i, i + 1, readStr(i + 1, '"', { interp: o.interp === 'cs' ? null : o.interp, multiline: !!o.dqMulti })); continue; }
    if (ch === "'" && o.sq === 'string') { i = push(i, i + 1, readStr(i + 1, "'", { interp: o.interpSq ? o.interp : null, multiline: !!o.sqMulti, escape: true })); continue; }
    if (ch === "'" && o.sq === 'char') {
      // char literal, or a Rust lifetime / Scala symbol (left alone)
      let k = -1;
      if (text[i + 1] === '\\') { const q = text.indexOf("'", i + 3); if (q > 0 && q - i <= 12) k = q; }
      else if (text[i + 2] === "'") k = i + 2;
      else if (text[i + 3] === "'" && text.charCodeAt(i + 1) >= 0xd800 && text.charCodeAt(i + 1) <= 0xdbff) k = i + 3;
      if (k > 0) { lits.push({ s: i, e: k + 1, cs: i + 1, ce: k, v: text.slice(i + 1, k) }); blank(i + 1, k); i = k + 1; continue; }
      i++;
      continue;
    }
    if (ch === '`' && o.bt) {
      i = push(i, i + 1, readStr(i + 1, '`', { escape: o.bt !== 'raw', interp: o.bt === 'string' ? o.interp : null }));
      continue;
    }
    i++;
  }
  parts.push(text.slice(last));
  const code = parts.join('');
  return makeSource(text, code, lits);
}

function makeSource(text, code, lits) {
  const lineOf = lineIndex(text);
  const starts = lits.map((l) => l.s);
  const byStart = new Map();
  for (const l of lits) byStart.set(l.s, l);
  /** First literal whose token starts at index >= s (binary search). */
  const firstFrom = (s) => {
    let lo = 0, hi = starts.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (starts[mid] < s) lo = mid + 1; else hi = mid; }
    return lo;
  };
  return {
    text, code, lits, lineOf,
    /** Literal starting exactly at index s (after skipping whitespace), or null. */
    litAt(s) {
      while (s < code.length && /\s/.test(code[s])) s++;
      return byStart.get(s) || null;
    },
    /** Literals whose token begins inside [s, e). */
    litsIn(s, e) {
      const out = [];
      for (let k = firstFrom(s); k < lits.length && lits[k].s < e; k++) out.push(lits[k]);
      return out;
    },
    /** The literal that contains index i, or null. */
    litCovering(i) {
      const k = firstFrom(i + 1) - 1;
      return k >= 0 && lits[k].e > i ? lits[k] : null;
    },
  };
}

/** Index of the bracket that closes the one at `open` (any of ([{ counted together), or -1. */
export function closeOf(code, open) {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    const c = code[i];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') { depth--; if (!depth) return i; }
  }
  return -1;
}

/** Top-level comma-separated arguments of the call whose '(' (or '[' / '{') is at `open`: [{ s, e }] trimmed, plus `.close`. */
export function argsOf(code, open) {
  const close = closeOf(code, open);
  const out = [];
  if (close < 0) { out.close = -1; return out; }
  let depth = 0, start = open + 1;
  const add = (s, e) => {
    while (s < e && /\s/.test(code[s])) s++;
    while (e > s && /\s/.test(code[e - 1])) e--;
    if (e > s) out.push({ s, e });
  };
  for (let i = open + 1; i < close; i++) {
    const c = code[i];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (c === ',' && depth === 0) { add(start, i); start = i + 1; }
  }
  add(start, close);
  out.close = close;
  return out;
}

/** Named argument `name:` / `name =` / `name =>` inside an args list. Returns { s, e } of its value, or null. */
export function namedArg(src, args, name, sep = '[:=]') {
  const re = new RegExp('^[\'"]?' + name + '[\'"]?\\s*(?:' + sep + ')\\s*');
  for (const a of args) {
    const t = src.code.slice(a.s, a.e);
    const m = re.exec(t.replace(/^\s+/, ''));
    if (m) { const lead = t.length - t.replace(/^\s+/, '').length; return { s: a.s + lead + m[0].length, e: a.e }; }
  }
  return null;
}

/** End index of a method chain that starts at `i` (`foo(...)` `.bar(...)` `->baz(...)` `::qux(...)`), following brackets. */
export function chainEnd(code, i, { arrows = false, colons = false } = {}) {
  const n = code.length;
  let k = i;
  for (;;) {
    while (k < n && isIdent(code.charCodeAt(k))) k++;
    let j = k;
    while (j < n && /\s/.test(code[j])) j++;
    if (code[j] === '<') {                         // generic args: foo<T>(
      const g = code.indexOf('>', j);
      if (g > 0 && g - j < 80 && /^<[\w\s.,<>?[\]]*>$/.test(code.slice(j, g + 1))) { j = g + 1; while (j < n && /\s/.test(code[j])) j++; }
    }
    if (code[j] === '(' || code[j] === '[' || (code[j] === '{' && /[)\w]\s*$/.test(code.slice(Math.max(0, j - 2), j)))) {
      const c = closeOf(code, j);
      if (c < 0) return n;
      k = c + 1;
      j = k;
      while (j < n && /\s/.test(code[j])) j++;
      // a trailing lambda / block right after the call
      if (code[j] === '{' && !arrows) { const c2 = closeOf(code, j); if (c2 > 0) { k = c2 + 1; j = k; while (j < n && /\s/.test(code[j])) j++; } }
    }
    if (code[j] === '?' && code[j + 1] === '.') j++;
    if (code[j] === '.' && code[j + 1] !== '.' && isIdent(code.charCodeAt(j + 1) || 0)) { k = j + 1; while (k < n && /\s/.test(code[k])) k++; continue; }
    if (code[j] === '.' && /\s/.test(code[j + 1] || '')) { let q = j + 1; while (q < n && /\s/.test(code[q])) q++; if (isIdent(code.charCodeAt(q) || 0)) { k = q; continue; } }
    if (arrows && code[j] === '-' && code[j + 1] === '>') { k = j + 2; while (k < n && /\s/.test(code[k])) k++; continue; }
    if (colons && code[j] === ':' && code[j + 1] === ':') { k = j + 2; continue; }
    return k;
  }
}

/**
 * Value of a string expression: a literal, a concatenation (`base + "/users/" + id`, PHP `.`), or a
 * format call (`fmt.Sprintf("/u/%d", id)`, `String.format`, `format!`). Non-literal parts become ':param'.
 * Returns null when no literal is involved.
 */
export function exprValue(src, s, e, { concat = ['+'] } = {}) {
  const { code } = src;
  while (s < e && /[\s&@]/.test(code[s])) s++;
  while (e > s && /\s/.test(code[e - 1])) e--;
  if (s >= e) return null;
  const head = code.slice(s, Math.min(e, s + 40));
  const fm = /^(?:fmt\.Sprintf|String\.format|string\.Format|format!|sprintf|Sprintf|format)\s*\(/.exec(head);
  if (fm) {
    const lit = src.litAt(s + fm[0].length);
    if (!lit) return null;
    return lit.v.replace(/%[-+ #0-9.]*[a-zA-Z]/g, ':param').replace(/\{\w*(?::[^}]*)?\}/g, ':param');
  }
  let out = '', found = false, pos = s;
  while (pos < e) {
    const c = code[pos];
    if (/\s/.test(c)) { pos++; continue; }
    const lit = src.litAt(pos);
    if (lit && lit.s === pos) {
      out += lit.v; found = true; pos = lit.e;
      // "x".to_string(), "x".into(), 'x'.toString() ...
      for (let m; (m = /^\s*\.\s*(?:to_string|to_owned|into|as_str|clone|toString|trim|String)\s*\(\s*\)/.exec(code.slice(pos, Math.min(e, pos + 40)))); ) pos += m[0].length;
      continue;
    }
    const op = concat.find((t) => code.startsWith(t, pos));
    if (op) { pos += op.length; continue; }
    // a non-literal term: skip to the next top-level concat operator
    let depth = 0;
    while (pos < e) {
      const d = code[pos];
      if (d === '(' || d === '[' || d === '{') depth++;
      else if (d === ')' || d === ']' || d === '}') depth--;
      else if (depth === 0 && concat.some((t) => code.startsWith(t, pos))) break;
      pos++;
    }
    out += ':param';
  }
  return found ? out : null;
}

/** Clean a request address: drop a leading base-url variable, keep full URLs as written. Null when nothing usable. */
export function cleanUrl(v) {
  if (v == null) return null;
  let u = String(v).trim();
  if (!u) return null;
  u = u.replace(/^(?::param)+(?=\/)/, '');
  if (/^(?::param)+$/.test(u) || /\s/.test(u)) return null;
  return u;
}

/** Does a value look like a URL or a path a request could go to? */
export function isUrlish(v) {
  if (!v) return false;
  return /^(?:https?:)?\/\//i.test(v) || /^\/[\w:{}$.~*-]*/.test(v) || /^[\w.-]+\/[\w:{}.~-]/.test(v) && !/^(?:application|text|image|multipart|audio|video)\//.test(v);
}

/** Incremental brace-depth tracker: at(idx) gives the '{' nesting depth before idx. Fastest with growing idx. */
export function depthTracker(code, open = '{', close = '}') {
  let pos = 0, depth = 0;
  return (idx) => {
    if (idx < pos) { pos = 0; depth = 0; }
    for (; pos < idx && pos < code.length; pos++) {
      const c = code[pos];
      if (c === open) depth++;
      else if (c === close) depth--;
    }
    return depth;
  };
}

/**
 * First sentence of the doc comment right above the line holding `idx`.
 * Skips attribute / annotation lines (@X, #[x], [X]) between the comment and the declaration.
 */
export function docAbove(text, idx, { hash = false } = {}) {
  let ls = text.lastIndexOf('\n', idx - 1) + 1;
  const lines = [];
  let inBlock = false;
  for (let guard = 0; ls > 0 && guard < 60; guard++) {
    const prevEnd = ls - 1;
    const prevStart = text.lastIndexOf('\n', prevEnd - 1) + 1;
    const t = text.slice(prevStart, prevEnd).trim();
    ls = prevStart;
    if (inBlock) {
      lines.unshift(t);
      if (/^\/\*/.test(t)) break;
      continue;
    }
    if (!t) break;
    if (/\*\/$/.test(t)) {
      lines.unshift(t);
      if (/^\/\*/.test(t)) break;
      inBlock = true;
      continue;
    }
    if (/^\/\/\/?/.test(t) || (hash && /^#(?![[!])/.test(t))) { lines.unshift(t); continue; }
    if (!lines.length && (/^@\w/.test(t) || /^#\[/.test(t) || /^\[[A-Z]/.test(t) || /^\)\s*$/.test(t))) continue;
    break;
  }
  if (!lines.length) return undefined;
  const out = [];
  for (let l of lines) {
    l = l.replace(/^\/\*\*?/, '').replace(/\*\/$/, '').replace(/^\*+\s?/, '').replace(/^\/\/\/?\s?/, '').replace(/^#+\s?/, '').trim();
    if (/^@\w/.test(l)) break;
    if (/^-+$/.test(l)) continue;
    out.push(l);
  }
  let s = out.join(' ').replace(/<\/?[a-zA-Z][^>]*>/g, ' ').replace(/\{@\w+\s+([^}]*)\}/g, '$1').replace(/\s+/g, ' ').trim();
  if (!s) return undefined;
  const m = /^(.*?[.!?])(?:\s|$)/.exec(s);
  if (m) s = m[1];
  return s.length > 240 ? s.slice(0, 237) + '...' : s;
}

export const AUTH_RE = /auth|jwt|session|require|login|protect|guard|bearer|token|signed_?in|permission|role|acl|verif|passport|sanctum|oauth|apikey|api_key|basicauth|is_?admin|admin_?only|current_?user/i;
export const BENIGN_RE = /^(?:.*\.)?(?:logger|log|logging|recover|recovery|recoverer|cors|gzip|compress|requestid|request_id|realip|real_ip|timeout|static|throttle|ratelimit|rate_limit|ratelimiter|limiter|secure|helmet|metrics|tracing|trace|cache|nocache|bodylimit|body_limit|heartbeat|cleanpath|stripslashes|urlformat|middleware|default|json|csrf|etag|favicon|pprof|prometheus|otel|instrument|bind|validate|content_?type|allow_?content_?type|setheader|redirect|https|hsts|recoverhandler|requestlogger|accesslog)$/i;

/** true when any name looks like a sign-in check, false when all are known to be unrelated, null otherwise. */
export function authFromNames(names) {
  if (names.some((x) => AUTH_RE.test(x))) return true;
  if (names.every((x) => BENIGN_RE.test(x.replace(/\(.*$/s, '').trim()))) return false;
  return null;
}

/** Uppercase HTTP verb from a word ('get', 'MethodPost', 'HttpMethod.Post', ':post'). */
export function verb(word) {
  const m = /(get|post|put|patch|delete|head|options)$/i.exec(String(word).replace(/[^A-Za-z]/g, ''));
  return m ? m[1].toUpperCase() : null;
}

/** Remember extra data on a record without it ending up in scan.json. */
export function hide(obj, key, value) {
  Object.defineProperty(obj, key, { value, enumerable: false, configurable: true, writable: true });
  return obj;
}

/** Per-context cache (one scan = one ctx). */
const caches = new WeakMap();
export function cached(ctx, key, make) {
  let m = caches.get(ctx);
  if (!m) caches.set(ctx, (m = new Map()));
  if (!m.has(key)) {
    let v;
    try { v = make(); } catch { v = null; }
    m.set(key, v);
  }
  return m.get(key);
}

/** Unique PascalCase identifiers in code with the index of their first use. */
export function pascalRefs(code) {
  const seen = new Map();
  const re = /\b[A-Z][A-Za-z0-9_]*\b/g;
  let m;
  while ((m = re.exec(code))) if (!seen.has(m[0])) seen.set(m[0], m.index);
  return seen;
}

/** Simple English singular for resource parameter names ('photos' -> 'photo', 'categories' -> 'category'). */
export function singular(w) {
  if (/ies$/.test(w)) return w.slice(0, -3) + 'y';
  if (/(ss|sh|ch|x|z)es$/.test(w)) return w.slice(0, -2);
  if (/s$/.test(w) && !/ss$/.test(w)) return w.slice(0, -1);
  return w;
}

/** Remove duplicate records by a key function, keeping the first. */
export function uniqBy(list, key) {
  const seen = new Set();
  return list.filter((x) => { const k = key(x); if (seen.has(k)) return false; seen.add(k); return true; });
}

/** Files of the project with one of the given extensions (cached). */
export function filesWith(ctx, exts) {
  return cached(ctx, 'ext:' + exts.join(','), () => ctx.paths.filter((p) => exts.some((x) => p.toLowerCase().endsWith(x))));
}

/** Build a name -> [files] index of declared types, reading files as raw text with a line-anchored regex. */
export function declIndex(ctx, key, exts, re) {
  return cached(ctx, 'decl:' + key, () => {
    const idx = new Map();
    for (const p of filesWith(ctx, exts)) {
      const t = ctx.read(p);
      if (!t || t.length > 1_500_000) continue;
      const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
      let m;
      const local = new Set();
      while ((m = g.exec(t))) { if (m[1]) local.add(m[1]); if (m[0] === '') g.lastIndex++; }
      for (const name of local) (idx.get(name) || idx.set(name, []).get(name)).push(p);
    }
    return idx;
  });
}

/** Brace tree of blanked code: enclosingClose(idx) -> index of the '}' closing the innermost block around idx. */
export function braceTree(code, open = '{', close = '}') {
  const opens = [], closes = [], parents = [];
  const stack = [];
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    if (c === open) { parents.push(stack.length ? stack[stack.length - 1] : -1); stack.push(opens.length); opens.push(i); closes.push(code.length); }
    else if (c === close && stack.length) closes[stack.pop()] = i;
  }
  return {
    enclosingClose(idx) {
      let lo = 0, hi = opens.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (opens[mid] < idx) lo = mid + 1; else hi = mid; }
      for (let k = lo - 1; k >= 0; k = parents[k]) if (closes[k] >= idx) return closes[k];
      return code.length;
    },
  };
}
