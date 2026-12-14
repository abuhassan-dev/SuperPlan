// One file collecting many TODO/FIXME/HACK/XXX notes: a sign of unfinished or fragile work.
import { codeFiles, textOf, stripped, lineOf } from './_shared.mjs';

const MIN = 8;
const MARK = /\b(TODO|FIXME|HACK|XXX)\b/g;

export default {
  id: 'todo-hotspot',
  category: 'quality',
  severity: 'info',
  run(h) {
    const out = [];
    for (const p of codeFiles(h)) {
      const raw = textOf(h, p);
      if (!/TODO|FIXME|HACK|XXX/.test(raw)) continue;
      const st = stripped(h, p);
      let count = 0;
      let first = -1;
      MARK.lastIndex = 0;
      let m;
      while ((m = MARK.exec(raw))) {
        if (st[m.index] === raw[m.index]) continue;          // not inside a comment
        count++;
        if (first < 0) first = m.index;
      }
      if (count >= MIN) out.push({ file: p, line: lineOf(h, p, first), params: { count } });
    }
    return out;
  },
};
