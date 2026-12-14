#!/usr/bin/env node
// The map's small local server: serves superplan/index.html, tells an open tab when the map is
// rebuilt, and passes questions to the coding agent's CLI in read-only mode.
//   node serve.mjs [root] [--port N]
// It listens on this computer only (127.0.0.1) and refuses requests that come from other sites.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { AGENTS, answeringAgent } from './lib/agent.mjs';
import { OUT_DIR, hash, parseArgs, readJson, writeJson, fail } from './lib/util.mjs';
import { readSettings, writeSettings } from './lib/settings.mjs';

const args = parseArgs();
const root = path.resolve(args._[0] || '.');
const out = path.join(root, OUT_DIR);
const indexFile = path.join(out, 'index.html');
if (!fs.existsSync(indexFile)) fail(`${OUT_DIR}/index.html does not exist: run build.mjs first`);

const ASK_TIMEOUT_MS = 4 * 60 * 1000;
const MAX_BODY = 64 * 1024;
const clients = new Set();
let asking = 0;

const graphAgent = () => readJson(path.join(out, 'graph.json'), {})?.agent;
function askAgent() {
  if (process.env.SUPERPLAN_ASK_BIN) return { id: 'custom', name: 'your agent', bin: process.env.SUPERPLAN_ASK_BIN, ask: (p) => [p] };
  const id = answeringAgent(graphAgent());
  return id ? { id, ...AGENTS[id] } : null;
}

const json = (res, code, data) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(data)); };

function local(req) {
  const host = String(req.headers.host || '').replace(/:\d+$/, '');
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(host)) return false;
  const origin = req.headers.origin;
  if (origin) { try { if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname)) return false; } catch { return false; } }
  return true;
}

function ask(prompt) {
  return new Promise((resolve, reject) => {
    const agent = askAgent();
    if (!agent) return reject(new Error('No coding agent CLI (claude, codex or opencode) was found on this computer.'));
    // A script given as the agent is run with this Node, so it works where a file cannot be executed directly.
    const script = /\.(mjs|cjs|js)$/i.test(agent.bin);
    const child = spawn(script ? process.execPath : agent.bin, script ? [agent.bin, ...agent.ask(prompt)] : agent.ask(prompt), { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
    let outText = '', errText = '';
    const timer = setTimeout(() => { child.kill('SIGTERM'); reject(new Error('The agent took too long to answer.')); }, ASK_TIMEOUT_MS);
    child.stdout.on('data', (d) => { if (outText.length < 400000) outText += d; });
    child.stderr.on('data', (d) => { if (errText.length < 4000) errText += d; });
    child.on('error', (err) => { clearTimeout(timer); reject(err); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0 && !outText.trim()) return reject(new Error(errText.trim().split('\n').slice(-3).join(' ') || `${agent.bin} exited with code ${code}`));
      // The answer ends with "CARDS: a, b, c": the places on the map worth showing.
      const lines = outText.trim().split('\n');
      let cards = [];
      const at = lines.findLastIndex((l) => /^\**CARDS\**\s*:/i.test(l.trim()));
      if (at >= 0) { cards = lines[at].replace(/^[^:]*:/, '').split(',').map((s) => s.trim().replace(/^[`"']|[`"'.]$/g, '')).filter(Boolean).slice(0, 12); lines.splice(at, 1); }
      resolve({ answer: lines.join('\n').trim(), cards, agent: agent.id });
    });
  });
}

const server = http.createServer(async (req, res) => {
  if (!local(req)) { res.writeHead(403); return res.end('forbidden'); }
  const url = new URL(req.url, 'http://127.0.0.1');
  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
    try {
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY',
        'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'self'; font-src data:; base-uri 'none'; form-action 'none'",
      });
      return res.end(fs.readFileSync(indexFile));
    } catch { res.writeHead(500); return res.end('could not read the map'); }
  }
  if (req.method === 'GET' && url.pathname === '/api/info') {
    const agent = askAgent();
    return json(res, 200, { ok: true, root, ask: !!agent, agent: agent?.id || null, name: agent?.name || null, settings: readSettings() });
  }
  // The reader's own default language for new maps: the only thing a page may change, and only on this computer.
  if (req.method === 'POST' && url.pathname === '/api/settings') {
    if (!String(req.headers['content-type'] || '').startsWith('application/json')) return json(res, 415, { error: 'send JSON' });
    let body = '';
    for await (const chunk of req) { body += chunk; if (body.length > 2000) return json(res, 413, { error: 'too long' }); }
    try {
      const data = JSON.parse(body);
      const next = {};
      if ('language' in data) next.language = data.language == null ? null : String(data.language);
      if (Array.isArray(data.languages)) next.languages = data.languages.map(String).slice(0, 12);
      return json(res, 200, { ok: true, settings: writeSettings(next) });
    } catch (err) { return json(res, 400, { error: String(err.message || err) }); }
  }
  if (req.method === 'GET' && url.pathname === '/api/events') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
    res.write('retry: 3000\n\n');
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/ask') {
    if (!String(req.headers['content-type'] || '').startsWith('application/json')) return json(res, 415, { error: 'send JSON' });
    if (asking >= 2) return json(res, 429, { error: 'Another question is still being answered.' });
    let body = '';
    for await (const chunk of req) { body += chunk; if (body.length > MAX_BODY) return json(res, 413, { error: 'too long' }); }
    let prompt;
    try { prompt = String(JSON.parse(body).prompt || '').trim(); } catch { return json(res, 400, { error: 'bad JSON' }); }
    if (!prompt) return json(res, 400, { error: 'empty question' });
    asking++;
    try { return json(res, 200, await ask(prompt)); } catch (err) { return json(res, 502, { error: String(err.message || err) }); } finally { asking--; }
  }
  res.writeHead(404); res.end('not found');
});

// Tell open tabs when the map file is rewritten.
let lastStamp = 0;
fs.watchFile(indexFile, { interval: 700 }, (cur) => {
  if (!cur.mtimeMs || cur.mtimeMs === lastStamp) return;
  lastStamp = cur.mtimeMs;
  for (const c of clients) c.write('event: rebuilt\ndata: 1\n\n');
});
setInterval(() => { for (const c of clients) c.write(': ping\n\n'); }, 25000).unref();

const preferred = Number(args.port) || 4170 + (parseInt(hash(root).slice(0, 6), 16) % 400);
function listen(port, triesLeft) {
  server.once('error', (err) => {
    if (err.code === 'EADDRINUSE' && triesLeft > 0 && !args.port) return listen(port + 1, triesLeft - 1);
    fail(`could not start the server: ${err.message}`);
  });
  server.listen(port, '127.0.0.1', () => {
    writeJson(path.join(out, '.cache', 'server.json'), { port, pid: process.pid, root, startedAt: new Date().toISOString() });
    console.log(`SuperPlan map: http://127.0.0.1:${port}/`);
  });
}
listen(preferred, 20);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { try { fs.rmSync(path.join(out, '.cache', 'server.json')); } catch {} process.exit(0); });
