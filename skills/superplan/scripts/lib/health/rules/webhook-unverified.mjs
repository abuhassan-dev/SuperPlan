// A webhook receiver that never checks the sender's signature, so anyone can send it fake events
// ("payment succeeded", "subscription active", …).
import { codeFiles, stripped, textOf, lineOf, isSkipped, importGraph } from './_shared.mjs';

const PROVIDERS = [
  ['Stripe', /stripe|checkout\.session\.completed|payment_intent\.succeeded|invoice\.paid|customer\.subscription\./i],
  ['GitHub', /x-github-event|github/i],
  ['Shopify', /shopify/i],
  ['Clerk', /clerk|svix/i],
  ['Twilio', /twilio/i],
  ['Paddle', /paddle/i],
  ['LemonSqueezy', /lemon_?squeezy/i],
  ['PayPal', /paypal/i],
  ['Razorpay', /razorpay/i],
  ['Resend', /resend/i],
];
const EVENT_LITERAL = /['"](checkout\.session\.completed|payment_intent\.succeeded|invoice\.(?:paid|payment_succeeded|payment_failed)|customer\.subscription\.(?:created|updated|deleted)|user\.created|user\.updated|subscription_created|subscription_updated|order_created)['"]/;
const HANDLER = /export\s+(?:async\s+)?function\s+POST\b|export\s+const\s+POST\b|\b(?:app|router|server|api|routes?|fastify|hono|r)\.post\s*\(\s*['"`]|@(?:app|router|bp|blueprint|\w+)\.(?:post|route)\s*\(|\[HttpPost|@PostMapping|Route::post|def\s+\w*webhook\w*\s*\(\s*request|func\s+\w*[Ww]ebhook\w*\s*\(\s*\w+\s+http\.ResponseWriter|handle[A-Z_]?\w*[Ww]ebhook\w*\s*\(\s*(?:req|request|event|ctx|c)\b/;
const VERIFIED = /constructEvent(?:Async)?|construct_event|Webhook\.construct|webhooks?\.verify|\bnew\s+Webhook\s*\(|svix|wh\.verify|createHmac|crypto\.subtle\.(?:verify|importKey)|hmac\.(?:new|compare|Equal)|compare_digest|timingSafeEqual|hash_equals|hash_hmac|X-Hub-Signature|x-hub-signature|validateRequest|validate_request|RequestValidator|verify\w*Signature|verify_?\w*signature|verify\w*Webhook|verify_webhook|validate\w*Webhook|validate_webhook|isValidSignature|valid_signature|stripe-signature|Stripe-Signature|STRIPE_WEBHOOK_SECRET|WEBHOOK_SECRET|webhookSecret|webhook_secret|x-shopify-hmac|X-Shopify-Hmac|x-signature|X-Signature|paypal-transmission-sig|razorpay_signature|validateWebhookSignature|ComputeHash|HMACSHA256|HmacSHA256|Hmac<Sha256>|ConstantTimeCompare|ConstantTimeEquals|FixedTimeEquals/;

export default {
  id: 'webhook-unverified',
  category: 'security',
  severity: 'high',
  run(h) {
    const candidates = new Map(); // file -> { line, path }
    for (const r of h.routes) {
      if (!r?.file || isSkipped(r.file) || !/webhook/i.test(r.path || '')) continue;
      if (!candidates.has(r.file)) candidates.set(r.file, { line: r.line, path: r.path });
    }
    for (const p of codeFiles(h)) {
      if (candidates.has(p)) continue;
      const t = stripped(h, p);
      const byPath = /webhook/i.test(p) && HANDLER.test(t);
      const byEvents = EVENT_LITERAL.test(t) && HANDLER.test(t);
      if (!byPath && !byEvents) continue;
      const m = HANDLER.exec(t);
      candidates.set(p, { line: m ? lineOf(h, p, m.index) : 1, path: null });
    }
    const graph = importGraph(h);
    const out = [];
    for (const [file, c] of candidates) {
      const t = stripped(h, file);
      if (VERIFIED.test(t)) continue;
      // signature check done in a helper this file uses (one level deep)
      const deps = [...(graph.get(file)?.keys() || [])];
      if (deps.some((d) => VERIFIED.test(stripped(h, d)))) continue;
      const raw = textOf(h, file) + ' ' + file + ' ' + (c.path || '');
      const found = PROVIDERS.find(([, re]) => re.test(raw));
      const provider = found ? found[0] : 'generic';
      // verified elsewhere for the same sender (a shared middleware or controller)
      if (found && codeFiles(h).some((o) => o !== file && found[1].test(o + textOf(h, o)) && VERIFIED.test(stripped(h, o)))) continue;
      out.push({ file, line: c.line, params: { provider, path: c.path || '/' + file } });
    }
    return out;
  },
};
