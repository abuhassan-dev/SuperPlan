# SuperPlan internals: the contracts between its parts

Zero dependencies, Node 18+, ES modules. Scripts never run or import the code they map: files are read as text only.
Pattern matching, not compiling: prefer catching the common shapes well over handling every edge.

```
scripts/scan.mjs      walk files -> run extractors -> resolve imports -> link -> superplan/.cache/scan.json
scripts/build.mjs     scan.json + architecture.json + descriptions/ -> health -> graph.json + index.html
scripts/lib/lang/*.mjs            one extractor per language (auto-loaded)
scripts/lib/health/rules/*.mjs    one health rule per file (auto-loaded)
locales/<code>/*.json             words shown to people, one folder per language
```

## The context object (`ctx`)

Built by `lib/context.mjs`. Tests use `memoryContext({ 'src/a.js': '…text…' })`.

| member | meaning |
|---|---|
| `ctx.paths` | every readable text file: posix, relative to the root, sorted |
| `ctx.has(p)` | is `p` in `paths` |
| `ctx.exists(p)` / `ctx.all` | any file at all, including binary and oversized ones (lockfiles, images) |
| `ctx.read(p)` | file text or `null`; cached; BOM stripped |
| `ctx.json(p)` | parsed JSON (comments and trailing commas tolerated) or `null` |
| `ctx.byBase(name)` | paths whose basename without extension is `name` |
| `ctx.inDir(dir)` | paths directly inside `dir` (`''` is the root) |
| `ctx.nearest(from, name)` | nearest file called `name` beside `from` or in a folder above it |
| `ctx.firstExisting([…])` | first path in the list that exists, or `null` |
| `ctx.join(...parts)` | normalised posix join (`null` if it escapes the root) |
| `ctx.dirname(p)` | folder of `p` |

## Language extractors: `scripts/lib/lang/<id>.mjs`

```js
export default {
  id: 'python',                 // also the value of file.lang
  exts: ['.py'],                // lowercase, with the dot; the longest match wins ('.blade.php' beats '.php')
  filenames: [],                // optional exact basenames ('Gemfile', 'serverless.yml')

  // Required. Pure: reads only through ctx. Must not throw on odd input (the runner also guards).
  extract(file, ctx) {          // file = { path, text, lang }
    return { imports, exports, routes, requests, screens, facts };   // every key optional
  },

  // Optional. Turn an import spec into a project file or an outside package.
  resolve(spec, fromPath, ctx) { return { file: 'src/x.py' } /* or { pkg: 'pypi:flask' } or null */; },

  // Optional. Runs once after every file of this language is extracted and its imports resolved.
  // For cross-file facts: router prefixes and mounts, blueprints, route files loaded inside a group.
  // Mutate the records in place. `files` holds only this extractor's files; `all` holds every scanned file.
  link(files, ctx, all) {},
};
```

Records (lines are 1-based):

| record | shape |
|---|---|
| import | `{ spec, line, kind? }`: `kind` is `'import'` (default), `'dynamic'` or `'include'`. scan.mjs adds `to` (a file path) or `pkg` |
| export | `{ name, kind, line, doc? }`: `kind` is one of `function class const type component hook default`; `doc` is the first sentence of the doc comment |
| route | `{ method, path, line, handler?, auth, framework }`: `method` is uppercase (`GET POST PUT PATCH DELETE ANY CALL WS`); `path` goes through `normRoute()`; `auth` is `true` (a sign-in check is visible), `false` (clearly none) or `null` (can't tell) |
| request | `{ method, url, line, client? }`: `url` is as written, with interpolations turned into `:param`; a full URL keeps its host (`https://api.stripe.com/v1/charges`) |
| screen | `{ route, name, line, framework }`: a page a person can open |
| facts | free-form; the keys in use are `frameworks: string[]` and `error` |

Package ids are prefixed by ecosystem: `npm:` `pypi:` `go:` `cargo:` `maven:` `nuget:` `composer:` `gem:` `pub:` `swiftpm:`.

Helpers in `lib/util.mjs`: `normRoute(raw)`, `joinRoute(...parts)`, `lineAt(text, index)`, `scanAll(text, regex)` (yields `[match, line]`), `mask(value)`, `hash(text)`.

`normRoute` makes every framework's spelling the same: `/users/<int:id>`, `/users/{id}`, `/users/[id]`, `/users/${id}` and `/users/:id` all become `/users/:id`; catch-alls become `*`.

## scan.json

```jsonc
{
  "version": 1, "root": "/abs/path", "scannedAt": "ISO",
  "repos": ["."],                       // or ["web", "api"] when repos sit side by side
  "stacks": ["nextjs", "flask"],        // union of facts.frameworks
  "packages": ["npm:react", "pypi:flask"],
  "skipped": { "binary": 12, "large": 1 },
  "files": [{
    "path": "api/app.py", "lang": "python", "category": "code",   // code test config docs data style other
    "lines": 120, "bytes": 3456, "hash": "…content…", "sig": "…exports+routes…",
    "imports": [{ "spec": "flask", "line": 1, "pkg": "pypi:flask" }, { "spec": ".models", "line": 2, "to": "api/models.py" }],
    "exports": [], "routes": [], "requests": [], "screens": [], "facts": {}
  }],
  "links": [{ "from": "web/src/cart.tsx", "line": 14, "to": "api/app.py", "route": "POST /api/orders" }]   // requests matched to endpoints
}
```

Files with no extractor still appear (with `lang: null` and empty records), so config and docs can be mapped and checked.

## Health rules: `scripts/lib/health/rules/<id>.mjs`

```js
export default {
  id: 'secret-in-code',         // kebab-case; also the locale key
  category: 'security',         // security | reliability | quality | structure
  severity: 'high',             // high | medium | low | info  (a finding may override it)
  run(h) {                      // may be async
    return [{ file, line, params: { name: 'STRIPE_KEY' }, evidence: 'sk_l••••••4x', severity? }];
  },
};
```

`h` is:

| member | meaning |
|---|---|
| `h.ctx` | the context object above |
| `h.files` | `scan.files` |
| `h.file(path)` | one scan file record, or `undefined` |
| `h.routes` | every route with its file: `{ ...route, file }` |
| `h.requests` | every request: `{ ...request, file, matched }`; `matched` is `'METHOD /path'` when an endpoint in the project answers it |
| `h.importsOf(path)` / `h.importersOf(path)` | project files a file uses / is used by |
| `h.stacks`, `h.packages` | from the scan |
| `h.entrypoints` | file paths the architecture names as entry points |

Rules never print and never write. Evidence that might be a secret goes through `mask()`. The runner removes duplicates, keeps 25 findings per rule, and turns the result into a 0–100 score.

Words live in `locales/<lang>/health.json`:

```json
{ "health": { "rules": { "secret-in-code": {
  "title": "A secret key is written in the code",
  "what": "{name} is typed straight into this file, so anyone who can see the code can use it.",
  "fix": "Move {name} out of {file} into an environment variable, …"
} } } }
```

- `title`: a short headline a non-programmer understands.
- `what`: one or two sentences: what is wrong and why it matters, in everyday words.
- `fix`: a ready request the owner can paste to their AI assistant. `{file}` and `{line}` are always available, plus the finding's `params`.

Every rule needs these three keys in **every** language folder; `tests/locales.test.mjs` fails when a key is missing.

## Tests

`node --test tests/` from the repo root. One file per area (`tests/lang-python.test.mjs`, `tests/health-secrets.test.mjs`), built on `memoryContext` and small inline sources rather than large fixture trees.
