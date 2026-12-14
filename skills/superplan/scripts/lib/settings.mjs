// The user's own settings, kept outside any project: which language new maps are written in, and which others to translate into.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const LANG = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
export const isLang = (s) => typeof s === 'string' && LANG.test(s);

export function settingsFile() {
  if (process.env.SUPERPLAN_CONFIG) return process.env.SUPERPLAN_CONFIG;
  const base = process.env.XDG_CONFIG_HOME || (process.platform === 'win32' && process.env.APPDATA) || path.join(os.homedir(), '.config');
  return path.join(base, 'superplan', 'settings.json');
}

/** Always returns { language: string|null, languages: string[] }; a missing or broken file is the same as no settings. */
export function readSettings() {
  let raw = {};
  try { raw = JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) || {}; } catch {}
  const language = isLang(raw.language) ? raw.language : null;
  const languages = (Array.isArray(raw.languages) ? raw.languages : []).filter((l) => isLang(l) && l !== language);
  return { language, languages: [...new Set(languages)] };
}

export function writeSettings(next) {
  const cur = readSettings();
  const s = { ...cur, ...next };
  if (s.language != null && !isLang(s.language)) throw new Error(`"${s.language}" is not a language code (use one like ar, en, fr, pt-BR)`);
  for (const l of s.languages || []) if (!isLang(l)) throw new Error(`"${l}" is not a language code (use one like ar, en, fr, pt-BR)`);
  const out = {};
  if (s.language) out.language = s.language;
  const extra = [...new Set((s.languages || []).filter((l) => l !== s.language))];
  if (extra.length) out.languages = extra;
  const file = settingsFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(out, null, 2) + '\n');
  return readSettings();
}
