// Dockerfile problems: the app runs as the all-powerful root user, files are pulled from the
// internet with ADD, or secrets are baked into the image.
//
// Variant codes (params.variant, also in params.issue):
//   no-user        the final stage never switches away from root
//   user-root      the last USER line is root
//   add-url        ADD downloads a file from a URL
//   baked-secret   ENV/ARG sets a secret-looking variable to a literal value
import { textOf, baseName, isSkipped, isPlaceholder, mask } from './_shared.mjs';

const NONROOT_BASE = /nonroot|distroless|unprivileged|rootless|bitnami\/|chainguard|cgr\.dev|-non-root|:non-root|ubi\d*-minimal.*nonroot|selenium\/|jenkins\/|sonarqube|gitlab-runner/i;
const SECRET = /SECRET|PASSWORD|PASSWD|TOKEN|API_?KEY|PRIVATE_?KEY|ACCESS_?KEY|CREDENTIAL/i;

export const isDockerfile = (p) => /^(Dockerfile|Containerfile)(\.[\w.-]+)?$/i.test(baseName(p)) || /\.dockerfile$/i.test(p);

function instructions(text) {
  const out = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const start = i;
    let s = lines[i];
    while (/\\\s*$/.test(s) && i + 1 < lines.length) { s = s.replace(/\\\s*$/, ' ') + lines[++i]; }
    const t = s.trim();
    if (!t || t.startsWith('#')) continue;
    const m = /^(\w+)\s+([\s\S]*)$/.exec(t);
    if (m) out.push({ op: m[1].toUpperCase(), arg: m[2].trim(), line: start + 1 });
  }
  return out;
}

export default {
  id: 'docker-runs-as-root',
  category: 'security',
  severity: 'medium',
  variants: ['no-user', 'user-root', 'add-url', 'baked-secret'],
  run(h) {
    const out = [];
    for (const p of h.ctx.paths) {
      if (!isDockerfile(p) || isSkipped(p) || /\.(dev|development|test|ci|local)$/i.test(baseName(p))) continue;
      const ins = instructions(textOf(h, p));
      const stages = [];
      for (const x of ins) {
        if (x.op === 'FROM') {
          const m = /^(?:--\S+\s+)*(\S+)(?:\s+AS\s+(\S+))?/i.exec(x.arg);
          stages.push({ image: m?.[1] || '', alias: (m?.[2] || '').toLowerCase(), user: null, userLine: null, line: x.line });
        } else if (x.op === 'USER' && stages.length) {
          stages[stages.length - 1].user = x.arg.split(/\s+/)[0];
          stages[stages.length - 1].userLine = x.line;
        } else if (x.op === 'ADD' && /^(?:--\S+\s+)*https?:\/\//i.test(x.arg)) {
          out.push({ file: p, line: x.line, params: { issue: 'add-url', variant: 'add-url' }, severity: 'low' });
        } else if (x.op === 'ENV' || x.op === 'ARG') {
          const pairs = x.op === 'ENV' && !/=/.test(x.arg.split(/\s+/)[0]) ? [[x.arg.split(/\s+/)[0], x.arg.split(/\s+/).slice(1).join(' ')]]
            : [...x.arg.matchAll(/([A-Za-z_]\w*)=("[^"]*"|'[^']*'|\S*)/g)].map((m) => [m[1], m[2]]);
          for (const [name, raw] of pairs) {
            const value = (raw || '').replace(/^["']|["']$/g, '');
            if (!SECRET.test(name) || !value || /^\$/.test(value) || isPlaceholder(value) || value.length < 6) continue;
            out.push({ file: p, line: x.line, params: { issue: 'baked-secret', variant: 'baked-secret', name }, evidence: mask(value), severity: 'high' });
          }
        }
      }
      if (!stages.length) continue;
      const last = stages[stages.length - 1];
      // FROM an earlier stage inherits that stage's USER
      let cur = last;
      let user = cur.user;
      for (let guard = 0; user == null && guard < 10; guard++) {
        const parent = stages.find((st) => st !== cur && st.alias && st.alias === cur.image.toLowerCase());
        if (!parent) break;
        cur = parent;
        user = parent.user;
      }
      const image = cur.image;
      if (user == null) {
        if (NONROOT_BASE.test(image) || /^scratch$/i.test(image)) continue;
        out.push({ file: p, line: last.line, params: { issue: 'no-user', variant: 'no-user' } });
      } else if (/^(root|0)(:|$)/.test(user)) {
        out.push({ file: p, line: last.userLine || last.line, params: { issue: 'user-root', variant: 'user-root' } });
      }
    }
    return out;
  },
};
