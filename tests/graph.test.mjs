import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGraph, mergeDescriptions, UNASSIGNED } from '../skills/superplan/scripts/lib/graph.mjs';

const file = (path, o = {}) => ({ path, lang: 'javascript', category: o.category || 'code', lines: 10, bytes: 1, hash: path, sig: path, imports: o.imports || [], exports: [], routes: o.routes || [], requests: o.requests || [], screens: [], facts: {} });
const scan = () => ({
  root: '/x', stacks: [], packages: [],
  files: [
    file('web/src/pages/Home.tsx', { imports: [{ spec: './api', line: 1, to: 'web/src/api.ts' }, { spec: 'react', line: 2, pkg: 'npm:react' }] }),
    file('web/src/api.ts', { requests: [{ method: 'POST', url: 'https://api.stripe.com/v1/x', line: 3 }, { method: 'GET', url: 'https://unknown.example.org/y', line: 4 }] }),
    file('api/app.py', { routes: [{ method: 'POST', path: '/api/orders', line: 5, auth: false }], imports: [{ spec: 'stripe', line: 1, pkg: 'pypi:stripe' }] }),
    file('web/src/pages/Home.test.tsx', { category: 'test' }),
    file('scripts/seed.js'),
    file('README.md', { category: 'docs' }),
    file('schema.sql', { category: 'data' }),
  ],
  links: [{ from: 'web/src/api.ts', line: 9, to: 'api/app.py', route: 'POST /api/orders' }],
});
const arch = () => ({
  project: { name: 'Shop' }, language: 'ar',
  nodes: [
    { id: 'web', label: 'واجهة', kind: 'ui', paths: ['web/**'], exclude: ['**/*.test.tsx'] },
    { id: 'web.pages', parent: 'web', label: 'الصفحات', kind: 'feature', paths: ['web/src/pages'] },
    { id: 'api', label: 'الخادم', kind: 'service', paths: ['api'] },
    { id: 'tests', label: 'اختبارات', kind: 'test', paths: ['**/*.test.tsx'] },
    { id: 'stripe', label: 'Stripe', kind: 'external', packages: ['stripe'], hosts: ['api.stripe.com'] },
  ],
});

test('files go to the deepest part that claims them', () => {
  const { graph, errors, report } = buildGraph({ scan: scan(), arch: arch() });
  assert.deepEqual(errors, []);
  const node = (p) => graph.files.find((f) => f.p === p)?.node;
  assert.equal(node('web/src/pages/Home.tsx'), 'web.pages');
  assert.equal(node('web/src/api.ts'), 'web');
  assert.equal(node('web/src/pages/Home.test.tsx'), 'tests', 'an exclude on a parent is inherited by its children');
  assert.equal(node('scripts/seed.js'), UNASSIGNED);
  assert.equal(node('README.md'), undefined, 'docs are not mapped by default');
  assert.equal(report.notMapped.docs, 1);
  assert.equal(report.unassigned, 2);
  assert.equal(graph.lang, 'ar');
});

test('connections: imports, matched requests, outside packages and hosts', () => {
  const { graph, report } = buildGraph({ scan: scan(), arch: arch() });
  const idx = (p) => graph.files.findIndex((f) => f.p === p);
  assert.ok(graph.edges.some(([a, b, k]) => a === idx('web/src/pages/Home.tsx') && b === idx('web/src/api.ts') && k === 'import'));
  assert.ok(graph.edges.some(([a, b, k, label]) => a === idx('web/src/api.ts') && b === idx('api/app.py') && k === 'http' && label === 'POST /api/orders'));
  assert.ok(graph.xedges.some((e) => e.from === 'api/app.py' && e.to === 'stripe' && e.kind === 'import'), 'a bare package name matches any ecosystem');
  assert.ok(graph.xedges.some((e) => e.from === 'web/src/api.ts' && e.to === 'stripe' && e.kind === 'http'));
  assert.deepEqual(report.unknownHosts, { 'unknown.example.org': 1 });
});

test('a file named by its exact path is mapped whatever its category', () => {
  const a = arch();
  a.nodes.push({ id: 'data', label: 'بيانات', kind: 'data', paths: ['schema.sql', 'README.md'] });
  const { graph } = buildGraph({ scan: scan(), arch: a });
  assert.equal(graph.files.find((f) => f.p === 'README.md')?.node, 'data');
});

test('problems are named, with a suggestion', () => {
  const a = arch();
  a.nodes[1].parent = 'wbe';
  a.nodes.push({ id: 'x y', label: 'bad', kind: 'thing' });
  const { graph, errors } = buildGraph({ scan: scan(), arch: a });
  assert.equal(graph, null);
  assert.ok(errors.some((e) => e.includes('"wbe"') && e.includes('did you mean "web"')));
  assert.ok(errors.some((e) => e.includes('.id must use')));
  const b = arch();
  b.flows = [{ id: 'f', title: 'T', steps: [{ node: 'web' }, { node: 'api/ap.py' }] }];
  b.edges = [{ from: 'web', to: 'POST /api/orders', kind: 'http' }, { from: 'web', to: 'api', kind: 'teleport' }];
  const r = buildGraph({ scan: scan(), arch: b });
  assert.ok(r.errors.some((e) => e.includes('api/ap.py') && e.includes('did you mean "api/app.py"')));
  assert.ok(r.errors.some((e) => e.includes('teleport')));
  assert.equal(r.errors.length, 2, 'an endpoint is a valid place for a connection to end');
});

test('text may be given per language', () => {
  const a = arch();
  a.nodes[0].label = { ar: 'واجهة', en: 'Storefront' };
  a.nodes[0].summary = { ar: 'ما يراه الزبون', en: 'What customers see' };
  const { descriptions, problems } = mergeDescriptions([{ file: 'a.json', data: { 'api/app.py': { name: { ar: 'الخادم', en: 'Server' }, desc: 'x' }, 'POST /api/orders': { name: 'إنشاء طلب' }, bad: 5 } }]);
  assert.equal(problems.length, 1);
  const { graph, errors, report } = buildGraph({ scan: scan(), arch: a, descriptions });
  assert.deepEqual(errors, []);
  assert.deepEqual(graph.nodes[0].label, { ar: 'واجهة', en: 'Storefront' });
  assert.deepEqual(graph.files.find((f) => f.p === 'api/app.py').n, { ar: 'الخادم', en: 'Server' });
  assert.equal(graph.files.find((f) => f.p === 'api/app.py').rt[0].n, 'إنشاء طلب');
  assert.equal(report.missing.routes, 0);
});

test('recent work keeps only what is on the map', () => {
  const recent = { tasks: [{ title: 'T', items: [{ ref: 'api/app.py', change: 'new' }, { ref: 'POST /api/orders' }, { ref: 'gone.js' }] }] };
  const { graph, warnings } = buildGraph({ scan: scan(), arch: arch(), recent });
  assert.equal(graph.recent.tasks[0].items.length, 2);
  assert.equal(graph.recent.tasks[0].items[1].file, 'api/app.py');
  assert.ok(warnings.some((w) => w.includes('gone.js')));
});
