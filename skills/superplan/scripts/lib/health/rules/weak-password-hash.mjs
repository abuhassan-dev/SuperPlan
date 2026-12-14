// Passwords stored with a fast hash (md5/sha1/sha256) or kept as plain text.
//
// Variant codes (params.variant):
//   weak-hash    a fast general-purpose hash used on a password
//   plain-text   a stored password compared directly with what the user typed
import { codeFiles, stripped, lineOf, linesText, unsuppressed } from './_shared.mjs';

const HASHES = [
  /\bhashlib\.(md5|sha1|sha224|sha256|sha384|sha512)\s*\(/gi,
  /\bhashlib\.new\s*\(\s*['"](md5|sha1|sha256|sha512)['"]/gi,
  /\bcreateHash\s*\(\s*['"](md5|sha1|sha256|sha512)['"]/gi,
  /(?<![\w>:$.])(md5|sha1)\s*\(\s*\$/gi,
  /\bhash\s*\(\s*['"](md5|sha1|sha256|sha512)['"]/gi,
  /\bMessageDigest\.getInstance\s*\(\s*"(MD5|SHA-?1|SHA-?256|SHA-?512)"/gi,
  /\b(MD5|SHA1|SHA256|SHA512)\.(?:Create\s*\(|HashData\s*\()/g,
  /\b(md5|sha1|sha256|sha512)\.Sum(?:256|512)?\s*\(/g,
  /\bDigest::(MD5|SHA1|SHA256|SHA2)\b/g,
  /\b(CryptoJS)\.(?:MD5|SHA1|SHA256)\s*\(/g,
  /\b(md5|sha1|sha256)\s*\(\s*(?:req\.|password|pass\b|pwd)/gi,
];
const PASSWORD = /pass(?:word|wd|wort|phrase)|(?<![a-z])pwd(?![a-z])/i;
const BENIGN = /reset|token|otp|nonce|verification|verify_?code|gravatar|etag|checksum|fingerprint|cache_?key|integrity|signature|hmac|session|csrf|api_?key|bcrypt|argon|scrypt|pbkdf2|password_hash|password_verify|PasswordHasher|hashpw|make_password|check_password|generate_password_hash|crypt\(|Rfc2898|BCrypt|passlib|Hash::make|has_secure_password|confirm/i;
const PLAIN = /\b(?:user|account|row|record|found|existing|admin|u|dbUser|db_user|member|customer|result|res|data|rows?\[0\])\.(?:password|passwd|pwd)\s*(?:===?|!==?)\s*([\w.\[\]'"]+)|([\w.\[\]'"]+)\s*(?:===?|!==?)\s*\b(?:user|account|row|record|found|existing|admin|u|dbUser|db_user|member|customer|result|data)\.(?:password|passwd|pwd)\b/g;

export default {
  id: 'weak-password-hash',
  category: 'security',
  severity: 'high',
  variants: ['weak-hash', 'plain-text'],
  run(h) {
    const out = [];
    for (const p of codeFiles(h)) {
      const t = stripped(h, p);
      if (!PASSWORD.test(t)) continue;
      for (const re of HASHES) {
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(t))) {
          const line = lineOf(h, p, m.index);
          const win = linesText(h, p, Math.max(1, line - 2), line + 2, t);
          if (!PASSWORD.test(win) || BENIGN.test(win)) continue;
          out.push({ file: p, line, params: { algo: m[1].toLowerCase().replace(/^cryptojs$/, 'md5/sha'), variant: 'weak-hash' } });
        }
      }
      PLAIN.lastIndex = 0;
      let m;
      while ((m = PLAIN.exec(t))) {
        const other = (m[1] || m[2] || '').toLowerCase();
        if (!PASSWORD.test(other) || /confirm|repeat|again|hash|old|new|current|null|undefined|none|''|""/.test(other)) continue;
        const line = lineOf(h, p, m.index);
        if (BENIGN.test(linesText(h, p, line, line, t))) continue;
        out.push({ file: p, line, params: { algo: 'none', variant: 'plain-text' } });
      }
    }
    return unsuppressed(h, out);
  },
};
