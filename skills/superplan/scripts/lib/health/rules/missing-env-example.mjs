// The code needs several settings from environment variables, but nothing lists them (no
// .env.example and no README section), so nobody can set the project up again without reading code.
import { codeFiles, stripped, lineOf, baseName, COMMON_ENV, isSkipped, textOf } from './_shared.mjs';

const READS = [
  /\bprocess\.env\.([A-Z][A-Z0-9_]{2,})\b/g,
  /\bprocess\.env\[\s*['"]([A-Z][A-Z0-9_]{2,})['"]\s*\]/g,
  /\bimport\.meta\.env\.([A-Z][A-Z0-9_]{2,})\b/g,
  /\bDeno\.env\.get\(\s*['"]([A-Z][A-Z0-9_]{2,})['"]/g,
  /\bos\.environ(?:\.get)?\s*[[(]\s*['"]([A-Z][A-Z0-9_]{2,})['"]/g,
  /\bos\.getenv\(\s*['"]([A-Z][A-Z0-9_]{2,})['"]/g,
  /\benv(?:\.str|\.int|\.bool)?\(\s*['"]([A-Z][A-Z0-9_]{2,})['"]/g,
  /\bENV(?:\.fetch\(|\[)\s*['"]([A-Z][A-Z0-9_]{2,})['"]/g,
  /\bgetenv\(\s*['"]([A-Z][A-Z0-9_]{2,})['"]/g,
  /\bEnvironment\.GetEnvironmentVariable\(\s*"([A-Z][A-Z0-9_]{2,})"/g,
  /\bPlatform\.environment\[\s*['"]([A-Z][A-Z0-9_]{2,})['"]/g,
  /\bdotenv\.env\[\s*['"]([A-Z][A-Z0-9_]{2,})['"]/g,
  /\bos\.(?:Getenv|LookupEnv)\(\s*"([A-Z][A-Z0-9_]{2,})"/g,
  /\b(?:std::)?env::var\(\s*"([A-Z][A-Z0-9_]{2,})"/g,
  /\bSystem\.getenv\(\s*"([A-Z][A-Z0-9_]{2,})"/g,
];
const EXAMPLE = /^\.env[\w.-]*\.(example|sample|template|tmpl|dist|defaults?)$|^\.env\.(example|sample|template|dist|defaults?)(\.[\w.-]+)?$|^(example|sample)\.env$|^env\.(example|sample|template)$|^\.?env\.example\.\w+$/i;
const DOCS = /^(README|SETUP|INSTALL|CONTRIBUTING|DEPLOY(MENT)?|CONFIGURATION|ENV(IRONMENT)?)[^/]*\.(md|mdx|rst|txt)$|^(docker-compose[^/]*\.ya?ml|app\.json|render\.ya?ml|fly\.toml|railway\.(json|toml)|vercel\.json|netlify\.toml|serverless\.ya?ml|\.env\.schema|env\.d\.ts|env\.(ts|js|mjs)|config\.schema\.json)$/i;

export default {
  id: 'missing-env-example',
  category: 'quality',
  severity: 'info',
  run(h) {
    if (h.ctx.all.some((p) => EXAMPLE.test(baseName(p)))) return [];
    const names = new Map(); // name -> { file, line }
    for (const p of codeFiles(h)) {
      const t = stripped(h, p);
      if (!/env|ENV|getenv|Environment/.test(t)) continue;
      const hits = [];
      for (const re of READS) {
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(t))) hits.push([m.index, m[1]]);
      }
      hits.sort((a, b) => a[0] - b[0]);
      for (const [idx, n] of hits) {
        if (COMMON_ENV.has(n) || /^(npm_|VERCEL_|NETLIFY_|GITHUB_|CI_|RUNNER_)/.test(n) || names.has(n)) continue;
        names.set(n, { file: p, line: lineOf(h, p, idx) });
      }
    }
    if (names.size < 5) return [];
    const list = [...names.keys()];
    const docs = h.ctx.paths.filter((p) => DOCS.test(baseName(p)) && !/(^|\/)(node_modules|vendor)\//.test(p)).map((p) => textOf(h, p)).join('\n');
    // a validated env schema (zod / t3-env / envalid / pydantic settings) lists them too
    const schema = codeFiles(h).some((p) => /createEnv\s*\(|cleanEnv\s*\(|z\.object\([\s\S]{0,200}process\.env|BaseSettings\b|envSchema/.test(stripped(h, p)));
    const named = list.filter((n) => docs.includes(n)).length;
    if (schema || named >= Math.ceil(list.length / 2)) return [];
    const first = [...names.values()].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)[0];
    if (isSkipped(first.file)) return [];
    return [{ file: first.file, line: first.line, params: { count: list.length, names: list.slice(0, 6).join(', ') + (list.length > 6 ? '…' : '') } }];
  },
};
