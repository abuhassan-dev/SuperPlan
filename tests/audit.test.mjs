// Stable ids and the baseline, the standalone check, SARIF, and the deep-audit planner.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stamp, applyBaseline, readExtra, saveBaseline } from '../skills/superplan/scripts/lib/findings.mjs';
import { toSarif, findingText } from '../skills/superplan/scripts/lib/sarif.mjs';
import { rankFiles, planAudit, excerpts, contextOf, CHECKS } from '../skills/superplan/scripts/lib/audit.mjs';
import { check } from '../skills/superplan/scripts/check.mjs';
import { plan, verifyPacket } from '../skills/superplan/scripts/audit.mjs';
import { build } from '../skills/superplan/scripts/build.mjs';
import { loadLocales } from '../skills/superplan/scripts/lib/i18n.mjs';
import { memoryContext } from '../skills/superplan/scripts/lib/context.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const locales = loadLocales();
const F = (rule, file, line, params = {}, extra = {}) => ({ rule, category: 'security', severity: 'high', file, line, params, ...extra });
function project() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'superplan-audit-'));
  fs.cpSync(path.join(repo, 'examples', 'coffee-shop'), dir, { recursive: true });
  for (const f of ['graph.json', 'index.html', 'baseline.json', 'advisories.json']) fs.rmSync(path.join(dir, 'superplan', f), { force: true });
  fs.rmSync(path.join(dir, 'superplan', 'audit'), { recursive: true, force: true });
  return dir;
}

test('ids: a finding keeps its id when it only moves to another line', () => {
  const [a] = stamp([F('x', 'a.js', 10, { path: '/p' })]);
  const [b] = stamp([F('x', 'a.js', 42, { path: '/p' })]);
  assert.equal(a.id, b.id);
  assert.notEqual(a.id, stamp([F('x', 'b.js', 10, { path: '/p' })])[0].id);
  assert.notEqual(a.id, stamp([F('y', 'a.js', 10, { path: '/p' })])[0].id);
  assert.notEqual(a.id, stamp([F('x', 'a.js', 10, { path: '/q' })])[0].id);
});

test('ids: two copies of one finding in a file are told apart, in line order', () => {
  const list = stamp([F('x', 'a.js', 30), F('x', 'a.js', 5)]);
  assert.notEqual(list[0].id, list[1].id);
  assert.ok(list[0].id.endsWith('-2') && !list[1].id.includes('-'));
  assert.equal(stamp([{ ...F('x', null, null), overflow: true }])[0].id, undefined);
});

test('baseline: findings are split into new, known and fixed', () => {
  const old = stamp([F('x', 'a.js', 1), F('gone', 'b.js', 1)]);
  const baseline = { savedAt: '2026-01-01T00:00:00Z', findings: old.map((f) => ({ id: f.id, rule: f.rule, file: f.file, severity: f.severity })) };
  const health = applyBaseline({ findings: stamp([F('x', 'a.js', 9), F('fresh', 'c.js', 1)]) }, baseline);
  assert.deepEqual(health.findings.map((f) => !!f.new), [false, true]);
  assert.deepEqual([health.baseline.new, health.baseline.known, health.baseline.fixed], [1, 1, 1]);
  assert.equal(health.baseline.fixedList[0].rule, 'gone');
  assert.equal(applyBaseline({ findings: [] }, null).baseline, undefined);
});

test('audit notes: bad entries are reported and skipped, good ones are read', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'superplan-notes-'));
  try {
    fs.mkdirSync(path.join(dir, 'audit'));
    fs.writeFileSync(path.join(dir, 'audit', '001.json'), JSON.stringify({ findings: [
      { file: 'a.js', line: 3, severity: 'high', title: 'T', what: 'W', fix: 'F', verified: true },
      { file: 'a.js', severity: 'urgent', title: 'T', what: 'W', fix: 'F' },
      { file: 'a.js', severity: 'low', title: '', what: 'W', fix: 'F' },
      { severity: 'low', title: 'T', what: 'W', fix: 'F' },
      { file: 'b.js', severity: 'low', title: { ar: 'عنوان' }, what: { ar: 'شرح' }, fix: { ar: 'حل' }, line: -4 },
    ] }));
    fs.writeFileSync(path.join(dir, 'audit', '002.json'), '{ not json');
    fs.writeFileSync(path.join(dir, 'audit', '003.json'), '{"notes": []}');
    const r = readExtra(dir);
    assert.equal(r.audit.length, 2);
    assert.equal(r.audit[0].verified, true);
    assert.equal(r.audit[1].line, null);
    assert.equal(r.errors.length, 5);
    assert.deepEqual(r.advisories, []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the check passes with a baseline, fails on something new, and drops a refuted note', async () => {
  const dir = project();
  try {
    const first = await check(dir);
    assert.ok(first.blocking.length > 0 && !first.health.baseline);
    saveBaseline(path.join(dir, 'superplan'), first.health);
    const second = await check(dir);
    assert.deepEqual([second.fresh.length, second.blocking.length, second.known], [0, 0, first.fresh.length]);

    fs.mkdirSync(path.join(dir, 'superplan', 'audit'));
    const note = (over) => ({ file: 'api/src/routes/orders.js', line: 16, severity: 'high', title: 'Orders leak', what: 'Any customer reads any order.', fix: 'Check the owner.', ...over });
    fs.writeFileSync(path.join(dir, 'superplan', 'audit', '001.json'), JSON.stringify({ findings: [note({}), note({ title: 'Refuted', verified: false })] }));
    const third = await check(dir);
    assert.deepEqual(third.fresh.map((f) => f.rule), ['audit-note']);
    assert.equal(third.blocking.length, 1);
    assert.deepEqual([third.health.sources.audit, third.health.sources.refuted], [1, 1]);
    assert.equal((await check(dir, { failOn: 'none' })).blocking.length, 0);
    assert.equal(findingText(locales, third.fresh[0], 'en').title, 'Deep audit: Orders leak');

    const v = verifyPacket(dir);
    assert.equal(v.items, 1);
    const packet = JSON.parse(fs.readFileSync(v.file, 'utf8'));
    assert.equal(packet.items[0].in, 'audit/001.json');
    assert.match(packet.items[0].code.code, /16\| /);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the build shows advisories and audit notes, per language, with ids', async () => {
  const dir = project();
  try {
    const sp = path.join(dir, 'superplan');
    fs.mkdirSync(path.join(sp, 'audit'));
    fs.writeFileSync(path.join(sp, 'audit', '001.json'), JSON.stringify({ findings: [{ file: 'api/src/db.js', line: 2, severity: 'low', title: { ar: 'بلا حد', en: 'No limit' }, what: { ar: 'شرح', en: 'Why' }, fix: { ar: 'حل', en: 'Fix' }, verified: true }] }));
    fs.writeFileSync(path.join(sp, 'advisories.json'), JSON.stringify({ v: 1, checkedAt: '2026-12-01T00:00:00Z', advisories: [{ file: 'api/package.json', name: 'express', version: '4.17.0', id: 'GHSA-test', summary: 'Open redirect.', severity: 'high', fixed: '4.19.2' }, { name: 'nameless' }] }));
    const r = await build(dir, { agent: 'claude' });
    assert.ok(r.ok, r.errors?.join('\n'));
    const graph = JSON.parse(fs.readFileSync(path.join(sp, 'graph.json'), 'utf8'));
    const adv = graph.health.findings.find((f) => f.rule === 'dependency-advisory');
    const note = graph.health.findings.find((f) => f.rule === 'audit-note');
    assert.deepEqual([adv.severity, adv.params.variant, adv.evidence], ['high', 'fixed', 'express 4.17.0 → 4.19.2']);
    assert.equal(note.params.variant, 'confirmed');
    assert.ok(graph.health.findings.every((f) => f.overflow || /^[0-9a-f]{10}(-\d+)?$/.test(f.id)));
    assert.equal(findingText(locales, note, 'ar').title, 'تدقيق عميق: بلا حد');
    assert.match(findingText(locales, adv, 'en').what, /express 4\.17\.0.*GHSA-test.*Open redirect\./);
    assert.deepEqual([graph.health.sources.advisories, graph.health.sources.confirmed], [1, 1]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('SARIF: valid shape, levels, fingerprints and baseline state', () => {
  const findings = stamp([F('admin-endpoint-open', 'api/a.js', 6, { method: 'DELETE', path: '/x' }), { ...F('unsafe-html', 'web/b.jsx', 8, { how: 'innerHTML' }), severity: 'medium' }, { ...F('unsafe-html', null, null), overflow: true }]);
  findings[0].new = true;
  const s = toSarif({ findings, baseline: { new: 1 } }, locales);
  assert.equal(s.version, '2.1.0');
  const run = s.runs[0];
  assert.deepEqual(run.tool.driver.rules.map((r) => r.id), ['admin-endpoint-open', 'unsafe-html']);
  assert.deepEqual(run.results.map((r) => [r.level, r.baselineState]), [['error', 'new'], ['warning', 'unchanged']]);
  assert.equal(run.results[0].locations[0].physicalLocation.region.startLine, 6);
  assert.equal(run.results[0].partialFingerprints.superplanId, findings[0].id);
  assert.ok(run.results[0].message.text.length > 20 && !run.results[0].message.text.includes('{'));
  assert.equal(toSarif({ findings: stamp([F('unsafe-html', 'a.js', 1, { how: 'x' })]) }, locales).runs[0].results[0].baselineState, undefined);
});

test('audit plan: risky files come first, tests and tiny files are left out', () => {
  const files = {
    'src/routes/pay.js': "const db = require('./db');\nrouter.post('/pay', async (req, res) => {\n  await db.query('UPDATE x SET amount = ' + req.body.amount);\n  res.json({ ok: true });\n});\n",
    'src/util/format.js': 'export const money = (n) => n.toFixed(2);\nexport const pad = (s) => String(s).padStart(4);\nexport const x = 1;\n',
    'src/routes/pay.test.js': "it('pays', () => { db.query('x'); exec('y'); });\n// more\n// more\n",
  };
  const ctx = memoryContext(files);
  const rec = (p, routes = []) => ({ path: p, category: 'code', lines: files[p].split('\n').length, routes, requests: [] });
  const scan = { files: [rec('src/util/format.js'), rec('src/routes/pay.test.js'), rec('src/routes/pay.js', [{ method: 'POST', path: '/pay', line: 2, auth: false }])] };
  const ranked = rankFiles(scan, ctx, [{ rule: 'sql-built-from-input', file: 'src/routes/pay.js', line: 3 }]);
  assert.deepEqual(ranked.map((r) => r.path), ['src/routes/pay.js']);
  assert.ok(ranked[0].topics.includes('payments') && ranked[0].topics.includes('injection') && ranked[0].topics.includes('endpoints'));
  assert.match(ranked[0].why.join(' '), /1 endpoint, 1 with no sign-in check/);
  const res = planAudit(ranked, [{ rule: 'sql-built-from-input', file: 'src/routes/pay.js', line: 3 }]);
  assert.equal(res.packets.length, 1);
  assert.deepEqual(res.packets[0].files[0].known, ['sql-built-from-input:3']);
  assert.ok(res.packets[0].checks.payments.length && res.packets[0].checks.injection.length);
  assert.ok(Object.keys(res.packets[0].checks).every((k) => CHECKS[k]));
  assert.ok(res.tokens > 0 && res.tokens < 800);
});

test('audit plan: a long file is cut down to the lines that matter, within the cap', () => {
  const lines = Array.from({ length: 900 }, (_, i) => `const v${i} = ${i};`);
  lines[99] = "app.get('/a', handler);";
  lines[499] = "db.query('SELECT ' + q);";
  const file = { text: lines.join('\n'), marks: [[100, 'endpoints'], [500, 'injection']] };
  const ex = excerpts(file);
  assert.deepEqual(ex.map((e) => [e.from, e.to]), [[98, 128], [494, 508]]);
  assert.ok(ex[0].code.startsWith('98| ') && ex[1].code.includes("500| db.query"));
  const many = { text: lines.join('\n'), marks: Array.from({ length: 40 }, (_, i) => [20 * i + 10, 'injection']) };
  assert.ok(excerpts(many).reduce((n, e) => n + e.to - e.from + 1, 0) <= 150);
  assert.deepEqual([contextOf(lines.join('\n'), 3, 5).from, contextOf(lines.join('\n'), 3, 5).to], [1, 8]);
  assert.equal(excerpts({ text: 'a\nb', marks: [] })[0].code, '1| a\n2| b');
});

test('audit plan: the budget limits how much is handed to the agent', () => {
  const body = Array.from({ length: 120 }, (_, i) => `router.get('/r${i}', (req, res) => res.json(db.query('q' + req.query.x)));`).join('\n');
  const files = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`api/auth/f${i}.js`, body]));
  const ctx = memoryContext(files);
  const scan = { files: Object.keys(files).map((p) => ({ path: p, category: 'code', lines: 120, routes: [{ method: 'GET', path: '/r', line: 1, auth: false }], requests: [] })) };
  const ranked = rankFiles(scan, ctx);
  const small = planAudit(ranked, [], { budget: 9000, perPacket: 5000 });
  assert.ok(small.files >= 1 && small.files < 10 && small.skipped === 10 - small.files);
  assert.ok(small.packets.length >= 2 && small.packets.every((p) => p.files.length >= 1));
  assert.equal(planAudit(ranked, [], { top: 3, budget: 1e9 }).files, 3);
});

test('audit: the plan for the example is small, and names what is already known', async () => {
  const dir = project();
  try {
    const r = await plan(dir);
    assert.ok(r.files >= 5 && r.tokens < 6000, `files ${r.files}, tokens ${r.tokens}`);
    const packet = JSON.parse(fs.readFileSync(path.join(dir, 'superplan', '.cache', 'audit', '001.json'), 'utf8'));
    assert.equal(packet.$write, 'superplan/audit/001.json');
    assert.equal(packet.$language, 'ar');
    const admin = packet.files.find((f) => f.path === 'api/src/routes/admin.js');
    assert.ok(admin.known.some((k) => k.startsWith('admin-endpoint-open')));
    assert.equal(verifyPacket(dir).total, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
