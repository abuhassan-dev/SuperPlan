<div align="center">

<img src="assets/logo.svg" alt="SuperPlan" width="110">

# SuperPlan

### See how your app fits together, in your own language.

Your coding agent reads your codebase and draws an interactive map of it.<br>
Every part, file, screen and endpoint gets a plain name and a one-line description.

![Version 0.2.0](https://img.shields.io/badge/version-0.2.0-006D5B)
![Node 18+](https://img.shields.io/badge/node-18%2B-006D5B)
![Dependencies 0](https://img.shields.io/badge/dependencies-0-006D5B)
![Languages 10](https://img.shields.io/badge/language%20families-10-006D5B)
![Health checks 32](https://img.shields.io/badge/health%20checks-32-006D5B)
![License MIT](https://img.shields.io/badge/license-MIT-006D5B)

[Install](#install) · [Quick start](#quick-start) · [Features](#features) · [What it reads](#what-it-reads) · [Health check](#health-check) · [Languages](#interface-languages) · [Commands](#commands) · [العربية](README.ar.md)

</div>

https://github.com/user-attachments/assets/79b8fc1c-7d7f-451b-b108-b3f5f95a6971

---

## Why

You built an app and it works. But ask *"what happens when someone checks out?"* or *"what breaks if I change this file?"* and the honest answer is often *no idea*.

SuperPlan draws the diagram nobody drew, explains it in words you would use yourself, and points at the mistakes worth fixing first.

| | |
|---|---|
| **Works in** | Claude Code, Codex, OpenCode |
| **Needs** | Node.js 18 or newer |
| **Dependencies** | None |
| **Runs** | Entirely on your computer (one opt-in command checks package versions online) |
| **Output** | One self-contained HTML file you can send to anyone |
| **License** | MIT |

## Install

**As a plugin**

| Agent | Commands |
|---|---|
| Claude Code | `claude plugin marketplace add abuhassan-dev/SuperPlan`<br>`claude plugin install superplan@superplan` |
| Codex | `codex plugin marketplace add abuhassan-dev/SuperPlan`<br>`codex plugin add superplan@superplan` |

**As a plain skill** (all three agents, including OpenCode)

```bash
git clone https://github.com/abuhassan-dev/SuperPlan.git
```

```bash
node SuperPlan/install.mjs
```

| Command | What it does |
|---|---|
| `node install.mjs` | Installs for every agent found on this computer |
| `node install.mjs --agent opencode` | One agent: `claude`, `codex`, `opencode` or `all` |
| `node install.mjs --project ../my-app` | Into one project instead of your user account |
| `node install.mjs --link` | Links instead of copying, so `git pull` updates it |
| `node install.mjs --uninstall` | Removes what it installed, and nothing else |

Start a new session afterwards. Where each agent keeps its skills: [docs/agents.md](docs/agents.md).

## Quick start

Open your project in your agent and ask, in any language:

> Draw a superplan of this codebase

> ارسم خريطة superplan لهذا المشروع

A few minutes later the map opens in your browser. Later, *"update the superplan"* re-reads only what changed.

To try it without an agent, build the bundled example:

```bash
node skills/superplan/scripts/build.mjs examples/coffee-shop
```

```bash
node skills/superplan/scripts/open.mjs examples/coffee-shop
```

## Features

| Feature | What you get |
|---|---|
| **A map at every zoom** | The whole app, then inside a part, a folder, a file and its endpoints. Lines show what uses what, including web requests matched to the server code that answers them. |
| **Plain language** | "Takes card payments at checkout", not "Stripe API wrapper". One switch shows the developer view. |
| **Your language** | The map's text is written in your language and the interface follows it. Arabic gets a real right-to-left layout: the diagram itself mirrors. |
| **Health check** | 32 checks, a 0–100 score, and a ready fix request for every finding. |
| **Check, dependencies, deep audit** | The same checks from a terminal or CI with a baseline and SARIF; known vulnerabilities in locked packages; and a low-token audit where your agent reads only the riskiest lines. |
| **File by file** | A file browser with the folder tree on one side and the notes on the chosen file on the other: findings, recent changes, and a fix request. |
| **What depends on this?** | Pick anything and see every file, screen and endpoint that relies on it before you change it. |
| **Start from a screen** | Pick a page you know and see everything behind it, down to the database and outside services. |
| **Flows and a tour** | Step-by-step walks through the journeys that matter, and a one-minute "start here". |
| **Recent work** | The cards your agent just changed are marked, each with a note on why. |
| **Ask** | Type a question on the map. Served locally, it goes to your agent in read-only mode; otherwise it is copied, ready to paste. |
| **Light and dark** | Both themes, with motion that switches off when your device asks for reduced motion. |
| **Export** | Mermaid and JSON. |

## What it reads

| Language | Endpoints and screens |
|---|---|
| JavaScript, TypeScript (and Vue, Svelte, Astro files) | Express, Fastify, Koa, Hono, NestJS, Next.js, SvelteKit, Remix, Nuxt, Astro, Expo, React Router, Vue Router, Supabase Edge Functions, Firebase Functions |
| Python | Flask, FastAPI, Django, Django REST framework |
| Go | net/http, gorilla/mux, chi, Gin, Echo, Fiber |
| Rust | Actix, Axum, Rocket |
| Java, Kotlin, Scala, Groovy | Spring, JAX-RS, Ktor, Retrofit clients, Android activities, Compose destinations |
| C# | ASP.NET Core (controllers, minimal APIs, SignalR), Razor pages, Unity scripts |
| PHP | Laravel, Symfony, Slim, plain PHP |
| Ruby | Rails, Sinatra |
| Dart | Flutter screens and routes, http and Dio requests, shelf, dart_frog |
| Swift | SwiftUI and UIKit screens, URLSession and Alamofire requests, Vapor |

It is pattern matching, not a compiler: it catches the common shapes well and misses unusual ones. A connection it misses can be added by asking your agent.

## Health check

32 checks in four groups. Each finding names the file, explains the risk in plain words, and carries a request you can paste to your agent.

| Group | Checks | Examples |
|---|---|---|
| **Security** | 21 | Keys in the code or sent to the browser, endpoints anyone can use, SQL built from user input, webhooks that would believe a fake message, open Supabase tables and Firebase rules, wide-open CORS, weak password hashing |
| **Reliability** | 4 | Requests that nothing answers, failures that are never handled, empty `catch` blocks, placeholder code |
| **Quality** | 4 | No tests, oversized files, piles of TODOs, a missing `.env.example` |
| **Structure** | 3 | Import cycles, files everything leans on, unused files |

A check of common mistakes, not a security audit.

### Beyond the map

| Level | Command | Cost | What it adds |
|---|---|---|---|
| **Check** | `check.mjs` | Seconds, no tokens | The same checks from a terminal or CI, with a baseline so only new findings are reported, and SARIF output |
| **Dependencies** | `deps.mjs --online` | Seconds, no tokens | Known vulnerabilities in your locked package versions, from the public OSV database |
| **Deep audit** | `audit.mjs` + your agent | A few thousand tokens | Your agent reads only the riskiest lines, cut out by a script, then a second check confirms or drops each note |

Details and a ready CI workflow: [docs/audit.md](docs/audit.md).

## Interface languages

| Language | Code | Direction | Status |
|---|---|---|---|
| Arabic | `ar` | Right to left | Complete |
| English | `en` | Left to right | Complete |
| Yours | any | either | Add a folder |

A language is a folder: `skills/superplan/locales/<code>/` with a `meta.json` (name, direction, fonts) and message files. To add one, copy `locales/en`, translate the values and set `"dir"`. Nothing else changes.

A map can carry more than one language, and the reader switches on the map. A map that already exists can be translated without rewriting it (*"translate the superplan to Arabic"*). More in [docs/languages.md](docs/languages.md).

## How it works

Scripts do the mechanical work and cost no tokens. The agent does what only a reader of the code can: deciding what the parts of your app *are*, and saying so plainly.

| Step | Who | What happens |
|---|---|---|
| 1. Scan | Script | Reads every file: imports, endpoints, requests, screens |
| 2. Architecture | Agent | Writes the parts, outside services and flows |
| 3. Build | Script | Assigns files to parts, connects everything, runs the health check |
| 4. Describe | Agent | Gives every file a name and a sentence |
| 5. Build | Script | Produces `graph.json` and one self-contained `index.html` |
| 6. Open | Script | A small local server shows the map and reloads it when rebuilt |
| 7. Refresh | Script | Later: re-reads only what changed |

More in [docs/how-it-works.md](docs/how-it-works.md). Privacy and what the local server does: [docs/privacy.md](docs/privacy.md).

## Commands

All under `skills/superplan/scripts/`. Your agent runs them for you; they also work by hand.

| Script | Purpose |
|---|---|
| `scan.mjs` | Read the project and report what was found |
| `build.mjs` | Build the map |
| `describe.mjs` | Write worksheets for names and descriptions still missing |
| `refresh.mjs` | Re-read only what changed |
| `recent.mjs` | Mark what was just changed, and why |
| `status.mjs` | Show the state of the map, and of the locales with `--locales` |
| `query.mjs` | Answer questions about the map from the terminal |
| `translate.mjs` | Write worksheets to translate an existing map |
| `config.mjs` | Save your default language |
| `check.mjs` | Run the health check alone: baseline, changed files only, CI exit code, SARIF |
| `deps.mjs` | List locked dependencies; with `--online`, check them for known vulnerabilities |
| `audit.mjs` | Plan a low-token deep audit, and prepare its second check |
| `open.mjs` | Open the map in your browser |

## Develop

```bash
npm test
```

Adding a language extractor or a health rule is one file each. The contracts are in [skills/superplan/references/internals.md](skills/superplan/references/internals.md).

## License

[MIT](LICENSE)

<div align="center">

by **[mayon.dev](https://mayon.dev)**

</div>
