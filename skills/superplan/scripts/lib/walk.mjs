// Find the files to map: git-tracked (and untracked, unignored) when possible, a filtered walk otherwise.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { OUT_DIR } from './util.mjs';

const SKIP_DIRS = new Set([
  '.git', 'node_modules', 'bower_components', 'vendor', 'dist', 'build', 'out', '.next', '.nuxt', '.svelte-kit',
  '.output', '.turbo', '.cache', '.parcel-cache', 'coverage', '__pycache__', '.venv', 'venv', 'env', '.tox',
  '.mypy_cache', '.pytest_cache', 'target', 'bin', 'obj', '.gradle', '.idea', '.vscode', 'Pods', 'DerivedData',
  '.dart_tool', '.pub-cache', 'Library', 'Temp', 'Logs', 'UserSettings', 'MemoryCaptures', '.vs', OUT_DIR,
]);
const BINARY = /\.(png|jpe?g|gif|webp|avif|ico|icns|bmp|tiff?|psd|svgz|mp[34]|m4[av]|mov|avi|webm|wav|ogg|flac|ttf|otf|woff2?|eot|zip|gz|tgz|bz2|xz|7z|rar|jar|war|class|dll|exe|so|dylib|a|o|pdb|pdf|docx?|xlsx?|pptx?|bin|dat|db|sqlite3?|map|min\.js|min\.css|fbx|obj|blend|unitypackage|asset|prefab|unity|meta|mat|anim|controller|wasm|apk|aab|ipa|keystore|jks)$/i;
export const MAX_BYTES = 1024 * 1024;

function git(dir, args) {
  try {
    return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch { return null; }
}

// The same folder can be spelled two ways (a symlinked temp folder on macOS, a short name on Windows).
function real(p) {
  try { return fs.realpathSync.native(p); } catch { return path.resolve(p); }
}

function gitFiles(dir) {
  const top = git(dir, ['rev-parse', '--show-toplevel']);
  if (top == null || real(top.trim()) !== real(dir)) return null;
  const out = git(dir, ['ls-files', '-co', '--exclude-standard', '-z']);
  return out == null ? null : out.split('\0').filter(Boolean);
}

function walkDir(root, rel, out) {
  let entries;
  try { entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const r = rel ? rel + '/' + e.name : e.name;
    if (e.isSymbolicLink()) continue;
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue;
      const nested = gitFiles(path.join(root, r));
      if (nested) { for (const f of nested) out.push(r + '/' + f); continue; }
      walkDir(root, r, out);
    } else if (e.isFile()) out.push(r);
  }
}

/**
 * @returns {{ paths: string[], all: string[], repos: string[], skipped: {binary:number, large:number} }}
 * paths: readable text files, posix, relative to root, sorted. all: every file seen, including binary and oversized ones.
 */
export function listFiles(root) {
  const skipped = { binary: 0, large: 0 };
  let raw = gitFiles(root);
  const repos = [];
  if (raw) repos.push('.');
  else {
    raw = [];
    walkDir(root, '', raw);
    for (const d of safeDirs(root)) if (fs.existsSync(path.join(root, d, '.git'))) repos.push(d);
  }
  const paths = [];
  const all = [];
  const tracked = repos[0] === '.';
  const seenNm = new Set();
  for (const p of raw) {
    const parts = p.split('/');
    if (parts.some((seg, i) => i < parts.length - 1 && SKIP_DIRS.has(seg))) {
      // git tracks it: keep one path per node_modules folder so the health check can say so, and read none of it.
      const nm = parts.indexOf('node_modules');
      if (tracked && nm >= 0 && nm < parts.length - 1) { const dir = parts.slice(0, nm + 1).join('/'); if (!seenNm.has(dir)) { seenNm.add(dir); all.push(p); } }
      continue;
    }
    all.push(p);
    if (BINARY.test(p)) { skipped.binary++; continue; }
    let st;
    try { st = fs.statSync(path.join(root, p)); } catch { continue; }
    if (!st.isFile()) continue;
    if (st.size > MAX_BYTES) { skipped.large++; continue; }
    paths.push(p);
  }
  paths.sort();
  all.sort();
  return { paths, all, repos, skipped };
}

function safeDirs(root) {
  try { return fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { return []; }
}

const TEST = /(^|\/)(tests?|__tests__|spec|specs|e2e|cypress|playwright)\/|\.(test|spec)\.[a-z]+$|_test\.(go|py|dart)$|(^|\/)test_[^/]+\.py$|Tests?\.(cs|java|kt|swift)$/i;
const DOCS = /\.(md|mdx|rst|txt|adoc)$/i;
const CONFIG = /(^|\/)(\.env[^/]*|Dockerfile[^/]*|docker-compose[^/]*\.ya?ml|Makefile|Procfile|Gemfile|Podfile|[^/]*\.(json|ya?ml|toml|ini|cfg|conf|xml|gradle|properties|plist|rules|tf|hcl|lock|editorconfig)|\.[^/]*rc)$/i;
const DATA = /\.(sql|csv|tsv|graphql|gql|prisma|proto)$/i;
const STYLE = /\.(css|scss|sass|less|styl)$/i;

/** One of: code | test | config | docs | data | style | other */
export function categorize(p, isCode) {
  if (TEST.test(p)) return 'test';
  if (isCode) return 'code';
  if (DOCS.test(p)) return 'docs';
  if (DATA.test(p)) return 'data';
  if (STYLE.test(p)) return 'style';
  if (CONFIG.test(p)) return 'config';
  return 'other';
}
