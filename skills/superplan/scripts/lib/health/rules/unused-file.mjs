// A code file nothing uses: not imported, not an entry point, no endpoints or screens, and not a file
// a framework loads by convention. Only for languages where files import each other by path
// (JS/TS, Vue/Svelte/Astro, Python, Dart), and only when those imports resolve in this project —
// otherwise every file would look unused.
import { importerGraph, memo, baseName, dirName, extOf, textOf, isSkipped } from './_shared.mjs';

const PATH_IMPORT_EXT = new Set(['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts', '.vue', '.svelte', '.astro', '.py', '.dart']);

const ENTRY_NAMES = /^(index|main|app|App|server|manage|wsgi|asgi|cli|setup|conftest|config|settings|urls|admin|apps|models|views|tasks|signals|receivers|celery|routing|consumers|__init__|__main__|env|gunicorn\.conf|vite-env|global|globals|polyfills?|instrumentation|sw|service-worker|serviceWorker|worker|preload|background|content|popup|options|jest\.setup|setupTests|setup-tests|vitest\.setup|registerServiceWorker|reportWebVitals|root|entry\.client|entry\.server|hooks\.server|hooks\.client|hooks|middleware|_app|_document|_error|404|500|error|not-found|loading|layout|page|template|default|route|head|global-error|sitemap|robots|manifest|icon|apple-icon|opengraph-image|twitter-image|firebase_options|generated_plugin_registrant|extension|prefs)$/;
const CONVENTION_DIR = /(^|\/)(pages|routes|app\/routes|migrations|alembic|versions|seeds?|seeders|scripts|bin|commands|management\/commands|templatetags|controllers|models|jobs|mailers|policies|providers|middleware|middlewares|listeners|observers|events|notifications|console|database|plugins|layouts|server\/api|server\/routes|server\/middleware|server\/plugins|functions|netlify\/functions|api|supabase\/functions|cron|crons|workers|lambdas?|handlers|fixtures|stories|\.storybook|e2e|\.github|tools|benchmarks?|examples?|docs?)\//;

const DYNAMIC = /import\.meta\.glob|require\.context|importlib\.import_module|__import__\s*\(|autodiscover|readdirSync\s*\(\s*__dirname/;

function nuxtLike(h) {
  return memo(h, 'autoImports', () => h.ctx.paths.some((p) => /(^|\/)nuxt\.config\.[cm]?[jt]s$/.test(p))
    || h.ctx.paths.some((p) => /(^|\/)(vite|vue)\.config\.[cm]?[jt]s$/.test(p) && /unplugin-vue-components|unplugin-auto-import|Components\s*\(/.test(textOf(h, p))));
}

function expoRouter(h) {
  return memo(h, 'expoRouter', () => h.ctx.paths.some((p) => baseName(p) === 'package.json' && /"expo-router"/.test(textOf(h, p))));
}

/** Text of every file that can name another file as an entry point. */
function referenceText(h) {
  return memo(h, 'refText', () => h.ctx.paths
    .filter((p) => /^(package\.json|pyproject\.toml|setup\.py|setup\.cfg|Makefile|Procfile|Dockerfile[^/]*|docker-compose[^/]*|[^/]*\.ya?ml|[^/]*\.toml|[^/]*\.html?|manifest\.json|app\.json|angular\.json|nest-cli\.json|tsconfig[^/]*\.json|vercel\.json|netlify\.toml|serverless\.[^/]*|[^/]*\.config\.[cm]?[jt]s|[^/]*rc\.[cm]?js|\.[^/]*rc(\.json)?|tox\.ini|pytest\.ini|alembic\.ini|justfile|Taskfile[^/]*|ecosystem\.config\.[^/]*|pubspec\.yaml)$/i.test(baseName(p)))
    .map((p) => textOf(h, p))
    .join('\n'));
}

/** Languages whose imports actually resolve to project files here (at least 3 resolved edges into them). */
function resolvedLangs(h) {
  return memo(h, 'resolvedLangs', () => {
    const count = new Map();
    for (const [to, from] of importerGraph(h)) {
      const lang = h.file(to)?.lang;
      if (lang) count.set(lang, (count.get(lang) || 0) + from.size);
    }
    return new Set([...count].filter(([, n]) => n >= 3).map(([l]) => l));
  });
}

/** The file's name appears in some other code file (e.g. path.join(__dirname, 'preload.js')). */
function namedInCode(h, p) {
  const b = baseName(p);
  if (b.replace(/\.[^.]+$/, '').length < 4) return false;
  const all = memo(h, 'allCodeText', () => h.files.filter((f) => f.category === 'code').map((f) => (h.ctx.read(f.path) || '').slice(0, 200000)).join('\n'));
  let from = 0;
  for (;;) {
    const i = all.indexOf(b, from);
    if (i < 0) return false;
    if (!/[\w-]/.test(all[i - 1] || '') && !/[\w-]/.test(all[i + b.length] || '')) return true;
    from = i + 1;
  }
}

function referencedByName(h, p) {
  const refs = referenceText(h);
  if (refs.includes(p)) return true;
  const b = baseName(p);
  if (refs.includes(b)) return true;
  const stem = b.replace(/\.[^.]+$/, '');
  return stem.length > 3 && new RegExp(`[/'"\\s]${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.(?:js|mjs|cjs|py)\\b`).test(refs);
}

export default {
  id: 'unused-file',
  category: 'structure',
  severity: 'info',
  run(h) {
    const langs = resolvedLangs(h);
    if (!langs.size) return [];
    const inn = importerGraph(h);
    const entry = new Set(h.entrypoints || []);
    const auto = nuxtLike(h);
    const expo = expoRouter(h);
    const out = [];
    for (const f of h.files) {
      const p = f.path;
      if (f.category !== 'code' || !f.lang || !langs.has(f.lang)) continue;
      const ext = extOf(p);
      if (!PATH_IMPORT_EXT.has(ext) || isSkipped(p)) continue;
      if (inn.get(p)?.size || h.importersOf(p).length) continue;
      if (f.routes?.length || f.screens?.length || entry.has(p)) continue;
      const stem = baseName(p).replace(/\.[^.]+$/, '').replace(/^\+/, '');
      if (ENTRY_NAMES.test(stem) || /[-._](entry|worker|main|server|cli)$/i.test(stem) || baseName(p).startsWith('+') || /\.(config|setup|d|stories|story|test|spec|server|client|worker|entry)\.[cm]?[jt]sx?$/.test(baseName(p))) continue;
      if (CONVENTION_DIR.test(p) || /(^|\/)components\/ui\//.test(p)) continue;   // generated UI kits (shadcn) ship unused parts
      if (/(^|\/)app\//.test(p) && (expo || /(^|\/)app\/.*\/(page|layout|route|loading|error|template|default|not-found)\.[jt]sx?$/.test(p))) continue;
      if (auto && /(^|\/)(components|composables|utils|stores|layouts|plugins|middleware|server)\//.test(p)) continue;
      if (/(^|\/)src\/routes\//.test(p) || /(^|\/)src\/pages\//.test(p)) continue;
      if (f.facts?.unity || f.facts?.entry || f.facts?.entrypoint) continue;
      const text = textOf(h, p);
      if (ext === '.dart' && (/\bvoid\s+main\s*\(|^\s*main\s*\(/m.test(text) || /^\s*part\s+of\b/m.test(text) || /\.(g|freezed|gr|config)\.dart$/.test(p))) continue;
      if (ext === '.py' && /if\s+__name__\s*==\s*['"]__main__['"]/.test(text)) continue;
      if (/^#!/.test(text)) continue;
      if (/process\.argv|require\.main\s*===\s*module|import\.meta\.main|import\.meta\.url\s*===|new\s+Worker\s*\(|self\.addEventListener|addEventListener\(\s*['"](?:install|fetch|message)['"]/.test(text)) continue;
      if (/^\s*(?:void\s+|await\s+)?(?:main|run|start|init|bootstrap|cli)\s*\([^)]*\)\s*(?:\.(?:then|catch)\([\s\S]*\))?\s*;?\s*$/m.test(text.slice(-400))) continue;   // a script that runs itself
      if (namedInCode(h, p)) continue;
      if (referencedByName(h, p)) continue;
      // something in the same folder loads files dynamically (glob imports, require.context, importlib)
      const dir = dirName(p);
      if (memo(h, 'dynLoad:' + dir, () => h.ctx.inDir(dir).some((q) => DYNAMIC.test((h.ctx.read(q) || '').slice(0, 20000))))) continue;
      out.push({ file: p, line: null, params: {} });
    }
    return out;
  },
};
