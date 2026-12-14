// Which coding agent is running these scripts: Claude Code, Codex or OpenCode.
// The map uses it to word its "ask" and "fix" requests and to pick the CLI that answers questions.
import { execFileSync } from 'node:child_process';

export const AGENTS = {
  claude: {
    name: 'Claude Code',
    bin: 'claude',
    // Read-only: file reading and search only, none of the user's MCP servers.
    ask: (prompt) => ['-p', prompt, '--allowedTools', 'Read,Grep,Glob', '--output-format', 'text'],
  },
  codex: {
    name: 'Codex',
    bin: 'codex',
    ask: (prompt) => ['exec', '--sandbox', 'read-only', '--skip-git-repo-check', prompt],
  },
  opencode: {
    name: 'OpenCode',
    bin: 'opencode',
    // The built-in "plan" agent cannot edit files.
    ask: (prompt) => ['run', '--agent', 'plan', prompt],
  },
};

export function detectAgent(env = process.env, explicit) {
  const pick = String(explicit || env.SUPERPLAN_AGENT || '').toLowerCase();
  if (AGENTS[pick]) return pick;
  const keys = Object.keys(env);
  if (env.CLAUDECODE || env.CLAUDE_CODE_ENTRYPOINT || keys.some((k) => k.startsWith('CLAUDE_CODE_'))) return 'claude';
  if (env.OPENCODE || keys.some((k) => k.startsWith('OPENCODE_'))) return 'opencode';
  if (keys.some((k) => k.startsWith('CODEX_'))) return 'codex';
  return 'claude';
}

export function isInstalled(agent) {
  try {
    execFileSync(process.platform === 'win32' ? 'where' : 'which', [AGENTS[agent].bin], { stdio: 'ignore' });
    return true;
  } catch { return false; }
}

/** The agent that made the map if its CLI is here, otherwise any installed one, otherwise null. */
export function answeringAgent(preferred) {
  const order = [preferred, 'claude', 'codex', 'opencode'].filter((a, i, l) => AGENTS[a] && l.indexOf(a) === i);
  return order.find(isInstalled) || null;
}
