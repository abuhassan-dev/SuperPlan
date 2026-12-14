// Developer/debug mode switched on in code or config that ships, which shows internals to visitors
// (and, for the Flask/Werkzeug debugger, lets them run code on the server).
//
// Variant codes (params.variant):
//   flask-debug          app.run(debug=True)
//   django-debug         DEBUG = True hard-coded in a settings file
//   laravel-debug        APP_DEBUG=true in a production env file
//   stack-trace          error stack traces sent back in responses
//   dev-exception-page   ASP.NET UseDeveloperExceptionPage outside an IsDevelopment check
//   android-debuggable   android:debuggable="true" in the manifest
import { codeFiles, stripped, lineOf, linesText, textOf, baseName, isSkipped, familyOf, unsuppressed } from './_shared.mjs';

export default {
  id: 'debug-in-production',
  category: 'security',
  severity: 'medium',
  variants: ['flask-debug', 'django-debug', 'laravel-debug', 'stack-trace', 'dev-exception-page', 'android-debuggable'],
  run(h) {
    const out = [];
    const add = (p, idx, variant, where) => out.push({ file: p, line: lineOf(h, p, idx), params: { where, variant } });
    for (const p of codeFiles(h)) {
      const t = stripped(h, p);
      const f = familyOf(p);
      if (f === 'py') {
        for (const m of t.matchAll(/\.run\s*\(([^)]*\bdebug\s*=\s*True\b[^)]*)\)/g)) add(p, m.index, 'flask-debug', 'app.run(debug=True)');
        if (/(^|\/)settings[^/]*\.py$|(^|\/)settings\/(base|prod|production|common|__init__)\.py$/.test(p) && !/(^|\/)settings\/(dev|development|local|test|testing|ci)\.py$|settings_(dev|local|test)\.py$/.test(p)) {
          const m = /^DEBUG\s*=\s*True\b/m.exec(t);
          if (m) add(p, m.index, 'django-debug', 'DEBUG = True');
        }
      }
      if (f === 'js') {
        for (const m of t.matchAll(/\b(?:res|reply|response|ctx)(?:\.status\([^)]*\))?\.(?:send|json|end|write|body)\s*\(([^;\n]*)/g)) {
          if (!/\b(?:err|error|e|ex|exception)\.stack\b/.test(m[1])) continue;
          const ctx = linesText(h, p, Math.max(1, lineOf(h, p, m.index) - 4), lineOf(h, p, m.index), t);
          if (/NODE_ENV|isDev|isProd|development|production|__DEV__|import\.meta\.env\.DEV/.test(ctx)) continue;
          add(p, m.index, 'stack-trace', 'err.stack');
        }
      }
      if (/\.cs$/.test(p)) {
        for (const m of t.matchAll(/\bUseDeveloperExceptionPage\s*\(\s*\)/g)) {
          const ctx = linesText(h, p, Math.max(1, lineOf(h, p, m.index) - 6), lineOf(h, p, m.index), t);
          if (/IsDevelopment\s*\(|IsEnvironment\s*\(\s*"Development"|EnvironmentName\.Development/.test(ctx)) continue;
          add(p, m.index, 'dev-exception-page', 'UseDeveloperExceptionPage()');
        }
      }
    }
    for (const p of h.ctx.paths) {
      if (isSkipped(p)) continue;
      const b = baseName(p);
      if (/^\.env\.(production|prod)$/.test(b) || b === '.env') {
        const t = textOf(h, p);
        const m = /^\s*APP_DEBUG\s*=\s*["']?true["']?\s*$/mi.exec(t);
        if (m && (b !== '.env' || /^\s*APP_ENV\s*=\s*["']?prod(uction)?["']?\s*$/mi.test(t))) add(p, m.index, 'laravel-debug', 'APP_DEBUG=true');
      }
      if (b === 'AndroidManifest.xml' && !/(^|\/)src\/debug\//.test(p)) {
        const m = /android:debuggable\s*=\s*"true"/.exec(textOf(h, p));
        if (m) add(p, m.index, 'android-debuggable', 'android:debuggable="true"');
      }
    }
    return unsuppressed(h, out);
  },
};
