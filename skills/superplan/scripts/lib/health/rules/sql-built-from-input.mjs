// SQL glued together from variables inside a query call, so crafted input can rewrite the query.
// Parameterised forms (sql`…`, Prisma $queryRaw`…`, placeholders with a values list) are not reported.
import { codeFiles, stripped, lineOf, callArgs, familyOf, unsuppressed } from './_shared.mjs';

const SQL_START = /^\s*(?:\(\s*)?(SELECT|INSERT\s+INTO|UPDATE\s+[\w."`\[\]]+\s+SET|DELETE\s+FROM|REPLACE\s+INTO|MERGE\s+INTO|WITH\s+\w+\s+AS|CREATE\s|DROP\s|ALTER\s|TRUNCATE\s|EXEC\s)/i;

/** The variable is assigned from quoted identifiers or placeholders in this file. */
function assignedSafely(t, name) {
  const re = new RegExp(`(?:const|let|var)\\s+${name.replace(/\$/g, '\\$')}\\s*=([^;]{0,800})`, 'g');
  for (const m of t.matchAll(re)) {
    const v = m[1].trim();
    if (/quote|escape|Identifier|['"`]\?['"`]|\$\$\{|placeholder/i.test(v)) return true;
    // a fixed string, or a choice between fixed strings
    if (/^(?:[^?:]+\?\s*)?(['"`])[^'"`$]*\1(?:\s*:\s*(['"`])[^'"`$]*\2)?$/.test(v)) return true;
  }
  return false;
}

/** Interpolations in a JS template literal that are not obviously safe. */
function riskyTemplate(arg, file = '') {
  if (!arg.startsWith('`')) return false;
  const body = arg.slice(1, -1);
  if (!SQL_START.test(body)) return false;
  for (const m of body.matchAll(/(\$?)\$\{([^}]*)\}/g)) {
    const [, dollar, expr] = m;
    if (dollar) continue;                                         // $${i}: a numbered placeholder
    const e = expr.trim();
    if (/['"]\?['"]|['"]\$['"]|placeholders?|\$\{?\w*\s*\+\s*1/.test(e)) continue;   // building "?, ?, ?" lists
    if (/^[A-Z][A-Z0-9_]*$/.test(e) || /^[A-Z][A-Z0-9_]*\.[A-Z0-9_]+$/.test(e)) continue;  // CONSTANTS
    if (/^(?:table|tableName|TABLE|schema|columns?|cols|fields|orderBy|direction|sort\w*|limit|offset|where(?:Clause|Sql)?|conditions?|setClause|updates?|joins?|selection|filters?)$/i.test(e) && !/req|params|query|body|input/i.test(e)) continue;
    if (/(?:Sql|SQL|Clause|Fragment|Selection|Columns|Placeholders|Conditions|Where|Filter|Order|Source)$/.test(e)) continue;
    if (/quote|escape|Identifier|format\.ident|sqlstring|pg-format|['"`]\?['"`]/i.test(e)) continue;
    if (/^[A-Za-z_$][\w$]*$/.test(e) && assignedSafely(file, e)) continue;
    if (/^(?:Number|parseInt|parseFloat|Math\.\w+)\s*\(|\.length$|\.join\(\s*['"],\s*['"]\s*\)$/.test(e) && !/req\.|params|body/.test(e)) continue;
    return true;
  }
  return false;
}

const concat = (arg, q) => {
  const m = new RegExp(`^(${q})((?:\\\\.|(?!\\1)[^\\\\])*)\\1\\s*(\\+|\\.|\\|\\|)\\s*[A-Za-z_$]`).exec(arg);
  return m && SQL_START.test(m[2]);
};

function jsRisk(first, t) {
  if (riskyTemplate(first, t)) return true;
  return concat(first, `['"]`);
}

function pyRisk(first, all) {
  const f = /^[rRbB]?[fF][rRbB]?("""|'''|"|')([\s\S]*)\1$/.exec(first);
  if (f) return SQL_START.test(f[2]) && /\{[^{}]+\}/.test(f[2].replace(/\{\{|\}\}/g, ''));
  const pct = /^("""|'''|"|')([\s\S]*?)\1\s*%\s*\S/.exec(first);
  if (pct) return SQL_START.test(pct[2]) && /%[sd]|%\(\w+\)s/.test(pct[2]);
  const fmt = /^("""|'''|"|')([\s\S]*?)\1\s*\.format\s*\(/.exec(first);
  if (fmt) return SQL_START.test(fmt[2]) && /\{\w*\}/.test(fmt[2]);
  const plus = /^("""|'''|"|')([\s\S]*?)\1\s*\+\s*[A-Za-z_]/.exec(first);
  if (plus) return SQL_START.test(plus[2]) && !all.slice(1).length;
  return false;
}

function phpRisk(args) {
  for (const a of args.slice(0, 2)) {
    const dq = /^"((?:\\.|[^"\\])*)"$/.exec(a);
    if (dq && SQL_START.test(dq[1]) && /\$[A-Za-z_]|\{\$/.test(dq[1])) return true;
    const cat = /^(['"])((?:\\.|(?!\1)[^\\])*)\1\s*\.\s*\$/.exec(a);
    if (cat && SQL_START.test(cat[2])) return true;
  }
  return false;
}

function csRisk(first) {
  const interp = /^\$@?"((?:[^"]|"")*)"$/.exec(first) || /^@\$"((?:[^"]|"")*)"$/.exec(first);
  if (interp) return SQL_START.test(interp[1]) && /\{[^{}]+\}/.test(interp[1]);
  return concat(first, '"');
}

function goRisk(args) {
  for (const a of args.slice(0, 2)) {
    const sp = /^fmt\.Sprintf\s*\(\s*(["`])([\s\S]*?)\1\s*,/.exec(a);
    if (sp && SQL_START.test(sp[2]) && /%[svdq]/.test(sp[2])) return true;
    if (concat(a, '["`]')) return true;
  }
  return false;
}

function rbRisk(first, call) {
  const m = /^"((?:\\.|[^"\\])*)"$/.exec(first);
  if (!m || !/#\{[^}]+\}/.test(m[1])) return false;
  return /^(where|order|joins|having|group|pluck|select|from)$/.test(call) ? /#\{\s*params/.test(m[1]) || SQL_START.test(m[1]) || /=\s*'?#\{/.test(m[1]) : SQL_START.test(m[1]);
}

const CALLS = {
  js: /(?:\.|\b)(query|execute|raw|\$queryRawUnsafe|\$executeRawUnsafe|unsafe|whereRaw|orderByRaw|havingRaw|joinRaw|exec|run|all|get|prepare|sql)\s*\(/g,
  py: /(?:\.)(execute|executemany|executescript|raw|exec_driver_sql|read_sql|read_sql_query|mogrify)\s*\(|\b(text)\s*\(/g,
  php: /(?:->|::|\b)(query|exec|prepare|mysqli_query|mysql_query|pg_query|select|statement|unprepared|raw|whereRaw|selectRaw|orderByRaw|insert|update|delete)\s*\(/g,
  cs: /(?:\bnew\s+(SqlCommand|NpgsqlCommand|MySqlCommand|SqliteCommand|OracleCommand)|\.(ExecuteSqlRaw|ExecuteSqlRawAsync|FromSqlRaw|SqlQueryRaw|Query|QueryAsync|Execute|ExecuteAsync|QueryFirst|QueryFirstOrDefault|QuerySingle|QueryFirstOrDefaultAsync|ExecuteScalar))\s*\(/g,
  go: /\.(Query|QueryRow|Exec|QueryContext|QueryRowContext|ExecContext|Select|Get|Raw)\s*\(/g,
  java: /\.(executeQuery|executeUpdate|execute|prepareStatement|createQuery|createNativeQuery|queryForList|queryForObject|update|query)\s*\(/g,
  rb: /\.(where|find_by_sql|execute|exec_query|select_all|select_value|order|joins|having|from|count_by_sql)\s*\(/g,
};

function langOf(p) {
  const f = familyOf(p);
  if (f === 'js' || f === 'sfc') return 'js';
  if (f === 'py' || f === 'php' || f === 'rb') return f;
  if (/\.cs$/.test(p)) return 'cs';
  if (/\.go$/.test(p)) return 'go';
  if (/\.(java|kt|scala|groovy)$/.test(p)) return 'java';
  return null;
}

export default {
  id: 'sql-built-from-input',
  category: 'security',
  severity: 'high',
  run(h) {
    const out = [];
    for (const p of codeFiles(h)) {
      const lang = langOf(p);
      if (!lang || /(^|\/)(migrations?|seeders?|seeds?|alembic|versions)\//.test(p)) continue;
      const t = stripped(h, p);
      if (!/select|insert|update|delete/i.test(t)) continue;
      const re = new RegExp(CALLS[lang].source, 'g');
      let m;
      while ((m = re.exec(t))) {
        const call = m[1] || m[2] || m[3];
        const got = callArgs(t, m.index + m[0].length - 1);
        if (!got || !got.args.length) continue;
        const first = got.args[0];
        let risky = false;
        if (lang === 'js') {
          if (/^(exec|run|all|get|prepare|sql)$/.test(call) && !/^`|^['"]/.test(first)) continue;
          risky = jsRisk(first, t);
          // a values array as the second argument means placeholders are in use for the rest
          if (risky && got.args.length > 1 && !first.startsWith('`')) risky = false;
        } else if (lang === 'py') risky = pyRisk(first, got.args);
        else if (lang === 'php') risky = phpRisk(got.args);
        else if (lang === 'cs') risky = csRisk(first);
        else if (lang === 'go') risky = goRisk(got.args);
        else if (lang === 'java') risky = concat(first, '"');
        else if (lang === 'rb') risky = rbRisk(first, call);
        if (risky) out.push({ file: p, line: lineOf(h, p, m.index), params: { call }, evidence: first.replace(/\s+/g, ' ').slice(0, 120) });
        re.lastIndex = Math.max(re.lastIndex, m.index + m[0].length);
      }
    }
    return unsuppressed(h, out);
  },
};
