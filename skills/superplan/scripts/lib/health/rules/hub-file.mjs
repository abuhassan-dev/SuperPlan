// A "god file": imported by a large share of the project and itself importing many files, so most
// changes ripple through it.
import { importGraph, importerGraph, isSkipped } from './_shared.mjs';

export default {
  id: 'hub-file',
  category: 'structure',
  severity: 'info',
  run(h) {
    const codeCount = h.files.filter((f) => f.category === 'code').length;
    const limit = Math.max(15, Math.floor(codeCount * 0.2));
    const out = [];
    const inn = importerGraph(h);
    const g = importGraph(h);
    for (const [p, from] of inn) {
      if (isSkipped(p)) continue;
      const importers = [...from].filter((q) => !isSkipped(q)).length;
      const imports = g.get(p)?.size || 0;
      if (importers > limit && imports > 10) out.push({ file: p, line: null, params: { importers, imports } });
    }
    return out;
  },
};
