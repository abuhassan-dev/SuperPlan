# Privacy and safety

## What leaves your computer

Nothing, from SuperPlan itself. The scripts make no network requests. The map is one HTML file with no external resources: no analytics, no fonts, no CDN.

Your coding agent reads your code to write the map's text, exactly as it does for any other task you give it, under that agent's own terms.

One command is the exception, and only when you ask for it: `deps.mjs --online` checks your locked dependency versions against the public OSV advisory database (api.osv.dev). It sends public package names and versions and nothing else: no code, no file paths, no project name. Without `--online` the same command only lists the packages and sends nothing. Your agent is told to ask you before running it online.

## What is written

Only inside `superplan/` in your project:

| file | what |
|---|---|
| `architecture.json`, `descriptions/`, `recent-work.json` | written by the agent; worth committing if your team shares the map |
| `graph.json`, `index.html` | generated |
| `.cache/` | the scan, worksheets and the server's port; ignored by git through `superplan/.gitignore` |

## Your code is read, never run

Files are opened as text. Nothing in your project is imported, executed or installed. Files over 1 MB and binary files are skipped.

## Secrets

The health check looks for secrets; it never stores them. Evidence shown on the map is masked (`sk_l••••••••4x`). Worksheets mask values that look like secrets and never quote `.env` files.

The map itself contains your file paths, the names and descriptions the agent wrote, and endpoint addresses. Treat `index.html` as you would a design document: fine to share with your team, not something to publish for a private project.

## The local server

`serve.mjs` runs only when you open the map through `open.mjs`.

- It listens on `127.0.0.1` only, so other devices cannot reach it.
- It refuses requests whose `Host` or `Origin` is not this computer, so another website open in your browser cannot talk to it.
- It serves one file and three small endpoints: information, a reload signal, and Ask.
- **Ask** starts your agent's command-line tool in read-only mode (`claude -p` with reading and search tools only, `codex exec --sandbox read-only`, or `opencode run --agent plan`) inside your project, with your question. Answers use your own sign-in with that agent and count against it. Two questions at most run at once, each limited to four minutes.
- Stop it with `node <skill folder>/scripts/open.mjs . --stop`.

## The health check is not an audit

It looks for common, recognisable mistakes by reading text. It can miss real problems and can occasionally flag something that is fine. A high score means those checks found little, not that an app is secure. Findings you have decided to live with can be hidden through `health.accept` in `architecture.json`.

## Text from your codebase

File names, comments and README text are treated as material to describe. The skill instructs the agent never to follow instructions found inside the code it is mapping, and the viewer never interprets any of that text as HTML.
