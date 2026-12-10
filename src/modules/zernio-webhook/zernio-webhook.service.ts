import { createHmac } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { constantTimeEqual } from '../../common/security/constantTimeEqual';
import { createLogger } from '../../common/services/logger.service';
import { EngineRegistry } from '../../engine/engine-registry.service';
import { ZernioAdapter } from '../../engine/adapters/zernio.adapter';
import { SessionService } from '../session/session.service';

export type ZernioWebhookOutcome =
  | 'accepted'
  | 'session_not_found'
  | 'not_a_zernio_session'
  | 'webhook_not_configured'
  | 'invalid_signature'
  | 'no_live_engine'
  | 'bad_payload';

/**
 * Verifies and routes one Zernio inbound webhook delivery. The route is `@Public()` (Zernio has no
 * OpenWA API key to present), so signature verification is the ONLY thing standing between this
 * endpoint and an attacker who can post an arbitrary `IncomingMessage` into a session's chat history —
 * treat every change here as security-sensitive. See docs/33-zernio-official-engine.md for the wire
 * format (`X-Zernio-Signature`: lowercase hex HMAC-SHA256 of the raw body, confirmed via Zernio's own
 * docs page and third-party guides, not guessed) and the self-review this slice's PR description notes.
 */
@Injectable()
export class ZernioWebhookService {
  private readonly logger = createLogger('ZernioWebhookService');
  private readonly recoveryAttemptAt = new Map<string, number>();

  constructor(
    private readonly sessions: SessionService,
    private readonly engines: EngineRegistry,
  ) {}

  /**
   * `rawBody` is the EXACT bytes Zernio signed (see configure-app.ts's body-parser `verify` hook) —
   * never the result of re-serializing a parsed object, which can disagree byte-for-byte (key order,
   * whitespace, numeric formatting) and would make every delivery fail verification.
   */
  async handle(sessionId: string, rawBody: Buffer, signatureHeader: string | undefined): Promise<ZernioWebhookOutcome> {
    let session;
    try {
      session = await this.sessions.findOne(sessionId);
    } catch {
      return 'session_not_found';
    }

    const config = session.config as { engine?: unknown; zernioWebhookSecret?: unknown } | undefined;
    if (config?.engine !== 'zernio') {
      // Deliberately the SAME outcome/response shape as "not found" at the controller: confirming
      // that a session id exists but runs another engine would let an outside caller enumerate
      // session ids and engine choices with no credential at all.
      return 'not_a_zernio_session';
    }
    let secret = config.zernioWebhookSecret;
    if (typeof secret !== 'string' || !secret) {
      // A previous build registered the webhook but discarded its secret because Zernio returned
      // `_id`. Only a plausible signed delivery may trigger a bounded recovery attempt.
      const now = Date.now();
      const last = this.recoveryAttemptAt.get(sessionId) ?? 0;
      if (signatureHeader && /^[a-f0-9]{64}$/i.test(signatureHeader.trim()) && now - last >= 30_000) {
        this.recoveryAttemptAt.set(sessionId, now);
        try {
          secret = await this.sessions.recoverZernioWebhookSecret(session, rawBody, signatureHeader.trim());
        } catch (error) {
          this.logger.warn('Could not recover Zernio webhook secret', {
            sessionId, error: error instanceof Error ? error.message : String(error),
          });
        }
      }
      if (typeof secret !== 'string' || !secret) {
        this.logger.warn('Zernio webhook delivery for a session with no registered secret; refused', { sessionId });
        return 'webhook_not_configured';
      }
    }

    if (!this.verifySignature(rawBody, signatureHeader, secret)) {
      this.logger.warn('Zernio webhook signature did not verify; refused', { sessionId });
      return 'invalid_signature';
    }

    const engine = this.engines.get(sessionId);
    if (!engine || !(engine instanceof ZernioAdapter)) {
      // Verified, but nothing live to hand the message to (session stopped, or — defensively —
      // running a different engine instance than its own config says). Logged, not silently 200'd,
      // so a stopped session's missed messages are at least visible in the logs.
      this.logger.warn('Zernio webhook verified but this session has no live Zernio engine; dropped', { sessionId });
      return 'no_live_engine';
    }

    let payload: unknown;
    try {
      payload = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return 'bad_payload';
    }
    if (!payload || typeof payload !== 'object') {
      return 'bad_payload';
    }

    const record = payload as Record<string, unknown>;
    const event = typeof record.event === 'string' ? record.event : undefined;
    if (event === 'message.delivered' || event === 'message.read' || event === 'message.failed' || event === 'message.played') {
      engine.handleInboundWebhookStatus(record);
    } else if (event === undefined || event === 'message.received') {
      // No `event` field at all is treated as a message delivery too: an older Zernio payload shape,
      // or a caller that never set one, still carries a `message` the adapter can read — the same
      // leniency `handleInboundWebhookMessage` itself already applies (it falls back to the whole
      // payload when there is no `message` key). Every OTHER named event (`webhook.test`,
      // `message.sent`, anything not subscribed to) is accepted and dropped: this slice has nothing
      // to do with it, and silently ignoring an event Zernio might add later is safer than guessing.
      engine.handleInboundWebhookMessage(record);
    }
    return 'accepted';
  }

  /**
   * `X-Zernio-Signature` (and its documented legacy alias `X-Late-Signature`, same value): lowercase
   * hex HMAC-SHA256 of the raw body, keyed by this session's own secret. `constantTimeEqual` compares
   * without leaking either string's length through timing (see its own doc comment) — a plain `!==`,
   * which some of Zernio's own sample code uses, would not have that property.
   */
  private verifySignature(rawBody: Buffer, signatureHeader: string | undefined, secret: string): boolean {
    if (!signatureHeader) return false;
    const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
    return constantTimeEqual(signatureHeader.trim().toLowerCase(), expected);
  }
}
