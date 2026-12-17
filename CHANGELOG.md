# Changelog

## 0.2.1

- **Laravel screens behind traits.** A route whose controller action is defined in a trait (`use ShowsThings;` in the class body, traits of traits included) now gives its screen; before, those pages were missing from the map. A trait a class uses is also counted as a dependency of that file.

## 0.2.0

- **Check.** `check.mjs` runs the health rules on their own, with no map and no agent: a baseline so only new findings are reported (and fixed ones counted), `--base <ref>` to look only at changed files, an exit code for CI, and SARIF output. Every finding now has an id that survives edits elsewhere in its file.
- **Dependency advisories.** `deps.mjs` reads thirteen lockfile formats across seven ecosystems and, only with `--online`, asks the public OSV database which locked versions have known vulnerabilities.
- **Deep audit.** `audit.mjs` ranks files by risk and cuts out the lines that matter into small packets, so an agent audits the riskiest code for a few thousand tokens instead of reading the repository; `--verify` prepares a second, independent check, and refuted notes are dropped. Notes show on the map and in Files with a fix request each.
- **Files.** A file browser on the map (the Files button, or `B`): the folder tree with a count of findings on every file and folder, a filter by name or path, a "with notes only" switch, and for the chosen file its description, numbers and every note on it, with a fix request for each and for all of them at once.

## 0.1.0

First release. A from-scratch implementation.

- **Languages as folders.** `locales/<code>/` holds everything shown to people. Arabic and English ship; adding a language is adding a folder. Arabic gets a full right-to-left map (the diagram itself mirrors), isolated left-to-right paths and code, and six-form plurals.
- **Bilingual maps.** Any text the agent writes may be given per language, and the reader switches on the map.
- **Three agents.** One skill for Claude Code, Codex and OpenCode, plugin manifests for the first two, and `install.mjs` for all three. The map's Ask box and fix requests name the agent that made it.
- **Scanning** for JavaScript and TypeScript (with Vue, Svelte, Astro), Python, Go, Rust, JVM languages, C# (including Unity), PHP, Ruby, Dart (including Flutter) and Swift: imports, definitions, endpoints with sign-in detection, web requests, screens; requests matched to endpoints across repos.
- **Health check** with 32 rules across security, reliability, quality and structure, a 0–100 score, and a ready fix request per finding in every language.
- **The map:** boards at every level with automatic layout, outside context cards, search, the side panel, impact analysis ("What depends on this?"), screens with everything behind them, flows and a tour, recent work, light and dark themes, developer view, Mermaid and JSON export, a top-to-bottom layout on phones.
- **Language settings.** A saved default language for new maps (`config.mjs`), translation of an existing map without rewriting it (`translate.mjs`, `superplan/translations/<lang>/`), and a Language settings dialog on the map: interface language, map text language, numerals, default for new maps.
- **Look and motion.** The mark and its teal as the accent colour, in light and dark; cards arrive in reading order when a board opens, panels, dialogs and menus ease in, the health ring fills. All of it is switched off for readers who ask their device for reduced motion.
- **Tools:** `scan`, `build`, `describe`, `refresh`, `recent`, `status`, `query`, `open` and a local server limited to this computer.
