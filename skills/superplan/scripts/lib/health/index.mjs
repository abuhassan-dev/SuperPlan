// Health check runner. Every .mjs file in rules/ (except files starting with "_") is one rule.
// Rules return bare facts; the words shown to people live in locales/<lang>/health.json, so one
// finding can be read in any language.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const rulesDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'rules');
export const SEVERITIES = ['high', 'medium', 'low', 'info'];
export const CATEGORIES = ['security', 'reliability', 'quality', 'structure'];
const WEIGHT = { high: 12, medium: 5, low: 1.5, info: 0 };
const MAX_PER_RULE = 25;

export async function loadRules() {
  const rules = [];
  for (const f of fs.readdirSync(rulesDir).sort()) {
    if (!f.endsWith('.mjs') || f.startsWith('_')) continue;
    const rule = (await import(pathToFileURL(path.join(rulesDir, f)).href)).default;
    if (!rule?.id || typeof rule.run !== 'function') throw new Error(`health/rules/${f}: default export needs { id, run }`);
    if (!SEVERITIES.includes(rule.severity)) throw new Error(`health/rules/${f}: severity must be one of ${SEVERITIES.join(', ')}`);
    if (!CATEGORIES.includes(rule.category)) throw new Error(`health/rules/${f}: category must be one of ${CATEGORIES.join(', ')}`);
    rules.push(rule);
  }
  return rules;
}

/**
 * @param hctx  { ctx, files, routes, requests, edges, config }  (see references/internals.md)
 * @returns {{ score:number, grade:string, counts:{high,medium,low,info}, findings:Finding[], errors:string[] }}
 */
export async function runHealth(hctx, { disabled = [] } = {}) {
  const rules = (await loadRules()).filter((r) => !disabled.includes(r.id));
  const findings = [];
  const errors = [];
  for (const rule of rules) {
    let got = [];
    try { got = (await rule.run(hctx)) || []; } catch (err) { errors.push(`${rule.id}: ${err?.message || err}`); continue; }
    const seen = new Set();
    let n = 0;
    for (const f of got) {
      const key = `${f.file || ''}:${f.line || 0}:${JSON.stringify(f.params || {})}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (++n > MAX_PER_RULE) continue;
      findings.push({
        rule: rule.id,
        category: rule.category,
        severity: SEVERITIES.includes(f.severity) ? f.severity : rule.severity,
        file: f.file || null,
        line: f.line || null,
        params: f.params || {},
        ...(f.evidence ? { evidence: String(f.evidence).slice(0, 200) } : {}),
      });
    }
    if (n > MAX_PER_RULE) findings.push({ rule: rule.id, category: rule.category, severity: 'info', file: null, line: null, params: { more: n - MAX_PER_RULE }, overflow: true });
  }
  findings.sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || a.rule.localeCompare(b.rule) || String(a.file).localeCompare(String(b.file)) || (a.line || 0) - (b.line || 0));
  const counts = { high: 0, medium: 0, low: 0, info: 0 };
  for (const f of findings) counts[f.severity]++;
  // Each rule's penalty saturates, so forty copies of one small problem don't outweigh one serious one.
  const perRule = new Map();
  for (const f of findings) perRule.set(f.rule, (perRule.get(f.rule) || 0) + WEIGHT[f.severity]);
  let penalty = 0;
  for (const [id, sum] of perRule) {
    const top = Math.max(...findings.filter((f) => f.rule === id).map((f) => WEIGHT[f.severity]));
    penalty += Math.min(sum, top * 2.5);
  }
  const score = Math.max(0, Math.round(100 - penalty));
  const grade = score >= 90 ? 'A' : score >= 75 ? 'B' : score >= 60 ? 'C' : score >= 40 ? 'D' : 'F';
  return { score, grade, counts, findings, errors };
}
