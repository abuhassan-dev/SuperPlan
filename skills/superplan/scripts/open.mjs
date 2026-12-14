#!/usr/bin/env node
// Show the map: start its local server in the background (or reuse the one already running) and open the browser.
//   node open.mjs [root] [--no-open] [--port N] [--stop]
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { OUT_DIR, parseArgs, readJson, fail } from './lib/util.mjs';

const args = parseArgs();
const root = path.resolve(args._[0] || '.');
const out = path.join(root, OUT_DIR);
if (!fs.existsSync(path.join(out, 'index.html'))) fail(`${OUT_DIR}/index.html does not exist: run build.mjs first`);
const stateFile = path.join(out, '.cache', 'server.json');

async function running() {
  const st = readJson(stateFile);
  if (!st?.port) return null;
  try {
    const res = await fetch(`http://127.0.0.1:${st.port}/api/info`, { signal: AbortSignal.timeout(1200) });
    const info = await res.json();
    return info.ok && path.resolve(info.root) === root ? st : null;
  } catch { return null; }
}

let st = await running();
if (args.stop) {
  if (st) { try { process.kill(st.pid); } catch {} console.log('Stopped the map server.'); } else console.log('No map server is running for this project.');
  process.exit(0);
}
const reused = !!st;
if (!st) {
  const serve = path.join(path.dirname(fileURLToPath(import.meta.url)), 'serve.mjs');
  const child = spawn(process.execPath, [serve, root, ...(args.port ? ['--port', String(args.port)] : [])], { detached: true, stdio: 'ignore', cwd: root });
  child.unref();
  for (let i = 0; i < 40 && !st; i++) { await new Promise((r) => setTimeout(r, 150)); st = await running(); }
  if (!st) fail(`the map server did not start. Run it yourself to see why:  node ${serve} ${root}`);
}
const url = `http://127.0.0.1:${st.port}/`;
// An open tab reloads itself when the map is rebuilt, so a second tab is only opened for a new server.
if (!args['no-open'] && !reused) {
  const cmd = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  try { spawn(cmd[0], cmd[1], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref(); } catch {}
}
console.log(`MAP ${url}${reused ? '  (already open: the tab reloads itself)' : ''}`);
console.log(`FILE ${path.join(out, 'index.html')}  (works on its own too: it can be sent to anyone)`);
