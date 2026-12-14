// Security health rules: one positive and at least two look-alike negatives per rule.
// Rules that need routes/imports run against a hand-built scan, so they do not depend on extractors.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createContext } from '../skills/superplan/scripts/lib/context.mjs';
import { buildHealthContext } from '../skills/superplan/scripts/lib/hctx.mjs';
import { loadRules } from '../skills/superplan/scripts/lib/health/index.mjs';
import { findingsOf } from './helpers.mjs';

const rules = await loadRules();
const rule = (id) => rules.find((r) => r.id === id);

/** files: { path: text | { text, lang, category, imports, routes, requests, exports } } */
function project(files, { extra = [], packages = [], links = [], entrypoints = [] } = {}) {
  const texts = {};
  const recs = [];
  for (const [p, v] of Object.entries(files)) {
    const o = typeof v === 'string' ? { text: v } : v;
    texts[p] = o.text ?? '';
    recs.push({
      path: p, lang: o.lang ?? null, category: o.category ?? 'code', lines: texts[p].split('\n').length,
      imports: o.imports || [], exports: o.exports || [], routes: (o.routes || []).map((r) => ({ auth: null, ...r })),
      requests: o.requests || [], screens: o.screens || [], facts: o.facts || {},
    });
  }
  const paths = Object.keys(texts).sort();
  const ctx = createContext({ root: '/virtual', paths, read: (p) => texts[p], all: [...paths, ...extra].sort() });
  return buildHealthContext(ctx, { files: recs, links, packages, stacks: [] }, { entrypoints });
}
const run = async (id, files, opts) => (await rule(id).run(project(files, opts))) || [];

// Built from pieces so this file itself never contains a key-shaped literal.
const LIVE = 'sk_' + 'live_' + '51HxQ2bL4kT9vR8mN3pW7yZ1aB6cD';
const TESTKEY = 'sk_' + 'test_' + '51HxQ2bL4kT9vR8mN3pW7yZ1aB6cD';

test('secret-in-code: live Stripe key and a random password literal', async () => {
  const f = await findingsOf('secret-in-code', {
    'src/pay.js': `import Stripe from 'stripe';\nconst stripe = new Stripe("${LIVE}");\n`,
    'config.py': 'DB_PASSWORD = "h7Gk2pQ9zX4mW8vRt2"\n',
  });
  assert.equal(f.length, 2);
  const stripe = f.find((x) => x.file === 'src/pay.js');
  assert.equal(stripe.params.provider, 'Stripe');
  assert.equal(stripe.params.variant, 'service-key');
  assert.equal(stripe.line, 2);
  assert.ok(!stripe.evidence.includes(LIVE.slice(8)), 'evidence is masked');
  assert.equal(f.find((x) => x.file === 'config.py').params.variant, 'password-like');
});

test('secret-in-code: placeholders, test keys, env lookups, docs and tests are ignored', async () => {
  const f = await findingsOf('secret-in-code', {
    'src/a.js': `const s = new Stripe("${TESTKEY}");\nconst k = process.env.STRIPE_SECRET_KEY;\nconst api_key = "your-api-key-here";\nconst aws = "AKIAIOSFODNN7EXAMPLE";\nconst password = "changeme-changeme";\nconst token_url = "https://x.example.com/oauth/token123abc";\n`,
    'src/firebase.ts': 'export const firebaseConfig = { apiKey: "AIzaSyD4xK9mN2pQ7rT1vW3yZ5bC8eF0gH2jK4l", authDomain: "x.firebaseapp.com" };\n',
    'tests/pay.test.js': `const s = new Stripe("${LIVE}");\n`,
    'README.md': `Set STRIPE_KEY=${LIVE}\n`,
  });
  assert.deepEqual(f, []);
});

test('env-file-committed: a real .env with secrets', async () => {
  const f = await findingsOf('env-file-committed', {
    '.env': 'PORT=3000\nSTRIPE_SECRET_KEY=Xk9pL2mQ7rT4vW8yZ1bC5dF0gH3j\nJWT_SECRET=a8Fk2LmP9qR4tV7wX1zB\n',
  });
  assert.equal(f.length, 1);
  assert.equal(f[0].params.count, 2);
  assert.equal(f[0].line, 2);
});

test('env-file-committed: examples and empty/local values are fine', async () => {
  const f = await findingsOf('env-file-committed', {
    '.env.example': 'STRIPE_SECRET_KEY=Xk9pL2mQ7rT4vW8yZ1bC5dF0gH3j\n',
    '.env': 'PORT=3000\nAPI_KEY=\nSECRET_KEY=changeme\nDATABASE_URL=postgres://postgres:postgres@localhost:5432/app\nNEXT_PUBLIC_API_KEY=abc123def456\n',
    'web/.env.template': 'TOKEN=aaaaaaaaaaaaaaa\n',
  });
  assert.deepEqual(f, []);
});

test('secret-in-browser: public prefixes and server keys in client code', async () => {
  const f = await run('secret-in-browser', {
    '.env.local': { text: 'NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY=abc\nNEXT_PUBLIC_SUPABASE_URL=https://x.supabase.co\n', category: 'config' },
    'src/lib/pay.ts': 'export const key = import.meta.env.VITE_STRIPE_SECRET_KEY;\n',
    'app/dashboard/page.tsx': "'use client';\nimport { createClient } from '@supabase/supabase-js';\nconst sb = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY);\nexport default function P() { return <div/>; }\n",
  });
  const names = f.map((x) => x.params.name).sort();
  assert.deepEqual(names, ['NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'VITE_STRIPE_SECRET_KEY']);
  assert.equal(f.find((x) => x.params.name === 'SUPABASE_SERVICE_ROLE_KEY').params.variant, 'client-code');
});

test('secret-in-browser: publishable keys, SKIP-like names and server routes are fine', async () => {
  const f = await run('secret-in-browser', {
    '.env': { text: 'NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk\nVITE_SKIP_PREFLIGHT=true\nSUPABASE_SERVICE_ROLE_KEY=x\n', category: 'config' },
    'app/api/admin/route.ts': 'export async function POST() { const sb = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY); }\n',
    'src/server/stripe.ts': 'const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);\n',
  });
  assert.deepEqual(f, []);
});

const routesFile = (routes) => ({ 'api/server.js': { text: 'x\n'.repeat(40), lang: 'javascript', routes } });

test('endpoint-no-signin: data-changing endpoints with no sign-in check', async () => {
  const f = await run('endpoint-no-signin', routesFile([
    { method: 'POST', path: '/api/orders', line: 3, auth: false },
    { method: 'PUT', path: '/api/notes/:id', line: 5, auth: false },
  ]));
  assert.equal(f.length, 2);
  assert.equal(f.find((x) => x.params.path === '/api/orders').severity, 'high');
  assert.equal(f.find((x) => x.params.path === '/api/notes/:id').severity, 'medium');
});

test('endpoint-no-signin: public-by-design, read-only, unknown and admin paths are skipped', async () => {
  const f = await run('endpoint-no-signin', routesFile([
    { method: 'POST', path: '/api/login', line: 1, auth: false },
    { method: 'POST', path: '/api/webhooks/stripe', line: 2, auth: false },
    { method: 'POST', path: '/api/auth/forgot-password', line: 3, auth: false },
    { method: 'GET', path: '/api/items', line: 4, auth: false },
    { method: 'POST', path: '/api/orders', line: 5, auth: null },
    { method: 'POST', path: '/api/orders', line: 6, auth: true },
    { method: 'DELETE', path: '/api/admin/users/:id', line: 7, auth: false },
  ]));
  assert.deepEqual(f, []);
});

test('admin-endpoint-open: admin path with no sign-in check', async () => {
  const f = await run('admin-endpoint-open', routesFile([{ method: 'GET', path: '/api/admin/stats', line: 2, auth: false }, { method: 'POST', path: '/internal/reindex', line: 3, auth: false }]));
  assert.equal(f.length, 2);
});

test('admin-endpoint-open: protected, unknown and look-alike paths are fine', async () => {
  const f = await run('admin-endpoint-open', routesFile([
    { method: 'GET', path: '/api/admin/stats', line: 2, auth: true },
    { method: 'GET', path: '/api/admin/users', line: 3, auth: null },
    { method: 'GET', path: '/api/administrators-guide', line: 4, auth: false },
    { method: 'GET', path: '/badminton/scores', line: 5, auth: false },
  ]));
  assert.deepEqual(f, []);
});

test('supabase-table-open: table without RLS and an open write policy', async () => {
  const f = await findingsOf('supabase-table-open', {
    'supabase/migrations/001_init.sql': 'create table public.profiles (id uuid primary key);\ncreate table notes (id int);\nalter table notes enable row level security;\ncreate policy "anyone" on notes for insert with check (true);\n',
  });
  assert.equal(f.length, 2);
  assert.deepEqual(f.map((x) => `${x.params.table}:${x.params.variant}`).sort(), ['notes:open-policy', 'profiles:no-rls']);
});

test('supabase-table-open: RLS in a later migration, other schemas, read policies and non-Supabase SQL are fine', async () => {
  const f = await findingsOf('supabase-table-open', {
    'supabase/migrations/001.sql': 'create table if not exists public."profiles" (id uuid);\ncreate table private.audit (id int);\n-- create table secrets (x int);\ncreate policy "read" on public.profiles for select using (true);\ncreate policy "own" on public.profiles for update to authenticated using (auth.uid() = id);\n',
    'supabase/migrations/002.sql': 'alter table public.profiles enable row level security;\n',
  });
  assert.deepEqual(f, []);
  const plain = await findingsOf('supabase-table-open', { 'db/schema.sql': 'create table users (id int);\n' });
  assert.deepEqual(plain, []);
});

test('firebase-rules-open: open Firestore, test-mode expiry and open Realtime Database', async () => {
  const f = await findingsOf('firebase-rules-open', {
    'firestore.rules': "rules_version = '2';\nservice cloud.firestore {\n  match /databases/{database}/documents {\n    match /{document=**} {\n      allow read, write: if request.time < timestamp.date(2025, 1, 1);\n    }\n    match /orders/{id} {\n      allow write: if true;\n    }\n  }\n}\n",
    'database.rules.json': '{ "rules": { ".read": true, ".write": true } }\n',
  });
  assert.deepEqual(f.map((x) => x.params.variant).sort(), ['expiring', 'open-write', 'rtdb-root']);
});

test('firebase-rules-open: signed-in rules, comments and public sub-collections are fine', async () => {
  const f = await findingsOf('firebase-rules-open', {
    'firestore.rules': "service cloud.firestore {\n  match /databases/{database}/documents {\n    // allow read, write: if true;\n    match /users/{uid} {\n      allow read, write: if request.auth != null && request.auth.uid == uid;\n    }\n    match /public/{doc} {\n      allow read: if true;\n    }\n  }\n}\n",
    'database.rules.json': '{ "rules": { ".read": "auth != null", "users": { ".write": true } } }\n',
  });
  assert.deepEqual(f, []);
});

const STRIPE_HOOK = "import Stripe from 'stripe';\nexport async function POST(req) {\n  const event = await req.json();\n  if (event.type === 'checkout.session.completed') { await markPaid(event.data.object.id); }\n  return Response.json({ received: true });\n}\n";

test('webhook-unverified: a Stripe webhook that trusts any request', async () => {
  const f = await findingsOf('webhook-unverified', { 'app/api/webhooks/stripe/route.ts': STRIPE_HOOK });
  assert.equal(f.length, 1);
  assert.equal(f[0].params.provider, 'Stripe');
  assert.equal(f[0].line, 2);
});

test('webhook-unverified: verified handlers, outgoing webhooks and helpers that verify are fine', async () => {
  const verified = STRIPE_HOOK.replace('const event = await req.json();', "const event = stripe.webhooks.constructEvent(await req.text(), req.headers.get('stripe-signature'), process.env.STRIPE_WEBHOOK_SECRET);");
  const f = await findingsOf('webhook-unverified', {
    'app/api/webhooks/stripe/route.ts': verified,
    'src/lib/webhook.ts': 'export async function sendWebhook(payload) {\n  await fetch(process.env.SLACK_WEBHOOK_URL, { method: "POST", body: JSON.stringify(payload) });\n}\n',
  });
  assert.deepEqual(f, []);
  const viaHelper = await run('webhook-unverified', {
    'src/routes/hooks.js': { text: "import { verify } from '../lib/sig.js';\nrouter.post('/webhooks/github', handle);\n", routes: [{ method: 'POST', path: '/webhooks/github', line: 2, auth: false }], imports: [{ spec: '../lib/sig.js', line: 1, to: 'src/lib/sig.js' }] },
    'src/lib/sig.js': { text: "export function verify(req) { return crypto.timingSafeEqual(a, b); }\n" },
  });
  assert.deepEqual(viaHelper, []);
});

test('cors-wide-open: any origin together with credentials', async () => {
  const f = await findingsOf('cors-wide-open', {
    'server/app.js': "app.use(cors({\n  origin: true,\n  credentials: true,\n}));\n",
    'api/main.py': 'app.add_middleware(\n    CORSMiddleware,\n    allow_origins=["*"],\n    allow_credentials=True,\n)\n',
  });
  assert.equal(f.length, 2);
  assert.equal(f.find((x) => x.file === 'server/app.js').line, 2);
});

test('cors-wide-open: a wildcard without credentials or a fixed list with credentials is fine', async () => {
  const f = await findingsOf('cors-wide-open', {
    'server/a.js': "app.use(cors({ origin: '*' }));\n",
    'server/b.js': "app.use(cors({ origin: ['https://my.app'], credentials: true }));\n",
    'api/app.py': 'CORS(app)\nCORS(app, origins=["https://my.app"], supports_credentials=True)\n',
  });
  assert.deepEqual(f, []);
});

test('sql-built-from-input: interpolation and concatenation inside query calls', async () => {
  const f = await findingsOf('sql-built-from-input', {
    'src/users.js': 'export const get = (req) => db.query(`SELECT * FROM users WHERE id = ${req.params.id}`);\nexport const byName = (n) => pool.query("SELECT * FROM users WHERE name = \'" + n + "\'");\n',
    'app/db.py': 'def find(name):\n    cursor.execute(f"SELECT * FROM users WHERE name = \'{name}\'")\n',
    'web/find.php': '<?php\n$r = mysqli_query($conn, "SELECT * FROM users WHERE id = $id");\n',
  });
  assert.equal(f.length, 4);
  assert.deepEqual([...new Set(f.map((x) => x.params.call))].sort(), ['execute', 'mysqli_query', 'query']);
});

test('sql-built-from-input: tagged templates, placeholders and parameter lists are fine', async () => {
  const f = await findingsOf('sql-built-from-input', {
    'src/a.js': [
      'const a = await sql`SELECT * FROM users WHERE id = ${id}`;',
      'const b = await prisma.$queryRaw`SELECT * FROM users WHERE id = ${id}`;',
      "const c = await db.query('SELECT * FROM users WHERE id = $1', [id]);",
      'const d = await db.query(`UPDATE users SET name = $1 WHERE id = $${n + 1}`, vals);',
      'const e = await db.query(`SELECT * FROM ${TABLE} WHERE id = ?`, [id]);',
      '// db.query(`SELECT * FROM users WHERE id = ${id}`)',
    ].join('\n'),
    'app/db.py': 'cursor.execute("SELECT * FROM users WHERE name = %s", (name,))\nlog.info(f"SELECT took {ms} ms")\n',
  });
  assert.deepEqual(f, []);
});

test('dangerous-eval: eval, shell strings and unsafe yaml', async () => {
  const f = await findingsOf('dangerous-eval', {
    'src/calc.js': 'export function run(input) { return eval(input); }\n',
    'app/convert.py': 'import subprocess, yaml\nsubprocess.run(f"convert {path} out.png", shell=True)\ncfg = yaml.load(open(p))\n',
    'web/x.php': '<?php\nsystem("ping " . $_GET["host"]);\n',
  });
  assert.deepEqual(f.map((x) => x.params.call).sort(), ['eval', 'subprocess.run', 'system', 'yaml.load']);
});

test('dangerous-eval: literals, methods named eval/exec and safe loaders are fine', async () => {
  const f = await findingsOf('dangerous-eval', {
    'src/a.js': 'const v = eval("1 + 1");\nconst m = re.exec(str);\nmodel.eval();\nconst f = new Function("a", "b", "return a + b");\n',
    'src/b.py': 'import subprocess, yaml\nsubprocess.run(["convert", path, "out.png"])\ncfg = yaml.load(f, Loader=yaml.SafeLoader)\nmodel.eval()\nx = ast.literal_eval(s)\n',
  });
  assert.deepEqual(f, []);
});

test('unsafe-html: raw HTML from variables in React, Vue and Blade', async () => {
  const f = await findingsOf('unsafe-html', {
    'src/Comment.jsx': 'export const C = ({ c }) => <div dangerouslySetInnerHTML={{ __html: c.body }} />;\n',
    'src/Post.vue': '<template><div v-html="post.content"></div></template>\n',
    'resources/views/user.blade.php': '<p>{!! $user->bio !!}</p>\n',
  });
  assert.deepEqual(f.map((x) => x.params.how).sort(), ['dangerouslySetInnerHTML', 'v-html', '{!! !!}']);
});

test('unsafe-html: sanitised values, JSON-LD and framework helpers are fine', async () => {
  const f = await findingsOf('unsafe-html', {
    'src/A.jsx': 'const clean = DOMPurify.sanitize(c.body);\nexport const A = () => <div dangerouslySetInnerHTML={{ __html: clean }} />;\nexport const B = () => <div dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(x) }} />;\nexport const S = () => <script dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }} />;\nel.innerHTML = "";\n',
    'resources/views/form.blade.php': '{!! csrf_field() !!}\n{!! $posts->links() !!}\n',
  });
  assert.deepEqual(f, []);
});

test('debug-in-production: Flask debug, hard-coded Django DEBUG and stack traces', async () => {
  const f = await findingsOf('debug-in-production', {
    'app.py': 'app = Flask(__name__)\napp.run(host="0.0.0.0", debug=True)\n',
    'mysite/settings.py': 'DEBUG = True\nALLOWED_HOSTS = []\n',
    'server/errors.js': 'app.use((err, req, res, next) => {\n  res.status(500).send(err.stack);\n});\n',
  });
  assert.deepEqual(f.map((x) => x.params.variant).sort(), ['django-debug', 'flask-debug', 'stack-trace']);
});

test('debug-in-production: env-driven settings and guarded dev pages are fine', async () => {
  const f = await findingsOf('debug-in-production', {
    'app.py': 'app.run(debug=os.getenv("FLASK_DEBUG") == "1")\n',
    'mysite/settings.py': 'DEBUG = os.environ.get("DEBUG") == "1"\n# DEBUG = True\n',
    'mysite/settings/dev.py': 'DEBUG = True\n',
    'Program.cs': 'if (app.Environment.IsDevelopment())\n{\n    app.UseDeveloperExceptionPage();\n}\n',
    'server/e.js': "res.status(500).json({ error: process.env.NODE_ENV === 'development' ? err.stack : 'Server error' });\n",
  });
  assert.deepEqual(f, []);
});

test('weak-password-hash: md5 of a password and plain-text comparison', async () => {
  const f = await findingsOf('weak-password-hash', {
    'src/auth.js': "const hashed = crypto.createHash('md5').update(password).digest('hex');\nif (user.password === req.body.password) login(user);\n",
  });
  assert.deepEqual(f.map((x) => x.params.variant).sort(), ['plain-text', 'weak-hash']);
  assert.equal(f.find((x) => x.params.variant === 'weak-hash').params.algo, 'md5');
});

test('weak-password-hash: reset tokens, gravatars, bcrypt and confirm checks are fine', async () => {
  const f = await findingsOf('weak-password-hash', {
    'src/reset.js': "user.passwordResetToken = crypto.createHash('sha256').update(resetToken).digest('hex');\n",
    'src/avatar.js': "const url = 'https://gravatar.com/avatar/' + crypto.createHash('md5').update(email).digest('hex');\nconst password = form.password;\n",
    'src/signup.js': "const hash = await bcrypt.hash(password, 12);\nif (password !== confirmPassword) throw new Error('mismatch');\nif (form.password === form.confirmPassword) ok();\n",
  });
  assert.deepEqual(f, []);
});

test('jwt-weak: short literal secret, alg none and disabled checks', async () => {
  const f = await findingsOf('jwt-weak', {
    'src/token.js': "const t = jwt.sign({ id: user.id, role }, 'secret', { expiresIn: '1h' });\njwt.verify(t, key, { algorithms: ['HS256', 'none'] });\njwt.verify(t, key, { ignoreExpiration: true });\n",
    'api/auth.py': 'data = jwt.decode(token, options={"verify_signature": False})\n',
  });
  assert.deepEqual(f.map((x) => x.params.variant).sort(), ['alg-none', 'hardcoded-secret', 'no-expiry', 'no-verify']);
  assert.ok(!f.find((x) => x.params.variant === 'hardcoded-secret').evidence.includes('secret'));
});

test('jwt-weak: secrets from the environment and commented code are fine', async () => {
  const f = await findingsOf('jwt-weak', {
    'src/token.js': "const t = jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: '1h', algorithm: 'HS256' });\njwt.verify(t, secret);\n// jwt.sign(payload, 'secret')\n",
    'api/auth.py': 'data = jwt.decode(token, settings.SECRET, algorithms=["HS256"])\n',
  });
  assert.deepEqual(f, []);
});

test('insecure-transport: plain http to an outside host, TLS checks off, Android cleartext', async () => {
  const f = await findingsOf('insecure-transport', {
    'src/weather.js': "const r = await fetch('http://api.weather.com/v1/now');\nconst agent = new https.Agent({ rejectUnauthorized: false });\n",
    'android/app/src/main/AndroidManifest.xml': '<application android:usesCleartextTraffic="true"></application>\n',
    'client.py': 'import requests\nr = requests.get(url, verify=False)\n',
  });
  assert.deepEqual(f.map((x) => x.params.variant).sort(), ['android-cleartext', 'http-url', 'tls-off', 'tls-off']);
});

test('insecure-transport: local hosts, service names, XML namespaces and managed DB ssl are fine', async () => {
  const f = await findingsOf('insecure-transport', {
    'src/a.js': "fetch('http://localhost:3000/api');\nfetch('http://backend:8000/x');\nconst ns = 'http://www.w3.org/2000/svg';\naxios.get('http://192.168.1.10/status');\nconst pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });\n",
    'auth.py': 'payload = jwt.decode(token, verify=False)\n',
  });
  assert.deepEqual(f, []);
});

const AUTH_ROUTES = [{ method: 'POST', path: '/api/login', line: 2, auth: false }, { method: 'POST', path: '/api/register', line: 3, auth: false }];

test('missing-rate-limit: sign-in endpoints with no limiter anywhere', async () => {
  const f = await run('missing-rate-limit', { 'src/auth.js': { text: 'x\nx\nx\n', routes: AUTH_ROUTES } });
  assert.equal(f.length, 1);
  assert.equal(f[0].params.count, 2);
});

test('missing-rate-limit: a limiter package, limiter code or no sign-in endpoints means no finding', async () => {
  assert.deepEqual(await run('missing-rate-limit', { 'src/auth.js': { text: 'x\n', routes: AUTH_ROUTES } }, { packages: ['npm:express-rate-limit'] }), []);
  assert.deepEqual(await run('missing-rate-limit', { 'src/auth.js': { text: 'x\n', routes: AUTH_ROUTES }, 'src/mw.js': 'export const limiter = rateLimit({ windowMs: 60000, max: 5 });\n' }), []);
  assert.deepEqual(await run('missing-rate-limit', { 'src/x.js': { text: 'x\n', routes: [{ method: 'GET', path: '/api/items', line: 1 }] } }), []);
});

test('file-upload-unchecked: multer with no limits or filter', async () => {
  const f = await findingsOf('file-upload-unchecked', { 'src/upload.js': "const upload = multer({ dest: 'uploads/' });\napp.post('/avatar', upload.single('file'), save);\n" });
  assert.equal(f.length, 1);
  assert.equal(f[0].params.lib, 'multer');
});

test('file-upload-unchecked: size limits, type filters and global limits are fine', async () => {
  const f = await findingsOf('file-upload-unchecked', {
    'src/upload.js': "const upload = multer({ dest: 'uploads/', limits: { fileSize: 5e6 } });\n",
    'src/routes.js': "app.post('/avatar', upload.single('file'), save);\n",
    'app/views.py': "f = request.files['photo']\nf.save(path)\n",
    'app/config.py': 'MAX_CONTENT_LENGTH = 5 * 1024 * 1024\n',
  });
  assert.deepEqual(f, []);
});

test('docker-runs-as-root: no USER, ADD from a URL and a baked-in secret', async () => {
  const f = await findingsOf('docker-runs-as-root', {
    Dockerfile: 'FROM node:20\nWORKDIR /app\nADD https://example.org/tool.tar.gz /tmp/\nENV STRIPE_SECRET_KEY=Xk9pL2mQ7rT4vW8y\nCOPY . .\nCMD ["node", "server.js"]\n',
  });
  assert.deepEqual(f.map((x) => x.params.variant).sort(), ['add-url', 'baked-secret', 'no-user']);
  assert.equal(f.find((x) => x.params.variant === 'baked-secret').severity, 'high');
});

test('docker-runs-as-root: USER lines, non-root bases, inherited users and ARG without value are fine', async () => {
  const f = await findingsOf('docker-runs-as-root', {
    'web/Dockerfile': 'FROM node:20 AS build\nRUN npm ci\nFROM node:20-slim\nARG NPM_TOKEN\nENV NODE_ENV=production\nUSER node\nCMD ["node", "x.js"]\n',
    'api/Dockerfile': 'FROM golang:1.22 AS build\nRUN go build\nFROM gcr.io/distroless/static:nonroot\nCOPY --from=build /app /app\n',
    'worker/Dockerfile': 'FROM python:3.12 AS base\nRUN useradd app\nUSER app\nFROM base\nCMD ["python", "w.py"]\n',
  });
  assert.deepEqual(f, []);
});

test('dependency-risk: no lockfile, "*" versions, git installs and curl|sh scripts', async () => {
  const f = await run('dependency-risk', {
    'package.json': { category: 'config', text: JSON.stringify({ dependencies: { react: '*', mylib: 'github:me/mylib' }, scripts: { postinstall: 'curl -s https://x.sh | bash' } }, null, 2) },
  });
  assert.deepEqual(f.map((x) => x.params.variant).sort(), ['any-version', 'git-dep', 'install-script', 'no-lockfile']);
});

test('dependency-risk: binary lockfiles, workspace members and local file deps are fine', async () => {
  const f = await run('dependency-risk', {
    'package.json': { category: 'config', text: JSON.stringify({ workspaces: ['packages/*'], devDependencies: { typescript: '^5.4.0' } }) },
    'packages/a/package.json': { category: 'config', text: JSON.stringify({ dependencies: { b: 'file:../b', c: 'workspace:*', d: '~1.2.3' } }) },
  }, { extra: ['bun.lockb'] });
  assert.deepEqual(f, []);
  const lockless = await run('dependency-risk', { 'package.json': { category: 'config', text: '{ "name": "x" }' } });
  assert.deepEqual(lockless, [], 'nothing to lock when there are no dependencies');
});

test('gitignore-gaps: a tracked .env and a signing keystore', async () => {
  const f = await run('gitignore-gaps', {
    '.gitignore': { category: 'config', text: 'node_modules\ndist\n' },
    '.env': { category: 'config', text: 'A=1\n' },
    'package.json': { category: 'config', text: '{}' },
  }, { extra: ['android/app/release.keystore'] });
  assert.deepEqual(f.map((x) => x.params.variant).sort(), ['env-not-ignored', 'key-file']);
});

test('gitignore-gaps: ignored env files, debug keystores and public certificates are fine', async () => {
  const f = await run('gitignore-gaps', {
    '.gitignore': { category: 'config', text: '.env*\n!.env.example\nnode_modules/\n' },
    '.env.example': { category: 'config', text: 'A=\n' },
    'src/index.js': "import 'dotenv/config';\n",
    'certs/ca.pem': { category: 'other', text: '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n' },
    'package.json': { category: 'config', text: '{}' },
  }, { extra: ['android/app/debug.keystore'] });
  assert.deepEqual(f, []);
});

// Look-alikes found in real projects while tuning the rules.
test('regressions: real-world look-alikes stay quiet', async () => {
  const f = await findingsOf('secret-in-code', {
    'app/Http/Controllers/AuthController.php': "<?php\n$request->validate(['new_password' => 'required|min:6|confirmed']);\n",
    'android/app/src/main/AndroidManifest.xml': '<meta-data android:name="com.google.android.geo.API_KEY" android:value="AIzaSyD4xK9mN2pQ7rT1vW3yZ5bC8eF0gH2jK4l"/>\n',
    'storage/framework/sessions/abc': 'a:1:{s:6:"_token";s:40:"0N4L6qL04AmT1pIlu2AsMomjGPTRTuHHElL1ECZA";}\n',
    'src/legacy.js': `const k = "${LIVE}"; // gitleaks:allow\n`,
  });
  assert.deepEqual(f, []);
  assert.deepEqual(await findingsOf('dangerous-eval', {
    'app/Support/Backup.php': "<?php\n$cmd = sprintf('mysqldump %s > %s', escapeshellarg($db), escapeshellarg($to));\nexec($cmd, $out, $code);\n",
    'src/runner.js': '// nosemgrep: eval-and-function-constructor\nconst fn = new Function("x", code);\n',
  }), []);
  assert.deepEqual(await findingsOf('unsafe-html', {
    'resources/views/partials/header.blade.php': '<div class="actions">{!! $actions !!}</div>\n<style>:root{ {!! $tokens[\'root\'] !!} }</style>\n',
    'resources/views/about.blade.php': "@foreach ([['desc' => 'Hello <b>world</b>']] as $item)\n<p>{!! $item['desc'] !!}</p>\n@endforeach\n",
    'public/landing.js': "el.innerHTML = t[key];\ntb.insertAdjacentHTML('beforeend', tpl.innerHTML);\n",
    'src/components/ui/chart.tsx': '<style dangerouslySetInnerHTML={{ __html: Object.entries(THEMES).map(([k, v]) => css(k, v)).join("\\n") }} />\n',
    'templates/run.html': '{{ report_html|safe }}\n',
  }), []);
  assert.deepEqual(await findingsOf('weak-password-hash', {
    'review.py': "ok = all_checks_pass and x\nreport = {'sha': hashlib.sha256(Path(__file__).read_bytes()).hexdigest()}\nif not ok:\n    pass\n",
  }), []);
  assert.deepEqual(await findingsOf('sql-built-from-input', {
    'src/inspect.ts': 'const declaration = scope === "all" ? "" : ", sql";\nconst source = `main.${quoteIdentifier(input.table)}`;\nconst s = db.prepare(`SELECT type${declaration} FROM ${source} LIMIT ?`);\n',
    'database/migrations/2026_01_01_fix.php': '<?php\nDB::statement("ALTER TABLE $table ADD PRIMARY KEY (id)");\n',
  }), []);
  assert.deepEqual(await run('admin-endpoint-open', routesFile([{ method: 'GET', path: '/admin/login', line: 1, auth: false }, { method: 'POST', path: '/admin/login', line: 2, auth: false }])), []);
});
