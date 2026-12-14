// Glob matching for architecture.json paths.
//   **  any number of folders      *  within one segment      ?  one character
//   {a,b}  alternation             a pattern with no wildcard also matches as a folder
const cache = new Map();

export function globToRegExp(glob) {
  let g = String(glob).replace(/^\.\//, '').replace(/\/+$/, '');
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*') {
      if (g[i + 1] === '*') {
        i++;
        if (g[i + 1] === '/') { i++; re += '(?:.*/)?'; } else re += '.*';
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if (c === '{') {
      const end = g.indexOf('}', i);
      if (end < 0) { re += '\\{'; continue; }
      re += '(?:' + g.slice(i + 1, end).split(',').map(esc).join('|') + ')';
      i = end;
    } else re += esc(c);
  }
  const wild = /[*?{]/.test(g);
  return new RegExp('^' + re + (wild ? '' : '(?:/.*)?') + '$');
}

const esc = (s) => s.replace(/[.+^$()|[\]\\{}*?]/g, '\\$&');

export function matchGlob(glob, p) {
  let re = cache.get(glob);
  if (!re) cache.set(glob, (re = globToRegExp(glob)));
  return re.test(p);
}

/** Length of the literal part before the first wildcard: longer = more specific. */
export function literalPrefix(glob) {
  const i = glob.search(/[*?{]/);
  return i < 0 ? glob.length : i;
}
