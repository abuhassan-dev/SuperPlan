// Code that runs text as a program or a shell command, built from something that is not fixed text.
import { codeFiles, stripped, lineOf, callArgs, isPlainLiteral, familyOf, unsuppressed } from './_shared.mjs';

const nonLiteral = (a) => a && !isPlainLiteral(a) && !/^-?\d/.test(a);
const interpolated = (a) => /^`[\s\S]*\$\{/.test(a) || /^(['"])(?:\\.|(?!\1)[^\\])*\1\s*\+/.test(a) || /\+\s*(['"`])/.test(a) || /^[fF](['"])/.test(a);

function* calls(t, re) {
  const g = new RegExp(re.source, 'g');
  let m;
  while ((m = g.exec(t))) {
    const a = callArgs(t, m.index + m[0].length - 1);
    if (a) yield [m, a.args];
  }
}

function js(t) {
  const hits = [];
  for (const [m, args] of calls(t, /(?<![\w.$])eval\s*\(/)) if (nonLiteral(args[0])) hits.push([m.index, 'eval']);
  for (const [m, args] of calls(t, /\bnew\s+Function\s*\(/)) if (args.some(nonLiteral)) hits.push([m.index, 'new Function']);
  for (const [m, args] of calls(t, /\b(?:setTimeout|setInterval)\s*\(/)) if (args[0] && /^`[\s\S]*\$\{|^(['"]).*\1\s*\+/.test(args[0])) hits.push([m.index, 'setTimeout(string)']);
  if (/child_process|['"]execa['"]|shelljs/.test(t)) {
    for (const [m, args] of calls(t, /(?:(?<![\w.$])|\b(?:child_process|cp|childProcess|proc|shell)\.)(exec|execSync)\s*\(/)) {
      if (args[0] && interpolated(args[0])) hits.push([m.index, m[1]]);
    }
    for (const [m, args] of calls(t, /\b(spawn|spawnSync|execFile|execFileSync)\s*\(/)) {
      const opts = args.slice(1).join(',');
      if (/shell\s*:\s*true/.test(opts) && args[0] && interpolated(args[0])) hits.push([m.index, m[1]]);
    }
  }
  return hits;
}

function py(t) {
  const hits = [];
  for (const [m, args] of calls(t, /(?<![\w.])(eval|exec)\s*\(/)) if (nonLiteral(args[0]) && !/\bopen\(|\bcompile\(|__file__/.test(args[0])) hits.push([m.index, m[1]]);
  for (const [m, args] of calls(t, /\bos\.(system|popen)\s*\(/)) if (nonLiteral(args[0])) hits.push([m.index, 'os.' + m[1]]);
  for (const [m, args] of calls(t, /\bsubprocess\.(run|call|Popen|check_output|check_call|getoutput|getstatusoutput)\s*\(/)) {
    const shell = args.slice(1).some((a) => /^shell\s*=\s*True$/.test(a));
    if ((shell || /getoutput|getstatusoutput/.test(m[1])) && nonLiteral(args[0]) && !/^\[/.test(args[0]) && !/shlex\.quote/.test(args[0])) hits.push([m.index, 'subprocess.' + m[1]]);
  }
  for (const [m, args] of calls(t, /\b(pickle|cPickle|dill|marshal)\.loads?\s*\(/)) {
    if (args[0] && /request|\.data\b|\.body|recv|payload|params|\.files|\.read\(\)/.test(args[0])) hits.push([m.index, m[1] + '.loads']);
  }
  for (const [m, args] of calls(t, /\byaml\.load(?:_all)?\s*\(/)) {
    const loader = args.slice(1).join(',');
    if (!loader || /Loader\s*=\s*(?:yaml\.)?(?:Unsafe)?Loader\b/.test(loader) || /^(?:yaml\.)?(?:Unsafe)?Loader$/.test(args[1] || '')) {
      if (/Safe|BaseLoader|FullLoader/.test(loader)) continue;
      hits.push([m.index, 'yaml.load']);
    }
  }
  return hits;
}

const REQUEST_PHP = /\$_(GET|POST|REQUEST|COOKIE|SERVER|FILES)|\$request->|php:\/\/input|request\(\)|Input::/;
function php(t) {
  const hits = [];
  for (const [m, args] of calls(t, /(?<![\w>:$])(eval)\s*\(/)) if (args[0] && /\$/.test(args[0]) && !isPlainLiteral(args[0])) hits.push([m.index, m[1]]);
  for (const [m, args] of calls(t, /(?<![\w>:$])unserialize\s*\(/)) if (args[0] && REQUEST_PHP.test(args[0]) && !/allowed_classes['"]\s*=>\s*false/.test(args.join(','))) hits.push([m.index, 'unserialize']);
  for (const [m, args] of calls(t, /(?<![\w>:$])(system|exec|shell_exec|passthru|popen|proc_open)\s*\(/)) {
    const a = args[0] || '';
    if (!/\$/.test(a) || /escapeshellarg|escapeshellcmd/.test(a)) continue;
    if (/^'[^']*'$/.test(a)) continue;
    // every variable in the command was passed through escapeshellarg() first
    const vars = [...a.matchAll(/\$(\w+)/g)].map((v) => v[1]);
    if (vars.length && vars.every((v) => new RegExp(`\\$${v}\\s*=[^;]*escapeshell(?:arg|cmd)\\s*\\(`).test(t))) continue;
    hits.push([m.index, m[1]]);
  }
  return hits;
}

function rb(t) {
  const hits = [];
  for (const [m, args] of calls(t, /(?<![\w.])(eval|instance_eval|class_eval)\s*\(/)) if (args[0] && /params|request|input/.test(args[0])) hits.push([m.index, m[1]]);
  for (const [m, args] of calls(t, /(?<![\w.])(system|exec|spawn|`)\s*\(/)) if (args.length === 1 && /^"[^"]*#\{/.test(args[0] || '')) hits.push([m.index, m[1]]);
  for (const [m, args] of calls(t, /\bYAML\.load\s*\(/)) if (args[0] && /params|request/.test(args[0])) hits.push([m.index, 'YAML.load']);
  for (const [m, args] of calls(t, /\bMarshal\.load\s*\(/)) if (args[0] && /params|request|cookies/.test(args[0])) hits.push([m.index, 'Marshal.load']);
  return hits;
}

export default {
  id: 'dangerous-eval',
  category: 'security',
  severity: 'high',
  run(h) {
    const out = [];
    for (const p of codeFiles(h)) {
      const f = familyOf(p);
      if (/(^|\/)(Console\/Commands|management\/commands|scripts|bin|tools)\//.test(p)) continue;   // run by the owner from a terminal
      const run = f === 'js' || f === 'sfc' ? js : f === 'py' ? py : f === 'php' ? php : f === 'rb' ? rb : null;
      if (!run) continue;
      const t = stripped(h, p);
      if (!/eval|exec|Function|system|popen|subprocess|pickle|yaml|YAML|unserialize|passthru|shell|spawn|setTimeout|setInterval|Marshal/.test(t)) continue;
      for (const [idx, call] of run(t)) out.push({ file: p, line: lineOf(h, p, idx), params: { call } });
    }
    return unsuppressed(h, out);
  },
};
