// Sign-in style endpoints exist but nothing in the project limits how often they can be called,
// so passwords and codes can be guessed by brute force. One finding per project.
import { codeFiles, stripped, manifestText, isSkipped } from './_shared.mjs';

const AUTH_PATH = /login|log-in|signin|sign-in|signup|sign-up|register|reset-password|reset_password|resetpassword|password\/reset|forgot|otp|verify-code|verify_code|verifycode|2fa|mfa|magic-link/i;
const LIBS = /express-rate-limit|rate-limiter-flexible|@upstash\/ratelimit|@nestjs\/throttler|express-slow-down|express-brute|koa-ratelimit|@fastify\/rate-limit|fastify-rate-limit|hono-rate-limiter|slowapi|flask[-_]limiter|django[-_]ratelimit|django-axes|djangorestframework.*throttl|rack-attack|golang\.org\/x\/time\/rate|tollbooth|ulule\/limiter|governor|tower_governor|bucket4j|resilience4j-ratelimiter|aspnetcoreratelimit|ratelimit|rate-limit|rate_limit|throttle/;
const CODE = /rate.?limit|throttl|RateLimiter|\blimiter\b|Limiter\(|AddRateLimiter|UseRateLimiter|EnableRateLimiting|Rack::Attack|DEFAULT_THROTTLE|throttle_classes|ThrottlerModule|@Throttle|ratelimit|\blockable\b|AXES_|brute/i;

export default {
  id: 'missing-rate-limit',
  category: 'security',
  severity: 'low',
  run(h) {
    const auth = h.routes.filter((r) => r?.file && !isSkipped(r.file) && AUTH_PATH.test(r.path || ''));
    if (!auth.length) return [];
    if (h.packages.some((k) => LIBS.test(k)) || LIBS.test(manifestText(h))) return [];
    for (const p of codeFiles(h)) if (CODE.test(stripped(h, p))) return [];
    for (const p of h.ctx.paths) if (/\.(ya?ml|toml|conf|json)$/.test(p) && !isSkipped(p) && /rate.?limit|throttl|limit_req/i.test(h.ctx.read(p) || '')) return [];
    const first = auth.slice().sort((a, b) => a.file.localeCompare(b.file) || (a.line || 0) - (b.line || 0))[0];
    return [{ file: first.file, line: first.line, params: { count: auth.length } }];
  },
};
