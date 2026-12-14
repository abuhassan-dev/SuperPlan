# How it works

SuperPlan splits the work. Scripts do everything mechanical: plain Node.js, no dependencies, no tokens. The agent does what only a reader of the code can.

## 1. Scan

`scan.mjs` lists files with git when the folder is a repository (so `.gitignore` is respected), and with a filtered walk otherwise; folders holding several repositories side by side are handled. Each file is read as text, never run, by the extractor for its language (`scripts/lib/lang/`), which reports:

- **imports**, resolved to a file in the project or to an outside package;
- **what it defines** (functions, classes, components) and the first sentence of each doc comment;
- **endpoints** the server answers, with whether a sign-in check is visible;
- **web requests** the code sends;
- **screens** a person can open;
- a fingerprint of its content and one of its outside shape, so later updates know what changed.

Then requests are matched to endpoints: same method, same path once every framework's spelling of a parameter is made the same (`/users/<int:id>`, `/users/{id}`, `/users/[id]` and `/users/:id` are one path). A request that leaves out a prefix the server adds, or adds one a proxy strips, is still matched, with a lower score. Calls to outside hosts are kept apart.

It is pattern matching, not a compiler. It catches the common shapes and misses unusual ones; anything missed can be declared in `architecture.json`.

## 2. The agent describes the system

The agent reads the scan summary and the project's README and entry points, then writes `architecture.json`: the parts of the app, the outside services it really talks to, the connections a scan cannot see (database use, queues, webhooks), a few flows and a tour.

## 3. Build

`build.mjs` checks what the agent wrote and names each problem ("did you mean …"). It assigns every file to the deepest part whose patterns match, connects files by imports and matched requests, attaches outside services by the packages imported and hosts called, runs the health check, and writes `graph.json` and `index.html`.

`index.html` contains everything: the data, every language, the styles and the viewer. No network requests, no CDN, no fonts to download.

## 4. Describe

`describe.mjs` writes a worksheet per part: for each file, what it defines, what it uses, what uses it, its endpoints with a few lines of their code, and the whole of very short files, so a placeholder is seen for what it is. Values that look like secrets are masked, and settings files are never quoted. The agent fills in a name and a sentence for each, in the map's language.

## 5. Health

Each rule (`scripts/lib/health/rules/`) returns bare facts: a file, a line, a few parameters. The words live in the locale files, so one finding can be read, and its fix request copied, in any language. The score starts at 100; each rule's penalty saturates, so forty copies of a small problem never outweigh one serious one.

## 6. Showing it

`open.mjs` starts `serve.mjs` in the background and opens the browser. The server listens on this computer only, serves the one file, tells an open tab when the map is rebuilt, and passes Ask questions to the agent's CLI in read-only mode.

In the browser, the viewer lays each board out itself: things that use others sit before them in the reading direction, columns are ordered to keep lines short, and tall columns wrap. Cards from outside the current board that connect to it appear dashed at the edges.

## Updates

`refresh.mjs` re-scans and compares fingerprints with the last build. Descriptions follow moved files, entries for deleted files are dropped, and files whose outside shape changed are flagged for a second look. The agent then describes only what is new.
