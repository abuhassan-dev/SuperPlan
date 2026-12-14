// Supabase tables anyone with the public (anon) key can read or change.
//
// Variant codes (params.variant):
//   no-rls        a table in the public schema without "enable row level security" anywhere in the SQL
//   open-policy   a policy that lets anon/public insert, update or delete any row (using (true))
import { textOf, stripped, lineOf, isSkipped, manifestText, memo } from './_shared.mjs';

const ident = (s) => s.replace(/"/g, '').toLowerCase();
const NAME = String.raw`((?:"?[\w-]+"?\.)?"?[\w-]+"?)`;
const CREATE = new RegExp(String.raw`\bcreate\s+(?:unlogged\s+)?table\s+(?:if\s+not\s+exists\s+)?` + NAME, 'gi');
const ENABLE = new RegExp(String.raw`\balter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?` + NAME + String.raw`\s+enable\s+row\s+level\s+security`, 'gi');
const POLICY = new RegExp(String.raw`\bcreate\s+policy\s+(?:"[^"]*"|[\w-]+)\s+on\s+` + NAME + String.raw`([^;]*)`, 'gi');

function usesSupabase(h) {
  return memo(h, 'usesSupabase', () => h.ctx.paths.some((p) => /(^|\/)supabase\//.test(p))
    || h.packages.some((k) => /supabase/.test(k))
    || manifestText(h).includes('supabase'));
}

function split(full) {
  const parts = ident(full).split('.');
  return parts.length === 2 ? { schema: parts[0], table: parts[1] } : { schema: null, table: parts[0] };
}

export default {
  id: 'supabase-table-open',
  category: 'security',
  severity: 'high',
  variants: ['no-rls', 'open-policy'],
  run(h) {
    if (!usesSupabase(h)) return [];
    const sqlFiles = h.ctx.paths.filter((p) => /\.sql$/i.test(p) && !isSkipped(p) && !/(^|\/)seeds?(\.sql$|\/)/i.test(p));
    if (!sqlFiles.length) return [];
    const enabled = new Set();
    for (const p of sqlFiles) {
      const t = stripped(h, p);
      ENABLE.lastIndex = 0;
      let m;
      while ((m = ENABLE.exec(t))) enabled.add(split(m[1]).table);
    }
    const out = [];
    const seen = new Set();
    for (const p of sqlFiles) {
      const t = stripped(h, p);
      CREATE.lastIndex = 0;
      let m;
      while ((m = CREATE.exec(t))) {
        const { schema, table } = split(m[1]);
        if (schema && schema !== 'public') continue;
        if (enabled.has(table) || seen.has(table)) continue;
        seen.add(table);
        out.push({ file: p, line: lineOf(h, p, m.index), params: { table, variant: 'no-rls' } });
      }
      POLICY.lastIndex = 0;
      while ((m = POLICY.exec(t))) {
        const { schema, table } = split(m[1]);
        if (schema && schema !== 'public') continue;
        const body = m[2].toLowerCase();
        const cmd = (/\bfor\s+(all|select|insert|update|delete)\b/.exec(body) || [, 'all'])[1];
        if (cmd === 'select') continue;
        const roles = /\bto\s+([\w\s,"]+?)(?:\s+using\b|\s+with\b|$)/.exec(body);
        const roleList = roles ? roles[1].split(',').map((r) => ident(r.trim())) : ['public'];
        if (!roleList.some((r) => r === 'anon' || r === 'public')) continue;
        if (!/\b(using|with\s+check)\s*\(\s*true\s*\)/.test(body)) continue;
        out.push({ file: p, line: lineOf(h, p, m.index), params: { table, variant: 'open-policy' } });
      }
    }
    return out;
  },
};
