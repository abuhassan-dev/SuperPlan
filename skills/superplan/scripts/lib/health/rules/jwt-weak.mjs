// Sign-in tokens (JWT) that can be forged or never expire.
//
// Variant codes (params.variant, also in params.issue):
//   hardcoded-secret   signed or checked with a short secret typed into the code
//   alg-none           the "none" algorithm (no signature at all) is accepted
//   no-verify          the signature check is switched off
//   no-expiry          expired tokens are still accepted
import { codeFiles, stripped, lineOf, callArgs, mask, unsuppressed } from './_shared.mjs';

const SIGN_CALLS = /\b(?:jwt|jsonwebtoken|JWT|jose|PyJWT|Jwts?)\s*(?:\.|::)\s*(sign|verify|encode|decode)\s*\(/g;
const literal = (a) => /^(['"`])([^'"`$\\]*)\1$/.exec((a || '').trim())?.[2] ?? null;

export default {
  id: 'jwt-weak',
  category: 'security',
  severity: 'high',
  variants: ['hardcoded-secret', 'alg-none', 'no-verify', 'no-expiry'],
  run(h) {
    const out = [];
    for (const p of codeFiles(h)) {
      const t = stripped(h, p);
      if (!/jwt|JWT|jose|Jwts|SymmetricSecurityKey|SignedString/.test(t)) continue;
      const add = (idx, variant, evidence) => out.push({ file: p, line: lineOf(h, p, idx), params: { issue: variant, variant }, ...(evidence ? { evidence } : {}) });
      SIGN_CALLS.lastIndex = 0;
      let m;
      while ((m = SIGN_CALLS.exec(t))) {
        const got = callArgs(t, m.index + m[0].length - 1);
        if (!got) continue;
        const { args } = got;
        const secret = literal(args[1]);
        if (secret != null && secret.length < 32 && !/^-----BEGIN/.test(secret)) add(m.index, 'hardcoded-secret', mask(secret || '(empty)'));
        const rest = args.slice(1).join(',');
        if (/verify\s*=\s*False|['"]verify_signature['"]\s*:\s*False|verify_signature\s*=\s*False/.test(rest)) add(m.index, 'no-verify');
        if (/ignoreExpiration\s*:\s*true|['"]verify_exp['"]\s*:\s*False|verify_exp\s*=\s*False|leeway\s*[:=]\s*\d{6,}/.test(rest)) add(m.index, 'no-expiry');
      }
      for (const x of t.matchAll(/\balgorithms?\s*[:=]\s*(?:\[[^\]]*['"]none['"][^\]]*\]|['"]none['"])/gi)) add(x.index, 'alg-none');
      for (const x of t.matchAll(/\bignoreExpiration\s*:\s*true\b|ValidateLifetime\s*=\s*false/g)) add(x.index, 'no-expiry');
      for (const x of t.matchAll(/RequireSignedTokens\s*=\s*false|ValidateIssuerSigningKey\s*=\s*false/g)) add(x.index, 'no-verify');
      for (const x of t.matchAll(/SignedString\s*\(\s*\[\]byte\s*\(\s*"([^"]*)"\s*\)\s*\)/g)) if (x[1].length < 32) add(x.index, 'hardcoded-secret', mask(x[1] || '(empty)'));
      for (const x of t.matchAll(/new\s+SymmetricSecurityKey\s*\(\s*Encoding\.\w+\.GetBytes\s*\(\s*"([^"]*)"\s*\)/g)) if (x[1].length < 32) add(x.index, 'hardcoded-secret', mask(x[1] || '(empty)'));
    }
    return unsuppressed(h, out);
  },
};
