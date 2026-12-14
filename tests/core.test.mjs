import test from 'node:test';
import assert from 'node:assert/strict';
import { normRoute, joinRoute, mask, parseArgs } from '../skills/superplan/scripts/lib/util.mjs';
import { matchGlob, literalPrefix } from '../skills/superplan/scripts/lib/glob.mjs';
import { matchRequests, hostOf } from '../skills/superplan/scripts/lib/match.mjs';
import { memoryContext } from '../skills/superplan/scripts/lib/context.mjs';
import { categorize } from '../skills/superplan/scripts/lib/walk.mjs';
import { detectAgent } from '../skills/superplan/scripts/lib/agent.mjs';

test('normRoute makes every framework spell a path the same way', () => {
  for (const p of ['/users/<int:id>', '/users/{id}', '/users/[id]', '/users/:id', 'users/{id:int}/'])
    assert.equal(normRoute(p), '/users/:id');
  assert.equal(normRoute('/users/${userId}'), '/users/:param');
  assert.equal(normRoute('https://api.example.com/v1/x?y=1#z'), '/v1/x');
  assert.equal(normRoute('/docs/[...slug]'), '/docs/*');
  assert.equal(normRoute('/files/<path:rest>'), '/files/*');
  assert.equal(normRoute(''), '/');
  assert.equal(joinRoute('/api/', '/orders', ':id'), '/api/orders/:id');
});

test('mask hides the middle of a value', () => {
  assert.equal(mask('sk_live_abcdefghijklmnop').startsWith('sk_l'), true);
  assert.equal(mask('sk_live_abcdefghijklmnop').includes('abcdefgh'), false);
  assert.equal(mask('short'), '•••••');
});

test('parseArgs', () => {
  assert.deepEqual(parseArgs(['root', '--json', '--agent', 'codex', '--lang=ar']), { _: ['root'], json: true, agent: 'codex', lang: 'ar' });
});

test('globs', () => {
  assert.ok(matchGlob('web/src', 'web/src/pages/Home.tsx'), 'a plain folder matches what is inside it');
  assert.ok(!matchGlob('web/src', 'web/src2/x.ts'));
  assert.ok(matchGlob('web/**/*.test.{ts,tsx}', 'web/src/a/b.test.tsx'));
  assert.ok(matchGlob('**/*.test.ts', 'a.test.ts'), '**/ also matches no folder at all');
  assert.ok(!matchGlob('src/*.ts', 'src/a/b.ts'), '* stays inside one folder');
  assert.ok(matchGlob('app/orders/[id]/**', 'app/orders/[id]/page.tsx'), 'brackets are literal');
  assert.ok(matchGlob('npm:@stripe/*', 'npm:@stripe/stripe-js'));
  assert.ok(literalPrefix('web/src/pages') > literalPrefix('web/**'));
});

test('requests are matched to endpoints', () => {
  const files = [
    { path: 'web/api.ts', routes: [], requests: [
      { method: 'GET', url: '/api/orders/:param', line: 1 },
      { method: 'POST', url: '/orders', line: 2 },                      // the base URL adds /api
      { method: 'POST', url: 'https://api.stripe.com/v1/charges', line: 3 },
      { method: 'GET', url: 'http://localhost:4000/api/health', line: 4 },
      { method: 'GET', url: '/:param', line: 5 },                       // nothing literal: never matched
    ] },
    { path: 'api/orders.py', requests: [], routes: [{ method: 'GET', path: '/api/orders/:id' }, { method: 'POST', path: '/api/orders' }, { method: 'DELETE', path: '/api/orders/:id' }] },
    { path: 'api/health.py', requests: [], routes: [{ method: 'ANY', path: '/api/health' }] },
  ];
  const links = matchRequests(files);
  const at = (line) => links.find((l) => l.line === line);
  assert.equal(at(1).route, 'GET /api/orders/:id');
  assert.equal(at(2).route, 'POST /api/orders');
  assert.equal(at(3), undefined, 'a call to an outside host is not ours');
  assert.equal(at(4).to, 'api/health.py', 'localhost is ours');
  assert.equal(at(5), undefined);
  assert.equal(hostOf('https://API.Stripe.com:443/v1'), 'api.stripe.com');
  assert.equal(hostOf('/relative'), null);
});

test('context helpers', () => {
  const ctx = memoryContext({ 'a/package.json': '{ "name": "x", // comment\n "deps": [1,], }', 'a/src/Button.tsx': '﻿hi', 'tsconfig.json': '{}' });
  assert.equal(ctx.json('a/package.json').name, 'x', 'comments and trailing commas are tolerated');
  assert.equal(ctx.read('a/src/Button.tsx'), 'hi', 'the byte-order mark is dropped');
  assert.equal(ctx.nearest('a/src/Button.tsx', 'package.json'), 'a/package.json');
  assert.equal(ctx.nearest('a/src/Button.tsx', 'tsconfig.json'), 'tsconfig.json');
  assert.deepEqual(ctx.byBase('Button'), ['a/src/Button.tsx']);
  assert.equal(ctx.join('a/src', '../lib/x.ts'), 'a/lib/x.ts');
  assert.equal(ctx.join('a', '../../x'), null, 'a path may not leave the root');
  assert.equal(ctx.read('missing'), null);
});

test('categories', () => {
  assert.equal(categorize('src/a.ts', true), 'code');
  assert.equal(categorize('src/a.test.ts', true), 'test');
  assert.equal(categorize('tests/test_x.py', true), 'test');
  assert.equal(categorize('README.md', false), 'docs');
  assert.equal(categorize('db/schema.sql', false), 'data');
  assert.equal(categorize('.env.local', false), 'config');
  assert.equal(categorize('app.css', false), 'style');
});

test('the running agent is recognised', () => {
  assert.equal(detectAgent({ CLAUDECODE: '1' }), 'claude');
  assert.equal(detectAgent({ CODEX_SANDBOX: 'seatbelt' }), 'codex');
  assert.equal(detectAgent({ OPENCODE: '1' }), 'opencode');
  assert.equal(detectAgent({ CLAUDECODE: '1' }, 'opencode'), 'opencode', 'an explicit choice wins');
  assert.equal(detectAgent({ SUPERPLAN_AGENT: 'codex' }), 'codex');
  assert.equal(detectAgent({}), 'claude');
});

test('walk: a node_modules folder that git tracks is noticed, and none of it is read', async () => {
  const { listFiles } = await import('../skills/superplan/scripts/lib/walk.mjs');
  const fs = await import('node:fs'); const os = await import('node:os'); const path = await import('node:path');
  const { execFileSync } = await import('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'superplan-nm-'));
  try {
    fs.mkdirSync(path.join(dir, 'node_modules/x'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'node_modules/x/index.js'), '1');
    fs.writeFileSync(path.join(dir, 'node_modules/x/b.js'), '1');
    fs.writeFileSync(path.join(dir, 'a.js'), '1');
    const git = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'ignore' });
    try { git('init', '-q'); git('add', '-A'); } catch { return; }
    const r = listFiles(dir);
    assert.deepEqual(r.paths, ['a.js']);
    assert.equal(r.all.filter((p) => p.startsWith('node_modules/')).length, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('routes: an optional ASP.NET parameter is still a parameter', () => {
  assert.equal(normRoute('/api/items/{id?}'), normRoute('/api/items/:id'));
  assert.equal(normRoute('/api/items/{id:int?}'), normRoute('/api/items/:id'));
});

test('match: the Android emulator\'s address for this computer is local', () => {
  assert.equal(hostOf('http://10.0.2.2:3000/api/x'), hostOf('http://localhost:3000/api/x'));
});
