// A sizeable project with no automated tests at all, so every change is checked by hand (or not).
import { codeFiles } from './_shared.mjs';

export default {
  id: 'no-tests',
  category: 'quality',
  severity: 'low',
  run(h) {
    if (h.files.some((f) => f.category === 'test')) return [];
    if (h.ctx.paths.some((p) => /(^|\/)(tests?|__tests__|spec|e2e|cypress|playwright)\/|\.(test|spec)\.\w+$|_test\.\w+$|(^|\/)test_[^/]+\.py$/.test(p))) return [];
    const files = new Set([...h.files.filter((f) => f.category === 'code').map((f) => f.path), ...codeFiles(h)]).size;
    if (files < 20) return [];
    return [{ file: null, line: null, params: { files } }];
  },
};
