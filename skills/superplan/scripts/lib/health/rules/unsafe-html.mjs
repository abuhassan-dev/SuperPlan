// Text shown as raw HTML without cleaning, so a visitor can plant scripts that run for other users.
// Skipped when the value visibly goes through a sanitiser (DOMPurify, sanitize-html, bleach, escape…).
import { projectFiles, stripped, lineOf, familyOf, extOf, isPlainLiteral, unsuppressed } from './_shared.mjs';

const CLEAN = /DOMPurify|purify|saniti[sz]e|escape|bleach|xss|clean|encode|safeHtml|trusted|marked\.parseInline|striptags|strip_tags|htmlspecialchars|textContent/i;

/** The variable was set from a sanitiser earlier in the file: `const html = DOMPurify.sanitize(x)`. */
function cleanedVar(t, expr) {
  const name = /^(?:this\.|\$)?([A-Za-z_$][\w$]*)/.exec(expr.trim())?.[1];
  if (!name) return false;
  const esc = name.replace(/\$/g, '\\$');
  return new RegExp(`\\b${esc}\\s*(?:=|:|\\()[^;\\n]*(?:${CLEAN.source})`, 'i').test(t);
}

const OWN_MARKUP = /svg|icon|logo|json|schema|style|css|chart|embed|csrf|pagination|links\b/i;

const unsafeValue = (t, v) => {
  const s = v.trim();
  if (!s || isPlainLiteral(s) || /^-?\d/.test(s) || /^(null|undefined|''|""|``)$/.test(s)) return false;
  if (/^[\w$.\[\]'"]+$/.test(s) && OWN_MARKUP.test(s)) return false;
  if (/\.(innerHTML|outerHTML)$/.test(s)) return false;     // copying markup already on the page
  if (CLEAN.test(s) || /JSON\.stringify|json_encode|json_script|tojson/i.test(s)) return false;
  // translation lookups: the HTML comes from the app's own language files
  if (/^(?:t|i18n\.t|\$t|translate|__|trans|intl\.formatMessage)\s*\(|^(?:t|translations?|messages|strings|dict|lang|locale|i18n)\s*(?:\[|\.)/.test(s)) return false;
  if (/^`/.test(s)) {
    const parts = [...s.matchAll(/\$\{([^}]*)\}/g)].map((m) => m[1]);
    return parts.some((e) => !CLEAN.test(e) && !/^\s*(?:[\d.]+|[A-Z_][A-Z0-9_]*|\w+\.length|\w+\.toFixed\([^)]*\)|Number\([^)]*\))\s*$/.test(e));
  }
  return !cleanedVar(t, s);
};

export default {
  id: 'unsafe-html',
  category: 'security',
  severity: 'medium',
  run(h) {
    const out = [];
    for (const p of projectFiles(h)) {
      const f = familyOf(p);
      const e = extOf(p);
      if (!['js', 'sfc', 'py', 'tpl', 'php'].includes(f)) continue;
      const t = stripped(h, p);
      const add = (idx, how) => out.push({ file: p, line: lineOf(h, p, idx), params: { how } });
      if (f === 'js' || f === 'sfc') {
        for (const m of t.matchAll(/dangerouslySetInnerHTML\s*=\s*\{\s*\{\s*__html\s*:\s*/g)) {
          const rest = t.slice(m.index + m[0].length, m.index + m[0].length + 400);
          const v = /^([\s\S]*?)\s*\}\s*\}/.exec(rest)?.[1] ?? '';
          // <style> blocks built from the app's own theme config (shadcn charts and similar)
          if (/<style\b[^<>]*$/.test(t.slice(Math.max(0, m.index - 200), m.index))) continue;
          if (unsafeValue(t, v)) add(m.index, 'dangerouslySetInnerHTML');
        }
        for (const m of t.matchAll(/\.(innerHTML|outerHTML)\s*\+?=\s*([^;\n]+)/g)) if (unsafeValue(t, m[2])) add(m.index, m[1]);
        for (const m of t.matchAll(/\.insertAdjacentHTML\s*\(\s*[^,]+,\s*([^;\n]+)\)/g)) if (unsafeValue(t, m[1])) add(m.index, 'insertAdjacentHTML');
        for (const m of t.matchAll(/\bdocument\.write(?:ln)?\s*\(\s*([^;\n]+)\)/g)) if (unsafeValue(t, m[1])) add(m.index, 'document.write');
      }
      if (e === '.vue' || (f === 'tpl' && /v-html/.test(t))) {
        for (const m of t.matchAll(/\bv-html\s*=\s*"([^"]*)"/g)) if (!CLEAN.test(m[1]) && !isPlainLiteral(m[1]) && !cleanedVar(t, m[1])) add(m.index, 'v-html');
      }
      if (e === '.svelte') {
        for (const m of t.matchAll(/\{@html\s+([^}]+)\}/g)) if (!CLEAN.test(m[1]) && !isPlainLiteral(m[1]) && !cleanedVar(t, m[1])) add(m.index, '{@html}');
      }
      if (f === 'tpl' || e === '.blade.php') {
        for (const m of t.matchAll(/\{\{\s*([\w.]+)((?:\s*\|\s*\w+(?::[^|}]+)?)*)\s*\}\}/g)) {
          const filters = m[2];
          if (OWN_MARKUP.test(m[1]) || /html/i.test(m[1])) continue;      // prepared markup the app builds itself
          if (/\|\s*safe\b/.test(filters) && !/\|\s*(escape|bleach|sanitize|striptags|json_script)\b/.test(filters)) add(m.index, '|safe');
        }
        for (const m of t.matchAll(/\{!!\s*([\s\S]*?)\s*!!\}/g)) {
          const expr = m[1].trim();
          if (!/^\$[\w]+(?:->\w+|\[['"]?\w+['"]?\])*$/.test(expr)) continue;
          // the loop variable of a list written out in the same template is not user input
          if (OWN_MARKUP.test(expr) || /html/i.test(expr)) continue;     // prepared markup the app builds itself
          // Blade raw output is mostly markup the app prepares (slots, actions, icons); only names that
          // suggest something a user wrote are worth a warning
          const last = (/(\w+)['"]?\]?$/.exec(expr) || [, ''])[1];
          if (!/comment|bio|message|review|note|desc|content|body|text|about|reply|post|answer|question|feedback|title|name|address|summary|signature|caption/i.test(last)) continue;
          if (/^(rich|rendered|safe|clean|formatted|parsed|compiled|sanitized|purified|markdown)/i.test(last)) continue;
          if (/<style\b(?![\s\S]*<\/style>)/i.test(t.slice(Math.max(0, m.index - 2000), m.index))) continue;
          const root = /^\$(\w+)/.exec(expr)[1];
          if (/@foreach\s*\(\s*\[/.test(t) && new RegExp(`as\\s+(?:\\$\\w+\\s*=>\\s*)?\\$${root}\\b`).test(t)) continue;
          add(m.index, '{!! !!}');
        }
      }
      if (f === 'py') {
        for (const m of t.matchAll(/\bmark_safe\s*\(\s*([^)\n]*)/g)) {
          const a = m[1].trim();
          if (!a || isPlainLiteral(a) || CLEAN.test(a) || /format_html|render_to_string|json\.dumps/.test(a)) continue;
          add(m.index, 'mark_safe');
        }
      }
    }
    return unsuppressed(h, out);
  },
};
