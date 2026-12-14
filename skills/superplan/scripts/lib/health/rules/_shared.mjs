// Shared helpers for health rules. Files whose name starts with "_" are not loaded as rules.
//
// Everything expensive (file lists, comment-stripped text, line tables, project-wide facts) is
// cached per project in a WeakMap keyed by h.ctx, so thirty rules reading the same files pay once.
import { mask } from '../../util.mjs';

export { mask };

const cache = new WeakMap();
function state(h) {
  let s = cache.get(h.ctx);
  if (!s) {
    s = { strip: new Map(), starts: new Map(), memo: new Map() };
    cache.set(h.ctx, s);
  }
  return s;
}

/** Compute a project-wide value once per project. */
export function memo(h, key, fn) {
  const s = state(h);
  if (!s.memo.has(key)) s.memo.set(key, fn());
  return s.memo.get(key);
}

// ---------------------------------------------------------------------------------------------
// Paths

export const baseName = (p) => p.slice(p.lastIndexOf('/') + 1);
export const dirName = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');

export function extOf(p) {
  const b = baseName(p).toLowerCase();
  if (b.endsWith('.d.ts')) return '.d.ts';
  if (b.endsWith('.blade.php')) return '.blade.php';
  const i = b.lastIndexOf('.');
  return i > 0 ? b.slice(i) : '';
}

const FAMILY = new Map();
const fam = (name, exts) => { for (const e of exts) FAMILY.set(e, name); };
fam('js', ['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts']);
fam('sfc', ['.vue', '.svelte', '.astro']);
fam('py', ['.py', '.pyw']);
fam('php', ['.php']);
fam('rb', ['.rb', '.rake']);
fam('c', ['.go', '.rs', '.java', '.kt', '.kts', '.cs', '.dart', '.swift', '.scala', '.c', '.cc', '.cpp', '.h', '.hpp', '.m', '.mm', '.groovy', '.gradle', '.rules']);
fam('tpl', ['.html', '.htm', '.blade.php', '.erb', '.ejs', '.hbs', '.twig', '.jinja', '.jinja2', '.j2', '.njk', '.cshtml', '.razor', '.liquid']);
fam('hash', ['.yml', '.yaml', '.toml', '.sh', '.bash', '.zsh', '.properties', '.cfg', '.ini', '.conf', '.tf', '.hcl', '.r', '.ps1']);
fam('sql', ['.sql']);

/** Comment syntax family of a path: js sfc py php rb c tpl hash sql, or '' (no comments known). */
export function familyOf(p) {
  const b = baseName(p);
  if (/^(Dockerfile|Containerfile)/i.test(b) || /\.dockerfile$/i.test(b) || /^(Makefile|Procfile|\.env.*|\.gitignore|\.dockerignore|Brewfile)$/.test(b)) return 'hash';
  if (/^(Gemfile|Rakefile|Podfile|Fastfile)$/.test(b)) return 'rb';
  return FAMILY.get(extOf(p)) || '';
}

const CODE_FAMILIES = new Set(['js', 'sfc', 'py', 'php', 'rb', 'c']);
export const isCodePath = (p) => CODE_FAMILIES.has(familyOf(p)) && extOf(p) !== '.d.ts' && extOf(p) !== '.gradle' && extOf(p) !== '.rules';

const LOCKFILES = new Set(['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb', 'composer.lock', 'Gemfile.lock', 'poetry.lock', 'Pipfile.lock', 'Cargo.lock', 'go.sum', 'Podfile.lock', 'pubspec.lock', 'packages.lock.json', 'mix.lock', 'uv.lock', 'flake.lock', 'deno.lock']);
const SKIP_DIR = /(^|\/)(node_modules|vendor|bower_components|third_party|thirdparty|dist|build|out|\.next|\.nuxt|\.output|\.svelte-kit|coverage|__snapshots__|fixtures?|__fixtures__|__mocks__|mocks?|examples?|samples?|demos?|docs?|documentation|tests?|__tests__|spec|specs|e2e|cypress|playwright|testdata|test_data|test-data|storybook-static|Pods|\.git|\.github|\.idea|\.vscode|storage\/framework|storage\/logs|bootstrap\/cache|__MACOSX)\//i;
const SKIP_FILE = /\.(test|spec|stories|story|e2e|cy)\.[a-z0-9]+$|(^|\/)test_[^/]*\.py$|(^|\/)conftest\.py$|_test\.(go|py|dart|rb|exs)$|_spec\.rb$|Tests?\.(cs|java|kt|swift)$|\.min\.(js|css|mjs)$|[.-]bundle\.js$|\.(md|mdx|rst|txt|adoc|lock|lockb|map|snap|log|svg|csv|tsv)$/i;

/** Tests, fixtures, examples, docs, vendored and generated folders, lockfiles and minified files. */
export function isSkipped(p) {
  return baseName(p).startsWith('._') || SKIP_DIR.test(p) || SKIP_FILE.test(p) || LOCKFILES.has(baseName(p));
}

/** Text of a file ('' when unreadable). */
export const textOf = (h, p) => h.ctx.read(p) || '';

function looksMinified(t) {
  if (t.length < 4000) return false;
  let lines = 1;
  for (let i = 0; i < t.length; i++) if (t.charCodeAt(i) === 10) lines++;
  return t.length / lines > 250;
}

/** Every readable file the rules should look at (not skipped, not minified). */
export function projectFiles(h) {
  return memo(h, 'files', () => h.ctx.paths.filter((p) => !isSkipped(p) && !looksMinified(textOf(h, p))));
}

/** Hand-written source files (by extension, so it works for languages without an extractor). */
export function codeFiles(h) {
  return memo(h, 'code', () => projectFiles(h).filter(isCodePath));
}

/** Files of one family (js, py, php, …). */
export function filesOf(h, ...families) {
  return memo(h, 'fam:' + families.join(','), () => projectFiles(h).filter((p) => families.includes(familyOf(p))));
}

// ---------------------------------------------------------------------------------------------
// Comment stripping: comments become spaces (newlines kept), so offsets and line numbers still
// line up with the raw text. Strings are kept as they are.

function skipQuoted(t, i, q) {
  const n = t.length;
  if (q !== '`' && t.startsWith(q + q + q, i)) {
    const e = t.indexOf(q + q + q, i + 3);
    return e < 0 ? n : e + 3;
  }
  let j = i + 1;
  while (j < n) {
    const c = t[j];
    if (c === '\\') { j += 2; continue; }
    if (c === q) return j + 1;
    if (q === '`' && c === '$' && t[j + 1] === '{') {
      let d = 1;
      j += 2;
      while (j < n && d > 0) {
        const k = t[j];
        if (k === '"' || k === "'" || k === '`') { j = skipQuoted(t, j, k); continue; }
        if (k === '{') d++;
        else if (k === '}') d--;
        j++;
      }
      continue;
    }
    if (c === '\n' && q !== '`') return j;
    j++;
  }
  return n;
}
export { skipQuoted };

const REGEX_KEYWORDS = new Set(['return', 'typeof', 'case', 'in', 'of', 'delete', 'void', 'throw', 'new', 'yield', 'await', 'else', 'do']);

function stripCode(t, o) {
  const n = t.length;
  let a = null;
  const blank = (s, e) => {
    if (!a) a = t.split('');
    for (let k = s; k < e && k < n; k++) if (a[k] !== '\n') a[k] = ' ';
  };
  let prev = '';
  let prevIdx = -1;
  for (let i = 0; i < n;) {
    const c = t[i];
    const d = t[i + 1];
    if (o.slash && c === '/' && d === '/') {
      const e = t.indexOf('\n', i); const end = e < 0 ? n : e;
      blank(i, end); i = end; continue;
    }
    if (o.slash && c === '/' && d === '*') {
      const e = t.indexOf('*/', i + 2); const end = e < 0 ? n : e + 2;
      blank(i, end); i = end; continue;
    }
    if (o.dash && c === '-' && d === '-') {
      const e = t.indexOf('\n', i); const end = e < 0 ? n : e;
      blank(i, end); i = end; continue;
    }
    if (o.hash && c === '#' && !(o.php && d === '[') && (o.hashAnywhere || i === 0 || t[i - 1] === ' ' || t[i - 1] === '\t' || t[i - 1] === '\n')) {
      const e = t.indexOf('\n', i); const end = e < 0 ? n : e;
      blank(i, end); i = end; continue;
    }
    if (o.quotes && (c === '"' || c === "'" || (c === '`' && o.backtick))) {
      i = skipQuoted(t, i, c); prev = '"'; prevIdx = i - 1; continue;
    }
    if (o.regex && c === '/') {
      let isRe = !/[\w$)\]]/.test(prev);
      if (!isRe && /[\w$]/.test(prev)) {
        let s = prevIdx;
        while (s > 0 && /[\w$]/.test(t[s - 1])) s--;
        isRe = REGEX_KEYWORDS.has(t.slice(s, prevIdx + 1));
      }
      if (isRe) {
        let j = i + 1; let cls = false; let ok = false;
        while (j < n && t[j] !== '\n') {
          const k = t[j];
          if (k === '\\') { j += 2; continue; }
          if (k === '[') cls = true; else if (k === ']') cls = false;
          else if (k === '/' && !cls) { ok = true; break; }
          j++;
        }
        if (ok) { i = j + 1; prev = '"'; prevIdx = j; continue; }
      }
    }
    if (c !== ' ' && c !== '\t' && c !== '\n' && c !== '\r') { prev = c; prevIdx = i; }
    i++;
  }
  return a ? a.join('') : t;
}

function stripHtmlComments(t) {
  return t.replace(/<!--[\s\S]*?-->|\{\{--[\s\S]*?--\}\}|\{#[\s\S]*?#\}|<%#[\s\S]*?%>/g, (m) => m.replace(/[^\n]/g, ' '));
}

const JS_OPTS = { slash: true, quotes: true, backtick: true, regex: true };
const MODES = {
  js: JS_OPTS,
  py: { hash: true, hashAnywhere: true, quotes: true },
  php: { slash: true, hash: true, hashAnywhere: true, php: true, quotes: true },
  rb: { hash: true, hashAnywhere: true, quotes: true },
  c: { slash: true, quotes: true, backtick: true },
  hash: { hash: true },
  sql: { dash: true, slash: false, quotes: true },
};

export function stripText(t, family) {
  if (!t) return '';
  if (family === 'sfc') {
    // markup comments everywhere, JS comments inside <script> blocks and Astro front matter
    let out = stripHtmlComments(t);
    out = out.replace(/(<script\b[^>]*>)([\s\S]*?)(<\/script>)/gi, (m, a, body, z) => a + stripCode(body, JS_OPTS) + z);
    out = out.replace(/^(---\n)([\s\S]*?)(\n---)/, (m, a, body, z) => a + stripCode(body, JS_OPTS) + z);
    return out;
  }
  if (family === 'tpl') return stripHtmlComments(t);
  if (family === 'sql') {
    const s = stripCode(t, MODES.sql);
    return s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
  }
  const o = MODES[family];
  return o ? stripCode(t, o) : t;
}

/** File text with comments blanked out (cached). */
export function stripped(h, p) {
  const s = state(h);
  if (!s.strip.has(p)) s.strip.set(p, stripText(textOf(h, p), familyOf(p)));
  return s.strip.get(p);
}

/** True when the character at `idx` of the raw text sits inside a comment. */
export function inComment(h, p, idx) {
  const raw = textOf(h, p);
  const st = stripped(h, p);
  return st[idx] === ' ' && raw[idx] !== ' ';
}

// ---------------------------------------------------------------------------------------------
// Lines

function lineStarts(h, p) {
  const s = state(h);
  let arr = s.starts.get(p);
  if (!arr) {
    const t = textOf(h, p);
    const list = [0];
    for (let i = 0; i < t.length; i++) if (t.charCodeAt(i) === 10) list.push(i + 1);
    arr = Int32Array.from(list);
    s.starts.set(p, arr);
  }
  return arr;
}

/** 1-based line of a character offset in file `p`. */
export function lineOf(h, p, idx) {
  const a = lineStarts(h, p);
  let lo = 0; let hi = a.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (a[mid] <= idx) lo = mid; else hi = mid - 1;
  }
  return lo + 1;
}

/** Offset where 1-based line `n` starts. */
export function offsetOfLine(h, p, n) {
  const a = lineStarts(h, p);
  if (n <= 1) return 0;
  if (n > a.length) return textOf(h, p).length;
  return a[n - 1];
}

/** Text of lines [from, to] (1-based, inclusive) of `text`, using the file's line table. */
export function linesText(h, p, from, to, text = textOf(h, p)) {
  const a = lineStarts(h, p);
  const s = a[Math.max(0, from - 1)] ?? text.length;
  const e = to >= a.length ? text.length : a[to];
  return text.slice(s, e);
}

/** Run a regex over a text, yielding [match, line] with fast line lookup. */
export function* matchAll(h, p, text, re) {
  const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
  let m;
  while ((m = g.exec(text))) {
    yield [m, lineOf(h, p, m.index)];
    if (m[0] === '') g.lastIndex++;
  }
}

const SUPPRESS = /nosemgrep|nosec\b|noqa\b|NOSONAR|eslint-disable(?:-next)?-line|eslint-disable-next-line|@ts-ignore|superplan-ignore|codeql\[|lgtm\[|gitleaks:allow|pragma:\s*allowlist\s+secret/i;

/** Drop findings whose line (or the line above) carries a linter/scanner suppression comment. */
export function unsuppressed(h, findings) {
  return findings.filter((f) => {
    if (!f.file || !f.line) return true;
    const t = textOf(h, f.file);
    if (!t || !SUPPRESS.test(t)) return true;
    return !SUPPRESS.test(linesText(h, f.file, Math.max(1, f.line - 1), f.line));
  });
}

// ---------------------------------------------------------------------------------------------
// Small parsing helpers

/**
 * Arguments of the call whose "(" is at `open`. String-aware, bracket-balanced.
 * @returns {{ args: string[], end: number } | null}
 */
export function callArgs(t, open, limit = 4000) {
  const args = [];
  let depth = 0;
  let start = open + 1;
  const max = Math.min(t.length, open + limit);
  for (let i = open; i < max; i++) {
    const c = t[i];
    if (c === '"' || c === "'" || c === '`') { i = skipQuoted(t, i, c) - 1; continue; }
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') {
      depth--;
      if (depth === 0) {
        args.push(t.slice(start, i));
        const out = args.map((s) => s.trim());
        return { args: out.length === 1 && out[0] === '' ? [] : out, end: i };
      }
    } else if (c === ',' && depth === 1) { args.push(t.slice(start, i)); start = i + 1; }
  }
  return null;
}

/** Index of the bracket closing the one at `open` (any of ([{), or -1. */
export function closeOf(t, open, limit = 20000) {
  const got = callArgs(t, open, limit);
  return got ? got.end : -1;
}

/** A plain string literal (no interpolation): 'a', "a", `a`, r"a", b'a'. */
export function isPlainLiteral(arg) {
  const s = arg.trim();
  if (/^[rbuRBU]?(['"])(?:\\.|(?!\1)[^\\])*\1$/s.test(s)) return true;
  if (/^(["']{3})[\s\S]*\1$/.test(s)) return true;
  if (/^`(?:\\.|[^`\\$]|\$(?!\{))*`$/s.test(s)) return true;
  return false;
}

/** Shannon entropy in bits per character. */
export function entropy(s) {
  const m = new Map();
  for (const c of s) m.set(c, (m.get(c) || 0) + 1);
  let e = 0;
  for (const v of m.values()) { const q = v / s.length; e -= q * Math.log2(q); }
  return e;
}

const PLACEHOLDER = /x{4,}|X{4,}|\*{3,}|\.{3}|<[^>]*>|\{\{|\$\{|%\(|^\$|^%|your[-_ ]?|change[-_ ]?me|changeit|example|placeholder|dummy|sample|fake|test|demo|redacted|replace|insert[-_ ]|_here\b|here$|todo|fixme|lorem|abc123|123456|qwerty|secret[-_]?key[-_]?\d*$|^(?:password|secret|token|pass|admin|root|null|none|nil|undefined|true|false|default|string|value|key)$/i;

/** A value that is obviously not a real secret (placeholder, template, repeated character, …). */
export function isPlaceholder(v) {
  const s = String(v).trim();
  if (!s) return true;
  if (PLACEHOLDER.test(s)) return true;
  if (/^(.)\1+$/.test(s)) return true;
  if (/^[-_.]+$/.test(s)) return true;
  return false;
}

/** Looks like random key material: long, mixed letters and digits, high entropy, no spaces. */
export function looksRandom(v, min = 16) {
  const s = String(v);
  if (s.length < min || /\s/.test(s)) return false;
  if (!/[0-9]/.test(s) || !/[A-Za-z]/.test(s)) return false;
  if (/^[a-z]+(?:[_.-][a-z0-9]+)+$/.test(s)) return false;     // dotted.or_snake identifiers
  if (/^[A-Z0-9_]+$/.test(s) && s.includes('_')) return false;  // CONSTANT_NAMES
  if (/^(https?:)?\/\/|^\/|^\.\.?\//.test(s)) return false;      // urls and paths
  return entropy(s) >= 3.3;
}

/** Names of env vars that are just plumbing every project has. */
export const COMMON_ENV = new Set(['NODE_ENV', 'PORT', 'HOST', 'HOSTNAME', 'HOME', 'PATH', 'PWD', 'USER', 'SHELL', 'LANG', 'TZ', 'CI', 'DEBUG', 'TERM', 'TMPDIR', 'TEMP', 'TMP', 'DEV', 'PROD', 'MODE', 'SSR', 'BASE_URL', 'VERCEL', 'VERCEL_ENV', 'VERCEL_URL', 'NETLIFY', 'npm_package_version', 'npm_lifecycle_event', 'APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'XDG_CONFIG_HOME', 'ASPNETCORE_ENVIRONMENT', 'FLASK_ENV', 'PYTHONPATH', 'GITHUB_ACTIONS', 'RAILS_ENV', 'RACK_ENV', 'APP_ENV', 'ENV', 'ENVIRONMENT', 'LOG_LEVEL', 'NEXT_RUNTIME', 'DJANGO_SETTINGS_MODULE']);

/** Is `p` an env file with real values (not an example/template)? */
export function isRealEnvFile(p) {
  const b = baseName(p);
  if (!/^\.env(\.[\w.-]+)?$/.test(b)) return false;
  return !/(example|sample|template|tmpl|dist|defaults?|schema|test|testing|ci|spec)\b/i.test(b.slice(4));
}
export const isAnyEnvFile = (p) => /^\.env(\.[\w.-]+)?$/.test(baseName(p)) || /^(example|sample)\.env$|^env\.(example|sample)$/.test(baseName(p));

// ---------------------------------------------------------------------------------------------
// Project facts

/** Does the project contain a Next.js app? */
export function isNextProject(h) {
  return memo(h, 'isNext', () => h.ctx.paths.some((p) => /(^|\/)next\.config\.(js|mjs|cjs|ts)$/.test(p))
    || h.ctx.paths.some((p) => baseName(p) === 'package.json' && /"next"\s*:/.test(textOf(h, p))));
}

const JSX = /<[A-Z][\w.]*[\s/>]|return\s*\(?\s*<[a-z]|=>\s*\(?\s*<[a-z]/;

/** Code that ends up in the browser or on the user's device. */
export function isClientFile(h, p) {
  return memo(h, 'client:' + p, () => {
    const e = extOf(p);
    if (e === '.vue' || e === '.svelte') return !/(^|\/)server\//.test(p);
    if (e === '.dart') return /(^|\/)lib\//.test(p) && !/(^|\/)(bin|server|functions)\//.test(p);
    if (e === '.cs') return /(^|\/)Assets\//.test(p);
    if (familyOf(p) !== 'js') return false;
    const t = textOf(h, p);
    const head = stripped(h, p).slice(0, 400);
    if (/^\s*['"]use client['"]/.test(head)) return true;
    if (/['"]use server['"]/.test(head)) return false;
    if (/(^|\/)(api|server|servers|backend|functions|lambda|lambdas|netlify|supabase\/functions|scripts|bin|cli|workers?)\//i.test(p)) return false;
    if (/(^|\/)(route|middleware|instrumentation)\.[jt]sx?$|\+server\.[jt]s$|\.server\.[jt]sx?$|(^|\/)(server|app|index|main)\.(c|m)?js$/.test(p) && !/\.[jt]sx$/.test(p)) return false;
    if (/\bexport\s+(async\s+)?function\s+(getServerSideProps|getStaticProps|loader|action)\b|getInitialProps/.test(t)) return false;
    if (!JSX.test(t)) return false;
    if (isNextProject(h)) return /(^|\/)pages\//.test(p) && !/(^|\/)pages\/api\//.test(p);
    return /(^|\/)(src|components|pages|app|views|screens|hooks|ui)\//.test(p);
  });
}

/** Import edges between project files (no request links), as Map<path, Map<target, line>>. */
export function importGraph(h) {
  return memo(h, 'importGraph', () => {
    const out = new Map();
    for (const f of h.files) {
      if (!f.imports?.length) continue;
      for (const i of f.imports) {
        if (!i.to || i.to === f.path || i.kind === 'dynamic') continue;
        let m = out.get(f.path);
        if (!m) out.set(f.path, (m = new Map()));
        if (!m.has(i.to)) m.set(i.to, i.line || null);
      }
    }
    return out;
  });
}

/** Reverse of importGraph: Map<target, Set<importer>>. */
export function importerGraph(h) {
  return memo(h, 'importerGraph', () => {
    const inn = new Map();
    for (const [from, tos] of importGraph(h)) for (const to of tos.keys()) (inn.get(to) || inn.set(to, new Set()).get(to)).add(from);
    return inn;
  });
}

/** Lowercase first ~4 KB of every manifest (package.json, requirements, Gemfile, …) joined. */
export function manifestText(h) {
  return memo(h, 'manifests', () => h.ctx.paths
    .filter((p) => !SKIP_DIR.test(p) && /^(package\.json|requirements[^/]*\.txt|pyproject\.toml|Pipfile|setup\.py|setup\.cfg|Gemfile|composer\.json|go\.mod|Cargo\.toml|pubspec\.yaml|[^/]*\.csproj|pom\.xml|build\.gradle(\.kts)?|mix\.exs)$/.test(baseName(p)))
    .map((p) => textOf(h, p))
    .join('\n')
    .toLowerCase());
}
