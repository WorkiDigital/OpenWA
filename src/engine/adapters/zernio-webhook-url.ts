/**
 * The gateway's own inbound webhook URL for one Zernio-backed session — the URL registered with
 * Zernio (POST /v1/webhooks/settings `url`) and the one the controller's route must match exactly.
 * Mirrors `buildIngressUrls` (src/modules/integration/ingress-url.ts): absolute from BASE_URL when
 * set (trailing slash trimmed), else a relative path the operator prepends with their own host.
 * Never throws.
 */
export function buildZernioWebhookUrl(baseUrl: string | undefined, sessionId: string): string {
  const base = (baseUrl ?? '').replace(/\/+$/, '');
  return `${base}/api/zernio-webhook/${encodeURIComponent(sessionId)}`;
}
