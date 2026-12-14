// Any endpoint under an /admin or /internal path with clearly no sign-in check.
import { projectRoutes, adminSegment, looksPublic } from './_routes.mjs';

export default {
  id: 'admin-endpoint-open',
  category: 'security',
  severity: 'high',
  run(h) {
    const out = [];
    for (const r of projectRoutes(h)) {
      if (r.auth !== false || !adminSegment(r.path) || looksPublic(r.path)) continue;
      out.push({ file: r.file, line: r.line, params: { method: r.method, path: r.path } });
    }
    return out;
  },
};
