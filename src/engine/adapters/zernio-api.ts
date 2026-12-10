/**
 * Minimal, dependency-free REST client for the three Zernio endpoints the Zernio engine needs.
 * No `@zernio/node` dependency: the surface used here is three calls, confirmed against Zernio's
 * public OpenAPI spec and Node SDK source (github.com/zernio-dev/openapi-specs,
 * github.com/zernio-dev/zernio-node) rather than guessed. Base URL and auth: `https://zernio.com/api`,
 * `Authorization: Bearer <apiKey>`.
 */

import { EngineRefusedError } from '../../common/errors/engine-refused.error';
import { EngineTransportError } from '../../common/errors/engine-transport.error';

const DEFAULT_BASE_URL = 'https://zernio.com/api';

export interface ZernioClientConfig {
  apiKey: string;
  baseURL?: string;
}

export interface ZernioNumberInfo {
  displayPhoneNumber: string | null;
  verifiedName: string | null;
  status: string | null;
  canSendMessage: string | null;
}

export interface ZernioSendResult {
  messageId: string;
  conversationId: string;
}

/** One attachment destined for Zernio's `attachmentType` enum. */
export type ZernioAttachmentType = 'image' | 'video' | 'audio' | 'file';

async function zernioFetch(
  config: ZernioClientConfig,
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  body?: unknown,
): Promise<unknown> {
  const url = `${config.baseURL ?? DEFAULT_BASE_URL}${path}`;
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (error) {
    throw new EngineTransportError(`Zernio request failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  const text = await response.text();
  let parsed: unknown;
  try {
    parsed = text ? JSON.parse(text) : undefined;
  } catch {
    parsed = undefined;
  }
  if (!response.ok) {
    const detail =
      parsed && typeof parsed === 'object' && 'error' in parsed
        ? String((parsed as { error: unknown }).error)
        : text || response.statusText;
    throw new EngineRefusedError(`Zernio API refused ${method} ${path}: ${response.status} ${detail}`);
  }
  return parsed;
}

/** `GET /v1/whatsapp/number-info` — live snapshot of a connected number, used to confirm the account on session create and on each liveness probe. */
export async function getWhatsAppNumberInfo(config: ZernioClientConfig, accountId: string): Promise<ZernioNumberInfo> {
  const query = new URLSearchParams({ accountId }).toString();
  const data = (await zernioFetch(config, 'GET', `/v1/whatsapp/number-info?${query}`)) as {
    phone?: {
      display_phone_number?: string;
      verified_name?: string;
      name_status?: string;
      health_status?: { can_send_message?: string };
    };
  };
  return {
    displayPhoneNumber: data.phone?.display_phone_number ?? null,
    verifiedName: data.phone?.verified_name ?? null,
    status: data.phone?.name_status ?? null,
    canSendMessage: data.phone?.health_status?.can_send_message ?? null,
  };
}

/**
 * `POST /v1/inbox/conversations` — starts (or, per Zernio's own contract, resumes) a conversation
 * with `participantId` and sends `message` as a Direct Send UTILITY message (`category: 'utility'`),
 * which Meta accepts without a pre-approved template. Used for every first text send to a chat this
 * adapter instance has not already resolved a conversation id for.
 *
 * Known platform limit (not an adapter bug): Direct Send is UTILITY-only — no marketing content — and
 * only works on a WhatsApp Business Account Meta has made eligible for it. An ineligible account gets
 * `DIRECT_SEND_NOT_ELIGIBLE`/`DIRECT_SEND_BLOCKED` back from Zernio, surfaced here as an
 * EngineRefusedError the caller sees as its own send failure.
 */
export async function createInboxConversation(
  config: ZernioClientConfig,
  accountId: string,
  participantId: string,
  message: string,
): Promise<ZernioSendResult> {
  const data = (await zernioFetch(config, 'POST', '/v1/inbox/conversations', {
    accountId,
    participantId,
    message,
    category: 'utility',
  })) as { data?: { messageId?: string; conversationId?: string } };
  if (!data.data?.conversationId || !data.data?.messageId) {
    throw new EngineRefusedError('Zernio createInboxConversation returned no conversationId/messageId');
  }
  return { messageId: data.data.messageId, conversationId: data.data.conversationId };
}

/**
 * `POST /v1/inbox/conversations/{conversationId}/messages` — sends into an EXISTING conversation.
 * Used for every text send once a conversation id is already known, and for every media send
 * (media has no equivalent on createInboxConversation).
 */
export async function sendInboxMessage(
  config: ZernioClientConfig,
  conversationId: string,
  accountId: string,
  body: { message?: string; attachmentUrl?: string; attachmentType?: ZernioAttachmentType },
): Promise<ZernioSendResult> {
  const data = (await zernioFetch(config, 'POST', `/v1/inbox/conversations/${encodeURIComponent(conversationId)}/messages`, {
    accountId,
    category: body.message ? 'utility' : undefined,
    ...body,
  })) as { data?: { messageId?: string } } & { messageId?: string };
  const messageId = data.data?.messageId ?? data.messageId;
  if (!messageId) throw new EngineRefusedError('Zernio sendInboxMessage returned no messageId');
  return { messageId, conversationId };
}

export interface ZernioWebhookRegistration {
  id: string;
}

/**
 * `POST /v1/webhooks/settings` — registers (or re-registers) the gateway's inbound webhook URL for
 * this Zernio account's `message.received`, `message.delivered`, `message.read` and `message.failed`
 * events, signed with `secret` (Zernio never generates one
 * of its own — the caller's secret is what it HMAC-SHA256-signs every delivery with, so the same
 * value must be what {@link verifyZernioWebhookSignature}-equivalent code on the receiving end checks
 * against). `name` is 1-50 chars; Zernio caps webhooks per account (reported as low as 10 in some
 * API versions), so a redeploy that creates a new session should not call this more than once per
 * session — see docs/33-zernio-official-engine.md for the retry/cleanup story this slice leaves out.
 */
export async function createWebhookSettings(
  config: ZernioClientConfig,
  params: { name: string; url: string; secret: string; events: string[] },
): Promise<ZernioWebhookRegistration> {
  const data = (await zernioFetch(config, 'POST', '/v1/webhooks/settings', {
    name: params.name,
    url: params.url,
    secret: params.secret,
    events: params.events,
  })) as { data?: { id?: string; _id?: string }; id?: string; _id?: string; webhook?: { id?: string; _id?: string } };
  const id = data.data?.id ?? data.data?._id ?? data.webhook?.id ?? data.webhook?._id ?? data.id ?? data._id;
  if (!id) throw new EngineRefusedError('Zernio createWebhookSettings returned no webhook id');
  return { id };
}

/** List registered webhooks so an existing session can recover its signing secret after an older create failed to store it. */
export async function listWebhookSettings(config: ZernioClientConfig): Promise<Array<{ id: string; url: string; secret: string; isActive: boolean }>> {
  const data = (await zernioFetch(config, 'GET', '/v1/webhooks/settings')) as {
    webhooks?: Array<{ _id?: string; id?: string; url?: string; secret?: string; isActive?: boolean }>;
  };
  return (data.webhooks ?? [])
    .filter((item): item is typeof item & { url: string; secret: string } =>
      typeof item.url === 'string' && typeof item.secret === 'string' && item.secret.length > 0)
    .map(item => ({ id: item._id ?? item.id ?? '', url: item.url, secret: item.secret, isActive: item.isActive !== false }));
}

export interface ZernioConversationSummary {
  id: string;
  participantId: string | null;
}

/**
 * `GET /v1/inbox/conversations` — one page of this account's conversations, confirmed against
 * `@zernio/node`'s `ListInboxConversationsData`/`ListInboxConversationsResponse` (query: `accountId`,
 * `cursor`, `limit` up to 100, `platform`, `sortOrder`; response: `{ data: [...], pagination:
 * { hasMore, nextCursor } }`). Used only for the one-off history backfill (`ZernioAdapter.syncHistory`)
 * — everyday chat listing is served from the gateway's own stored messages instead (`getChats`).
 */
export async function listInboxConversations(
  config: ZernioClientConfig,
  accountId: string,
  cursor?: string,
): Promise<{ conversations: ZernioConversationSummary[]; nextCursor: string | null }> {
  const query = new URLSearchParams({ accountId, platform: 'whatsapp', limit: '100' });
  if (cursor) query.set('cursor', cursor);
  const data = (await zernioFetch(config, 'GET', `/v1/inbox/conversations?${query.toString()}`)) as {
    data?: Array<{ id?: string; participantId?: string }>;
    pagination?: { hasMore?: boolean; nextCursor?: string | null };
  };
  const conversations = (data.data ?? [])
    .filter((item): item is { id: string; participantId?: string } => typeof item.id === 'string')
    .map(item => ({ id: item.id, participantId: item.participantId ?? null }));
  return { conversations, nextCursor: data.pagination?.hasMore ? (data.pagination.nextCursor ?? null) : null };
}

export interface ZernioHistoryMessage {
  id: string;
  message: string | null;
  direction: 'incoming' | 'outgoing' | null;
  createdAt: string | null;
  attachments: unknown;
}

/**
 * `GET /v1/inbox/conversations/{conversationId}/messages` — one page of a conversation's history,
 * oldest first (`sortOrder: 'asc'`, Zernio's own default), confirmed against `@zernio/node`'s
 * `GetInboxConversationMessagesData`/`...Response` (query: `accountId`, `cursor`, `limit` up to 100;
 * response: `{ messages: [...], pagination: { hasMore, nextCursor } }`). Message fields here are named
 * differently from the webhook's `InboxWebhookMessage` (`message` not `text`, `createdAt` not
 * `sent_at`, `direction` instead of inferring it, `id` is already the platform message id) — mapped by
 * `ZernioAdapter.syncHistory`, not reused from the webhook mapping.
 */
export async function getInboxConversationMessages(
  config: ZernioClientConfig,
  conversationId: string,
  accountId: string,
  cursor?: string,
): Promise<{ messages: ZernioHistoryMessage[]; nextCursor: string | null }> {
  const query = new URLSearchParams({ accountId, sortOrder: 'asc', limit: '100' });
  if (cursor) query.set('cursor', cursor);
  const data = (await zernioFetch(
    config,
    'GET',
    `/v1/inbox/conversations/${encodeURIComponent(conversationId)}/messages?${query.toString()}`,
  )) as {
    messages?: Array<{ id?: string; message?: string | null; direction?: string; createdAt?: string; attachments?: unknown }>;
    pagination?: { hasMore?: boolean; nextCursor?: string | null };
  };
  const messages = (data.messages ?? [])
    .filter((item): item is NonNullable<typeof item> & { id: string } => typeof item.id === 'string')
    .map(item => ({
      id: item.id,
      message: item.message ?? null,
      direction: (item.direction === 'incoming' || item.direction === 'outgoing' ? item.direction : null) as
        | 'incoming'
        | 'outgoing'
        | null,
      createdAt: item.createdAt ?? null,
      attachments: item.attachments,
    }));
  return { messages, nextCursor: data.pagination?.hasMore ? (data.pagination.nextCursor ?? null) : null };
}

/**
 * `POST /v1/media/upload-direct` (multipart) — uploads raw bytes and returns a public URL, since
 * Zernio's `attachmentUrl` must be publicly reachable and OpenWA callers hand this adapter base64 or
 * a Buffer, not a hosted link. Practical cap ~4.5 MB (Zernio's own limit for this endpoint; a larger
 * file needs its presign endpoint, out of scope here).
 */
export async function uploadMediaDirect(
  config: ZernioClientConfig,
  data: Buffer,
  mimetype: string,
  filename: string,
): Promise<string> {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(data)], { type: mimetype }), filename);
  const url = `${config.baseURL ?? DEFAULT_BASE_URL}/v1/media/upload-direct`;
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.apiKey}` },
      body: form,
    });
  } catch (error) {
    throw new EngineTransportError(`Zernio media upload failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  const text = await response.text();
  const parsed = text ? (JSON.parse(text) as { url?: string }) : {};
  if (!response.ok || !parsed.url) {
    throw new EngineRefusedError(`Zernio media upload refused: ${response.status} ${text}`);
  }
  return parsed.url;
}
