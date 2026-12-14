// Reliability health rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createContext } from '../skills/superplan/scripts/lib/context.mjs';
import { buildHealthContext } from '../skills/superplan/scripts/lib/hctx.mjs';
import { loadRules } from '../skills/superplan/scripts/lib/health/index.mjs';
import { findingsOf } from './helpers.mjs';

const rules = await loadRules();
const rule = (id) => rules.find((r) => r.id === id);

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

const SERVER = {
  text: 'x\n'.repeat(10),
  routes: [
    { method: 'GET', path: '/api/users', line: 1 },
    { method: 'POST', path: '/api/users', line: 2 },
    { method: 'GET', path: '/api/orders/:id', line: 3 },
  ],
};

test('request-goes-nowhere: a call to an /api address nothing answers', async () => {
  const f = await run('request-goes-nowhere', {
    'server/app.js': SERVER,
    'web/src/api.js': { text: 'x\nx\nx\n', requests: [{ method: 'GET', url: '/api/usres', line: 2 }, { method: 'GET', url: '/api/users', line: 1 }] },
  }, { links: [{ from: 'web/src/api.js', line: 1, to: 'server/app.js', route: 'GET /api/users' }] });
  assert.equal(f.length, 1);
  assert.deepEqual(f[0].params, { method: 'GET', url: '/api/usres' });
  assert.equal(f[0].line, 2);
});

test('request-goes-nowhere: matched, outside, unrelated and too-small projects are fine', async () => {
  const f = await run('request-goes-nowhere', {
    'server/app.js': SERVER,
    'web/src/api.js': {
      text: 'x\nx\nx\nx\n',
      requests: [
        { method: 'GET', url: '/api/users', line: 1 },
        { method: 'GET', url: 'https://api.stripe.com/v1/charges', line: 2 },
        { method: 'GET', url: '/images/logo.png', line: 3 },
        { method: 'GET', url: '/api/:param', line: 4 },
      ],
    },
  }, { links: [{ from: 'web/src/api.js', line: 1, to: 'server/app.js', route: 'GET /api/users' }] });
  assert.deepEqual(f, []);
  const small = await run('request-goes-nowhere', {
    'server/app.js': { text: 'x\n', routes: [{ method: 'GET', path: '/api/a', line: 1 }] },
    'web/a.js': { text: 'x\n', requests: [{ method: 'GET', url: '/api/missing', line: 1 }] },
  });
  assert.deepEqual(small, [], 'needs at least 3 routes before guessing');
  const proxied = await run('request-goes-nowhere', {
    'server/app.js': SERVER,
    'vite.config.js': { category: 'config', text: "export default { server: { proxy: { '/api': { target: 'https://api.partner.io' } } } };\n" },
    'web/a.js': { text: 'x\n', requests: [{ method: 'GET', url: '/api/missing', line: 1 }] },
  });
  assert.deepEqual(proxied, [], 'a prefix proxied to an outside host is someone else\'s API');
});

test('unhandled-request-failure: an awaited fetch with no error handling', async () => {
  const f = await findingsOf('unhandled-request-failure', {
    'src/Items.jsx': 'export async function load(setItems) {\n  const res = await fetch("/api/items");\n  const data = await res.json();\n  setItems(data);\n}\nexport async function load2() {\n  const r = await fetch("/api/x");\n  return r.json();\n}\n',
  });
  assert.equal(f.length, 1, 'one finding per file at most');
  assert.equal(f[0].line, 2);
});

test('unhandled-request-failure: try/catch, .catch, status checks and data libraries are fine', async () => {
  const f = await findingsOf('unhandled-request-failure', {
    'src/a.js': 'export async function a() {\n  try {\n    const res = await fetch("/api/a");\n    return await res.json();\n  } catch (e) {\n    showError(e);\n  }\n}\n',
    'src/b.js': 'export function b() {\n  fetch("/api/b").then((r) => r.json()).then((d) => { set(d); render(); }).catch(showError);\n}\n',
    'src/c.js': 'export async function c() {\n  const res = await fetch("/api/c");\n  if (!res.ok) throw new Error("failed");\n  return res.json();\n}\n',
    'src/d.jsx': 'const q = useQuery({ queryKey: ["d"], queryFn: async () => (await fetch("/api/d")).json() });\n',
    'src/e.js': 'export const e = () => api.fetch("/x");\nconst prefetchData = await prefetch("/y");\n',
  });
  assert.deepEqual(f, []);
});

test('empty-catch: empty JS catch and Python except-pass', async () => {
  const f = await findingsOf('empty-catch', {
    'src/a.js': 'try { risky(); } catch (e) {}\ntry { other(); } catch {}\n',
    'app/b.py': 'try:\n    run()\nexcept Exception:\n    pass\n',
    'App.cs': 'try { Save(); } catch (Exception ex) { }\n',
  });
  assert.equal(f.length, 4);
});

test('empty-catch: explained, specific and promise catches are fine', async () => {
  const f = await findingsOf('empty-catch', {
    'src/a.js': 'try { risky(); } catch (e) {\n  // optional feature, safe to ignore\n}\np.catch(() => {});\nconst s = "catch (e) {}";\n',
    'app/b.py': 'try:\n    import ujson as json\nexcept ImportError:\n    pass\ntry:\n    x()\nexcept Exception:  # best effort cleanup\n    pass\n',
    'src/Main.java': 'try { parse(); } catch (NumberFormatException e) {}\n',
  });
  assert.deepEqual(f, []);
});

test('empty-catch: at most three per file', async () => {
  const f = await findingsOf('empty-catch', { 'src/many.js': 'try { a(); } catch (e) {}\n'.repeat(6) });
  assert.equal(f.length, 3);
});

test('placeholder-code: stub endpoints and not-implemented exports', async () => {
  const f = await run('placeholder-code', {
    'src/routes.js': {
      text: "router.post('/api/orders', async (req, res) => {\n  res.json({ ok: true });\n});\nrouter.delete('/api/orders/:id', (req, res) => {\n  // TODO: delete the order\n});\n",
      routes: [{ method: 'POST', path: '/api/orders', line: 1 }, { method: 'DELETE', path: '/api/orders/:id', line: 4 }],
    },
    'app/views.py': { text: "@app.route('/api/refund', methods=['POST'])\ndef refund():\n    pass\n", routes: [{ method: 'POST', path: '/api/refund', line: 1 }] },
    'src/billing.ts': { text: "export function chargeCard(amount: number) {\n  throw new Error('Not implemented');\n}\n", exports: [{ name: 'chargeCard', kind: 'function', line: 1 }] },
  });
  assert.deepEqual(f.map((x) => x.params.name).sort(), ['DELETE /api/orders/:id', 'POST /api/orders', 'POST /api/refund', 'chargeCard']);
  assert.equal(f.find((x) => x.params.name === 'chargeCard').severity, 'low');
});

test('placeholder-code: health checks, real handlers with TODOs and abstract bases are fine', async () => {
  const f = await run('placeholder-code', {
    'src/routes.js': {
      text: "router.get('/health', (req, res) => {\n  res.json({ ok: true });\n});\nrouter.post('/api/orders', async (req, res) => {\n  // TODO: send a receipt email\n  const order = await db.order.create({ data: req.body });\n  res.status(201).json(order);\n});\nrouter.get('/api/me', (req, res) => {\n  res.json({ ok: true });\n});\n",
      routes: [{ method: 'GET', path: '/health', line: 1 }, { method: 'POST', path: '/api/orders', line: 4 }, { method: 'GET', path: '/api/me', line: 9 }],
    },
    'app/base.py': { text: 'from abc import ABC\nclass Base(ABC):\n    def run(self):\n        raise NotImplementedError\n', exports: [{ name: 'run', kind: 'function', line: 3 }] },
    'src/noop.ts': { text: 'export function noop() {}\n', exports: [{ name: 'noop', kind: 'function', line: 1 }] },
  });
  assert.deepEqual(f, []);
});

test('regressions: deliberate ignores and tooling stay quiet', async () => {
  assert.deepEqual(await findingsOf('empty-catch', { 'lib/main.dart': 'void main() {\n  try {\n    init();\n  } catch (_) {}\n}\n' }), []);
  assert.deepEqual(await findingsOf('unhandled-request-failure', {
    'scripts/check.mjs': 'const r = await fetch("http://localhost:9222/json/version");\nconsole.log(await r.json());\n',
    'src/download.ts': 'export async function dl(url) {\n  const response = await fetch(url, {\n    headers: { accept: "application/json" },\n    signal: AbortSignal.timeout(5000),\n  });\n  if (!response.ok) throw new Error("download failed");\n  return response.json();\n}\n',
  }), []);
  assert.deepEqual(await run('request-goes-nowhere', {
    'server/app.rs': SERVER,
    'client/api.rs': { text: 'x\n', requests: [{ method: 'POST', url: '/api/v1:param', line: 1 }] },
  }), []);
});
