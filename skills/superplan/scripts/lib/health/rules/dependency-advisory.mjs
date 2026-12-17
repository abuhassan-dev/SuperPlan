// A locked dependency version that a public advisory database lists as vulnerable.
// The facts come from superplan/advisories.json, written by deps.mjs --online; this rule only reports them.
//
// Variant codes (params.variant):
//   fixed   a release without the problem exists
//   nofix   no fixed release is known yet
export default {
  id: 'dependency-advisory',
  category: 'security',
  severity: 'medium',
  variants: ['fixed', 'nofix'],
  run(h) {
    return (h.extra?.advisories || [])
      .filter((a) => a && typeof a.name === 'string' && typeof a.id === 'string')
      .map((a) => ({
        file: a.file || null,
        line: 1,
        severity: a.severity,
        params: { name: a.name, version: String(a.version || ''), advisory: a.id, summary: String(a.summary || ''), variant: a.fixed ? 'fixed' : 'nofix' },
        evidence: a.fixed ? `${a.name} ${a.version} → ${a.fixed}` : `${a.name} ${a.version}`,
      }));
  },
};
