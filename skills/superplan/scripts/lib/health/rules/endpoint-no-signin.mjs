// An endpoint that changes data (POST/PUT/PATCH/DELETE) with clearly no sign-in check, whose path
// does not look public by design. Paths under /admin or /internal are left to admin-endpoint-open.
import { projectRoutes, looksPublic, adminSegment } from './_routes.mjs';

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE', 'CALL']);
const SENSITIVE = /admin|user|account|payment|order|billing|invoice|subscription|checkout|profile|wallet|transfer|payout|refund|role|permission/i;

export default {
  id: 'endpoint-no-signin',
  category: 'security',
  severity: 'medium',
  run(h) {
    const out = [];
    for (const r of projectRoutes(h)) {
      if (r.auth !== false || !MUTATING.has(r.method)) continue;
      if (looksPublic(r.path) || adminSegment(r.path)) continue;
      const high = r.method === 'DELETE' || SENSITIVE.test(r.path);
      out.push({ file: r.file, line: r.line, params: { method: r.method, path: r.path }, severity: high ? 'high' : 'medium' });
    }
    return out;
  },
};
