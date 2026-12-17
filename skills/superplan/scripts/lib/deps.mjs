// Locked dependencies and the public advisories that name them.
// Parsing is offline and never throws; only checkAdvisories talks to the network, and only when asked.

const PARSERS = {
  'package-lock.json': npmLock,
  'npm-shrinkwrap.json': npmLock,
  'yarn.lock': yarnLock,
  'pnpm-lock.yaml': pnpmLock,
  'requirements.txt': requirements,
  'poetry.lock': (t) => tomlPackages(t, 'PyPI'),
  'uv.lock': (t) => tomlPackages(t, 'PyPI'),
  'Pipfile.lock': pipfileLock,
  'go.sum': goSum,
  'Cargo.lock': (t) => tomlPackages(t, 'crates.io'),
  'composer.lock': composerLock,
  'Gemfile.lock': gemfileLock,
  'pubspec.lock': pubspecLock,
};
export const LOCKFILES = Object.keys(PARSERS);

const SKIP = /(^|\/)(node_modules|vendor|\.git)\//;
const base = (p) => p.slice(p.lastIndexOf('/') + 1);
// A real released version starts with a digit; this drops links, git refs, workspaces and "dev-main".
const isVersion = (v) => typeof v === 'string' && /^\d/.test(v);

export function findLockfiles(paths) {
  return paths.filter((p) => PARSERS[base(p)] && !SKIP.test(p));
}

export function parseLockfile(relPath, text) {
  const fn = PARSERS[base(String(relPath).replace(/\\/g, '/'))];
  if (!fn || typeof text !== 'string') return [];
  try {
    const seen = new Set(), out = [];
    for (const p of fn(text.replace(/^﻿/, '').replace(/\r\n?/g, '\n'))) {
      if (!p.name || !isVersion(p.version)) continue;
      const k = `${p.ecosystem}|${p.name}|${p.version}`;
      if (!seen.has(k)) { seen.add(k); out.push(p); }
    }
    return out;
  } catch { return []; }
}

const npm = (name, version) => ({ ecosystem: 'npm', name, version });

function npmLock(text) {
  const j = JSON.parse(text), out = [];
  if (j.packages && typeof j.packages === 'object') {
    for (const [key, v] of Object.entries(j.packages)) {
      const i = key.lastIndexOf('node_modules/');
      if (i < 0 || !v || v.link) continue;   // "" is the project itself; links point at workspace folders
      out.push(npm(v.name || key.slice(i + 13), v.version));
    }
  } else {
    const walk = (deps) => {
      for (const [name, v] of Object.entries(deps || {})) { if (v) { out.push(npm(name, v.version)); walk(v.dependencies); } }
    };
    walk(j.dependencies);
  }
  return out;
}

// v1: `"a@^1", a@^1.1:` then `  version "1.2.3"`. Berry: `"a@npm:^1":` then `  version: 1.2.3`.
function yarnLock(text) {
  const out = [];
  let name = null;
  for (const line of text.split('\n')) {
    if (/^\S.*:$/.test(line) && !line.startsWith('#')) {
      const spec = line.slice(0, -1).split(',')[0].trim().replace(/^"|"$/g, '');
      const at = spec.indexOf('@', 1);
      name = at > 0 && !/@(workspace|link|portal|file|patch):/.test(spec) ? spec.slice(0, at) : null;
      continue;
    }
    const m = name && line.match(/^ {2}version:? "?([^"\s]+)"?/);
    if (m) { out.push(npm(name, m[1])); name = null; }
  }
  return out;
}

// v5 `/name/1.2.3:`, v6 `/name@1.2.3(peer):`, v9 `name@1.2.3:`; only 2-space keys, so importer specifiers are ignored.
function pnpmLock(text) {
  const out = [];
  const re = /^ {2}['"]?\/?((?:@[^/@\s'"]+\/)?[^/@\s'"(:]+)[@/](\d[^\s:'"(_]*)/gm;
  let m;
  while ((m = re.exec(text))) out.push(npm(m[1], m[2]));
  return out;
}

function requirements(text) {
  const out = [];
  for (let line of text.split('\n')) {
    line = line.replace(/(^|\s)#.*$/, '').trim();
    if (!line || line.startsWith('-')) continue;
    const m = line.match(/^([A-Za-z0-9][A-Za-z0-9._-]*)\s*(?:\[[^\]]*\])?\s*===?\s*([^\s;,]+)\s*(?:[;,]|$)/);
    if (m && !m[2].includes('*')) out.push({ ecosystem: 'PyPI', name: m[1], version: m[2] });
  }
  return out;
}

// poetry.lock, uv.lock and Cargo.lock share `[[package]]` tables with name/version/source keys.
function tomlPackages(text, ecosystem) {
  const out = [];
  for (const block of text.split(/^\[\[package\]\]\s*$/m).slice(1)) {
    const head = block.split(/^\[/m)[0];
    const get = (k) => head.match(new RegExp(`^${k}\\s*=\\s*(.+)$`, 'm'))?.[1].trim();
    const str = (k) => get(k)?.match(/^"([^"]*)"/)?.[1];
    const source = get('source');
    // a crate with no source is one of the workspace's own; editable/virtual uv entries are the project itself
    if (ecosystem === 'crates.io' && !source) continue;
    if (source && /\b(editable|virtual|directory|path)\s*=/.test(source)) continue;
    out.push({ ecosystem, name: str('name'), version: str('version') });
  }
  return out;
}

function pipfileLock(text) {
  const j = JSON.parse(text), out = [];
  for (const sec of ['default', 'develop'])
    for (const [name, v] of Object.entries(j[sec] || {}))
      if (typeof v?.version === 'string') out.push({ ecosystem: 'PyPI', name, version: v.version.replace(/^==/, '') });
  return out;
}

function goSum(text) {
  const out = [];
  for (const line of text.split('\n')) {
    const [mod, ver] = line.trim().split(/\s+/);
    if (!mod || !ver || ver.endsWith('/go.mod')) continue;
    out.push({ ecosystem: 'Go', name: mod, version: ver.replace(/^v/, '').replace(/\+incompatible$/, '') });
  }
  return out;
}

function composerLock(text) {
  const j = JSON.parse(text), out = [];
  for (const p of [...(j.packages || []), ...(j['packages-dev'] || [])])
    if (p && typeof p.version === 'string') out.push({ ecosystem: 'Packagist', name: p.name, version: p.version.replace(/^v/, '') });
  return out;
}

function gemfileLock(text) {
  const out = [];
  let inGem = false;
  for (const line of text.split('\n')) {
    if (/^\S/.test(line)) { inGem = line.trim() === 'GEM'; continue; }
    const m = inGem && line.match(/^ {4}([^\s(]+) \(([^)]+)\)\s*$/);
    // "1.13.10-x86_64-linux": the platform is not part of the version
    if (m) out.push({ ecosystem: 'RubyGems', name: m[1], version: m[2].split('-')[0] });
  }
  return out;
}

function pubspecLock(text) {
  const out = [];
  let cur = null;
  const flush = () => { if (cur && cur.source === 'hosted') out.push({ ecosystem: 'Pub', name: cur.name, version: cur.version }); };
  for (const line of text.split('\n')) {
    let m;
    if ((m = line.match(/^ {2}([\w-]+):\s*$/))) { flush(); cur = { name: m[1] }; }
    else if (/^\S/.test(line)) { flush(); cur = null; }
    else if (cur && (m = line.match(/^ {4}(version|source):\s*"?([^"\s]+)"?/))) cur[m[1]] = m[2];
  }
  flush();
  return out;
}

export function inventory(root, paths, readText) {
  const lockfiles = findLockfiles(paths), packages = [];
  for (const file of lockfiles) {
    let text;
    try { text = readText(file); } catch { continue; }
    for (const p of parseLockfile(file, text)) packages.push({ file, ...p });
  }
  return { lockfiles, packages };
}

// ---- advisories (osv.dev) ----

const RANK = { high: 0, medium: 1, low: 2 };

function cmpVersion(a, b) {
  const pa = String(a).replace(/^v/, '').split(/[.+-]/), pb = String(b).replace(/^v/, '').split(/[.+-]/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? '', y = pb[i] ?? '';
    const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y);
    const d = nx && ny ? Number(x) - Number(y) : x === '' ? (ny ? -1 : 1) : y === '' ? (nx ? 1 : -1) : x.localeCompare(y);
    if (d) return d;
  }
  return 0;
}

// CVSS v3 base score from its vector (spec section 7.1), so advisories without a label still get a level.
const W = {
  AV: { N: 0.85, A: 0.62, L: 0.55, P: 0.2 }, AC: { L: 0.77, H: 0.44 }, UI: { N: 0.85, R: 0.62 },
  CIA: { H: 0.56, L: 0.22, N: 0 },
};
export function cvss3Score(vector) {
  const m = Object.fromEntries(String(vector).split('/').map((s) => s.split(':')));
  if (!/^3/.test(m.CVSS || '') || !W.AV[m.AV] || !W.AC[m.AC] || !W.UI[m.UI] || !'NLH'.includes(m.PR || '_') || !'UC'.includes(m.S || '_')) return null;
  const changed = m.S === 'C';
  const pr = { N: 0.85, L: changed ? 0.68 : 0.62, H: changed ? 0.5 : 0.27 }[m.PR];
  const [c, i, a] = ['C', 'I', 'A'].map((k) => W.CIA[m[k]] ?? 0);
  const iss = 1 - (1 - c) * (1 - i) * (1 - a);
  const impact = changed ? 7.52 * (iss - 0.029) - 3.25 * (iss - 0.02) ** 15 : 6.42 * iss;
  if (impact <= 0) return 0;
  const sum = impact + 8.22 * W.AV[m.AV] * W.AC[m.AC] * pr * W.UI[m.UI];
  return Math.ceil(Math.min(changed ? 1.08 * sum : sum, 10) * 10 - 1e-9) / 10;
}

function severityOf(v) {
  const label = String(v?.database_specific?.severity || '').toUpperCase();
  if (label === 'CRITICAL' || label === 'HIGH') return 'high';
  if (label === 'MODERATE' || label === 'MEDIUM') return 'medium';
  if (label === 'LOW') return 'low';
  for (const s of v?.severity || []) {
    const n = /^\d+(\.\d+)?$/.test(String(s?.score)) ? Number(s.score) : cvss3Score(s?.score);
    if (n != null) return n >= 7 ? 'high' : n >= 4 ? 'medium' : 'low';
  }
  return 'medium';
}

function fixedOf(v, ecosystem, name) {
  let best = null;
  for (const a of v?.affected || []) {
    if (a?.package?.name !== name || String(a.package.ecosystem).toLowerCase() !== ecosystem.toLowerCase()) continue;
    for (const r of a.ranges || []) for (const e of r.events || [])
      if (e?.fixed && (best == null || cmpVersion(e.fixed, best) < 0)) best = e.fixed;
  }
  return best;
}

function summaryOf(v) {
  const s = (v?.summary || String(v?.details || '').trim().split('\n')[0] || '').trim();
  return s.length > 160 ? s.slice(0, 159) + '…' : s;
}

// Race the timer too: a fetch that ignores the abort signal must not hang the run.
async function request(fetchImpl, url, init, timeoutMs) {
  const ac = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => { ac.abort(); reject(new Error(`timed out after ${timeoutMs} ms`)); }, timeoutMs);
  });
  try {
    const res = await Promise.race([fetchImpl(url, { ...init, signal: ac.signal }), timeout]);
    if (!res || !res.ok) throw new Error(`HTTP ${res ? res.status : 'no response'}`);
    return await Promise.race([res.json(), timeout]);
  } finally { clearTimeout(timer); }
}

const why = (e) => (e?.name === 'AbortError' ? 'timed out' : e?.message || String(e));

/**
 * @param {{file:string, ecosystem:string, name:string, version:string}[]} packages
 * @returns {Promise<{advisories: object[], errors: string[], requests: {sent:number, failed:number}}>}
 */
export async function checkAdvisories(packages, { fetchImpl = globalThis.fetch, endpoint = 'https://api.osv.dev', batch = 500, maxDetails = 300, timeoutMs = 20000 } = {}) {
  const errors = [], requests = { sent: 0, failed: 0 };
  const call = async (url, init, label) => {
    requests.sent++;
    try { return await request(fetchImpl, url, init, timeoutMs); }
    catch (e) { requests.failed++; errors.push(`${label}: ${why(e)}`); return null; }
  };

  // One query per distinct package version, however many lockfiles list it.
  const uniq = new Map();
  for (const p of packages || []) {
    const k = `${p.ecosystem}|${p.name}|${p.version}`;
    if (!uniq.has(k)) uniq.set(k, { query: { package: { name: p.name, ecosystem: p.ecosystem }, version: p.version }, ids: new Set() });
  }
  const entries = [...uniq.values()];
  for (let i = 0; i < entries.length; i += batch) {
    let pending = entries.slice(i, i + batch).map((e) => ({ e, token: null }));
    for (let page = 0; pending.length && page < 20; page++) {
      const body = { queries: pending.map(({ e, token }) => (token ? { ...e.query, page_token: token } : e.query)) };
      const res = await call(`${endpoint}/v1/querybatch`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, `osv querybatch (${pending.length} packages)`);
      if (!res) break;
      const next = [];
      pending.forEach((q, j) => {
        const r = res.results?.[j];
        for (const v of r?.vulns || []) if (v?.id) q.e.ids.add(v.id);
        if (r?.next_page_token) next.push({ e: q.e, token: r.next_page_token });
      });
      pending = next;
    }
  }

  const ids = [...new Set(entries.flatMap((e) => [...e.ids]))];
  const details = new Map();
  const toFetch = ids.slice(0, maxDetails);
  for (let i = 0; i < toFetch.length; i += 8) {   // a few at a time: polite to the API, quick enough for hundreds
    await Promise.all(toFetch.slice(i, i + 8).map(async (id) => {
      const v = await call(`${endpoint}/v1/vulns/${encodeURIComponent(id)}`, { method: 'GET' }, `osv vulns/${id}`);
      if (v) details.set(id, v);
    }));
  }

  const advisories = [], seen = new Set();
  for (const p of packages || []) {
    const e = uniq.get(`${p.ecosystem}|${p.name}|${p.version}`);
    for (const id of e.ids) {
      const k = `${p.file}|${p.name}|${p.version}|${id}`;
      if (seen.has(k)) continue;
      seen.add(k);
      const v = details.get(id);
      advisories.push({
        file: p.file, ecosystem: p.ecosystem, name: p.name, version: p.version, id,
        aliases: Array.isArray(v?.aliases) ? v.aliases : [], summary: summaryOf(v),
        severity: v ? severityOf(v) : 'medium', fixed: v ? fixedOf(v, p.ecosystem, p.name) : null,
        url: `https://osv.dev/vulnerability/${id}`,
      });
    }
  }
  advisories.sort((a, b) => RANK[a.severity] - RANK[b.severity] || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return { advisories, errors, requests };
}
