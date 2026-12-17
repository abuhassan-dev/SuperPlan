// A problem the agent found by reading the code during a deep audit (audit.mjs), written to
// superplan/audit/*.json. The words are the agent's own, in the map's language; a note that a second
// check refuted is dropped.
//
// Variant codes (params.variant):
//   confirmed     a second, independent check agreed
//   unconfirmed   found by reading the code and not yet checked a second time
export default {
  id: 'audit-note',
  category: 'security',
  severity: 'medium',
  variants: ['confirmed', 'unconfirmed'],
  run(h) {
    return (h.extra?.audit || [])
      .filter((n) => n.verified !== false)
      .map((n) => ({
        file: n.file,
        line: n.line,
        severity: n.severity,
        params: { title: n.title, what: n.what, fix: n.fix, variant: n.verified === true ? 'confirmed' : 'unconfirmed' },
        ...(n.evidence ? { evidence: n.evidence } : {}),
      }));
  },
};
