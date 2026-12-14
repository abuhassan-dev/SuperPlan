// A real .env file (not an example/template) with filled-in secret values is part of the project files.
import { textOf, isRealEnvFile, isPlaceholder, isSkipped, baseName } from './_shared.mjs';

const SECRET_NAME = /SECRET|PASSWORD|PASSWD|PASSPHRASE|TOKEN|PRIVATE|API_?KEY|ACCESS_?KEY|SERVICE_ROLE|CREDENTIAL|AUTH_KEY|SIGNING_KEY|ENCRYPTION_KEY|MASTER_KEY|WEBHOOK_KEY|(^|_)DSN$|DATABASE_URL|DB_URL|MONGO(DB)?_URI|REDIS_URL/i;
const PUBLIC_PREFIX = /^(NEXT_PUBLIC|VITE|REACT_APP|EXPO_PUBLIC|PUBLIC|NUXT_PUBLIC|GATSBY)_/;
const LOCAL = /@(localhost|127\.0\.0\.1|0\.0\.0\.0|db|postgres|mysql|mongo|redis|host\.docker\.internal)(:\d+)?\//i;

export function envSecrets(text) {
  const found = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.]*)\s*=\s*(.*)$/.exec(lines[i]);
    if (!m) continue;
    const name = m[1];
    let value = m[2].trim();
    if (/^["']/.test(value)) value = value.replace(/^(["'])(.*?)\1.*$/, '$2');
    else value = value.replace(/\s+#.*$/, '');
    if (!SECRET_NAME.test(name) || (PUBLIC_PREFIX.test(name) && !/SECRET|PRIVATE|SERVICE_ROLE|PASSWORD/.test(name))) continue;
    if (!value || value.length < 6 || isPlaceholder(value) || /^\$\{?\w+\}?$/.test(value)) continue;
    if (/URL|URI|DSN/.test(name)) {
      if (!/:\/\/[^:/@\s]+:[^@\s]+@/.test(value) || LOCAL.test(value)) continue;
      const pass = /:\/\/[^:/@\s]+:([^@\s]+)@/.exec(value)[1];
      if (isPlaceholder(pass) || /^(postgres|password|root|mysql|admin|secret|pass)$/i.test(pass)) continue;
    }
    found.push({ name, line: i + 1 });
  }
  return found;
}

export default {
  id: 'env-file-committed',
  category: 'security',
  severity: 'high',
  run(h) {
    const out = [];
    for (const p of h.ctx.paths) {
      if (!isRealEnvFile(p)) continue;
      if (isSkipped(p) && !/^\.env/.test(baseName(p))) continue;
      if (/(^|\/)(tests?|__tests__|fixtures?|examples?|samples?|docs?)\//i.test(p)) continue;
      const found = envSecrets(textOf(h, p));
      if (!found.length) continue;
      out.push({ file: p, line: found[0].line, params: { count: found.length }, evidence: found.slice(0, 5).map((f) => f.name).join(', ') });
    }
    return out;
  },
};
