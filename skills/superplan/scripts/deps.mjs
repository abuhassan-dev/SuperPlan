#!/usr/bin/env node
// Known-vulnerability check for locked dependencies.
//   node deps.mjs [root]            list lockfiles and package counts; sends nothing anywhere
//   node deps.mjs [root] --online   ask osv.dev about those package versions, write superplan/advisories.json
//   --json                          print the result object instead of the report
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listFiles } from './lib/walk.mjs';
import { OUT_DIR, parseArgs, writeJson, fail } from './lib/util.mjs';
import { inventory, checkAdvisories } from './lib/deps.mjs';

const NOTICE = 'Nothing was sent anywhere. To check these versions against the public OSV advisory database, run again with --online:\n'
  + 'it sends only public package names and versions (never code, paths or the project name) to api.osv.dev.';

export async function main(argv = process.argv.slice(2), opts = {}) {
  const args = parseArgs(argv);
  const root = path.resolve(args._[0] || '.');
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) fail(`not a folder: ${root}`);
  const { all } = listFiles(root);
  const inv = inventory(root, all, (rel) => fs.readFileSync(path.join(root, rel), 'utf8'));
  const count = (f) => inv.packages.filter((p) => p.file === f).length;

  if (!args.online) {
    if (args.json) {
      console.log(JSON.stringify({ v: 1, sent: false, lockfiles: inv.lockfiles.map((file) => ({ file, packages: count(file) })), packages: inv.packages.length }, null, 2));
      return 0;
    }
    if (!inv.lockfiles.length) console.log('No supported lockfiles found, so there are no locked dependency versions to check.');
    for (const f of inv.lockfiles) console.log(`  ${f}  ${count(f)} packages`);
    if (inv.lockfiles.length) console.log(`TOTAL ${inv.packages.length} packages in ${inv.lockfiles.length} lockfile(s)`);
    console.log(NOTICE);
    return 0;
  }

  const res = inv.packages.length ? await checkAdvisories(inv.packages, opts) : { advisories: [], errors: [], requests: { sent: 0, failed: 0 } };
  const unique = new Set(inv.packages.map((p) => `${p.ecosystem}|${p.name}|${p.version}`)).size;
  const out = { v: 1, checkedAt: new Date().toISOString(), source: 'osv.dev', packages: unique, advisories: res.advisories };
  const allFailed = res.requests.sent > 0 && res.requests.failed === res.requests.sent;
  if (!allFailed) writeJson(path.join(root, OUT_DIR, 'advisories.json'), out);

  if (args.json) console.log(JSON.stringify(res.errors.length ? { ...out, errors: res.errors } : out, null, 2));
  else {
    if (!inv.packages.length) console.log('No supported lockfiles found, so nothing was checked.');
    const n = (s) => res.advisories.filter((a) => a.severity === s).length;
    console.log(`ADVISORIES ${res.advisories.length} · ${n('high')} high · ${n('medium')} medium · ${n('low')} low  (${unique} packages checked)`);
    for (const a of res.advisories.slice(0, 30))
      console.log(`  ${a.severity} ${a.name}@${a.version} ${a.id} fixed in ${a.fixed || 'no fix yet'}  (${a.file})`);
    if (res.advisories.length > 30) console.log(`  … ${res.advisories.length - 30} more in ${OUT_DIR}/advisories.json`);
    for (const e of res.errors) console.log(`  ! ${e}`);
    if (!allFailed) console.log('→ rebuild the map to see them (build.mjs)');
  }
  return allFailed ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => process.exit(code), (e) => fail(e?.message || String(e)));
}
