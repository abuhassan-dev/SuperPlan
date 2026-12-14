// Firebase security rules that let anyone on the internet read or change the data.
//
// Variant codes (params.variant):
//   open-all        allow read, write: if true (or with no condition) — everyone can do everything
//   open-write      allow write/create/update/delete: if true — everyone can change data
//   open-read-all   allow read: if true on the whole database ({document=**})
//   expiring        the "test mode" rule: allowed for everyone until a date
//   rtdb-root       Realtime Database ".read"/".write": true at the root
import { textOf, stripText, lineOf, baseName, isSkipped } from './_shared.mjs';

const WHAT = { 'firestore.rules': 'Firestore', 'storage.rules': 'Storage', 'database.rules.json': 'Realtime Database' };
const ALLOW = /\ballow\s+([a-z,\s]+?)\s*(?::\s*if\s+([^;]+?)\s*)?;/g;

function kindOf(p, t) {
  const b = baseName(p);
  if (WHAT[b]) return WHAT[b];
  if (/\.rules$/.test(b)) {
    if (/service\s+cloud\.firestore/.test(t)) return 'Firestore';
    if (/service\s+firebase\.storage/.test(t)) return 'Storage';
  }
  if (/(^|[-.])rules\.json$/.test(b) && /"rules"\s*:/.test(t) && /"\.(read|write)"/.test(t)) return 'Realtime Database';
  return null;
}

export default {
  id: 'firebase-rules-open',
  category: 'security',
  severity: 'high',
  variants: ['open-all', 'open-write', 'open-read-all', 'expiring', 'rtdb-root'],
  run(h) {
    const out = [];
    for (const p of h.ctx.paths) {
      if (!/\.rules$|rules\.json$/.test(p) || isSkipped(p)) continue;
      const raw = textOf(h, p);
      const what = kindOf(p, raw);
      if (!what) continue;
      if (what === 'Realtime Database') {
        const j = h.ctx.json(p);
        const rules = j?.rules;
        if (!rules || typeof rules !== 'object') continue;
        for (const key of ['.write', '.read']) {
          const v = rules[key];
          if (v === true || v === 'true') {
            const idx = raw.indexOf(`"${key}"`);
            out.push({ file: p, line: idx >= 0 ? lineOf(h, p, idx) : 1, params: { what, variant: 'rtdb-root' } });
            break;
          }
        }
        continue;
      }
      const t = stripText(raw, 'c');
      ALLOW.lastIndex = 0;
      let m;
      while ((m = ALLOW.exec(t))) {
        const ops = m[1].split(/[\s,]+/).filter(Boolean);
        const cond = (m[2] || 'true').trim();
        const writes = ops.some((o) => /^(write|create|update|delete)$/.test(o));
        const reads = ops.some((o) => /^(read|get|list)$/.test(o));
        let variant = null;
        if (/^request\.time\s*<\s*timestamp\.date\s*\(/.test(cond)) variant = 'expiring';
        else if (/^true$/.test(cond)) {
          if (writes && reads) variant = 'open-all';
          else if (writes) variant = 'open-write';
          else if (reads) {
            // a public read is only alarming when it covers the whole database
            const before = t.slice(0, m.index);
            const lastMatch = before.lastIndexOf('match ');
            if (lastMatch >= 0 && /\{[^}]*=\*\*\}/.test(before.slice(lastMatch, lastMatch + 200).split('\n')[0])) variant = 'open-read-all';
          }
        }
        if (variant) out.push({ file: p, line: lineOf(h, p, m.index), params: { what, variant } });
      }
    }
    return out;
  },
};
