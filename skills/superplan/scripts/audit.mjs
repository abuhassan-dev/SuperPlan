#!/usr/bin/env node
// The deep audit, planned so that it costs as few tokens as possible. This script reads the whole
// project for free and writes small packets; the agent reads only the packets.
//   node audit.mjs [root] [--top n] [--budget tokens] [--json]     plan: write the packets to review
//   node audit.mjs [root] --verify                                  second check: one small packet of the notes not yet checked
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanRoot } from './scan.mjs';
import { collectHealth, readExtra, AUDIT_DIR } from './lib/findings.mjs';
import { buildHealthContext } from './lib/hctx.mjs';
import { rankFiles, planAudit, contextOf } from './lib/audit.mjs';
import { OUT_DIR, parseArgs, readJson, writeJson, fail } from './lib/util.mjs';

const pad = (n) => String(n).padStart(3, '0');
const HOW = 'Review only the code in this packet. For each file ask the questions under "checks" that fit it, and follow the data: where a value comes from, what is checked on the way, where it ends up. Report a problem only when you can name the line and say how it would be abused; do not repeat anything listed under "known". If the cut-out lines are not enough to be sure, open that one file, nothing more. Write what you find to the file named in "$write" (an empty findings list is a fine answer).';
const SHAPE = { findings: [{ file: 'path/as/given.js', line: 12, severity: 'high | medium | low', title: 'A short name for the problem, in the map\'s language', what: 'What can go wrong and how, in plain words', fix: 'What to change, concretely', evidence: 'the one line that shows it (optional)' }] };

export async function plan(root, { top, budget } = {}) {
  const out = path.join(root, OUT_DIR);
  const arch = readJson(path.join(out, 'architecture.json')) || {};
  const { scan, ctx } = await scanRoot(root);
  const health = await collectHealth({ out, ctx, scan, arch });
  const h = buildHealthContext(ctx, scan);
  const ranked = rankFiles(scan, ctx, health.findings, { importers: h.importersOf });
  const res = planAudit(ranked, health.findings, { ...(top ? { top } : {}), ...(budget ? { budget } : {}) });
  const dir = path.join(out, '.cache', 'audit');
  fs.rmSync(dir, { recursive: true, force: true });
  res.packets.forEach((p, i) => writeJson(path.join(dir, `${pad(i + 1)}.json`), { $how: HOW, $write: `${OUT_DIR}/${AUDIT_DIR}/${pad(i + 1)}.json`, $shape: SHAPE, $language: arch.language || 'en', checks: p.checks, files: p.files }));
  return { ...res, ranked: ranked.length, lang: arch.language || 'en' };
}

export function verifyPacket(root) {
  const out = path.join(root, OUT_DIR);
  const extra = readExtra(out);
  const open = extra.audit.filter((n) => n.verified == null);
  const items = open.map((n) => {
    let text = '';
    try { text = fs.readFileSync(path.join(root, n.file), 'utf8'); } catch {}
    return { in: n.source, finding: n.index + 1, file: n.file, line: n.line, severity: n.severity, title: n.title, what: n.what, code: text ? contextOf(text, n.line) : null };
  });
  const file = path.join(out, '.cache', 'audit', 'verify.json');
  if (items.length) writeJson(file, { $how: 'Check each note as someone who did not write it and expects it to be wrong. Look for the reason it would NOT be a problem: a check earlier in the request, a framework default, a value that cannot come from outside. Then open the file named in "in" and add "verified": true or "verified": false to that finding (and a one-line "reason"). When the cut-out lines cannot settle it, open that one file. A refuted note is dropped from the map at the next build.', items });
  return { items: items.length, total: extra.audit.length, errors: extra.errors, file };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs();
  const root = path.resolve(args._[0] || '.');
  if (!fs.existsSync(root)) fail(`no such folder: ${root}`);
  const L = [];
  if (args.verify) {
    const r = verifyPacket(root);
    if (args.json) { console.log(JSON.stringify(r)); process.exit(0); }
    if (!r.total) L.push(`NOTHING TO VERIFY ${OUT_DIR}/${AUDIT_DIR}/ has no notes yet: run audit.mjs first`);
    else if (!r.items) L.push(`VERIFIED all ${r.total} notes already carry a verdict → run build.mjs`);
    else L.push(`VERIFY ${r.items} of ${r.total} notes still need a second check`, `  read ${OUT_DIR}/.cache/audit/verify.json and follow "$how", then run build.mjs`);
    for (const e of r.errors) L.push(`  ! ${e}`);
  } else {
    const num = (v) => (typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : undefined);
    const r = await plan(root, { top: num(args.top), budget: num(args.budget) });
    if (args.json) { console.log(JSON.stringify({ packets: r.packets.length, files: r.files, tokens: r.tokens, ranked: r.ranked, skipped: r.skipped })); process.exit(0); }
    if (!r.files) L.push('AUDIT PLAN nothing in this project scored high enough to be worth a deep read');
    else {
      L.push(`AUDIT PLAN ${r.files} files in ${r.packets.length} packet${r.packets.length === 1 ? '' : 's'} · about ${r.tokens.toLocaleString('en')} tokens to read · ${r.skipped} lower-risk files left out (raise --top or --budget to include them)`);
      r.packets.forEach((p, i) => L.push(`  ${OUT_DIR}/.cache/audit/${pad(i + 1)}.json  ~${p.tokens.toLocaleString('en')} tokens  ${p.files.map((f) => f.path).join(', ')}`));
      L.push(`NEXT read each packet and follow its "$how"; write notes in language "${r.lang}" to ${OUT_DIR}/${AUDIT_DIR}/NNN.json; then run audit.mjs --verify, then build.mjs`);
    }
  }
  console.log(L.join('\n'));
}
