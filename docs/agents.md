# Claude Code, Codex and OpenCode

SuperPlan is one skill (`skills/superplan/`) that all three agents can run. The scripts notice which agent is running them and word the map's "ask" and "fix" buttons to match.

| | Claude Code | Codex | OpenCode |
|---|---|---|---|
| Install as a plugin | `claude plugin marketplace add <repo>` then `claude plugin install superplan@superplan` | `codex plugin marketplace add <repo>` then `codex plugin add superplan@superplan` | not needed |
| Install as a skill | `node install.mjs --agent claude` | `node install.mjs --agent codex` | `node install.mjs --agent opencode` |
| Skill folder, your account | `~/.claude/skills/superplan` | `~/.codex/skills/superplan` | `~/.config/opencode/skills/superplan` |
| Skill folder, one project | `.claude/skills/superplan` | `.agents/skills/superplan` | `.opencode/skills/superplan` |
| Call it by name | `/superplan` | `$superplan` | `/superplan` (a command file is installed too) |
| Answers the map's Ask box with | `claude -p` with read and search tools only | `codex exec --sandbox read-only` | `opencode run --agent plan` |

The folder locations are the ones each agent documented when this was written. If an agent does not pick the skill up, check its own documentation for where skills live and pass that folder's project with `--project`, or copy `skills/superplan` there by hand: it is self-contained.

## How the agent is recognised

In order: `--agent <name>` on `build.mjs` or `refresh.mjs`; the `SUPERPLAN_AGENT` environment variable; the environment the agent sets for commands it runs (`CLAUDECODE`, `OPENCODE`, `CODEX_*`); otherwise Claude Code.

The Ask box uses the agent that made the map if its CLI is installed, and otherwise whichever of the three is.

## Sandboxes

`open.mjs` starts a small server that keeps running after the command ends. An agent's sandbox may stop that. Either allow it, or run it yourself from the project folder:

```bash
node <skill folder>/scripts/open.mjs .
```

The map also works with no server at all: open `superplan/index.html` in a browser. Only live reload and the Ask box's direct answers need the server; without it, Ask copies the question for you to paste.

## Differences between agents

- **`${CLAUDE_SKILL_DIR}`** in SKILL.md is filled in by Claude Code. In Codex and OpenCode the skill tells the agent to use the skill folder's real path.
- **The status line** at the top of SKILL.md runs automatically in Claude Code only; elsewhere the agent runs `status.mjs` itself as its first step.
- **Parallel description writing** uses sub-agents where the agent has them; otherwise worksheets are filled one after another. The result is the same.
