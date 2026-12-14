// The whole pipeline on the bundled example, run the way an agent runs it: as separate commands.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scripts = path.join(repo, 'skills', 'superplan', 'scripts');
const run = (script, args, opts = {}) => execFileSync(process.execPath, [path.join(scripts, script), ...args], { encoding: 'utf8', ...opts });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'superplan-e2e-'));
process.env.SUPERPLAN_CONFIG = path.join(tmp, 'config', 'settings.json');   // never the real user's settings
const root = path.join(tmp, 'coffee-shop');
fs.cpSync(path.join(repo, 'examples', 'coffee-shop'), root, { recursive: true });
for (const f of ['graph.json', 'index.html', '.cache']) fs.rmSync(path.join(root, 'superplan', f), { recursive: true, force: true });
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('status says there is no map yet', () => {
  assert.match(run('status.mjs', [root]), /architecture\.json exists but the map has not been built/);
});

test('scan finds the endpoints, the mounts, the sign-in checks and the screens', () => {
  const out = run('scan.mjs', [root]);
  assert.match(out, /ENDPOINTS 7/);
  assert.match(out, /SCREENS 4/);
  assert.match(out, /3 matched to an endpoint/);
  const scan = JSON.parse(fs.readFileSync(path.join(root, 'superplan/.cache/scan.json'), 'utf8'));
  const routes = Object.fromEntries(scan.files.flatMap((f) => f.routes.map((r) => [`${r.method} ${r.path}`, r])));
  assert.equal(routes['POST /api/orders'].auth, true, 'the sign-in check on the mount reaches the routes under it');
  assert.equal(routes['DELETE /api/admin/products/:id'].auth, false);
  assert.ok(scan.files.find((f) => f.path === 'web/src/pages/Checkout.jsx').screens.some((s) => s.route === '/checkout'), 'a screen sits on its page file, not on the router');
});

test('build writes a self-contained map in the map\'s language', () => {
  const out = run('build.mjs', [root, '--agent', 'opencode']);
  assert.match(out, /BUILT superplan\/index\.html/);
  assert.match(out, /DESCRIBED everything has a name/);
  const graph = JSON.parse(fs.readFileSync(path.join(root, 'superplan/graph.json'), 'utf8'));
  assert.equal(graph.lang, 'ar');
  assert.equal(graph.agent, 'opencode');
  assert.equal(graph.stats.routes, 7);
  assert.ok(graph.flows[0].steps.every((s) => s.ref), 'a flow step given as an endpoint lands on its file');
  assert.ok(graph.xedges.some((e) => e.to === 'stripe') && graph.xedges.some((e) => e.to === 'db'));
  const rules = new Set(graph.health.findings.map((f) => f.rule));
  for (const r of ['admin-endpoint-open', 'webhook-unverified', 'sql-built-from-input', 'unsafe-html', 'supabase-table-open']) assert.ok(rules.has(r), `health should report ${r}`);
  assert.ok(!graph.health.findings.some((f) => f.rule === 'secret-in-code'), 'a pk_test_ key is not a secret');
  assert.ok(graph.health.score < 70);

  const html = fs.readFileSync(path.join(root, 'superplan/index.html'), 'utf8');
  assert.match(html, /<html lang="ar" dir="rtl">/);
  assert.ok(!/(src|href)="https?:/.test(html), 'nothing is loaded from the network');
  assert.equal((html.match(/<\/script>/g) || []).length, 3, 'no text from the project can close a script tag');
  const data = JSON.parse(/<script type="application\/json" id="sp-data">(.*?)<\/script>/s.exec(html)[1]);
  assert.equal(data.project.name.ar, 'متجر القهوة');
  const locales = JSON.parse(/<script type="application\/json" id="sp-locales">(.*?)<\/script>/s.exec(html)[1]);
  assert.equal(locales.ar.meta.dir, 'rtl');
});

test('text from a project cannot break out of the page', () => {
  const evil = path.join(tmp, 'evil');
  fs.mkdirSync(path.join(evil, 'superplan'), { recursive: true });
  fs.writeFileSync(path.join(evil, 'a.js'), 'export const x = 1;\n');
  fs.writeFileSync(path.join(evil, 'superplan/architecture.json'), JSON.stringify({ project: { name: '</script><script>alert(1)</script>', summary: '$& $1 <!--' }, nodes: [{ id: 'a', label: '<img src=x onerror=alert(1)>', kind: 'library', paths: ['a.js'] }] }));
  run('build.mjs', [evil]);
  const html = fs.readFileSync(path.join(evil, 'superplan/index.html'), 'utf8');
  assert.equal((html.match(/<\/script>/g) || []).length, 3);
  assert.ok(!html.includes('<script>alert(1)'));
  assert.ok(!html.includes('<img src=x'));
});

test('query answers from the map', () => {
  assert.match(run('query.mjs', ['impact', 'api/src/db.js', root]), /11 files rely on/);
  assert.match(run('query.mjs', ['path', 'web/src/pages/Checkout.jsx', 'api/src/services/email.js', root]), /http POST \/api\/orders/);
  assert.match(run('query.mjs', ['find', 'الدفع', root]), /صفحة الدفع/);
  assert.match(run('query.mjs', ['show', 'POST /api/orders', root]), /sign-in required/);
  assert.match(run('query.mjs', ['health', root, '--lang', 'en']), /admin endpoint/i);
});

test('refresh carries descriptions to a moved file, flags a reshaped one and asks for the new one', () => {
  fs.renameSync(path.join(root, 'web/src/lib/cart.js'), path.join(root, 'web/src/lib/basket.js'));
  for (const f of ['pages/Cart.jsx', 'pages/Checkout.jsx', 'components/ProductCard.jsx']) {
    const p = path.join(root, 'web/src', f);
    fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace('lib/cart.js', 'lib/basket.js'));
  }
  fs.appendFileSync(path.join(root, 'api/src/db.js'), '\nfunction close() { return pool.end(); }\nmodule.exports.close = close;\nexports.close = close;\n');
  fs.writeFileSync(path.join(root, 'api/src/routes/health.js'), "const express = require('express');\nconst router = express.Router();\nrouter.get('/health', (req, res) => res.json({ ok: true }));\nmodule.exports = router;\n");
  fs.rmSync(path.join(root, 'api/tests/orders.test.js'));
  const out = run('refresh.mjs', [root]);
  assert.match(out, /1 new/);
  assert.match(out, /1 moved/);
  assert.match(out, /1 deleted/);
  assert.match(out, /web\/src\/lib\/cart\.js → web\/src\/lib\/basket\.js/);
  const desc = JSON.parse(fs.readFileSync(path.join(root, 'superplan/descriptions/all.json'), 'utf8'));
  assert.ok(desc['web/src/lib/basket.js'] && !desc['web/src/lib/cart.js']);
  assert.ok(!desc['api/tests/orders.test.js']);
  assert.match(run('describe.mjs', [root]), /worksheets\/api\.routes\.md/);
  const ws = fs.readFileSync(path.join(root, 'superplan/.cache/worksheets/api.routes.md'), 'utf8');
  assert.match(ws, /api\/src\/routes\/health\.js/);
  assert.match(ws, /in \*\*Arabic\*\*/);
});

test('the local server serves the map to this computer only and passes questions on', async () => {
  const fake = path.join(tmp, 'fake-agent.mjs');
  fs.writeFileSync(fake, "#!/usr/bin/env node\nconsole.log('The checkout page sends the order to the server.\\n\\nCARDS: web/src/pages/Checkout.jsx, api.routes');\n");
  fs.chmodSync(fake, 0o755);
  const child = spawn(process.execPath, [path.join(scripts, 'serve.mjs'), root, '--port', '47613'], { env: { ...process.env, SUPERPLAN_ASK_BIN: fake }, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    await new Promise((resolve, reject) => { child.stdout.once('data', resolve); child.once('exit', () => reject(new Error('server exited'))); setTimeout(() => reject(new Error('server did not start')), 8000); });
    const base = 'http://127.0.0.1:47613';
    const page = await fetch(base + '/');
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
    assert.equal((await (await fetch(base + '/api/info')).json()).ask, true);
    const ans = await (await fetch(base + '/api/ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: 'How does checkout work?' }) })).json();
    assert.match(ans.answer, /checkout page/);
    assert.ok(!ans.answer.includes('CARDS'));
    assert.deepEqual(ans.cards, ['web/src/pages/Checkout.jsx', 'api.routes']);
    const foreign = await fetch(base + '/api/ask', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, body: '{"prompt":"x"}' });
    assert.equal(foreign.status, 403, 'another website cannot use the server');
    assert.equal((await fetch(base + '/../../etc/passwd')).status, 404);
    const post = (body, headers = {}) => fetch(base + '/api/settings', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
    assert.equal((await (await post({ language: 'ar' })).json()).settings.language, 'ar');
    assert.equal((await (await fetch(base + '/api/info')).json()).settings.language, 'ar');
    assert.equal((await post({ language: '../../x' })).status, 400, 'only a language code is accepted');
    assert.equal((await post({ language: 'fr' }, { origin: 'https://evil.example' })).status, 403);
    assert.equal((await (await post({ language: null })).json()).settings.language, null);
    assert.equal((await fetch(base + '/api/ask', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'x' })).status, 415);
  } finally { child.kill(); }
});

test('the installer puts the skill where each agent reads it, and removes only its own', () => {
  const home = path.join(tmp, 'home');
  fs.mkdirSync(home, { recursive: true });
  const env = { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: '', CODEX_HOME: '', CLAUDE_CONFIG_DIR: '' };
  const install = (...a) => execFileSync(process.execPath, [path.join(repo, 'install.mjs'), ...a], { encoding: 'utf8', env });
  install('--agent', 'all');
  for (const p of ['.claude/skills/superplan/SKILL.md', '.codex/skills/superplan/SKILL.md', '.config/opencode/skills/superplan/SKILL.md', '.config/opencode/commands/superplan.md', '.claude/skills/superplan/locales/ar/ui.json', '.codex/skills/superplan/viewer/index.html'])
    assert.ok(fs.existsSync(path.join(home, p)), p);
  const proj = path.join(tmp, 'proj');
  fs.mkdirSync(proj);
  install('--agent', 'all', '--project', proj);
  for (const p of ['.claude/skills/superplan/SKILL.md', '.agents/skills/superplan/SKILL.md', '.opencode/skills/superplan/SKILL.md']) assert.ok(fs.existsSync(path.join(proj, p)), p);
  // Someone's own folder of the same name is never touched.
  const mine = path.join(home, '.claude/skills/superplan');
  fs.rmSync(mine, { recursive: true });
  fs.mkdirSync(mine, { recursive: true });
  fs.writeFileSync(path.join(mine, 'notes.txt'), 'mine');
  assert.match(install('--agent', 'claude'), /already exists and was not installed by this script/);
  assert.match(install('--agent', 'all', '--uninstall'), /left .* alone/);
  assert.ok(fs.existsSync(path.join(mine, 'notes.txt')));
  assert.ok(!fs.existsSync(path.join(home, '.codex/skills/superplan')));
});

test('language settings: a saved default, and a map translated without rewriting it', () => {
  const cfg = (...a) => execFileSync(process.execPath, [path.join(scripts, 'config.mjs'), ...a], { encoding: 'utf8' });
  assert.match(cfg(), /LANGUAGE not set/);
  assert.match(cfg('set', 'language', 'en'), /LANGUAGE en \(English\)/);
  assert.throws(() => execFileSync(process.execPath, [path.join(scripts, 'config.mjs'), 'set', 'language', 'not a code'], { encoding: 'utf8', stdio: 'pipe' }));
  assert.match(cfg('set', 'languages', 'fr'), /ALSO TRANSLATE INTO fr/);
  assert.match(run('status.mjs', [root]), /USER LANGUAGE SETTING: write maps in en · also translate into fr/);

  // The example is written in Arabic and English; ask for French on top.
  assert.match(run('build.mjs', [root]), /TO TRANSLATE fr {2}→ run translate\.mjs --to fr/);
  const out = run('translate.mjs', [root, '--to', 'fr', '--size', '30']);
  assert.match(out, /0 of \d+ texts done/);
  const wsDir = path.join(root, 'superplan/.cache/translate/fr');
  const sheets = fs.readdirSync(wsDir).sort();
  assert.ok(sheets.length >= 1);
  // The bilingual example has few plain strings; make sure a plain one translates and shows up keyed in the page.
  const first = JSON.parse(fs.readFileSync(path.join(wsDir, sheets[0]), 'utf8'));
  const src = Object.keys(first)[0];
  fs.mkdirSync(path.join(root, 'superplan/translations/fr'), { recursive: true });
  fs.writeFileSync(path.join(root, 'superplan/translations/fr', sheets[0]), JSON.stringify({ [src]: 'Bonjour </script>', 'not in the map': 'x' }));
  assert.match(run('build.mjs', [root]), /TRANSLATED fr 1 of \d+ texts/);
  const graph = JSON.parse(fs.readFileSync(path.join(root, 'superplan/graph.json'), 'utf8'));
  assert.ok(graph.langs.includes('fr') && graph.langs.includes('ar') && graph.langs.includes('en'));
  assert.deepEqual(Object.values(graph.tr.fr), ['Bonjour </script>'], 'only text that is on the map is carried');
  const html = fs.readFileSync(path.join(root, 'superplan/index.html'), 'utf8');
  assert.equal((html.match(/<\/script>/g) || []).length, 3, 'a translation cannot close a script tag either');
  assert.match(run('translate.mjs', [root, '--to', 'fr']), /1 of \d+ texts done/);
  assert.throws(() => run('translate.mjs', [root, '--to', 'ar'], { stdio: 'pipe' }), 'the map is already in Arabic');
  cfg('unset', 'language'); cfg('unset', 'languages');
});

test('the viewer and the scripts key a text the same way', async () => {
  const { textKey } = await import('../skills/superplan/scripts/lib/texts.mjs');
  const src = fs.readFileSync(path.join(repo, 'skills/superplan/viewer/10-core.js'), 'utf8');
  const body = /const KEYS = new Map\(\);\nfunction textKey\(s\) \{[\s\S]*?\n\}/.exec(src)[0];
  const viewerKey = new Function(body + '; return textKey;')();
  for (const s of ['', 'Storefront', 'واجهة المتجر', 'a'.repeat(5000), '🙂 mixed نص', 'Takes card payments at checkout.']) assert.equal(viewerKey(s), textKey(s));
  assert.notEqual(textKey('ab'), textKey('ba'));
});
