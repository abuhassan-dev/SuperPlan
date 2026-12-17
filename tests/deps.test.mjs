import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLockfile, findLockfiles, checkAdvisories, inventory, LOCKFILES, cvss3Score } from '../skills/superplan/scripts/lib/deps.mjs';

const names = (list) => list.map((p) => `${p.ecosystem}:${p.name}@${p.version}`).sort();

test('package-lock v2/v3: nested and scoped node_modules, project and links skipped', () => {
  const lock = JSON.stringify({
    lockfileVersion: 3,
    packages: {
      '': { name: 'app', version: '1.0.0' },
      'node_modules/lodash': { version: '4.17.20' },
      'node_modules/@babel/core': { version: '7.1.0' },
      'node_modules/a/node_modules/lodash': { version: '3.10.1' },
      'node_modules/@x/y/node_modules/@babel/core': { version: '7.1.0' },
      'node_modules/local': { resolved: 'packages/local', link: true },
    },
  });
  assert.deepEqual(names(parseLockfile('web/package-lock.json', lock)), ['npm:@babel/core@7.1.0', 'npm:lodash@3.10.1', 'npm:lodash@4.17.20']);
});

test('package-lock v1 dependency tree and npm-shrinkwrap', () => {
  const lock = JSON.stringify({ lockfileVersion: 1, dependencies: {
    express: { version: '4.17.1', dependencies: { qs: { version: '6.7.0' } } },
    mine: { version: 'file:../mine' },
  } });
  assert.deepEqual(names(parseLockfile('package-lock.json', lock)), ['npm:express@4.17.1', 'npm:qs@6.7.0']);
  assert.equal(parseLockfile('npm-shrinkwrap.json', lock).length, 2);
});

test('malformed or unknown input returns [] and never throws', () => {
  assert.deepEqual(parseLockfile('package-lock.json', '{ not json'), []);
  assert.deepEqual(parseLockfile('composer.lock', '[[['), []);
  assert.deepEqual(parseLockfile('Pipfile.lock', 'null'), []);
  assert.deepEqual(parseLockfile('README.md', 'lodash==1.0.0'), []);
  assert.deepEqual(parseLockfile('yarn.lock', undefined), []);
});

test('yarn.lock v1 with CRLF and scoped names', () => {
  const text = [
    '# yarn lockfile v1', '',
    '"@babel/code-frame@^7.0.0", "@babel/code-frame@^7.10.4":',
    '  version "7.10.4"',
    '  resolved "https://registry.yarnpkg.com/x"', '',
    'lodash@^4.17.15:',
    '  version "4.17.21"', '',
  ].join('\r\n');
  assert.deepEqual(names(parseLockfile('yarn.lock', text)), ['npm:@babel/code-frame@7.10.4', 'npm:lodash@4.17.21']);
});

test('yarn.lock berry skips metadata and workspaces', () => {
  const text = `__metadata:
  version: 6

"app@workspace:.":
  version: 0.0.0-use.local

"lodash@npm:^4.17.0":
  version: 4.17.21
  resolution: "lodash@npm:4.17.21"

"@types/node@npm:*, @types/node@npm:^18":
  version: 18.11.9
`;
  assert.deepEqual(names(parseLockfile('yarn.lock', text)), ['npm:@types/node@18.11.9', 'npm:lodash@4.17.21']);
});

test('pnpm-lock.yaml v5, v6 and v9 key shapes; importers ignored', () => {
  const v5 = `lockfileVersion: 5.4
specifiers:
  lodash: ^4.17.0
dependencies:
  lodash: 4.17.21
packages:
  /lodash/4.17.21:
    resolution: {integrity: sha512-x}
  /@babel/core/7.1.0_react@18.0.0:
    dev: false
`;
  const v6 = `lockfileVersion: '6.0'
importers:
  .:
    dependencies:
      react:
        specifier: ^18
        version: 18.2.0
packages:
  /react@18.2.0:
    resolution: {integrity: sha512-x}
  /@scope/name@1.2.3(react@18.2.0):
    dev: false
`;
  const v9 = `lockfileVersion: '9.0'
packages:
  '@babel/core@7.24.0':
    resolution: {integrity: sha512-x}
  lodash@4.17.21:
    resolution: {integrity: sha512-x}
snapshots:
  lodash@4.17.21: {}
`;
  assert.deepEqual(names(parseLockfile('pnpm-lock.yaml', v5)), ['npm:@babel/core@7.1.0', 'npm:lodash@4.17.21']);
  assert.deepEqual(names(parseLockfile('pnpm-lock.yaml', v6)), ['npm:@scope/name@1.2.3', 'npm:react@18.2.0']);
  assert.deepEqual(names(parseLockfile('pnpm-lock.yaml', v9)), ['npm:@babel/core@7.24.0', 'npm:lodash@4.17.21']);
});

test('requirements.txt keeps only exact pins', () => {
  const text = [
    '# comment', '-r base.txt', '--index-url https://x', 'Django==3.2.1  # pinned',
    'requests[security]==2.25.0 ; python_version > "3"', 'flask>=2.0', 'numpy', 'six==1.*', 'urllib3 == 1.26.4',
  ].join('\r\n');
  assert.deepEqual(names(parseLockfile('requirements.txt', text)), ['PyPI:Django@3.2.1', 'PyPI:requests@2.25.0', 'PyPI:urllib3@1.26.4']);
});

test('poetry.lock and uv.lock', () => {
  const poetry = `[[package]]
name = "requests"
version = "2.25.0"
description = "x"

[package.dependencies]
version = "9.9.9"

[[package]]
name = "idna"
version = "2.10"
`;
  assert.deepEqual(names(parseLockfile('poetry.lock', poetry)), ['PyPI:idna@2.10', 'PyPI:requests@2.25.0']);
  const uv = `version = 1

[[package]]
name = "app"
version = "0.1.0"
source = { editable = "." }

[[package]]
name = "jinja2"
version = "3.1.2"
source = { registry = "https://pypi.org/simple" }
`;
  assert.deepEqual(names(parseLockfile('uv.lock', uv)), ['PyPI:jinja2@3.1.2']);
});

test('Pipfile.lock default and develop', () => {
  const text = JSON.stringify({ _meta: {}, default: { django: { version: '==3.2.1' } }, develop: { pytest: { version: '==6.0.0' }, local: { path: '.' } } });
  assert.deepEqual(names(parseLockfile('Pipfile.lock', text)), ['PyPI:django@3.2.1', 'PyPI:pytest@6.0.0']);
});

test('go.sum ignores /go.mod lines and dedupes', () => {
  const text = [
    'github.com/gin-gonic/gin v1.6.0 h1:abc=',
    'github.com/gin-gonic/gin v1.6.0/go.mod h1:def=',
    'github.com/gin-gonic/gin v1.6.0 h1:abc=',
    'golang.org/x/text v0.3.2/go.mod h1:x=',
    'github.com/old/lib v2.0.0+incompatible h1:y=',
  ].join('\n');
  assert.deepEqual(names(parseLockfile('svc/go.sum', text)), ['Go:github.com/gin-gonic/gin@1.6.0', 'Go:github.com/old/lib@2.0.0']);
});

test('Cargo.lock skips workspace crates with no source', () => {
  const text = `version = 3

[[package]]
name = "myapp"
version = "0.1.0"

[[package]]
name = "smallvec"
version = "1.6.0"
source = "registry+https://github.com/rust-lang/crates.io-index"
`;
  assert.deepEqual(names(parseLockfile('Cargo.lock', text)), ['crates.io:smallvec@1.6.0']);
});

test('composer.lock packages and packages-dev, leading v stripped', () => {
  const text = JSON.stringify({ packages: [{ name: 'guzzlehttp/guzzle', version: 'v7.4.0' }, { name: 'x/y', version: 'dev-main' }], 'packages-dev': [{ name: 'phpunit/phpunit', version: '9.5.0' }] });
  assert.deepEqual(names(parseLockfile('composer.lock', text)), ['Packagist:guzzlehttp/guzzle@7.4.0', 'Packagist:phpunit/phpunit@9.5.0']);
});

test('Gemfile.lock reads GEM specs only', () => {
  const text = [
    'GIT', '  remote: https://github.com/x/y.git', '  specs:', '    fromgit (0.1.0)', '',
    'GEM', '  remote: https://rubygems.org/', '  specs:', '    rails (6.1.0)', '      actionpack (= 6.1.0)',
    '    nokogiri (1.13.10-x86_64-linux)', '      racc (~> 1.4)', '',
    'PLATFORMS', '  ruby', '',
  ].join('\r\n');
  assert.deepEqual(names(parseLockfile('Gemfile.lock', text)), ['RubyGems:nokogiri@1.13.10', 'RubyGems:rails@6.1.0']);
});

test('pubspec.lock keeps hosted packages', () => {
  const text = `packages:
  http:
    dependency: "direct main"
    description:
      name: http
      url: "https://pub.dev"
    source: hosted
    version: "0.13.4"
  flutter:
    dependency: "direct main"
    description: flutter
    source: sdk
    version: "0.0.0"
sdks:
  dart: ">=2.17.0 <3.0.0"
`;
  assert.deepEqual(names(parseLockfile('pubspec.lock', text)), ['Pub:http@0.13.4']);
});

test('findLockfiles matches base names and skips vendored folders', () => {
  const paths = ['package-lock.json', 'api/go.sum', 'node_modules/x/package-lock.json', 'vendor/a/composer.lock', '.git/yarn.lock',
    'web/yarn.lock', 'docs/package.json', 'my-yarn.lock', 'apps/a/node_modules/b/Cargo.lock'];
  assert.deepEqual(findLockfiles(paths), ['package-lock.json', 'api/go.sum', 'web/yarn.lock']);
  assert.ok(LOCKFILES.includes('pubspec.lock') && LOCKFILES.length === 13);
});

test('inventory tags each package with its file and survives unreadable files', () => {
  const files = { 'go.sum': 'golang.org/x/text v0.3.2 h1:x=\n', 'web/requirements.txt': 'flask==1.0\n' };
  const inv = inventory('/root', ['go.sum', 'web/requirements.txt', 'Cargo.lock', 'src/a.js'], (rel) => {
    if (!(rel in files)) throw new Error('missing');
    return files[rel];
  });
  assert.deepEqual(inv.lockfiles, ['go.sum', 'web/requirements.txt', 'Cargo.lock']);
  assert.deepEqual(inv.packages, [
    { file: 'go.sum', ecosystem: 'Go', name: 'golang.org/x/text', version: '0.3.2' },
    { file: 'web/requirements.txt', ecosystem: 'PyPI', name: 'flask', version: '1.0' },
  ]);
});

// ---- checkAdvisories with a fake fetch ----

const json = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

function fakeOsv({ batches, vulns, calls = [] }) {
  return async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith('/v1/querybatch')) return batches.shift()(JSON.parse(init.body));
    const id = decodeURIComponent(url.split('/v1/vulns/')[1]);
    return vulns[id] ? json(vulns[id]) : json({}, 404);
  };
}

const PKGS = [
  { file: 'package-lock.json', ecosystem: 'npm', name: 'lodash', version: '4.17.20' },
  { file: 'web/package-lock.json', ecosystem: 'npm', name: 'lodash', version: '4.17.20' },
  { file: 'requirements.txt', ecosystem: 'PyPI', name: 'django', version: '3.2.1' },
];

test('checkAdvisories: one query per unique version, details, fixed, url and sort', async () => {
  const calls = [];
  const fetchImpl = fakeOsv({
    calls,
    batches: [(body) => {
      assert.deepEqual(body.queries, [
        { package: { name: 'lodash', ecosystem: 'npm' }, version: '4.17.20' },
        { package: { name: 'django', ecosystem: 'PyPI' }, version: '3.2.1' },
      ]);
      return json({ results: [{ vulns: [{ id: 'GHSA-low' }, { id: 'GHSA-high' }] }, { vulns: [{ id: 'PYSEC-1' }] }] });
    }],
    vulns: {
      'GHSA-high': { id: 'GHSA-high', aliases: ['CVE-2021-23337'], summary: 'Command injection in lodash', database_specific: { severity: 'HIGH' },
        affected: [{ package: { ecosystem: 'npm', name: 'lodash' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '4.17.21' }] }, { events: [{ introduced: '3.0.0' }, { fixed: '3.10.2' }] }] },
          { package: { ecosystem: 'npm', name: 'lodash-es' }, ranges: [{ events: [{ fixed: '1.0.0' }] }] }] },
      'GHSA-low': { id: 'GHSA-low', details: 'First line of details\nmore', database_specific: { severity: 'LOW' }, affected: [] },
      'PYSEC-1': { id: 'PYSEC-1', summary: 'x'.repeat(300), affected: [{ package: { ecosystem: 'PyPI', name: 'django' }, ranges: [{ events: [{ fixed: '3.2.10' }, { fixed: '3.2.2' }] }] }] },
    },
  });
  const { advisories, errors } = await checkAdvisories(PKGS, { fetchImpl, endpoint: 'https://osv.test' });
  assert.deepEqual(errors, []);
  assert.equal(calls.filter((c) => c.url.includes('/v1/vulns/')).length, 3);
  assert.equal(calls[0].url, 'https://osv.test/v1/querybatch');
  assert.deepEqual(advisories.map((a) => `${a.severity} ${a.name} ${a.id} ${a.file}`), [
    'high lodash GHSA-high package-lock.json',
    'high lodash GHSA-high web/package-lock.json',
    'medium django PYSEC-1 requirements.txt',
    'low lodash GHSA-low package-lock.json',
    'low lodash GHSA-low web/package-lock.json',
  ]);
  const hi = advisories[0];
  assert.equal(hi.fixed, '3.10.2');
  assert.deepEqual(hi.aliases, ['CVE-2021-23337']);
  assert.equal(hi.url, 'https://osv.dev/vulnerability/GHSA-high');
  assert.deepEqual(Object.keys(hi), ['file', 'ecosystem', 'name', 'version', 'id', 'aliases', 'summary', 'severity', 'fixed', 'url']);
  assert.equal(advisories[2].fixed, '3.2.2');
  assert.equal(advisories[2].summary.length, 160);
  assert.equal(advisories[3].summary, 'First line of details');
  assert.equal(advisories[3].fixed, null);
});

test('severity mapping from labels and CVSS v3 vectors', async () => {
  const vulns = {
    A: { database_specific: { severity: 'CRITICAL' } },
    B: { database_specific: { severity: 'MODERATE' } },
    C: { severity: [{ type: 'CVSS_V3', score: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H' }] },
    D: { severity: [{ type: 'CVSS_V3', score: 'CVSS:3.1/AV:L/AC:H/PR:H/UI:R/S:U/C:L/I:N/A:N' }] },
    E: { severity: [{ type: 'CVSS_V4', score: 'CVSS:4.0/AV:N' }] },
    F: { severity: [{ type: 'CVSS_V3', score: '5.3' }] },
  };
  const ids = Object.keys(vulns);
  const fetchImpl = fakeOsv({ batches: [() => json({ results: [{ vulns: ids.map((id) => ({ id })) }] })], vulns });
  const { advisories } = await checkAdvisories([PKGS[0]], { fetchImpl });
  const by = Object.fromEntries(advisories.map((a) => [a.id, a.severity]));
  assert.deepEqual(by, { A: 'high', B: 'medium', C: 'high', D: 'low', E: 'medium', F: 'medium' });
  assert.equal(cvss3Score('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H'), 9.8);
  assert.equal(cvss3Score('CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N'), 6.1);
  assert.equal(cvss3Score('nonsense'), null);
});

test('checkAdvisories follows next_page_token for the queries that have one', async () => {
  const bodies = [];
  const fetchImpl = fakeOsv({
    batches: [
      (b) => { bodies.push(b); return json({ results: [{ vulns: [{ id: 'V1' }], next_page_token: 'tok' }, {}] }); },
      (b) => { bodies.push(b); return json({ results: [{ vulns: [{ id: 'V2' }] }] }); },
    ],
    vulns: { V1: { id: 'V1' }, V2: { id: 'V2' } },
  });
  const { advisories } = await checkAdvisories([PKGS[0], PKGS[2]], { fetchImpl });
  assert.equal(bodies[1].queries.length, 1);
  assert.equal(bodies[1].queries[0].page_token, 'tok');
  assert.equal(bodies[1].queries[0].package.name, 'lodash');
  assert.deepEqual(advisories.map((a) => a.id), ['V1', 'V2']);
});

test('checkAdvisories chunks queries by batch size', async () => {
  const sizes = [];
  const fetchImpl = fakeOsv({ batches: [1, 2, 3].map(() => (b) => { sizes.push(b.queries.length); return json({ results: [] }); }), vulns: {} });
  const pkgs = Array.from({ length: 5 }, (_, i) => ({ file: 'f', ecosystem: 'npm', name: 'p' + i, version: '1.0.0' }));
  const res = await checkAdvisories(pkgs, { fetchImpl, batch: 2 });
  assert.deepEqual(sizes, [2, 2, 1]);
  assert.deepEqual(res.advisories, []);
});

test('HTTP 500 yields a readable error, not a throw', async () => {
  const fetchImpl = async () => json({}, 500);
  const res = await checkAdvisories(PKGS, { fetchImpl });
  assert.deepEqual(res.advisories, []);
  assert.equal(res.errors.length, 1);
  assert.match(res.errors[0], /querybatch.*HTTP 500/);
  assert.deepEqual(res.requests, { sent: 1, failed: 1 });
});

test('a rejected or hanging request is reported and the rest still returned', async () => {
  const rejecting = async () => { throw new TypeError('fetch failed'); };
  const r1 = await checkAdvisories(PKGS, { fetchImpl: rejecting });
  assert.match(r1.errors[0], /fetch failed/);

  // a detail request that never settles: the timeout must cut it off and keep the id
  const fetchImpl = (url) => url.endsWith('/querybatch')
    ? Promise.resolve(json({ results: [{ vulns: [{ id: 'SLOW' }] }] }))
    : new Promise(() => {});
  const r2 = await checkAdvisories([PKGS[0]], { fetchImpl, timeoutMs: 30 });
  assert.match(r2.errors[0], /vulns\/SLOW: timed out/);
  assert.equal(r2.advisories.length, 1);
  assert.equal(r2.advisories[0].summary, '');
  assert.equal(r2.advisories[0].severity, 'medium');
});

test('maxDetails caps detail requests and keeps the remaining ids', async () => {
  const calls = [];
  const fetchImpl = fakeOsv({ calls, batches: [() => json({ results: [{ vulns: [{ id: 'A' }, { id: 'B' }, { id: 'C' }] }] })], vulns: { A: { summary: 'a' }, B: { summary: 'b' }, C: { summary: 'c' } } });
  const { advisories } = await checkAdvisories([PKGS[0]], { fetchImpl, maxDetails: 1 });
  assert.equal(calls.length, 2);
  assert.deepEqual(advisories.map((a) => [a.id, a.summary]), [['A', 'a'], ['B', ''], ['C', '']]);
});

test('no packages means no requests', async () => {
  let called = false;
  const res = await checkAdvisories([], { fetchImpl: async () => { called = true; } });
  assert.equal(called, false);
  assert.deepEqual(res.advisories, []);
});
