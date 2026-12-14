// Pages a person can open: file-based routers (Next.js, SvelteKit, Nuxt, Astro, Remix, Expo Router)
// and route tables in code (React Router, Vue Router).
import { joinRoute } from '../util.mjs';
import { skipWs, matchBracket, humanize, pageName } from './_js-lex.mjs';
import { fsRoute, remixRoute } from './_js-routes.mjs';

const firstLine = (X) => {
  const m = /\bexport\s+default\b/.exec(X.code);
  return m ? X.line(m.index) : 1;
};

export function fileScreens(X) {
  const { path } = X;
  let m;
  const one = (route, framework) => [{ route, name: pageName(route), line: firstLine(X), framework }];
  if (/\.(test|spec|stories)\.[a-z]+$/i.test(path)) return [];

  if ((m = /(?:^|\/)app\/((?:[^/]+\/)*)page\.(?:[jt]sx?|mdx?)$/.exec(path)) && !X.deps.has('expo-router')) {
    if (/\(\.{1,3}\)[^/]/.test(m[1])) return [];                                    // intercepting routes (modals)
    return one(fsRoute(m[1].split('/')), 'nextjs');
  }
  if ((m = /(?:^|\/)src\/routes\/((?:[^/]+\/)*)\+page\.svelte$/.exec(path))) return one(fsRoute(m[1].split('/')), 'sveltekit');
  if ((m = /(?:^|\/)src\/pages\/(.+)\.(?:astro|mdx?)$/.exec(path))) return one(fsRoute(m[1].split('/')), 'astro');
  if ((m = /(?:^|\/)pages\/(.+)\.vue$/.exec(path))) {
    const segs = m[1].split('/').map((s) => (/^_[A-Za-z]/.test(s) ? `[${s.slice(1)}]` : s));
    if (segs.some((s) => s.startsWith('-'))) return [];
    return one(fsRoute(segs), 'nuxt');
  }
  if ((m = /(?:^|\/)pages\/(.+)\.[jt]sx?$/.exec(path)) && X.isNext) {
    const segs = m[1].split('/');
    if (segs[0] === 'api' || segs.some((s) => s.startsWith('_'))) return [];
    return one(fsRoute(segs), 'nextjs');
  }
  if ((m = /(?:^|\/)app\/routes\/(.+)\.[jt]sx?$/.exec(path)) && X.isRemix && /\bexport\s+default\b/.test(X.code)) {
    return one(remixRoute(m[1]), 'remix');
  }
  if ((m = /(?:^|\/)app\/(.+)\.[jt]sx?$/.exec(path)) && X.deps.has('expo-router')) {
    const segs = m[1].split('/');
    const base = segs[segs.length - 1];
    if (base.startsWith('_') || base.startsWith('+') || base.includes('+') || segs.some((s) => s === 'components' || s === 'lib' || s === 'hooks')) return [];
    return one(fsRoute(segs), 'expo');
  }
  return [];
}

/** Walk backwards from pos to the unmatched `{` that encloses it. */
function enclosingBrace(code, pos, limit = 20000) {
  let d = 0;
  const stop = Math.max(0, pos - limit);
  for (let i = pos - 1; i >= stop; i--) {
    const c = code[i];
    if (c === '}') d++;
    else if (c === '{') { if (d === 0) return i; d--; }
  }
  return -1;
}

/** Route tables in code: <Route path element> and { path, component|element } objects. */
export function codeScreens(X) {
  const { code, lex, line } = X;
  const screens = [];
  const rr = [...X.pkgs].some((p) => /^(react-router|react-router-dom|@tanstack\/react-router|react-router-native)$/.test(p));
  const vr = X.pkgs.has('vue-router');
  if (!rr && !vr) return screens;
  const fw = vr ? 'vue' : 'react-router';
  let m;

  // JSX <Route> elements with nesting
  if (rr) {
    const stack = [];
    const tagRe = /<(\/?)Route\b/g;
    while ((m = tagRe.exec(code))) {
      if (m[1]) { stack.pop(); continue; }
      // find the end of the opening tag
      let i = m.index + m[0].length, d = 0;
      for (; i < code.length && i < m.index + 5000; i++) {
        const c = code[i];
        if (c === '{') d++;
        else if (c === '}') d--;
        else if (c === '>' && d === 0) break;
      }
      const tag = code.slice(m.index, i + 1);
      const selfClosing = code[i - 1] === '/';
      const pm = /\bpath\s*=\s*\{?\s*/.exec(tag);
      const s = pm ? lex.at.get(m.index + pm.index + pm[0].length) : null;
      const isIndex = /\bindex\b(?!\s*=\s*\{\s*false)/.test(tag);
      const parent = stack.length ? stack[stack.length - 1] : '';
      const own = s ? s.value : isIndex ? '' : null;
      const full = own == null ? parent : own.startsWith('/') ? own : joinRoute(parent, own);
      const comp = /\b(?:element|component|Component)\s*=\s*\{\s*<?\s*([A-Z][\w$.]*)/.exec(tag);
      if (own != null && comp && comp[1] !== 'Navigate' && comp[1] !== 'Outlet') {
        screens.push({ route: joinRoute(full), name: componentName(comp[1]) || pageName(full), line: line(m.index), framework: fw });
      }
      if (!selfClosing) stack.push(full);
      tagRe.lastIndex = i;
    }
  }

  // object route tables
  const entries = [];
  const pathRe = /(?:^|[\s,{])['"]?path['"]?\s*:\s*/g;
  while ((m = pathRe.exec(code))) {
    const at = m.index + m[0].length;
    const s = lex.at.get(skipWs(code, at));
    if (!s || s.parts.some((p) => p === null)) continue;
    const open = enclosingBrace(code, m.index + 1);
    if (open < 0) continue;
    const close = matchBracket(code, open, 50000);
    entries.push({ open, close, path: s.value, at: m.index + (m[0].length - m[0].trimStart().length) });
  }
  const byOpen = new Map(entries.map((e) => [e.open, e]));
  for (const e of entries) {
    let full = e.path;
    let cur = e.open;
    for (let g = 0; g < 12 && !full.startsWith('/'); g++) {
      cur = enclosingBrace(code, cur);
      if (cur < 0) break;
      const p = byOpen.get(cur);
      if (p) full = joinRoute(p.path, full);
    }
    const body = code.slice(e.open, e.close > 0 ? e.close : e.open + 2000);
    // look only at this object's own keys: cut nested children
    const ownText = body.replace(/\bchildren\s*:\s*\[[\s\S]*$/, '');
    const comp = /\b(?:element|component|Component)\s*:\s*(?:<\s*)?([A-Z][\w$.]*)/.exec(ownText);
    const lazy = /\b(?:component|lazy)\s*:\s*\(\s*\)\s*=>\s*import\s*\(\s*/.exec(ownText);
    let name = comp ? componentName(comp[1]) : null;
    if (!name && lazy) { const s = lex.at.get(e.open + lazy.index + lazy[0].length); if (s) name = componentName(s.value.split('/').pop()); }
    const nameKey = /\bname\s*:\s*/.exec(ownText);
    if (!name && nameKey) { const s = lex.at.get(skipWs(code, e.open + nameKey.index + nameKey[0].length)); if (s) name = humanize(s.value); }
    if (!comp && !lazy && !/\b(?:lazy|loader|Component|element|component|components)\s*:/.test(ownText)) continue;
    screens.push({ route: joinRoute(full), name: name || pageName(full), line: line(e.at), framework: fw });
  }
  return screens;
}

function componentName(id) {
  if (!id) return null;
  const base = id.replace(/\.(vue|svelte|tsx?|jsx?)$/, '').split('.').pop();
  const stripped = base.replace(/(Page|Screen|View|Route)$/, '') || base;
  return humanize(stripped);
}
