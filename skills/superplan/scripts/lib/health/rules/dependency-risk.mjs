// Risky ways of pulling in other people's code.
//
// Variant codes (params.variant, also in params.issue):
//   no-lockfile      a manifest with dependencies but no lockfile beside it or above it
//   any-version      a dependency allowed to be any version ("*", "latest", "")
//   git-dep          a dependency installed straight from a git repo or a web address
//   install-script   an install script that downloads something and runs it in a shell
import { baseName, dirName, isSkipped, textOf } from './_shared.mjs';

const LOCKS = {
  'package.json': ['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb', 'bun.lock'],
  'composer.json': ['composer.lock'],
  'Gemfile': ['Gemfile.lock'],
  'Pipfile': ['Pipfile.lock'],
  'go.mod': ['go.sum'],
};

function lockAbove(h, p, names) {
  let dir = dirName(p);
  for (;;) {
    for (const n of names) if (h.ctx.exists(dir ? `${dir}/${n}` : n)) return true;
    if (!dir) return false;
    dir = dirName(dir);
  }
}

function lineOfText(text, needle) {
  const i = text.indexOf(needle);
  return i < 0 ? 1 : text.slice(0, i).split('\n').length;
}

export default {
  id: 'dependency-risk',
  category: 'security',
  severity: 'low',
  variants: ['no-lockfile', 'any-version', 'git-dep', 'install-script'],
  run(h) {
    const out = [];
    for (const p of h.ctx.paths) {
      const b = baseName(p);
      if (isSkipped(p)) continue;
      const add = (variant, name, line, severity) => out.push({ file: p, line, params: { issue: variant, variant, name }, ...(severity ? { severity } : {}) });
      if (b === 'package.json') {
        const j = h.ctx.json(p);
        if (!j || typeof j !== 'object') continue;
        const text = textOf(h, p);
        const deps = { ...(j.dependencies || {}), ...(j.devDependencies || {}), ...(j.optionalDependencies || {}) };
        const names = Object.keys(deps);
        const npmrc = h.ctx.nearest(p, '.npmrc');
        const lockOff = npmrc && /^\s*package-lock\s*=\s*false/m.test(textOf(h, npmrc));
        if (names.length && !lockOff && !lockAbove(h, p, LOCKS['package.json'])) {
          // a workspace member is covered by the root's lockfile; a root without one is the problem
          const isMember = h.ctx.paths.some((q) => baseName(q) === 'package.json' && q !== p && p.startsWith(dirName(q) ? dirName(q) + '/' : '') && h.ctx.json(q)?.workspaces);
          if (!isMember) add('no-lockfile', b, 1);
        }
        for (const [name, v] of Object.entries(deps)) {
          const ver = String(v).trim();
          if (ver === '*' || ver === 'latest' || ver === '' || ver === 'x' || ver === '>=0') add('any-version', name, lineOfText(text, `"${name}"`));
          else if (/^(git\+|git:|github:|gitlab:|bitbucket:|https?:\/\/)/.test(ver) || /^[\w.-]+\/[\w.-]+(#.*)?$/.test(ver)) add('git-dep', name, lineOfText(text, `"${name}"`));
        }
        for (const s of ['preinstall', 'install', 'postinstall', 'prepare']) {
          const cmd = j.scripts?.[s];
          if (typeof cmd === 'string' && /\b(curl|wget)\b[^|;&]*\|\s*(sudo\s+)?(sh|bash|zsh|node|python3?)\b/.test(cmd)) add('install-script', s, lineOfText(text, `"${s}"`), 'medium');
        }
      } else if (LOCKS[b]) {
        const text = textOf(h, p);
        const hasDeps = b === 'go.mod' ? /^\s*require\b/m.test(text)
          : b === 'composer.json' ? Object.keys(h.ctx.json(p)?.require || {}).some((k) => k !== 'php' && !k.startsWith('ext-'))
          : /\S/.test(text.replace(/^\s*(#.*|source\b.*|ruby\b.*)$/gm, ''));
        if (hasDeps && !lockAbove(h, p, LOCKS[b])) add('no-lockfile', b, 1);
      } else if (/^requirements[^/]*\.txt$/.test(b)) {
        const text = textOf(h, p);
        const lines = text.split('\n');
        lines.forEach((l, i) => {
          if (/^\s*(git\+|https?:\/\/)/.test(l) || /@\s*git\+/.test(l)) add('git-dep', l.trim().split(/[@#\s]/)[0].replace(/^git\+.*\//, ''), i + 1);
        });
      }
    }
    return out;
  },
};
