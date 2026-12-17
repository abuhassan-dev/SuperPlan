# The files you write

Everything lives in `superplan/` at the codebase root. `build.mjs` checks all of it against the scan and names each problem by field.

Contents: [architecture.json](#architecturejson) · [nodes](#nodes) · [how files are assigned](#how-files-are-assigned) · [edges](#edges) · [flows and tour](#flows-and-tour) · [notes](#notes) · [health](#health) · [descriptions](#descriptions) · [recent work](#recent-work) · [full example](#full-example)

**Text fields** (labels, summaries, names, descriptions, notes) are a string in the map's language, or an object by language code when the map is bilingual: `{ "ar": "واجهة المتجر", "en": "Storefront" }`.

## architecture.json

| field | type | required | meaning |
|---|---|---|---|
| `project` | object | yes | `name` (text, required), `summary` (1–3 sentences: what the app is for and who uses it), `entrypoints` (file paths where the app starts) |
| `language` | string | recommended | language code of everything you write: `"ar"`, `"en"`, … Default `"en"` |
| `audience` | `"everyone"` \| `"developers"` | no | default `"everyone"`: plain words for an owner who does not read code |
| `nodes` | array | yes | the parts of the app and the outside services |
| `edges` | array | no | connections the scan cannot see |
| `flows` | array | no | guided walk-throughs |
| `tour` | array | no | 3–8 stops shown as "Start here": `{ "node": "<part id or file path>", "title": "…", "note": "…" }` |
| `notes` | array | no | a note pinned to a file or part |
| `include` | string[] | no | file categories to map. Default `["code", "test", "data"]`. Others: `config`, `docs`, `style`, `other` |
| `ignore` | string[] | no | globs for files to leave off entirely (generated code, vendored libraries, fixtures) |
| `health` | object | no | `disable`: rule ids to switch off; `accept`: findings the owner has decided to live with |
| `editor` | string | no | what **Open in editor** opens: `vscode` (default), `cursor`, `windsurf`, `zed`, `vscodium`, `idea`, `phpstorm`, `webstorm`, `pycharm`, `rider`, `android-studio`, or a link with `{path}` and `{line}` |

## nodes

| field | type | meaning |
|---|---|---|
| `id` | string | unique; letters, digits, `_ - .`. Convention: dotted by parent (`api.orders`). Always Latin, whatever the map's language |
| `label` | text | short display name |
| `kind` | enum | `ui` `service` `worker` `library` `feature` `data` `config` `test` `script` `infra` `game` `external` |
| `parent` | string | id of the part this one sits inside |
| `summary` | text | one sentence: what it is responsible for |
| `details` | text | optional longer notes; blank lines separate paragraphs |
| `paths` | string[] | globs claiming files |
| `exclude` | string[] | globs carved back out of `paths`; inherited by every part inside this one |
| `packages` | string[] | **external only:** packages this service stands for: `"stripe"`, `"npm:@stripe/*"`, `"pypi:sqlalchemy"`, `"pub:dio"`. A bare name matches any ecosystem |
| `hosts` | string[] | **external only:** hosts the code calls: `"api.stripe.com"`, `"*.supabase.co"` |
| `tags` | string[] | free-form, shown in the panel |

Kinds: `ui` an app or website people see · `service` a server · `worker` background jobs · `library` shared code · `feature` one slice of a larger part · `data` models, migrations, the database layer · `config` · `test` · `script` one-off and ops scripts · `infra` hosting, CI, deployment · `game` a gameplay system (player, combat, inventory, levels) · `external` a database or third-party service; owns no files.

### Glob syntax

- `**` any number of folders, `*` within one path segment, `?` one character, `{a,b}` either.
- A pattern with no wildcard also matches as a folder: `backend/app` equals `backend/app/**`.
- Paths are relative to the codebase root. With several repos side by side they start with the repo folder.

### How files are assigned

Every mapped file belongs to exactly one part:

1. Take the parts whose `paths` match it and whose `exclude` (their own or inherited) does not.
2. The **deepest** part wins, so a child beats its parent. Give a parent a broad glob (`web/**`) and children narrower ones; files no child claims stay on the parent.
3. At the same depth, the glob with the longer literal start wins. Real ties are warned about.
4. Files no part claims go to an automatic **Unassigned** part. Keep it under about 10%.
5. A file a part names by its exact path is mapped even when its category is not in `include` (a `schema.sql`, one important config file).

A part with more than 24 files of its own shows them grouped by folder automatically. Make a part when it *means* something, not for every directory.

## edges

Only what static reading cannot find. Imports and web requests matched to endpoints are already there.

| field | meaning |
|---|---|
| `from`, `to` | a part id, a file path, or an endpoint as `"METHOD /path"` |
| `kind` | `import` `call` `http` `rpc` `event` `queue` `data` `config` |
| `label` | short text: `"reads and writes"`, `"order.paid"`, `"payment succeeded"` |
| `description` | optional sentence shown when the line is clicked |

Good candidates: service → database (`data`); publisher → queue → consumer (`queue`, `event`); webhooks arriving from an outside service (`http`, from the external node to the handler file); scheduler → job (`call`); a call through a base URL in settings that the matcher missed (`http`).

## flows and tour

```json
{ "id": "checkout", "title": "Checkout", "description": "From the Pay button to the confirmation email.",
  "steps": [ { "node": "web/src/pages/Checkout.tsx", "note": "The customer presses Pay." },
             { "node": "api.orders", "note": "The server records the order." } ] }
```

- A step's `node` is a part id, a file path or `"METHOD /path"`. At least 2 steps.
- The map moves to each step in turn and shows its note. Write the notes as narration: what happens, to whom, in order.
- Prefer file-level steps where the story has a precise place, part-level where it does not.

## notes

`{ "path": "<file path or part id>", "note": "…", "tags": ["hotspot"] }`. Use sparingly: a file everything flows through, a tricky rule, deprecated code still in use.

## health

```json
"health": {
  "disable": ["todo-hotspot"],
  "accept": [ { "rule": "endpoint-no-signin", "file": "api/routes/contact.js" }, { "rule": "no-tests" } ]
}
```

`accept` hides one rule for one file, or everywhere when `file` is left out. Only add entries the user asked for.

## audit notes

`superplan/audit/NNN.json`, written during a deep audit (SKILL.md, "Checking and auditing"). One file per packet.

```json
{ "findings": [
  { "file": "api/src/routes/orders.js", "line": 16, "severity": "high",
    "title": "Any customer can read another customer's order",
    "what": "The endpoint looks the order up by id only and never checks it belongs to the signed-in user.",
    "fix": "Add the owner to the query and return 404 when it does not match.",
    "evidence": "db.query('SELECT * FROM orders WHERE id = $1', [req.params.id])",
    "verified": true, "reason": "No ownership check in the route or in the auth middleware." }
] }
```

- `file`, `severity` (`high`, `medium`, `low`, `info`), `title`, `what` and `fix` are required; `line` and `evidence` are optional. Text may be a string or `{ "ar": …, "en": … }`.
- `verified` is set by the second check: `true` shows the note as confirmed, `false` drops it from the map, absent shows it as not yet checked.
- A note is a health finding like any other: it counts toward the score, shows on its file, and can be accepted in `health.accept` with the rule id `audit-note`.

`superplan/advisories.json` (from `deps.mjs --online`) and `superplan/baseline.json` (from `check.mjs --save-baseline`) are written by scripts; do not edit them by hand.

## descriptions

`superplan/descriptions/*.json`: any number of files (one per part keeps parallel writers apart), each one object:

```json
{
  "web/src/pages/Checkout.tsx": { "name": "Checkout page", "desc": "Where the customer enters their card and confirms the order." },
  "POST /api/orders": { "name": "Place an order", "desc": "Records the order and starts the payment." }
}
```

Keys are a file path, or `"METHOD /path"` exactly as the worksheet prints it. `refresh.mjs` adds `"review": true` to an entry whose file changed shape; remove it once you have checked the text.

## Recent work

`superplan/recent-work.json`, rewritten on every make and update:

```json
{
  "updatedAt": "2026-12-14T10:30:00Z",
  "tasks": [ {
    "title": "Order confirmation emails",
    "request": "Email the customer after a successful payment",
    "summary": "A confirmation email now goes out automatically when a payment succeeds.",
    "items": [
      { "ref": "api/src/services/email.ts", "change": "new", "note": "New: builds the confirmation message and sends it." },
      { "ref": "POST /api/webhooks/stripe", "change": "changed", "note": "Now triggers the email when Stripe reports the payment." }
    ]
  } ]
}
```

| field | meaning |
|---|---|
| `tasks[].title` | 2–5 words |
| `tasks[].request` | what the user asked for, in their words, shortened |
| `tasks[].summary` | 1–2 sentences: what was done, and where it stands |
| `items[].ref` | a file path, a part id, or `"METHOD /path"`. Refs not on the map are left out with a warning |
| `items[].change` | `"new"` or `"changed"` (default) |
| `items[].note` | 1–2 plain sentences: what changed here and how it serves the request |

`{ "tasks": [] }` clears the highlights.

## Full example

An Arabic map of a storefront and its API, side by side:

```json
{
  "project": {
    "name": "متجر القهوة",
    "summary": "متجر إلكتروني لبيع القهوة: واجهة يتصفّح منها الزبون ويدفع، وخادم يسجّل الطلبات ويحصّل المبالغ عبر Stripe.",
    "entrypoints": ["api/src/server.ts", "web/src/main.tsx"]
  },
  "language": "ar",
  "ignore": ["web/src/generated/**"],
  "nodes": [
    { "id": "web", "label": "واجهة المتجر", "kind": "ui", "summary": "ما يراه الزبون في المتصفح: المنتجات والسلة والدفع.", "paths": ["web/src"] },
    { "id": "web.pages", "parent": "web", "label": "الصفحات", "kind": "feature", "summary": "الصفحات التي يفتحها الزبون.", "paths": ["web/src/pages"] },
    { "id": "api", "label": "خادم المتجر", "kind": "service", "summary": "يستقبل طلبات الواجهة ويحفظ الطلبات ويتعامل مع الدفع.", "paths": ["api/src"] },
    { "id": "api.orders", "parent": "api", "label": "الطلبات", "kind": "feature", "summary": "إنشاء الطلبات ومتابعتها.", "paths": ["api/src/routes/orders.ts", "api/src/services/orders"] },
    { "id": "tests", "label": "الاختبارات", "kind": "test", "summary": "فحوص آلية تتأكد من أن كل شيء يعمل.", "paths": ["api/tests", "web/**/*.test.{ts,tsx}"] },
    { "id": "db", "label": "قاعدة البيانات", "kind": "external", "summary": "حيث تُحفظ المنتجات والطلبات.", "packages": ["pg"] },
    { "id": "stripe", "label": "Stripe", "kind": "external", "summary": "بوابة الدفع بالبطاقات.", "packages": ["stripe", "npm:@stripe/*"], "hosts": ["api.stripe.com"] }
  ],
  "edges": [
    { "from": "stripe", "to": "api/src/routes/webhooks.ts", "kind": "http", "label": "إشعار نجاح الدفع" }
  ],
  "flows": [
    { "id": "checkout", "title": "إتمام الشراء", "description": "من الضغط على زر الدفع حتى وصول رسالة التأكيد.", "steps": [
      { "node": "web/src/pages/Checkout.tsx", "note": "يضغط الزبون على «ادفع الآن»." },
      { "node": "POST /api/orders", "note": "يسجّل الخادم الطلب بعد التأكد من تسجيل الدخول." },
      { "node": "stripe", "note": "يخصم Stripe المبلغ من البطاقة." }
    ] }
  ],
  "tour": [
    { "node": "web", "title": "ابدأ من الواجهة", "note": "هذا ما يراه زبائنك." },
    { "node": "api", "title": "ثم الخادم", "note": "هنا تُعالَج الطلبات والمدفوعات." },
    { "node": "db", "title": "وأخيراً البيانات", "note": "كل شيء يُحفظ هنا." }
  ]
}
```
