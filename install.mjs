#!/usr/bin/env node
// Install the SuperPlan skill for Claude Code, Codex or OpenCode by copying (or linking) skills/superplan
// into the folder that agent reads skills from.
//
//   node install.mjs                         every agent found on this computer, for your user account
//   node install.mjs --agent opencode        one agent: claude | codex | opencode | all
//   node install.mjs --project ../my-app     into one project instead of your user account
//   node install.mjs --link                  link instead of copy, so `git pull` here updates it
//   node install.mjs --uninstall             remove what this script installed
//   node install.mjs --dry-run               show what would happen and change nothing
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const source = path.join(here, 'skills', 'superplan');
const argv = process.argv.slice(2);
const flag = (name) => argv.includes('--' + name);
const value = (name) => { const i = argv.indexOf('--' + name); return i >= 0 ? argv[i + 1] : undefined; };
const home = os.homedir();
const project = value('project') ? path.resolve(value('project')) : null;
const dry = flag('dry-run');

const AGENTS = {
  claude: {
    name: 'Claude Code', bin: 'claude',
    user: () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'skills', 'superplan'),
    project: (p) => path.join(p, '.claude', 'skills', 'superplan'),
    use: 'Ask "draw a superplan of this codebase", or type /superplan.',
  },
  codex: {
    name: 'Codex', bin: 'codex',
    user: () => path.join(process.env.CODEX_HOME || path.join(home, '.codex'), 'skills', 'superplan'),
    project: (p) => path.join(p, '.agents', 'skills', 'superplan'),
    use: 'Ask "draw a superplan of this codebase", or type $superplan.',
  },
  opencode: {
    name: 'OpenCode', bin: 'opencode',
    user: () => path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'opencode', 'skills', 'superplan'),
    project: (p) => path.join(p, '.opencode', 'skills', 'superplan'),
    // A slash command that loads the skill.
    extra: (p) => ({
      from: path.join(here, '.opencode', 'commands', 'superplan.md'),
      to: p ? path.join(p, '.opencode', 'commands', 'superplan.md') : path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'opencode', 'commands', 'superplan.md'),
    }),
    use: 'Ask "draw a superplan of this codebase", or type /superplan.',
  },
};

const installed = (bin) => { try { execFileSync(process.platform === 'win32' ? 'where' : 'which', [bin], { stdio: 'ignore' }); return true; } catch { return false; } };
const MARK = '.superplan-install';

function pick() {
  const want = (value('agent') || '').toLowerCase();
  if (want === 'all') return Object.keys(AGENTS);
  if (want) { if (!AGENTS[want]) { console.error(`Unknown agent "${want}". Use claude, codex, opencode or all.`); process.exit(1); } return [want]; }
  const found = Object.keys(AGENTS).filter((a) => installed(AGENTS[a].bin));
  if (!found.length) { console.error('Neither claude, codex nor opencode was found on this computer. Name one with --agent.'); process.exit(1); }
  return found;
}

/** Only ever remove a folder this script created (it holds our marker) or a link to this repo. */
function removeOurs(target) {
  let st;
  try { st = fs.lstatSync(target); } catch { return true; }
  if (st.isSymbolicLink()) { if (!dry) fs.unlinkSync(target); return true; }
  if (st.isDirectory() && fs.existsSync(path.join(target, MARK))) { if (!dry) fs.rmSync(target, { recursive: true, force: true }); return true; }
  return false;
}

if (!fs.existsSync(path.join(source, 'SKILL.md'))) { console.error(`Cannot find ${source}/SKILL.md. Run this from the SuperPlan repository.`); process.exit(1); }
if (project && !fs.existsSync(project)) { console.error(`No such project folder: ${project}`); process.exit(1); }
const [major] = process.versions.node.split('.').map(Number);
if (major < 18) { console.error(`SuperPlan needs Node.js 18 or newer; this is ${process.versions.node}.`); process.exit(1); }

for (const id of pick()) {
  const a = AGENTS[id];
  const target = project ? a.project(project) : a.user();
  const extra = a.extra?.(project);
  if (flag('uninstall')) {
    const ok = removeOurs(target);
    if (extra && fs.existsSync(extra.to) && fs.readFileSync(extra.to, 'utf8') === fs.readFileSync(extra.from, 'utf8') && !dry) fs.unlinkSync(extra.to);
    console.log(ok ? `${a.name}: removed ${target}` : `${a.name}: left ${target} alone (it was not installed by this script)`);
    continue;
  }
  if (!removeOurs(target)) { console.log(`${a.name}: ${target} already exists and was not installed by this script. Move it away and run again.`); continue; }
  if (!dry) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (flag('link')) fs.symlinkSync(source, target, 'junction');
    else { fs.cpSync(source, target, { recursive: true }); fs.writeFileSync(path.join(target, MARK), `Installed by SuperPlan install.mjs from ${here}\n`); }
    if (extra && !fs.existsSync(extra.to)) { fs.mkdirSync(path.dirname(extra.to), { recursive: true }); fs.copyFileSync(extra.from, extra.to); }
  }
  console.log(`${a.name}: ${dry ? 'would install' : flag('link') ? 'linked' : 'installed'} → ${target}`);
  console.log(`  ${a.use}`);
}
if (!flag('uninstall')) console.log('\nStart a new session in your agent so it picks the skill up.');
