// Shared helpers. Zero dependencies, Node 18+.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const VERSION = '0.2.0';
export const OUT_DIR = 'superplan';

export const hash = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 16);
export const posix = (p) => p.split(path.sep).join('/');

export function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); } catch { return fallback; }
}
export function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
}

/** 1-based line number of a character offset. */
export function lineAt(text, index) {
  let n = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}

/** Run a global regex over text, yielding [match, line]. */
export function* scanAll(text, re) {
  const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
  let m, last = 0, line = 1;
  while ((m = g.exec(text))) {
    for (let i = last; i < m.index; i++) if (text.charCodeAt(i) === 10) line++;
    last = m.index;
    yield [m, line];
    if (m[0] === '') g.lastIndex++;
  }
}

/**
 * Normalise a route or request path so both sides compare equal.
 *   /users/<int:id>  /users/{id}  /users/[id]  /users/${id}  /users/:id  ->  /users/:id
 *   catch-alls ([...slug], {*rest}, <path:x>, *) -> *
 */
export function normRoute(raw) {
  if (raw == null) return '/';
  let p = String(raw).trim();
  p = p.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]+/i, '');      // drop scheme://host
  p = p.replace(/\{([^{}?]*)\?\}/g, "{$1}");
  p = p.split(/[?#]/)[0];
  p = p
    .replace(/\[\[?\.\.\.[^\]]+\]?\]/g, '*')
    .replace(/\{\*[^}]*\}/g, '*')
    .replace(/<path:[^>]+>/g, '*')
    .replace(/\$\{[^}]*\}/g, ':param')
    .replace(/<(?:[a-z_]+:)?([A-Za-z_]\w*)>/g, ':$1')
    .replace(/\{([A-Za-z_]\w*)(?::[^}]*)?\??\}/g, ':$1')
    .replace(/\[([A-Za-z_]\w*)\]/g, ':$1')
    .replace(/\/{2,}/g, '/');
  if (!p.startsWith('/')) p = '/' + p;
  if (p.length > 1) p = p.replace(/\/+$/, '');
  return p;
}

export function joinRoute(...parts) {
  return normRoute(parts.filter((x) => x != null && x !== '').map(String).join('/'));
}

/** Hide the middle of a value that might be a secret. */
export function mask(value) {
  const s = String(value);
  if (s.length <= 8) return '•'.repeat(s.length);
  return s.slice(0, 4) + '•'.repeat(Math.min(12, s.length - 6)) + s.slice(-2);
}

/** Tiny argv parser: --flag, --key value, --key=value, positionals in _. */
export function parseArgs(argv = process.argv.slice(2)) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { out._.push(a); continue; }
    const eq = a.indexOf('=');
    if (eq > 0) { out[a.slice(2, eq)] = a.slice(eq + 1); continue; }
    const next = argv[i + 1];
    if (next != null && !next.startsWith('--')) { out[a.slice(2)] = next; i++; } else out[a.slice(2)] = true;
  }
  return out;
}

export function fail(msg) { console.error('ERROR: ' + msg); process.exit(1); }
