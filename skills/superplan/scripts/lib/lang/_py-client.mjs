// Outgoing HTTP calls in Python: requests, httpx (module and clients), aiohttp sessions, urllib.
import { skipWs, matchBracket, splitArgs, readPyUrl } from './_py-lex.mjs';

const VERB = { get: 'GET', post: 'POST', put: 'PUT', patch: 'PATCH', delete: 'DELETE', head: 'HEAD', options: 'OPTIONS' };

function varUrl(X, name, before) {
  const from = Math.max(0, before - 4000);
  const seg = X.code.slice(from, before);
  const re = new RegExp(`^[ \\t]*(?:self\\.)?${name.replace(/\./g, '\\.')}[ \\t]*(?::[^=\\n]{1,80})?=(?!=)[ \\t]*`, 'gm');
  let m, last = null;
  while ((m = re.exec(seg))) last = m;
  if (!last) return null;
  const r = readPyUrl(X.lex, from + last.index + last[0].length, before);
  return r.literal ? r : null;
}

function urlOf(X, a, at) {
  if (!a) return null;
  const k = skipWs(X.code, a.start);
  const id = /^(?:self\.)?([A-Za-z_]\w*)$/.exec(a.text.trim());
  if (id && !X.lex.at.get(k)) return varUrl(X, id[1], at);
  const r = readPyUrl(X.lex, k, a.end);
  return r.literal ? r : null;
}

export function findPyRequests(X, tops) {
  const { code, line } = X;
  const out = [];
  const httpLib = tops.has('requests') || tops.has('httpx') || tops.has('aiohttp') || tops.has('urllib3');
  // names bound to clients: client = httpx.Client(), s = requests.Session(), async with aiohttp.ClientSession() as session
  const clients = new Set(['requests', 'httpx']);
  let m;
  const declRe = /(?<![\w.])([A-Za-z_]\w*)\s*=\s*(?:await\s+)?(?:httpx\s*\.\s*(?:Async)?Client|requests\s*\.\s*Session|aiohttp\s*\.\s*ClientSession|(?:Async)?Client|ClientSession|Session|urllib3\s*\.\s*PoolManager)\s*\(/g;
  while ((m = declRe.exec(code))) clients.add(m[1]);
  const withRe = /\bwith\s+(?:httpx\s*\.\s*(?:Async)?Client|requests\s*\.\s*Session|aiohttp\s*\.\s*ClientSession|(?:Async)?Client|ClientSession)\s*\(/g;
  while ((m = withRe.exec(code))) {
    const close = matchBracket(code, m.index + m[0].length - 1);
    const as = close > 0 ? /^\s*as\s+([A-Za-z_]\w*)/.exec(code.slice(close + 1, close + 60)) : null;
    if (as) clients.add(as[1]);
  }
  const push = (method, u, at, client) => {
    if (!u || !u.literal) return;
    const url = u.url.trim();
    if (!url || /\s/.test(url)) return;
    out.push({ method, url, line: line(at), client });
  };
  const callRe = /(?<![\w.])((?:self\s*\.\s*)?[A-Za-z_]\w*)\s*\.\s*(get|post|put|patch|delete|head|options|request|stream|urlopen)\s*\(/g;
  while ((m = callRe.exec(code))) {
    const recv = m[1].replace(/^self\s*\.\s*/, '');
    const known = clients.has(recv);
    const loose = httpLib && /(?:^|_)(?:client|session|http|sess)$|^(?:client|session|http|s|api)$/i.test(recv);
    if (!known && !loose && !(m[2] === 'urlopen' && /^(?:request|urllib)$/.test(recv))) continue;
    const open = m.index + m[0].length - 1;
    const close = matchBracket(code, open);
    if (close < 0) continue;
    const args = splitArgs(code, open, close);
    const pos = args.filter((a) => !a.key);
    let method, u;
    if (m[2] === 'request' || m[2] === 'stream') {
      const v = pos[0] && X.lex.at.get(skipWs(code, pos[0].start));
      method = v ? v.value.toUpperCase() : 'ANY';
      u = urlOf(X, pos[1] || args.find((a) => a.key === 'url'), m.index);
    } else if (m[2] === 'urlopen') {
      method = args.some((a) => a.key === 'data') ? 'POST' : 'GET';
      u = urlOf(X, pos[0], m.index);
    } else {
      method = VERB[m[2]];
      u = urlOf(X, pos[0] || args.find((a) => a.key === 'url'), m.index);
    }
    if (u && recv !== 'requests' && recv !== 'httpx' && !u.url.includes('/')) continue;   // session.get('user_id') is not a URL
    push(method, u, m.index, recv);
  }
  // from urllib.request import urlopen; urlopen(url)
  const uo = /(?<![\w.])urlopen\s*\(/g;
  while ((m = uo.exec(code))) {
    const open = m.index + m[0].length - 1;
    const close = matchBracket(code, open);
    if (close < 0) continue;
    const args = splitArgs(code, open, close);
    let a = args[0];
    if (a && /^Request\s*\(/.test(a.text)) { const o = code.indexOf('(', a.start); const c = matchBracket(code, o); a = c > 0 ? splitArgs(code, o, c)[0] : null; }
    push(args.some((x) => x.key === 'data') ? 'POST' : 'GET', urlOf(X, a, m.index), m.index, 'urllib');
  }
  return out;
}
