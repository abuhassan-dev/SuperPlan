// Web requests made from JavaScript / TypeScript: fetch, axios, ky, got, $fetch, useFetch, SWR, superagent-style
// clients, XMLHttpRequest, Supabase function calls and Firebase callables.
import { skipWs, matchBracket, splitArgs, readUrlExpr } from './_js-lex.mjs';

const VERB = { get: 'GET', post: 'POST', put: 'PUT', patch: 'PATCH', delete: 'DELETE', del: 'DELETE', head: 'HEAD', options: 'OPTIONS' };
const CLIENT_NAME = /^(?:axios|api|http|\$http|\$axios|\$api|client|httpClient|apiClient|request|instance|ky|got|superagent|agent|fetcher|backend|[\w$]*(?:Api|API|Client|Http|HTTP|Service|Axios))$/;

function methodFromOptions(lex, range) {
  if (!range || lex.code[range.start] !== '{') return null;
  const re = /(?:^|[\s,{])['"]?(?:method|type)['"]?\s*:\s*/g;
  const seg = lex.code.slice(range.start, range.end);
  let m;
  while ((m = re.exec(seg))) {
    const s = lex.at.get(skipWs(lex.code, range.start + m.index + m[0].length));
    if (s && /^[A-Za-z]+$/.test(s.value)) return s.value.toUpperCase();
  }
  return null;
}

function urlFromOptions(lex, range, X, at) {
  if (!range || lex.code[range.start] !== '{') return null;
  const m = /(?:^|[\s,{])['"]?(?:url|baseURL)['"]?\s*:\s*/.exec(lex.code.slice(range.start, range.end));
  if (!m) {
    const sh = /(?:^|[\s,{])url\s*(?=[,}])/.exec(lex.code.slice(range.start, range.end));   // { url, method }
    return sh ? varUrl(X, 'url', at) : null;
  }
  return urlOf(X, { start: range.start + m.index + m[0].length, end: range.end }, at);
}

/** A URL built in a variable declared above the call: const url = `${API}/orders/${id}` */
function varUrl(X, name, before) {
  const from = Math.max(0, before - 4000);
  const seg = X.code.slice(from, before);
  const re = new RegExp(`(?:const|let|var)\\s+${name.replace(/\$/g, '\\$')}\\s*(?::[^=\\n]{0,60})?=\\s*`, 'g');
  let m, last = null;
  while ((m = re.exec(seg))) last = m;
  if (!last) return null;
  const r = readUrlExpr(X.lex, from + last.index + last[0].length, before);
  return r.literal ? r : null;
}

function urlOf(X, range, at) {
  if (!range) return null;
  const k = skipWs(X.code, range.start);
  const id = /^[A-Za-z_$][\w$]*/.exec(X.code.slice(k, k + 80));
  if (id && !X.lex.at.get(k)) {
    const after = skipWs(X.code, k + id[0].length);
    if (after >= range.end || X.code[after] === ',' || X.code[after] === ')') return varUrl(X, id[0], at);
  }
  const r = readUrlExpr(X.lex, k, range.end);
  return r.literal ? r : null;
}

export function findRequests(X) {
  const { code, lex, line } = X;
  const out = [];
  const seen = new Set();
  const push = (method, u, at, client) => {
    if (!u || !u.url || !u.literal) return;
    const url = u.url.trim();
    if (!url || /\s/.test(url) || /^(?:data|blob|mailto|file):/i.test(url)) return;
    const key = at + ' ' + url;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ method: method || 'GET', url, line: line(at), client });
  };
  let m;

  // fetch family
  const fetchRe = /(?<![\w$])(\$fetch|fetch|useFetch|useLazyFetch|ofetch|useSWR|useSWRImmutable)\s*(?:<[^>()]{0,80}>)?\s*\(/g;
  while ((m = fetchRe.exec(code))) {
    const before = code.slice(Math.max(0, m.index - 30), m.index);
    if (/(?:function|async|get|set)\s*\*?\s*$/.test(before)) continue;                       // a definition, not a call
    if (/\.\s*$/.test(before) && !/(?:window|globalThis|self|this)\s*\.\s*$/.test(before)) continue;
    const open = m.index + m[0].length - 1;
    const close = matchBracket(code, open);
    if (close < 0) continue;
    if (code[skipWs(code, close + 1)] === '{') continue;                                        // method shorthand: fetch(req) { … }
    const args = splitArgs(code, open, close);
    if (!args.length) continue;
    const u = urlOf(X, args[0], m.index);
    const method = /SWR/.test(m[1]) ? 'GET' : methodFromOptions(lex, args[1]) || 'GET';
    push(method, u, m.index, m[1].replace(/^\$/, '$'));
  }

  // client.verb(url) — axios, ky, got, superagent and named instances (api.get, this.http.post)
  const verbRe = /(?<![\w$])(?:this\s*\.\s*)?([A-Za-z_$][\w$]*)\s*\.\s*(get|post|put|patch|delete|del|head|options|request)\s*(?:<[^>()]{0,80}>)?\s*\(/g;
  while ((m = verbRe.exec(code))) {
    const name = m[1];
    if (!CLIENT_NAME.test(name) || X.routeAt.has(m.index)) continue;
    if (code[m.index - 1] === '.') continue;
    const open = m.index + m[0].length - 1;
    const close = matchBracket(code, open);
    if (close < 0) continue;
    const args = splitArgs(code, open, close);
    if (!args.length) continue;
    if (m[2] === 'request') {
      const u = urlFromOptions(lex, args[0], X, m.index);
      push(methodFromOptions(lex, args[0]) || 'GET', u, m.index, name);
      continue;
    }
    const u = urlOf(X, args[0], m.index);
    if (u && !/^(?:axios|ky|got|superagent|\$http|\$axios|\$api|http|api)$/.test(name) && !u.url.includes('/')) continue;
    push(VERB[m[2]], u, m.index, name);
  }

  // axios(config) / axios(url, config) / ky(url, { method }) / got(url)
  const callRe = /(?<![\w$.])(axios|ky|got|superagent|request)\s*\(/g;
  while ((m = callRe.exec(code))) {
    const open = m.index + m[0].length - 1;
    const close = matchBracket(code, open);
    if (close < 0) continue;
    const args = splitArgs(code, open, close);
    if (!args.length) continue;
    if (code[args[0].start] === '{') push(methodFromOptions(lex, args[0]) || 'GET', urlFromOptions(lex, args[0], X, m.index), m.index, m[1]);
    else push(methodFromOptions(lex, args[1]) || 'GET', urlOf(X, args[0], m.index), m.index, m[1]);
  }

  // xhr.open('GET', url)
  const xhrRe = /\.\s*open\s*\(/g;
  while ((m = xhrRe.exec(code))) {
    const open = m.index + m[0].length - 1;
    const close = matchBracket(code, open);
    if (close < 0) continue;
    const args = splitArgs(code, open, close);
    const v = args[0] && lex.at.get(args[0].start);
    if (!v || !/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/i.test(v.value) || !args[1]) continue;
    push(v.value.toUpperCase(), urlOf(X, args[1], m.index), m.index, 'xhr');
  }

  // supabase.functions.invoke('name')
  const invRe = /\.\s*functions\s*\.\s*invoke\s*(?:<[^>()]{0,80}>)?\s*\(/g;
  while ((m = invRe.exec(code))) {
    const s = lex.at.get(skipWs(code, m.index + m[0].length));
    if (s && s.parts.every((p) => p !== null) && s.value) {
      const close = matchBracket(code, m.index + m[0].length - 1);
      const args = close > 0 ? splitArgs(code, m.index + m[0].length - 1, close) : [];
      push(methodFromOptions(lex, args[1]) || 'POST', { url: '/functions/v1/' + s.value, literal: true }, m.index, 'supabase');
    }
  }

  // httpsCallable(functions, 'name')
  const callableRe = /\bhttpsCallable\s*(?:<[^>()]{0,80}>)?\s*\(/g;
  while ((m = callableRe.exec(code))) {
    const open = m.index + m[0].length - 1;
    const close = matchBracket(code, open);
    if (close < 0) continue;
    const args = splitArgs(code, open, close);
    const s = args[1] && lex.at.get(args[1].start);
    if (s && s.value && s.parts.every((p) => p !== null)) push('CALL', { url: '/' + s.value, literal: true }, m.index, 'firebase');
  }
  return out;
}
