// A secret handed to the browser (or the phone app): a variable with a "public" prefix whose name says
// it is secret, or a server-only key (Supabase service_role, Stripe secret key) used in client code.
//
// Variant codes (params.variant):
//   public-prefix   NEXT_PUBLIC_/VITE_/REACT_APP_/… variable with a secret-sounding name
//   client-code     a server-only key referenced from code that runs in the browser or app
import { textOf, stripped, lineOf, codeFiles, isAnyEnvFile, isClientFile, isSkipped } from './_shared.mjs';

const PREFIX = '(?:NEXT_PUBLIC|VITE|REACT_APP|EXPO_PUBLIC|NUXT_PUBLIC|PUBLIC|GATSBY)_';
const secretName = (name) => {
  const rest = name.replace(new RegExp('^' + PREFIX), '');
  const parts = rest.split('_');
  return /SECRET|PRIVATE|PASSWORD|PASSWD|SERVICE_?ROLE/.test(rest) || parts.includes('SK');
};
const ENV_LINE = new RegExp(`^\\s*(?:export\\s+)?(${PREFIX}[A-Z0-9_]+)\\s*=`, 'gm');
const CODE_REF = new RegExp(`(?:process\\.env|import\\.meta\\.env)\\.(${PREFIX}[A-Z0-9_]+)|(?:process\\.env|import\\.meta\\.env)\\[\\s*['"](${PREFIX}[A-Z0-9_]+)['"]\\s*\\]`, 'g');
const SVELTE_PUBLIC = /import\s*\{([^}]+)\}\s*from\s*['"]\$env\/(?:static|dynamic)\/public['"]/g;
const SERVER_KEY = /\b(SUPABASE_SERVICE_ROLE(?:_KEY)?|SERVICE_ROLE_KEY|serviceRoleKey|service_role_key|supabaseServiceRole(?:Key)?|STRIPE_SECRET(?:_KEY)?|stripeSecretKey|stripe_secret_key)\b/g;

export default {
  id: 'secret-in-browser',
  category: 'security',
  severity: 'high',
  variants: ['public-prefix', 'client-code'],
  run(h) {
    const out = [];
    const reported = new Set();
    const add = (file, line, name, variant) => {
      if (reported.has(name)) return;
      reported.add(name);
      out.push({ file, line, params: { name, variant } });
    };
    for (const p of h.ctx.paths) {
      if (!isAnyEnvFile(p) || /(^|\/)(tests?|fixtures?|examples?|docs?)\//.test(p)) continue;
      const t = stripped(h, p);
      ENV_LINE.lastIndex = 0;
      let m;
      while ((m = ENV_LINE.exec(t))) if (secretName(m[1])) add(p, lineOf(h, p, m.index), m[1], 'public-prefix');
    }
    for (const p of codeFiles(h)) {
      const t = stripped(h, p);
      if (t.includes('_')) {
        CODE_REF.lastIndex = 0;
        let m;
        while ((m = CODE_REF.exec(t))) {
          const name = m[1] || m[2];
          if (secretName(name)) add(p, lineOf(h, p, m.index), name, 'public-prefix');
        }
        SVELTE_PUBLIC.lastIndex = 0;
        while ((m = SVELTE_PUBLIC.exec(t))) {
          for (const raw of m[1].split(',')) {
            const name = raw.trim().split(/\s+as\s+/)[0];
            if (/^PUBLIC_/.test(name) && secretName(name)) add(p, lineOf(h, p, m.index), name, 'public-prefix');
          }
        }
      }
      if (isSkipped(p) || !isClientFile(h, p)) continue;
      SERVER_KEY.lastIndex = 0;
      const k = SERVER_KEY.exec(t);
      if (k && !reported.has('client:' + p)) {
        reported.add('client:' + p);
        out.push({ file: p, line: lineOf(h, p, k.index), params: { name: k[1], variant: 'client-code' } });
      }
    }
    return out;
  },
};
