// Planning for the deep audit. Scripts decide where a reader's attention is worth spending and cut
// out just those lines, so the agent reads a few thousand tokens instead of the repository.
import { isSkipped } from './health/rules/_shared.mjs';

/** Places where untrusted input tends to do damage, by topic. One regex per topic keeps this cheap. */
const SINKS = {
  injection: /\b(?:exec|execSync|execFile|spawn|system|popen|passthru|shell_exec|eval)\s*\(|new Function\s*\(|\.(?:query|raw|execute|executeQuery|exec_query|rawQuery|whereRaw|find_by_sql)\s*\(|\$where|subprocess\.|os\.system|Runtime\.getRuntime/,
  markup: /\.innerHTML\b|dangerouslySetInnerHTML|v-html|document\.write\s*\(|render_template_string|\|\s*safe\b|html_safe|Html\.Raw|\{!!/,
  files: /\b(?:readFile|writeFile|createReadStream|createWriteStream|sendFile|unlink|rmSync|move_uploaded_file|file_get_contents|file_put_contents|send_file|open)\s*\(|multer|upload/i,
  outbound: /\b(?:fetch|axios\.\w+|requests\.\w+|urlopen|curl_exec|http\.Get|HttpClient|redirect|res\.redirect|header\s*\(\s*['"]Location)\s*\(?/,
  secrets: /\b(?:md5|sha1|createHash|createCipher|Math\.random|rand|uniqid|jwt\.\w+|jsonwebtoken|bcrypt|argon2|password|passwd|secret|token|api[_-]?key)\b/i,
  access: /\b(?:req\.user|req\.session|request\.user|current_user|currentUser|isAdmin|is_admin|role|permission|authorize|Authorize|login_required|@PreAuthorize|middleware|guard|policy|owner|user_id|userId)\b/,
  parsing: /\b(?:pickle\.loads|yaml\.load|unserialize|deserialize|ObjectInputStream|Marshal\.load|JSON\.parse|parseInt|xml2js|DOMParser|libxml)\b/,
};
const PATH_TOPICS = [
  ['auth', /auth|login|logout|signin|signup|register|session|passw|token|jwt|oauth|sso|2fa|otp/i],
  ['payments', /pay|billing|checkout|invoice|stripe|paypal|subscription|order|refund|wallet|webhook/i],
  ['admin', /admin|staff|internal|manage|backoffice|superuser/i],
  ['uploads', /upload|attachment|media|storage|bucket|import|export/i],
  ['data', /db|database|model|repositor|query|sql|migration|schema|store/i],
];

/** What a reader should ask, by topic. Short on purpose: these go into every packet that needs them. */
export const CHECKS = {
  endpoints: ['Who may call each endpoint, and is that enforced in this code or assumed from elsewhere?', 'Can a signed-in user reach another user\'s record by changing an id (missing ownership check)?', 'Is every field from the request validated before it is used, stored or sent on?', 'Do error replies leak stack traces, queries or secrets?'],
  access: ['Is the role or ownership check done on the server for every path, including the less obvious ones (update, delete, export)?', 'Can a check be skipped by a missing field, a different HTTP method or an early return?'],
  auth: ['How are passwords stored and compared, and are reset and verification tokens random, single-use and expiring?', 'Can sign-in, reset or code entry be tried without limit?', 'Does signing out or changing a password end the old sessions and tokens?'],
  payments: ['Is the amount, price or currency taken from the client instead of looked up on the server?', 'Is an incoming payment message checked with the provider\'s signature before anything is trusted?', 'Can the same payment or order be applied twice (no idempotency)?'],
  admin: ['Is every admin action behind both sign-in and a role check, not just hidden in the interface?'],
  injection: ['Does text from a request, file or database reach a query, a shell command or eval without being passed as a parameter?'],
  markup: ['Is content from users or other systems shown as raw HTML without being cleaned?'],
  files: ['Can a request choose a file path or name (path traversal), or upload any type or size of file?', 'Are uploaded files stored where they could be run or served as pages?'],
  uploads: ['Are type, size and destination of an upload decided by the server?'],
  outbound: ['Can a request make the server call an address of the caller\'s choosing (internal services, metadata addresses)?', 'Does a redirect go wherever a parameter says?'],
  secrets: ['Are secrets, tokens or keys written in the code, logged, or sent to the browser?', 'Is anything security-related built on a weak hash or a predictable random number?'],
  parsing: ['Is untrusted data deserialised or parsed in a way that can run code or exhaust memory?'],
  data: ['Are queries limited to the rows the caller owns, and are bulk reads paged?'],
};

const estimateTokens = (chars) => Math.ceil(chars / 3.6);

/** Score every code file by how much a careful reader is likely to find in it. */
export function rankFiles(scan, ctx, findings = [], { importers = () => [] } = {}) {
  const found = new Map();
  for (const f of findings) if (f.file) found.set(f.file, (found.get(f.file) || 0) + 1);
  const ranked = [];
  for (const f of scan.files) {
    if (f.category !== 'code' || isSkipped(f.path) || f.lines < 3) continue;
    const text = ctx.read(f.path) || '';
    const lines = text.split('\n');
    const topics = new Set();
    const marks = [];                                            // [line, topic]
    for (const r of f.routes || []) { topics.add('endpoints'); marks.push([r.line, 'endpoints']); }
    for (const [topic, re] of PATH_TOPICS) if (re.test(f.path)) topics.add(topic);
    lines.forEach((ln, i) => {
      if (ln.length > 400) return;
      for (const [topic, re] of Object.entries(SINKS)) if (re.test(ln)) { topics.add(topic); marks.push([i + 1, topic]); }
    });
    const open = (f.routes || []).filter((r) => r.auth === false).length;
    const sinkLines = new Set(marks.filter(([, t]) => t !== 'endpoints').map(([l]) => l)).size;
    const score = (f.routes || []).length * 3 + open * 3 + Math.min(sinkLines, 8) * 1.5 + [...topics].filter((t) => PATH_TOPICS.some(([p]) => p === t)).length * 2
      + Math.min(importers(f.path).length, 6) * 0.5 + (found.get(f.path) || 0) * 2 + Math.min((f.requests || []).length, 4) * 0.5;
    if (score < 3) continue;
    const why = [];
    if ((f.routes || []).length) why.push(`${f.routes.length} endpoint${f.routes.length === 1 ? '' : 's'}${open ? `, ${open} with no sign-in check` : ''}`);
    if (sinkLines) why.push(`${sinkLines} sensitive line${sinkLines === 1 ? '' : 's'}`);
    if (found.get(f.path)) why.push(`${found.get(f.path)} finding${found.get(f.path) === 1 ? '' : 's'} from the automatic check`);
    ranked.push({ path: f.path, score: Math.round(score * 10) / 10, topics: [...topics].sort(), marks, why, lines: lines.length, text });
  }
  return ranked.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
}

/** The lines of one file worth reading: whole when short, otherwise windows around endpoints and sinks. */
export function excerpts(file, { whole = 160, cap = 150 } = {}) {
  const lines = file.text.split('\n');
  const number = (from, to) => lines.slice(from - 1, to).map((ln, i) => `${from + i}| ${ln.length > 240 ? ln.slice(0, 240) + ' …' : ln}`).join('\n');
  if (lines.length <= whole) return [{ from: 1, to: lines.length, code: number(1, lines.length) }];
  const spans = file.marks.map(([l, topic]) => (topic === 'endpoints' ? [l - 2, l + 28] : [l - 6, l + 8])).map(([a, b]) => [Math.max(1, a), Math.min(lines.length, b)]).sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const s of spans) { const last = merged[merged.length - 1]; if (last && s[0] <= last[1] + 3) last[1] = Math.max(last[1], s[1]); else merged.push([...s]); }
  const out = [];
  let used = 0;
  for (const [a, b] of merged) {
    if (used >= cap) break;
    const to = Math.min(b, a + (cap - used) - 1);
    out.push({ from: a, to, code: number(a, to) });
    used += to - a + 1;
  }
  return out;
}

/**
 * Turn the ranking into packets an agent can review one at a time.
 * @returns {{ packets: object[], tokens: number, files: number, skipped: number }}
 */
export function planAudit(ranked, findings = [], { top = 12, budget = 24000, perPacket = 6000 } = {}) {
  const known = new Map();
  for (const f of findings) if (f.file) (known.get(f.file) || known.set(f.file, []).get(f.file)).push(`${f.rule}${f.line ? ':' + f.line : ''}`);
  const packets = [];
  let current = null, total = 0, files = 0;
  for (const r of ranked.slice(0, top)) {
    const ex = excerpts(r);
    const cost = estimateTokens(ex.reduce((n, e) => n + e.code.length, 0)) + 60;
    if (total + cost > budget && files) break;
    if (!current || current.tokens + cost > perPacket) { current = { tokens: 0, files: [] }; packets.push(current); }
    current.files.push({ path: r.path, why: r.why, topics: r.topics, lines: r.lines, known: known.get(r.path) || [], excerpts: ex });
    current.tokens += cost; total += cost; files++;
  }
  for (const p of packets) {
    const topics = [...new Set(p.files.flatMap((f) => f.topics))].filter((t) => CHECKS[t]);
    p.checks = Object.fromEntries(topics.map((t) => [t, CHECKS[t]]));
    p.tokens += estimateTokens(JSON.stringify(p.checks).length);
  }
  return { packets, tokens: packets.reduce((n, p) => n + p.tokens, 0), files, skipped: Math.max(0, ranked.length - files) };
}

/** The lines around one reported note, for the second check. */
export function contextOf(text, line, around = 14) {
  const lines = String(text || '').split('\n');
  const at = Math.min(Math.max(1, line || 1), Math.max(1, lines.length));
  const from = Math.max(1, at - around), to = Math.min(lines.length, at + around);
  return { from, to, code: lines.slice(from - 1, to).map((ln, i) => `${from + i}| ${ln.length > 240 ? ln.slice(0, 240) + ' …' : ln}`).join('\n') };
}
