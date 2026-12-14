// Files that import each other in a loop (a -> b -> a). Loops make load order fragile and lead to
// "undefined" values at start-up. One finding per loop, on its first file, at most 10.
import { importGraph, isSkipped, familyOf } from './_shared.mjs';

// PHP/Java/C#/Ruby autoload classes and Go refuses cycles outright; load-order loops bite in these:
const LOOP_FAMILIES = new Set(['js', 'sfc', 'py']);

const MAX = 10;

/** Strongly connected components (iterative Tarjan). */
function sccs(nodes, next) {
  let index = 0;
  const idx = new Map();
  const low = new Map();
  const onStack = new Set();
  const stack = [];
  const out = [];
  for (const root of nodes) {
    if (idx.has(root)) continue;
    const work = [[root, 0]];
    idx.set(root, index); low.set(root, index); index++;
    stack.push(root); onStack.add(root);
    while (work.length) {
      const top = work[work.length - 1];
      const [v, i] = top;
      const succ = next(v);
      if (i < succ.length) {
        top[1]++;
        const w = succ[i];
        if (!idx.has(w)) {
          idx.set(w, index); low.set(w, index); index++;
          stack.push(w); onStack.add(w);
          work.push([w, 0]);
        } else if (onStack.has(w)) low.set(v, Math.min(low.get(v), idx.get(w)));
      } else {
        work.pop();
        if (work.length) { const u = work[work.length - 1][0]; low.set(u, Math.min(low.get(u), low.get(v))); }
        if (low.get(v) === idx.get(v)) {
          const comp = [];
          let w;
          do { w = stack.pop(); onStack.delete(w); comp.push(w); } while (w !== v);
          if (comp.length > 1) out.push(comp);
        }
      }
    }
  }
  return out;
}

/** Shortest loop through `start` inside one component (breadth-first). */
function shortestCycle(start, members, next) {
  const prev = new Map([[start, null]]);
  const queue = [start];
  while (queue.length) {
    const v = queue.shift();
    for (const w of next(v)) {
      if (!members.has(w)) continue;
      if (w === start) {
        const path = [start];
        for (let x = v; x !== start; x = prev.get(x)) path.splice(1, 0, x);
        return path;
      }
      if (!prev.has(w)) { prev.set(w, v); queue.push(w); }
    }
  }
  return null;
}

export default {
  id: 'circular-imports',
  category: 'structure',
  severity: 'low',
  run(h) {
    const g = importGraph(h);
    const keep = (p) => !isSkipped(p) && (LOOP_FAMILIES.has(familyOf(p)) || /\.dart$/.test(p));
    const nexts = new Map();
    for (const [from, tos] of g) if (keep(from)) nexts.set(from, [...tos.keys()].filter(keep).sort());
    const next = (v) => nexts.get(v) || [];
    const comps = sccs([...nexts.keys()].sort(), next).map((c) => c.sort()).sort((a, b) => a[0].localeCompare(b[0]));
    const out = [];
    for (const comp of comps.slice(0, MAX)) {
      const start = comp[0];
      const cycle = shortestCycle(start, new Set(comp), next);
      if (!cycle) continue;
      out.push({ file: start, line: g.get(start)?.get(cycle[1]) || null, params: { chain: [...cycle, start].join(' → '), count: comp.length } });
    }
    return out;
  },
};
