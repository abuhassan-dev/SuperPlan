// Data sent over the network without encryption, or with the certificate check switched off.
//
// Variant codes (params.variant, also in params.what):
//   http-url             a request to an outside server over plain http://
//   tls-off              certificate checking disabled (rejectUnauthorized: false, verify=False, …)
//   android-cleartext    android:usesCleartextTraffic="true"
//   ios-arbitrary-loads  NSAllowsArbitraryLoads set to true
import { codeFiles, projectFiles, stripped, textOf, lineOf, linesText, familyOf, baseName, isSkipped, isAnyEnvFile, unsuppressed } from './_shared.mjs';

function outsideHost(url) {
  const m = /^http:\/\/([^/?#'"`\s:]+)/i.exec(url);
  if (!m) return null;
  const host = m[1].toLowerCase().replace(/^[^@]*@/, '');
  if (!host.includes('.') || /[$:{}]/.test(host)) return null;                         // docker service names, templates
  if (/^(localhost|127\.|0\.0\.0\.0|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(host)) return null;
  if (/\.(local|localhost|internal|lan|home|test|example|invalid|svc|cluster\.local)$|(^|\.)example\.(com|org|net)$|^schemas?\.|w3\.org$|xmlns|apache\.org$|^ns\./.test(host)) return null;
  if (/^(\d+\.){3}\d+$/.test(host) === false && !/\.[a-z]{2,}$/.test(host)) return null;
  return host;
}

const CLIENT_CALL = /\b(?:fetch|axios(?:\.\w+)?|got(?:\.\w+)?|ky(?:\.\w+)?|superagent\.\w+|request(?:\.\w+)?|\$http\.\w+|\$\.(?:get|post|ajax)|http\.(?:get|post|request|Get|Post|NewRequest)|requests\.\w+|httpx\.\w+|urllib\.request\.urlopen|urlopen|Http::\w+|Http\.(?:get|post)|http\.(?:get|post)|Uri\.parse|URL|NSURL|HttpClient\(\)\.\w+|GetAsync|PostAsync|GetStringAsync|new\s+URL|WebClient|curl_init|file_get_contents)\s*\(\s*(?:\w+\s*,\s*)?(['"`])(http:\/\/[^'"`\s]+)\1/g;

export default {
  id: 'insecure-transport',
  category: 'security',
  severity: 'medium',
  variants: ['http-url', 'tls-off', 'android-cleartext', 'ios-arbitrary-loads'],
  run(h) {
    const out = [];
    const add = (file, line, variant, evidence) => out.push({ file, line, params: { what: variant, variant }, ...(evidence ? { evidence } : {}) });
    const seenHttp = new Set();
    for (const q of h.requests) {
      if (!q?.file || isSkipped(q.file) || typeof q.url !== 'string') continue;
      const host = outsideHost(q.url);
      if (host && !seenHttp.has(q.file + host)) { seenHttp.add(q.file + host); add(q.file, q.line, 'http-url', q.url.slice(0, 120)); }
    }
    for (const p of codeFiles(h)) {
      const t = stripped(h, p);
      const f = familyOf(p);
      if (t.includes('http://')) {
        CLIENT_CALL.lastIndex = 0;
        let m;
        while ((m = CLIENT_CALL.exec(t))) {
          const host = outsideHost(m[2]);
          if (host && !seenHttp.has(p + host)) { seenHttp.add(p + host); add(p, lineOf(h, p, m.index), 'http-url', m[2].slice(0, 120)); }
        }
      }
      const tls = [];
      if (f === 'js' || f === 'sfc') {
        for (const m of t.matchAll(/\brejectUnauthorized\s*:\s*false\b/g)) {
          const line = lineOf(h, p, m.index);
          const ctx = linesText(h, p, Math.max(1, line - 3), line, t);
          // managed databases (Heroku, Supabase pooler…) commonly need this inside the db "ssl" option
          if (/\bssl\s*:|dialectOptions|DATABASE_URL|connectionString|new\s+Pool|postgres|mysql|knex|sequelize|typeorm|mongo/i.test(ctx)) continue;
          tls.push(m.index);
        }
        for (const m of t.matchAll(/NODE_TLS_REJECT_UNAUTHORIZED['"]?\s*\]?\s*=\s*['"]?0/g)) tls.push(m.index);
      } else if (f === 'py') {
        for (const m of t.matchAll(/\bverify\s*=\s*False\b/g)) {
          const line = lineOf(h, p, m.index);
          const ctx = linesText(h, p, Math.max(1, line - 3), line, t);
          if (/jwt|decode\s*\(/i.test(ctx) || !/requests|httpx|session|client|aiohttp|urllib3|\.(get|post|put|patch|delete|request|head)\s*\(/i.test(ctx)) continue;
          tls.push(m.index);
        }
        for (const m of t.matchAll(/ssl\._create_unverified_context|verify_mode\s*=\s*ssl\.CERT_NONE|cert_reqs\s*=\s*['"]?(?:ssl\.)?CERT_NONE/g)) tls.push(m.index);
      } else if (/\.go$/.test(p)) {
        for (const m of t.matchAll(/InsecureSkipVerify\s*:\s*true/g)) tls.push(m.index);
      } else if (/\.cs$/.test(p)) {
        for (const m of t.matchAll(/(?:ServerCertificateCustomValidationCallback|ServerCertificateValidationCallback|RemoteCertificateValidationCallback)\s*\+?=\s*[^;]*=>\s*true\b|DangerousAcceptAnyServerCertificateValidator/g)) tls.push(m.index);
      } else if (/\.dart$/.test(p)) {
        for (const m of t.matchAll(/badCertificateCallback\s*=\s*\([^)]*\)\s*=>\s*true/g)) tls.push(m.index);
      } else if (f === 'php') {
        for (const m of t.matchAll(/CURLOPT_SSL_VERIFYPEER\s*,\s*(?:false|0)\b|['"]verify['"]\s*=>\s*false/g)) tls.push(m.index);
      } else if (f === 'rb') {
        for (const m of t.matchAll(/verify_mode\s*=\s*OpenSSL::SSL::VERIFY_NONE/g)) tls.push(m.index);
      }
      for (const i of tls) add(p, lineOf(h, p, i), 'tls-off');
    }
    for (const p of projectFiles(h)) {
      const b = baseName(p);
      if (isAnyEnvFile(p) && !/example|sample|template/.test(b)) {
        const m = /^\s*NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0/m.exec(textOf(h, p));
        if (m) add(p, lineOf(h, p, m.index), 'tls-off');
      } else if (b === 'AndroidManifest.xml' && !/(^|\/)src\/debug\//.test(p)) {
        const m = /android:usesCleartextTraffic\s*=\s*"true"/.exec(textOf(h, p));
        if (m) add(p, lineOf(h, p, m.index), 'android-cleartext');
      } else if (b === 'Info.plist') {
        const m = /<key>\s*NSAllowsArbitraryLoads\s*<\/key>\s*<true\s*\/>/.exec(textOf(h, p));
        if (m) add(p, lineOf(h, p, m.index), 'ios-arbitrary-loads');
      }
    }
    return unsuppressed(h, out);
  },
};
