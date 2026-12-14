#!/usr/bin/env node
// Your own SuperPlan settings, for every project on this computer.
//   node config.mjs                         show them
//   node config.mjs set language ar         write new maps in Arabic, whatever language the request is in
//   node config.mjs set languages en,fr     also translate every map into these
//   node config.mjs unset language          back to "the language I write in"
import { loadLocales } from './lib/i18n.mjs';
import { readSettings, writeSettings, settingsFile } from './lib/settings.mjs';
import { parseArgs, fail } from './lib/util.mjs';

const args = parseArgs();
const [cmd, key, value] = args._;
const locales = loadLocales();
const nameOf = (c) => (locales[c] ? `${c} (${locales[c].meta.name})` : `${c} (no locale folder: the map's buttons stay in English)`);

function show(s) {
  console.log(`LANGUAGE ${s.language ? nameOf(s.language) : 'not set: maps are written in the language of the request'}`);
  console.log(`ALSO TRANSLATE INTO ${s.languages.length ? s.languages.map(nameOf).join(', ') : 'nothing'}`);
  console.log(`FILE ${settingsFile()}`);
}

try {
  if (!cmd || cmd === 'show' || cmd === 'get') show(readSettings());
  else if (cmd === 'set' && key === 'language' && value) show(writeSettings({ language: String(value) }));
  else if (cmd === 'set' && key === 'languages' && value != null) show(writeSettings({ languages: String(value).split(',').map((x) => x.trim()).filter(Boolean) }));
  else if (cmd === 'unset' && key === 'language') show(writeSettings({ language: null }));
  else if (cmd === 'unset' && key === 'languages') show(writeSettings({ languages: [] }));
  else fail('usage: config.mjs [show] | set language <code> | set languages <code,code> | unset language | unset languages');
} catch (err) { fail(err.message); }
