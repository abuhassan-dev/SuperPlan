// Route helpers shared by the endpoint rules.
import { isSkipped } from './_shared.mjs';

export const segmentsOf = (path) => String(path || '/').toLowerCase().split('/').filter(Boolean);

/** Paths that are meant to be reachable without signing in. */
const PUBLIC_SEG = /^(login|log-in|logout|log-out|signin|sign-in|signout|sign-out|signup|sign-up|register|registration|auth|oauth|oauth2|callback|callbacks|webhooks?|hooks?|health|healthz|healthcheck|ping|status|ready|readyz|live|livez|contact|contact-us|subscribe|unsubscribe|newsletter|waitlist|forgot-password|forgot_password|forgotpassword|forgot|reset-password|reset_password|resetpassword|password-reset|verify|verify-email|verification|confirm|public|csrf|csrf-token|metrics|graphql|token|refresh|refresh-token|session|sessions|magic-link|otp|captcha|feedback|track|tracking|analytics|telemetry|beacon|log|logs|errors|report-error|_next|trpc|api-docs|swagger|openapi|robots\.txt|sitemap\.xml|favicon\.ico|\.well-known|stripe|paddle|lemonsqueezy|clerk|github|slack|twilio)$/;

export function looksPublic(path) {
  return segmentsOf(path).some((s) => PUBLIC_SEG.test(s) || /webhook|callback|oauth|^auth|login|signin|signup|register/.test(s));
}

export const adminSegment = (path) => segmentsOf(path).find((s) => /^_?(admin|internal)([-_.][\w-]*)?$|^(admin|internal)$/.test(s)) || null;

/** Routes from hand-written, non-test files. */
export const projectRoutes = (h) => h.routes.filter((r) => r && r.file && !isSkipped(r.file));
