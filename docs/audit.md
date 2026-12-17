# Checking and auditing

SuperPlan checks a project at three levels. The first two are scripts: they need no agent and cost no tokens. The third uses your agent, and is built to use as little of it as possible.

| Level | Command | Cost | Finds |
|---|---|---|---|
| Check | `check.mjs` | seconds, no tokens | the 32 automatic checks, new versus known |
| Dependencies | `deps.mjs --online` | seconds, no tokens, one network call | known vulnerabilities in locked package versions |
| Deep audit | `audit.mjs`, then your agent | a few thousand tokens for a small project | what only a reader finds: missing ownership checks, trusted amounts, logic gaps |

All commands live in `skills/superplan/scripts/` and take the project folder as their first argument.

## The check

```bash
node check.mjs .
```

Prints every finding with its file and line and exits 1 if any is `high`.

| Option | Effect |
|---|---|
| `--save-baseline` | Accept today's findings as known. Later runs report only new ones and count the fixed ones. |
| `--base <git ref>` | Count only findings in files changed since that ref (committed or not). |
| `--fail-on high\|medium\|low\|none` | The severity that makes the command exit 1. Default `high`. |
| `--sarif <file>` | Write all findings as SARIF 2.1.0. |
| `--lang <code>` | Language of the printed text. Default `en`. |
| `--json` | Machine-readable output. |

The baseline is `superplan/baseline.json`. Commit it: it is how the map, the check and CI agree on what is already known. A finding keeps its id when the code around it moves, so editing a file does not make its old findings look new.

### In CI

```yaml
name: superplan check
on: [pull_request]
jobs:
  check:
    runs-on: ubuntu-latest
    permissions: { contents: read, security-events: write }
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - uses: actions/checkout@v4
        with: { repository: abuhassan-dev/SuperPlan, path: .superplan-tool }
      - uses: actions/setup-node@v4
        with: { node-version: 22 }
      - run: node .superplan-tool/skills/superplan/scripts/check.mjs . --base origin/${{ github.base_ref }} --sarif superplan.sarif
      - uses: github/codeql-action/upload-sarif@v3
        if: always()
        with: { sarif_file: superplan.sarif }
```

The job fails only on a new `high` finding in the files the pull request touches. With a committed baseline, known findings never block a merge.

## Dependencies

```bash
node deps.mjs .
```

Lists the locked packages it found and sends nothing. To check them:

```bash
node deps.mjs . --online
```

This asks the public [OSV](https://osv.dev) database about each locked version and writes `superplan/advisories.json`. It sends public package names and versions only. Rebuild the map to see the results; each one says which release fixes it.

Lockfiles read: `package-lock.json`, `npm-shrinkwrap.json`, `yarn.lock`, `pnpm-lock.yaml`, `requirements.txt` (exact pins), `poetry.lock`, `Pipfile.lock`, `uv.lock`, `go.sum`, `Cargo.lock`, `composer.lock`, `Gemfile.lock`, `pubspec.lock`.

It reports that a vulnerable version is locked, not that your code reaches the vulnerable part.

## The deep audit

Ask your agent: *"do a deep audit with superplan"*. What happens:

1. `audit.mjs` reads the whole project for free and ranks every file by risk: endpoints (more for ones with no sign-in check), sensitive calls (queries, shell, files, redirects, HTML, tokens), sensitive areas (auth, payments, admin, uploads), how many files depend on it, and what the automatic check already found.
2. It cuts out the lines that matter, with line numbers, into packets of about 6,000 tokens, and stops at a budget (24,000 tokens by default). It prints the total before the agent reads anything.
3. The agent reads the packets, not the repository, and writes its notes to `superplan/audit/`.
4. `audit.mjs --verify` cuts out the lines around each note for a second check by a reader who expects the note to be wrong. Refuted notes are dropped.
5. The next build shows the notes on the map and in Files, marked confirmed or not yet checked, each with a fix request.

| Option | Effect |
|---|---|
| `--top <n>` | How many of the riskiest files to include. Default 12. |
| `--budget <tokens>` | Stop adding files past this many tokens. Default 24,000. |
| `--verify` | Prepare the second check instead of a new plan. |

The bundled example (19 files) fits in one packet of about 2,300 tokens.

A deep audit is a careful read of the riskiest lines. It is not proof, and it is not a full security review: it does not run your code, and files below the cut are not read.
