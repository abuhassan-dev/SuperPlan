// Files that should never be shared are not ignored by git: env files, installed packages, keys.
//
// Variant codes (params.variant, also in params.what):
//   env-not-ignored   env files are used but .gitignore does not cover .env
//   node-modules      the node_modules folder is part of the project files
//   key-file          a signing key, keystore or service-account file is part of the project files
import { baseName, textOf, isRealEnvFile, codeFiles, stripped, memo } from './_shared.mjs';

/** Very small .gitignore matcher for one path. */
function ignored(patterns, p) {
  let hit = false;
  const b = baseName(p);
  for (let raw of patterns) {
    let neg = false;
    if (raw.startsWith('!')) { neg = true; raw = raw.slice(1); }
    let pat = raw.replace(/\/$/, '');
    const anchored = pat.startsWith('/') || pat.slice(0, -1).includes('/');
    pat = pat.replace(/^\//, '').replace(/^\*\*\//, '');
    const re = new RegExp('^' + pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\u0000/g, '.*') + '$');
    const match = anchored ? re.test(p) : re.test(b) || p.split('/').some((seg) => re.test(seg));
    if (match) hit = !neg;
  }
  return hit;
}

const KEY_FILE = /\.(jks|p12|pfx)$|(^|\/)(?!debug\.)[^/]*\.keystore$|(^|\/)serviceAccount(Key)?[^/]*\.json$|firebase-adminsdk[^/]*\.json$|(^|\/)(id_rsa|id_ed25519|id_ecdsa)$/i;

export default {
  id: 'gitignore-gaps',
  category: 'security',
  severity: 'medium',
  variants: ['env-not-ignored', 'node-modules', 'key-file'],
  run(h) {
    const out = [];
    const all = h.ctx.all;
    const gitignore = h.ctx.exists('.gitignore') ? textOf(h, '.gitignore') : null;
    const patterns = (gitignore || '').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
    const hasManifest = ['package.json', 'pyproject.toml', 'requirements.txt', 'composer.json', 'Gemfile', 'go.mod', 'pubspec.yaml'].some((f) => h.ctx.exists(f));

    // env files: one that is present (git lists it, so it is not ignored) or dotenv used with no rule for ".env"
    if (gitignore != null || hasManifest) {
      const present = all.filter((p) => isRealEnvFile(p) && !/(^|\/)(tests?|fixtures?|examples?|docs?)\//.test(p));
      const usesDotenv = memo(h, 'usesDotenv', () => codeFiles(h).some((p) => /\bdotenv\b|load_dotenv|godotenv|DotNetEnv|Dotenv\\|flutter_dotenv|envied/.test(stripped(h, p))));
      if (present.length) {
        const p = present.find((q) => !ignored(patterns, q)) || null;
        if (p) out.push({ file: p, line: null, params: { what: 'env-not-ignored', variant: 'env-not-ignored' } });
      } else if (usesDotenv && !ignored(patterns, '.env')) {
        out.push({ file: '.gitignore', line: null, params: { what: 'env-not-ignored', variant: 'env-not-ignored' } });
      }
    }
    const nm = all.find((p) => /(^|\/)node_modules\//.test(p));
    if (nm) out.push({ file: nm.slice(0, nm.indexOf('node_modules/') + 'node_modules'.length), line: null, params: { what: 'node-modules', variant: 'node-modules' }, severity: 'low' });
    const keys = all.filter((p) => KEY_FILE.test(p) && !/(^|\/)(tests?|fixtures?|examples?|docs?|__MACOSX)\/|(^|\/)\._[^/]*$/.test(p));
    for (const p of h.ctx.paths) {
      if (/\.(pem|key)$/i.test(p) && !/(^|\/)(tests?|fixtures?|examples?|docs?)\//.test(p) && /PRIVATE KEY-----/.test(textOf(h, p))) keys.push(p);
    }
    for (const p of keys.slice(0, 10)) {
      if (/\.json$/.test(p) && h.ctx.has(p) && !/"private_key"\s*:\s*"-----BEGIN/.test(textOf(h, p))) continue;
      out.push({ file: p, line: null, params: { what: 'key-file', variant: 'key-file' }, severity: 'high' });
    }
    return out;
  },
};
