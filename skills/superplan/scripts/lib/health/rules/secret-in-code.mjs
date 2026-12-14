// A live provider key or a high-entropy password/token literal written into a file.
// Env files are left to env-file-committed, private-key files (*.pem, *.key) to gitignore-gaps.
//
// Variant codes (params.variant):
//   service-key     a key whose shape identifies the service (Stripe, AWS, GitHub, OpenAI, …)
//   password-like   a password/secret/token variable set to a random-looking literal
import { isClientFile, projectFiles, textOf, stripped, lineOf, isPlaceholder, looksRandom, isAnyEnvFile, extOf, baseName, mask, unsuppressed } from './_shared.mjs';

const PROVIDERS = [
  { provider: 'Stripe', re: /\b(?:sk|rk)_live_[0-9A-Za-z]{20,}\b/g },
  { provider: 'AWS', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { provider: 'Google', re: /\bAIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])/g, severity: 'medium', google: true },
  { provider: 'GitHub', re: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})\b/g },
  { provider: 'Slack', re: /\bxox[baprs]-[0-9A-Za-z-]{10,}/g },
  { provider: 'Anthropic', re: /\bsk-ant-[A-Za-z0-9_-]{32,}/g },
  { provider: 'OpenAI', re: /\bsk-(?!ant-)(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{32,}/g, mixed: true },
  { provider: 'SendGrid', re: /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\b/g },
  { provider: 'Twilio', re: /\bSK[0-9a-f]{32}\b/g },
  { provider: 'Supabase', re: /\beyJ[A-Za-z0-9_-]{10,}\.(eyJ[A-Za-z0-9_-]{10,})\.[A-Za-z0-9_-]{10,}/g, jwt: true },
  { provider: 'Private key', re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED |PGP )?PRIVATE KEY(?: BLOCK)?-----(?:\s|\\n|\\r)*[A-Za-z0-9+/=]{40,}/g, pem: true },
];

const GENERIC = /(?<![\w-])["']?([A-Za-z_][\w-]*?(?:password|passwd|passphrase|secret|token|api_?key|apikey|access_?key|private_?key|client_?secret|auth_?key)[\w-]*)["']?\s*(?:=>|:=|[:=])\s*["'`]([^"'`\s\\]{12,200})["'`]/gi;
const NOT_SECRET_NAME = /csrf|xsrf|^_token$|url|uri|endpoint|name|field|label|path|header|type|length|placeholder|hint|message|text|prompt|route|event|regex|pattern|format|column|input|param|prefix|cookie|storage|id$|_id|count|expir|ttl|policy|mode|version|algorithm|alg$|validator|rule|error|reset/i;

// cheap pre-checks so most files skip the detailed patterns
const SHAPES = /sk_live_|rk_live_|AKIA|ASIA|AIza|gh[pousr]_|github_pat_|xox[baprs]-|sk-|SG\.|SK[0-9a-f]{32}|eyJ|PRIVATE KEY/;
const SECRET_WORD = /password|passwd|passphrase|secret|token|api_?key|apikey|access_?key|private_?key|auth_?key/i;

const FIREBASE_CONTEXT = /authDomain|firebaseConfig|firebase_options|projectId|storageBucket|messagingSenderId|google_api_key|"api_key"\s*:\s*\[/;

function jwtRole(seg) {
  try { return JSON.parse(Buffer.from(seg.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')).role || null; } catch { return null; }
}

function nameNear(line, value) {
  const at = line.indexOf(value.slice(0, 12));
  const before = at > 0 ? line.slice(0, at) : line;
  const m = /["']?([A-Za-z_][\w.-]*)["']?\s*(?:=>|:=|[:=]|\()\s*["'`]?[^"'`]*$/.exec(before);
  return m ? m[1].split('.').pop() : null;
}

export default {
  id: 'secret-in-code',
  category: 'security',
  severity: 'high',
  variants: ['service-key', 'password-like'],
  run(h) {
    const out = [];
    for (const p of projectFiles(h)) {
      if (isAnyEnvFile(p) || /^\.(pem|key|p12|pfx|crt|cer|pub)$/.test(extOf(p))) continue;
      const raw = textOf(h, p);
      if (!raw) continue;
      if (/\.json$/.test(p) && /"type"\s*:\s*"service_account"/.test(raw)) continue;   // left to gitignore-gaps (key-file)
      const anyShape = SHAPES.test(raw);
      const googleOk = anyShape && (/\.(xml|plist|json|dart|swift|kt|java|html?|vue|svelte|jsx|tsx)$/.test(p) || isClientFile(h, p) || FIREBASE_CONTEXT.test(raw) || /maps|geo\.API_KEY|places|youtube/i.test(raw));
      const lines = anyShape ? raw.split('\n') : [];
      for (const pr of anyShape ? PROVIDERS : []) {
        if (pr.google && googleOk) continue;
        pr.re.lastIndex = 0;
        let m;
        while ((m = pr.re.exec(raw))) {
          const value = m[0];
          if (isPlaceholder(value) && !pr.pem) continue;
          if (pr.mixed && !(/[0-9]/.test(value) && /[A-Z]/.test(value) && /[a-z]/.test(value))) continue;
          if (pr.jwt && jwtRole(m[1]) !== 'service_role') continue;
          const line = lineOf(h, p, m.index);
          const name = pr.pem ? 'PRIVATE KEY' : (nameNear(lines[line - 1] || '', value) || pr.provider);
          out.push({ file: p, line, params: { name, provider: pr.provider, variant: 'service-key' }, evidence: mask(value), ...(pr.severity ? { severity: pr.severity } : {}) });
        }
      }
      // name = "random-looking literal" — comments are left out here, they are usually examples
      if (/\.(json|lock|svg|xml|plist|html?|css|scss)$/.test(baseName(p)) && !/(^|\/)(appsettings[^/]*|config[^/]*|secrets?[^/]*|credentials[^/]*)\.json$/i.test(p)) continue;
      if (!SECRET_WORD.test(raw)) continue;
      const st = stripped(h, p);
      GENERIC.lastIndex = 0;
      let g;
      while ((g = GENERIC.exec(st))) {
        const [, name, value] = g;
        if (NOT_SECRET_NAME.test(name) || isPlaceholder(value) || !looksRandom(value, 16)) continue;
        if (/^(sk|pk|rk)_test_|^pk_live_|^pk\./.test(value)) continue;
        if (/^eyJ/.test(value)) continue; // JWTs: only the service_role shape above is a secret we can be sure of
        if (/[|,:/]/.test(value)) continue;   // validation rules, lists, paths
        if (/[$%{}]/.test(value) || /process\.env|os\.environ|getenv/i.test(value)) continue;
        out.push({ file: p, line: lineOf(h, p, g.index), params: { name, provider: 'generic', variant: 'password-like' }, evidence: mask(value), severity: 'medium' });
      }
    }
    // A value matched by a provider pattern and the generic one on the same line: keep the provider.
    const seen = new Set();
    return unsuppressed(h, out).filter((f) => {
      const k = `${f.file}:${f.line}:${f.evidence}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  },
};
