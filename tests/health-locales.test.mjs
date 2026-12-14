// Every health rule has its words in every language, with matching placeholders and variants.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRules, CATEGORIES, SEVERITIES } from '../skills/superplan/scripts/lib/health/index.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = (code) => JSON.parse(fs.readFileSync(path.join(root, 'skills/superplan/locales', code, 'health.json'), 'utf8')).health;
const en = load('en');
const ar = load('ar');
const rules = await loadRules();
const placeholders = (s) => new Set([...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]));
const ARABIC = /[؀-ۿ]/;
const rulesDir = path.join(root, 'skills/superplan/scripts/lib/health/rules');

/** Variant codes a rule documents in its header comment ("Variant codes … //   code   text"). */
function documentedVariants(id) {
  const src = fs.readFileSync(path.join(rulesDir, id + '.mjs'), 'utf8');
  const at = src.indexOf('Variant codes');
  if (at < 0) return [];
  const out = [];
  for (const line of src.slice(at).split('\n').slice(1)) {
    const m = /^\/\/\s{3}([a-z0-9-]+)\s{2,}/.exec(line);
    if (!m) break;
    out.push(m[1]);
  }
  return out;
}

test('every rule has a non-empty title, what and fix in en and ar', () => {
  assert.ok(rules.length >= 32);
  for (const r of rules) {
    for (const [code, loc] of [['en', en], ['ar', ar]]) {
      const msg = loc.rules[r.id];
      assert.ok(msg, `${code}: missing health.rules.${r.id}`);
      for (const k of ['title', 'what', 'fix']) assert.ok(typeof msg[k] === 'string' && msg[k].trim().length > 10, `${code}: ${r.id}.${k} is empty`);
    }
  }
});

test('no locale has words for a rule that does not exist', () => {
  const ids = new Set(rules.map((r) => r.id));
  for (const loc of [en, ar]) for (const id of Object.keys(loc.rules)) assert.ok(ids.has(id), `unknown rule ${id}`);
});

test('every placeholder used in ar exists in the same en message', () => {
  for (const r of rules) {
    for (const k of ['title', 'what', 'fix']) {
      const want = placeholders(en.rules[r.id][k]);
      for (const p of placeholders(ar.rules[r.id][k])) assert.ok(want.has(p), `ar ${r.id}.${k} uses {${p}} which en does not`);
    }
  }
  for (const p of placeholders(ar.more)) assert.ok(placeholders(en.more).has(p));
});

test('documented variant codes exist in both languages, and {variantText} is only used by rules with variants', () => {
  for (const r of rules) {
    const codes = documentedVariants(r.id);
    assert.deepEqual([...(r.variants || [])].sort(), [...codes].sort(), `${r.id}: variants export matches its header comment`);
    for (const [code, loc] of [['en', en], ['ar', ar]]) {
      const msg = loc.rules[r.id];
      for (const v of codes) assert.ok(msg.variants?.[v]?.trim(), `${code}: ${r.id}.variants.${v} is missing`);
      for (const v of Object.keys(msg.variants || {})) assert.ok(codes.includes(v), `${code}: ${r.id}.variants.${v} is not a documented code`);
      const usesVariant = ['title', 'what', 'fix'].some((k) => placeholders(msg[k]).has('variantText'));
      assert.equal(usesVariant, codes.length > 0, `${code}: ${r.id} {variantText} use matches having variants`);
    }
  }
});

test('Arabic text is really Arabic', () => {
  for (const r of rules) {
    const m = ar.rules[r.id];
    assert.ok(ARABIC.test(m.title), `ar ${r.id}.title has no Arabic letters`);
    assert.ok(ARABIC.test(m.what) && ARABIC.test(m.fix), `ar ${r.id} what/fix has no Arabic letters`);
    for (const [v, s] of Object.entries(m.variants || {})) assert.ok(ARABIC.test(s), `ar ${r.id}.variants.${v}`);
    assert.notEqual(m.title, en.rules[r.id].title);
  }
});

test('shared keys: categories, severities and the overflow line', () => {
  for (const loc of [en, ar]) {
    for (const c of CATEGORIES) assert.ok(loc.categories[c]?.trim(), `category ${c}`);
    for (const s of SEVERITIES) assert.ok(loc.severities[s]?.trim(), `severity ${s}`);
    assert.ok(placeholders(loc.more).has('more'));
  }
});

test('fix requests mention the file whenever a rule reports one', () => {
  // rules whose findings carry no file name are allowed to leave {file} out
  const noFile = new Set(['no-tests']);
  for (const r of rules) {
    if (noFile.has(r.id)) continue;
    assert.ok(placeholders(en.rules[r.id].fix).has('file') || placeholders(en.rules[r.id].what).has('file'), `${r.id} never names {file}`);
  }
});
