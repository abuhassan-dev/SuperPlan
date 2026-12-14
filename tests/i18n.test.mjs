import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadLocales, translate, missingKeys, localized, LOCALES_DIR } from '../skills/superplan/scripts/lib/i18n.mjs';

const locales = loadLocales();
const viewer = path.resolve(LOCALES_DIR, '../viewer');

test('every language folder is complete', () => {
  assert.ok(locales.en && locales.ar);
  for (const code of Object.keys(locales)) {
    assert.deepEqual(missingKeys(locales, code), [], `${code} is missing messages`);
    assert.ok(['ltr', 'rtl'].includes(locales[code].meta.dir));
    assert.ok(locales[code].meta.name);
  }
  assert.equal(locales.ar.meta.dir, 'rtl');
});

test('translations keep the placeholders of the original', () => {
  const holes = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  for (const [code, l] of Object.entries(locales)) {
    if (code === 'en') continue;
    for (const [key, msg] of Object.entries(l.messages)) {
      const base = key.replace(/_(zero|one|two|few|many|other)$/, '');
      const en = locales.en.messages[key] ?? locales.en.messages[base + '_other'] ?? locales.en.messages[base];
      if (en == null) continue;
      const allowed = new Set([...holes(en), ...Object.keys(locales.en.messages).filter((k) => k.startsWith(base + '_')).flatMap((k) => holes(locales.en.messages[k]))]);
      for (const h of holes(msg)) assert.ok(allowed.has(h), `${code}:${key} uses {${h}}, which the English message does not have`);
    }
  }
});

test('plurals follow each language\'s own rules', () => {
  assert.equal(translate(locales, 'en', 'ui.nFiles', { count: 1, n: 1 }), '1 file');
  assert.equal(translate(locales, 'en', 'ui.nFiles', { count: 5, n: 5 }), '5 files');
  assert.equal(translate(locales, 'ar', 'ui.nFiles', { count: 1, n: 1 }), 'ملف واحد');
  assert.equal(translate(locales, 'ar', 'ui.nFiles', { count: 2, n: 2 }), 'ملفان');
  assert.equal(translate(locales, 'ar', 'ui.nFiles', { count: 5, n: 5 }), '5 ملفات');
  assert.equal(translate(locales, 'ar', 'ui.nFiles', { count: 11, n: 11 }), '11 ملفاً');
  assert.equal(translate(locales, 'ar', 'ui.nFiles', { count: 100, n: 100 }), '100 ملف');
});

test('a missing language or key falls back to English, then to the key', () => {
  assert.equal(translate(locales, 'xx', 'ui.search'), 'Search');
  assert.equal(translate(locales, 'ar', 'no.such.key'), 'no.such.key');
});

test('text in the map can be per language', () => {
  assert.equal(localized('plain', 'ar', 'en'), 'plain');
  assert.equal(localized({ ar: 'ع', en: 'E' }, 'ar', 'en'), 'ع');
  assert.equal(localized({ ar: 'ع' }, 'en', 'ar'), 'ع', 'falls back to the map\'s own language');
  assert.equal(localized(null, 'ar', 'en'), '');
});

test('every message the viewer asks for exists', () => {
  const src = fs.readdirSync(viewer).filter((f) => f.endsWith('.js') || f.endsWith('.html')).map((f) => fs.readFileSync(path.join(viewer, f), 'utf8')).join('\n');
  const keys = new Set([...src.matchAll(/\bt\('([a-zA-Z][\w.-]*)'/g), ...src.matchAll(/data-t="([\w.]+)"/g)].map((m) => m[1]));
  const en = locales.en.messages;
  const known = (k) => en[k] != null || en[k + '_other'] != null;
  const missing = [...keys].filter((k) => !k.endsWith('.') && !known(k));
  assert.deepEqual(missing, []);
  // Keys built at run time: one message per kind, edge kind, theme and search result kind.
  for (const k of ['ui', 'service', 'worker', 'library', 'feature', 'data', 'config', 'test', 'script', 'infra', 'external', 'game']) assert.ok(known('kinds.' + k), 'kinds.' + k);
  for (const k of ['import', 'call', 'http', 'rpc', 'event', 'queue', 'data', 'config']) assert.ok(known('edges.' + k), 'edges.' + k);
  for (const k of ['auto', 'light', 'dark']) assert.ok(known('ui.themes.' + k));
  for (const k of ['part', 'file', 'endpoint', 'screen', 'flow']) assert.ok(known('ui.kind.' + k));
});

test('the viewer never builds HTML from text', () => {
  const src = fs.readdirSync(viewer).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(path.join(viewer, f), 'utf8')).join('\n');
  assert.ok(!/\.innerHTML\s*=|insertAdjacentHTML|document\.write\(|\beval\(|new Function\(/.test(src));
});
