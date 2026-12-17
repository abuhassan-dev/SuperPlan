// One place that produces the health findings of a project: the rules, what the dependency check and
// the deep audit left on disk, the owner's accepted findings, stable ids, and the baseline.
import fs from 'node:fs';
import path from 'node:path';
import { hash, readJson, writeJson } from './util.mjs';
import { buildHealthContext } from './hctx.mjs';
import { runHealth, SEVERITIES } from './health/index.mjs';

export const BASELINE_FILE = 'baseline.json';
export const ADVISORIES_FILE = 'advisories.json';
export const AUDIT_DIR = 'audit';

const isText = (v) => typeof v === 'string' ? v.trim() !== '' : !!v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).some((x) => typeof x === 'string' && x.trim());

/** Read superplan/advisories.json and superplan/audit/*.json. Bad entries are reported, never fatal. */
export function readExtra(out) {
  const errors = [];
  const adv = readJson(path.join(out, ADVISORIES_FILE));
  const advisories = (Array.isArray(adv?.advisories) ? adv.advisories : []).filter((a) => a && typeof a.name === 'string' && typeof a.id === 'string');
  const audit = [];
  const dir = path.join(out, AUDIT_DIR);
  if (fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir).sort()) {
      if (!f.endsWith('.json')) continue;
      let data;
      try { data = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (err) { errors.push(`${AUDIT_DIR}/${f} is not valid JSON: ${err.message}`); continue; }
      const list = Array.isArray(data) ? data : data?.findings;
      if (!Array.isArray(list)) { errors.push(`${AUDIT_DIR}/${f}: needs { "findings": [ … ] }`); continue; }
      list.forEach((n, i) => {
        const where = `${AUDIT_DIR}/${f} finding ${i + 1}`;
        if (!n || typeof n !== 'object') return errors.push(`${where}: must be an object`);
        if (typeof n.file !== 'string' || !n.file) return errors.push(`${where}: "file" is missing`);
        if (!isText(n.title) || !isText(n.what) || !isText(n.fix)) return errors.push(`${where}: "title", "what" and "fix" are all needed`);
        if (!SEVERITIES.includes(n.severity)) return errors.push(`${where}: "severity" must be one of ${SEVERITIES.join(', ')}`);
        audit.push({ file: n.file, line: Number.isInteger(n.line) && n.line > 0 ? n.line : null, severity: n.severity, title: n.title, what: n.what, fix: n.fix, evidence: typeof n.evidence === 'string' ? n.evidence : null, verified: typeof n.verified === 'boolean' ? n.verified : null, source: `${AUDIT_DIR}/${f}`, index: i });
      });
    }
  }
  return { advisories, checkedAt: adv?.checkedAt || null, audit, errors };
}

/**
 * Give every finding an id that survives edits elsewhere in its file: the line is left out, so a
 * finding that only moved is still the same finding. Copies in one file are numbered in line order.
 */
export function stamp(findings) {
  const seen = new Map();
  const order = [...findings].sort((a, b) => String(a.file).localeCompare(String(b.file)) || (a.line || 0) - (b.line || 0));
  for (const f of order) {
    if (f.overflow) continue;
    const { variantText, ...params } = f.params || {};
    const keys = Object.keys(params).sort();
    const base = hash([f.rule, f.file || '', JSON.stringify(keys.map((k) => [k, params[k]])), f.evidence || ''].join('|')).slice(0, 10);
    const n = (seen.get(base) || 0) + 1;
    seen.set(base, n);
    f.id = n === 1 ? base : `${base}-${n}`;
  }
  return findings;
}

/** Mark each finding as new or already known, and list what the baseline had that is gone. */
export function applyBaseline(health, baseline) {
  if (!baseline || !Array.isArray(baseline.findings)) return health;
  const known = new Map(baseline.findings.map((b) => [b.id, b]));
  const now = new Set();
  let fresh = 0;
  for (const f of health.findings) {
    if (f.overflow) continue;
    now.add(f.id);
    if (!known.has(f.id)) { f.new = true; fresh++; }
  }
  const fixed = baseline.findings.filter((b) => !now.has(b.id));
  health.baseline = { savedAt: baseline.savedAt || null, new: fresh, known: now.size - fresh, fixed: fixed.length, fixedList: fixed.slice(0, 50) };
  return health;
}

export const readBaseline = (out) => readJson(path.join(out, BASELINE_FILE));
export function saveBaseline(out, health) {
  const data = { v: 1, savedAt: new Date().toISOString(), score: health.score, findings: health.findings.filter((f) => !f.overflow).map((f) => ({ id: f.id, rule: f.rule, file: f.file, severity: f.severity })) };
  writeJson(path.join(out, BASELINE_FILE), data);
  return data;
}

/** Run everything and return the health object the map and the checks both use. */
export async function collectHealth({ out, ctx, scan, arch = {} }) {
  const extra = readExtra(out);
  const health = await runHealth(buildHealthContext(ctx, scan, { entrypoints: arch.project?.entrypoints || [], extra }), { disabled: arch.health?.disable || [] });
  // Findings the owner has decided to live with.
  const accepted = new Set((arch.health?.accept || []).map((a) => `${a.rule}:${a.file || ''}`));
  health.findings = health.findings.filter((f) => !accepted.has(`${f.rule}:${f.file || ''}`) && !accepted.has(`${f.rule}:`));
  health.counts = { high: 0, medium: 0, low: 0, info: 0 };
  for (const f of health.findings) health.counts[f.severity]++;
  stamp(health.findings);
  applyBaseline(health, readBaseline(out));
  const notes = extra.audit.filter((n) => n.verified !== false);
  health.sources = { advisories: extra.advisories.length, advisoriesAt: extra.checkedAt, audit: notes.length, confirmed: notes.filter((n) => n.verified === true).length, refuted: extra.audit.length - notes.length };
  health.errors.push(...extra.errors);
  return health;
}
