// Shared test helpers: scan an in-memory project exactly the way scan.mjs scans a real one.
import { memoryContext } from '../skills/superplan/scripts/lib/context.mjs';
import { scanContext } from '../skills/superplan/scripts/lib/scanner.mjs';
import { buildHealthContext } from '../skills/superplan/scripts/lib/hctx.mjs';
import { runHealth } from '../skills/superplan/scripts/lib/health/index.mjs';

/** @param files { 'path': 'source text' }  @returns scan.json-shaped object */
export async function scanFiles(files) {
  return scanContext(memoryContext(files));
}

/** One scanned file record by path. */
export async function scanOne(path, text, others = {}) {
  const scan = await scanFiles({ ...others, [path]: text });
  return scan.files.find((f) => f.path === path);
}

/** Run the health check over an in-memory project. @returns { score, findings, … } */
export async function healthOf(files, { entrypoints = [] } = {}) {
  const ctx = memoryContext(files);
  const scan = await scanContext(ctx);
  return runHealth(buildHealthContext(ctx, scan, { entrypoints }));
}

/** Findings of one rule. */
export async function findingsOf(ruleId, files, opts) {
  return (await healthOf(files, opts)).findings.filter((f) => f.rule === ruleId);
}
