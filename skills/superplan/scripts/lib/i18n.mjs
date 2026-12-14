// Language system. A language is a folder: locales/<code>/meta.json plus any number of message files.
// Adding a language means adding a folder; nothing else in the code changes.
//
//   meta.json  { "name": "العربية", "englishName": "Arabic", "dir": "rtl", "fonts": "…css font stack…" }
//   *.json     nested messages; flattened to dotted keys:  { "health": { "title": "…" } } -> "health.title"
//
// Messages use {name} placeholders. Plurals: provide key_zero/_one/_two/_few/_many/_other (CLDR categories);
// the form is chosen from params.count with Intl.PluralRules, falling back to _other and then the bare key.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const LOCALES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../locales');
export const FALLBACK = 'en';

function flatten(obj, prefix, out) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? prefix + '.' + k : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, key, out);
    else out[key] = v;
  }
  return out;
}

/** @returns {{ [code]: { meta, messages: { [dottedKey]: string } } }} */
export function loadLocales(dir = LOCALES_DIR) {
  const out = {};
  for (const code of fs.readdirSync(dir).sort()) {
    const folder = path.join(dir, code);
    if (!fs.statSync(folder).isDirectory()) continue;
    const meta = { name: code, englishName: code, dir: 'ltr' };
    const messages = {};
    for (const f of fs.readdirSync(folder).sort()) {
      if (!f.endsWith('.json')) continue;
      const data = JSON.parse(fs.readFileSync(path.join(folder, f), 'utf8'));
      if (f === 'meta.json') Object.assign(meta, data);
      else flatten(data, '', messages);
    }
    out[code] = { meta, messages };
  }
  return out;
}

export function translate(locales, code, key, params = {}) {
  const pick = (c) => {
    const m = locales[c]?.messages;
    if (!m) return undefined;
    if (params.count != null) {
      let form = 'other';
      try { form = new Intl.PluralRules(c).select(Number(params.count)); } catch {}
      if (m[`${key}_${form}`] != null) return m[`${key}_${form}`];
      if (m[`${key}_other`] != null) return m[`${key}_other`];
    }
    return m[key];
  };
  const msg = pick(code) ?? pick(FALLBACK) ?? key;
  return String(msg).replace(/\{(\w+)\}/g, (all, name) => (params[name] != null ? String(params[name]) : all));
}

/** Keys present in the fallback language but missing in `code`. Used by tests and `status --locales`. */
export function missingKeys(locales, code) {
  const base = plainKeys(locales[FALLBACK]?.messages || {});
  const have = plainKeys(locales[code]?.messages || {});
  return [...base].filter((k) => !have.has(k));
}
const plainKeys = (m) => new Set(Object.keys(m).map((k) => k.replace(/_(zero|one|two|few|many|other)$/, '')));

/** Text in the map's own files may be a string or { ar: "…", en: "…" }. Pick the best one for `code`. */
export function localized(value, code, contentLang) {
  if (value == null || typeof value === 'string') return value ?? '';
  return value[code] ?? value[contentLang] ?? value[FALLBACK] ?? Object.values(value)[0] ?? '';
}
