import { EngineNotSupportedError } from '../../common/errors/engine-not-supported.error';
import { EngineNotReadyError } from '../../common/errors/engine-not-ready.error';
import { EngineRefusedError } from '../../common/errors/engine-refused.error';
import { createLogger } from '../../common/services/logger.service';
import {
  EngineStatus,
  type AlbumProgress,
  type Catalog,
  type CallLinkType,
  type Channel,
  type ChannelMessage,
  type ChatState,
  type ChatSummary,
  type Contact,
  type ContactCard,
  type EngineEventCallbacks,
  type Group,
  type GroupInfo,
  type GroupJoinInfo,
  type GroupMemberAddMode,
  type GroupMembershipRequest,
  type IWhatsAppEngine,
  type IncomingMessage,
  type Label,
  type LabelInput,
  type LocationInput,
  type MediaInput,
  type MessageReaction,
  type MessageReceipts,
  type MessageResult,
  type PaginatedProducts,
  type ParticipantOperationResult,
  type PollInput,
  type Product,
  type ProductQueryOptions,
  type Quotable,
  type Status,
  type StatusPostOptions,
  type StatusResult,
  type StoredChatMessageLookup,
} from '../interfaces/whatsapp-engine.interface';
import {
  createInboxConversation,
  getInboxConversationMessages,
  getWhatsAppNumberInfo,
  listInboxConversations,
  sendInboxMessage,
  uploadMediaDirect,
  type ZernioAttachmentType,
  type ZernioHistoryMessage,
} from './zernio-api';
import { chatKind, userPart } from '../identity/wa-id';
import type { StoredChatPreviewSource } from './baileys-stored-chat-previews.service';

/** One `InboxWebhookMessage`-shaped delivery, best-effort per Zernio's documented (not fully published)
 * schema — see {@link ZernioAdapter.handleInboundWebhookMessage}. Every field is read defensively. */
export interface ZernioInboundWebhookPayload {
  [key: string]: unknown;
}

/** First present key's value among `keys`, from a plain object — `undefined` when `obj` isn't one or none match. */
function pick(obj: unknown, ...keys: string[]): unknown {
  if (!obj || typeof obj !== 'object') return undefined;
  const record = obj as Record<string, unknown>;
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null) return record[key];
  }
  return undefined;
}

/** `value` as a non-empty string, else `undefined` — numbers are coerced (some fields arrive as either). */
function asString(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim() || undefined;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

export interface ZernioAdapterConfig {
  sessionId: string;
  /** The WhatsApp account id in Zernio (not a Meta WABA/phone-number-id — Zernio's own opaque id). */
  accountId: string;
  apiKey: string;
  baseURL?: string;
}

/**
 * Engine backed by the Zernio API's WhatsApp channel, which is itself the official Meta WhatsApp
 * Business Cloud API (not WhatsApp Web) — see docs/33-zernio-official-engine.md. Deliberately a thin
 * slice of {@link IWhatsAppEngine}: it implements session lifecycle (no QR — an already-connected
 * Zernio account is confirmed by number, not paired) and text/media sends. Everything else — groups,
 * channels, catalog, status, polls, labels, presence, reactions, chat history reads, and inbound
 * message delivery (no webhook ingestion in this slice) — throws {@link EngineNotSupportedError}, the
 * same 501 contract the Baileys and whatsapp-web.js adapters use for their own gaps.
 */
export class ZernioAdapter implements IWhatsAppEngine {
  private readonly logger = createLogger('ZernioAdapter');
  private status: EngineStatus = EngineStatus.DISCONNECTED;
  private callbacks: EngineEventCallbacks = {};
  private phone: string | null = null;
  private pushName: string | null = null;
  /** Conversation ids this instance has resolved, keyed by chatId (a WhatsApp phone number). In-memory only: lost on restart, so the next send to a chat re-resolves it via createInboxConversation. Documented limitation. */
  private readonly conversations = new Map<string, string>();

  constructor(
    private readonly config: ZernioAdapterConfig,
    /**
     * Read port over the `messages` table: the Cloud API has no "list my chats" call of its own, so
     * `getChats` is served entirely from what this gateway has already stored (inbound webhook
     * deliveries and this session's own sends) — never a live Zernio request. Optional only so a
     * caller that builds a `ZernioAdapter` directly (tests) need not supply one; `getChats` then
     * answers an empty list rather than throwing, since nothing here depends on the Cloud API being
     * reachable.
     */
    private readonly storedChatPreviews?: StoredChatPreviewSource,
  ) {}

  private unsupported(method: string): Promise<never> {
    return Promise.reject(new EngineNotSupportedError(method));
  }

  private ensureReady(): void {
    if (this.status !== EngineStatus.READY) {
      throw new EngineNotReadyError();
    }
  }

  // ---------------------------------------------------------------------------
  // Session lifecycle
  // ---------------------------------------------------------------------------

  async initialize(callbacks: EngineEventCallbacks): Promise<void> {
    this.callbacks = callbacks;
    this.status = EngineStatus.INITIALIZING;
    try {
      const info = await getWhatsAppNumberInfo(this.config, this.config.accountId);
      this.phone = info.displayPhoneNumber;
      this.pushName = info.verifiedName;
      this.status = EngineStatus.READY;
      this.callbacks.onReady?.(this.phone ?? '', this.pushName ?? '');
      this.logger.log('Zernio engine ready', {
        sessionId: this.config.sessionId,
        accountId: this.config.accountId,
        canSendMessage: info.canSendMessage,
      });
    } catch (error) {
      this.status = EngineStatus.FAILED;
      throw error;
    }
  }

  async disconnect(): Promise<void> {
    this.status = EngineStatus.DISCONNECTED;
  }

  async logout(): Promise<void> {
    this.status = EngineStatus.DISCONNECTED;
    this.conversations.clear();
  }

  async destroy(): Promise<void> {
    this.status = EngineStatus.DISCONNECTED;
    this.conversations.clear();
  }

  async forceDestroy(): Promise<void> {
    this.status = EngineStatus.DISCONNECTED;
    this.conversations.clear();
  }

  getStatus(): EngineStatus {
    return this.status;
  }

  async probeLiveness(): Promise<boolean> {
    return this.status === EngineStatus.READY;
  }

  /** No QR pairing on this engine — a Zernio-backed session connects by account id, confirmed in {@link initialize}. */
  getQRCode(): string | null {
    return null;
  }

  requestPairingCode(): Promise<string> {
    return this.unsupported('requestPairingCode');
  }

  getPhoneNumber(): string | null {
    return this.phone;
  }

  getPushName(): string | null {
    return this.pushName;
  }

  // ---------------------------------------------------------------------------
  // Messaging — the one slice this engine actually implements
  // ---------------------------------------------------------------------------

  /**
   * Resolves the Zernio conversation id for `chatId`, creating it with `openingText` when none is
   * cached yet. `chatId` arrives in the neutral dialect (`<phone>@c.us`, per the interface's own
   * contract — see the file header of whatsapp-engine.interface.ts); `userPart` strips that suffix
   * because Zernio's `participantId` is a bare phone number, never the `@c.us`-qualified form. The
   * `conversations` cache stays keyed by the ORIGINAL neutral chatId, matching how an inbound webhook
   * populates the same map (see `handleInboundWebhookMessage`) — both sides agree on one key shape.
   */
  private async resolveConversation(chatId: string, openingText: string): Promise<string> {
    const cached = this.conversations.get(chatId);
    if (cached) return cached;
    const result = await createInboxConversation(this.config, this.config.accountId, userPart(chatId), openingText);
    this.conversations.set(chatId, result.conversationId);
    return result.conversationId;
  }

  async sendTextMessage(chatId: string, text: string): Promise<MessageResult> {
    this.ensureReady();
    const cached = this.conversations.get(chatId);
    if (cached) {
      const result = await sendInboxMessage(this.config, cached, this.config.accountId, { message: text });
      return { id: result.messageId, timestamp: Math.floor(Date.now() / 1000) };
    }
    const result = await createInboxConversation(this.config, this.config.accountId, userPart(chatId), text);
    this.conversations.set(chatId, result.conversationId);
    return { id: result.messageId, timestamp: Math.floor(Date.now() / 1000) };
  }

  private async sendMedia(chatId: string, media: MediaInput, attachmentType: ZernioAttachmentType): Promise<MessageResult> {
    this.ensureReady();
    const attachmentUrl = await this.resolveAttachmentUrl(media);
    // A brand-new chat needs opening text under WhatsApp's own rule (no bare-media first contact);
    // the caption serves that purpose when present. With neither a cached conversation nor a caption,
    // this is a genuine platform limit, not a bug — refused rather than silently dropping the caption-less
    // media into a conversation that was never allowed to start.
    const conversationId = this.conversations.get(chatId);
    if (!conversationId) {
      if (!media.caption) {
        throw new EngineRefusedError(
          'Zernio engine: a media message to a chat with no open conversation needs a caption (WhatsApp requires text to start a business-initiated conversation); send a text message first, or include a caption',
        );
      }
      const opened = await createInboxConversation(this.config, this.config.accountId, userPart(chatId), media.caption);
      this.conversations.set(chatId, opened.conversationId);
      const result = await sendInboxMessage(this.config, opened.conversationId, this.config.accountId, { attachmentUrl, attachmentType });
      return { id: result.messageId, timestamp: Math.floor(Date.now() / 1000) };
    }
    const result = await sendInboxMessage(this.config, conversationId, this.config.accountId, {
      attachmentUrl,
      attachmentType,
      message: media.caption,
    });
    return { id: result.messageId, timestamp: Math.floor(Date.now() / 1000) };
  }

  // ---------------------------------------------------------------------------
  // Inbound — fed by the webhook controller (src/modules/zernio-webhook), not by a live connection:
  // Zernio delivers inbound messages over HTTP, so there is no persistent socket pushing events the
  // way Baileys/whatsapp-web.js have. ZernioWebhookService looks up this session's live engine
  // instance and calls this method directly once the delivery's signature has verified.
  // ---------------------------------------------------------------------------

  /**
   * Maps one Zernio `message.received` webhook delivery to the gateway's neutral `IncomingMessage`
   * and hands it to `callbacks.onMessage`, exactly as Baileys/whatsapp-web.js do for a live inbound
   * message — persistence, the websocket emit, `message:received` hooks and webhook egress all follow
   * from that one call, unchanged.
   *
   * Zernio's `message.received` payload shape is confirmed only to this extent (Zernio has not
   * published a full JSON schema for it at the time of writing — see docs/33-zernio-official-engine.md
   * §"Payload uncertainty"): an envelope of `{id, event, timestamp, ...}` wrapping a message object
   * (`InboxWebhookMessage`: id, conversation_id, platform, platform_message_id, direction, text,
   * attachments[], sender, sent_at, is_read) and a conversation object (participant_id/participant_name).
   * Every field below is read defensively with fallbacks across the field-name variants Zernio's own
   * docs and SDKs disagree on, and the FULL raw payload is logged at `debug` once per call so a
   * mapping gap is diagnosable from a real delivery instead of guessed at twice.
   */
  handleInboundWebhookMessage(payload: ZernioInboundWebhookPayload): void {
    this.logger.debug('Zernio inbound webhook payload', { sessionId: this.config.sessionId, payload });

    const message = (pick(payload, 'message') ?? payload) as Record<string, unknown>;
    const conversation = (pick(payload, 'conversation') ?? {}) as Record<string, unknown>;

    // Cross-tenant guard: the webhook controller already routes by this session's own URL, but
    // nothing confirms Zernio scopes webhook *delivery* to one account rather than firing every
    // registered URL for every account under the API key (unconfirmed either way — see
    // docs/33-zernio-official-engine.md §"Payload uncertainty"). When the payload names an account
    // at all, require it to match; a payload that names none is processed anyway (routing-by-URL is
    // still a real signal), but logged so a real cross-account leak is at least detectable.
    const payloadAccountId = asString(
      pick(payload, 'accountId', 'account_id') ?? pick((pick(payload, 'account') as Record<string, unknown>) ?? {}, 'id'),
    );
    if (payloadAccountId && payloadAccountId !== this.config.accountId) {
      this.logger.warn('Zernio inbound webhook named a different accountId than this session; dropped', {
        sessionId: this.config.sessionId,
        expectedAccountId: this.config.accountId,
      });
      return;
    }
    if (!payloadAccountId) {
      this.logger.debug('Zernio inbound webhook carried no accountId to cross-check against this session', {
        sessionId: this.config.sessionId,
      });
    }

    const senderDigits = this.extractSenderDigits(message, conversation);
    if (!senderDigits) {
      this.logger.warn('Zernio inbound webhook carried no identifiable sender; dropped', {
        sessionId: this.config.sessionId,
      });
      return;
    }
    const chatId = `${senderDigits}@c.us`;

    const conversationId = asString(pick(message, 'conversation_id', 'conversationId')) ?? asString(conversation.id);
    if (conversationId) this.conversations.set(chatId, conversationId);

    const id =
      asString(pick(message, 'platform_message_id', 'platformMessageId', 'id')) ?? asString(payload.id) ?? `zernio_${Date.now()}`;
    const text = asString(pick(message, 'text', 'body')) ?? '';
    const sentAtRaw = pick(message, 'sent_at', 'sentAt', 'timestamp') ?? payload.timestamp;
    const timestamp = this.toUnixSeconds(sentAtRaw);
    const media = this.extractMedia(pick(message, 'attachments'));

    const incoming: IncomingMessage = {
      id,
      from: chatId,
      to: `${(this.phone ?? '').replace(/\D/g, '')}@c.us`,
      chatId,
      body: text,
      type: media ? media.type : 'text',
      timestamp,
      fromMe: false,
      isGroup: false,
      kind: chatKind(chatId),
      ...(media ? { media: media.media } : {}),
    };

    this.callbacks.onMessage?.(incoming);
  }

  /**
   * A delivery-status webhook for a message THIS session sent (`message.delivered`/`message.read`/
   * `message.played`/`message.failed` — see `registerZernioWebhook`'s subscribed events). Confirmed
   * against Zernio's published schema (`WebhookPayloadMessageDeliveryStatus` in `@zernio/node`):
   * `message.platformMessageId` is the raw Meta wamid, the SAME value `sendTextMessage`/`sendMedia`
   * return as their `MessageResult.id` — so it is read first, ahead of the internal `message.id`, to
   * match the id the gateway actually stored the sent row under. Never throws: an ack the gateway
   * can't place (unrecognized id, no `onMessageAck` wired) is simply not actionable, not an error.
   *
   * `message.held` carries no neutral `DeliveryStatus` (it's an interim pacing hold, not a terminal
   * state — `message.delivered`/`message.failed` follows) and is intentionally not subscribed to, so
   * it never reaches here.
   */
  handleInboundWebhookStatus(payload: ZernioInboundWebhookPayload): void {
    this.logger.debug('Zernio inbound webhook status payload', { sessionId: this.config.sessionId, payload });

    const message = (pick(payload, 'message') ?? {}) as Record<string, unknown>;
    const conversation = (pick(payload, 'conversation') ?? {}) as Record<string, unknown>;
    const event = asString(payload.event);
    const status = event === 'message.read' || event === 'message.played'
      ? 'read'
      : event === 'message.delivered'
        ? 'delivered'
        : event === 'message.failed'
          ? 'failed'
          : undefined;
    if (!status) return;

    const messageId = asString(pick(message, 'platform_message_id', 'platformMessageId', 'id')) ?? asString(payload.id);
    if (!messageId) {
      this.logger.warn('Zernio delivery-status webhook carried no identifiable message id; dropped', {
        sessionId: this.config.sessionId,
        event,
      });
      return;
    }

    const senderDigits = this.extractSenderDigits(message, conversation);
    const chatId = senderDigits ? `${senderDigits}@c.us` : undefined;

    this.callbacks.onMessageAck?.(messageId, status, chatId);
  }

  /**
   * One-off backfill, triggered manually (`POST /sessions/:id/zernio/sync-history`, never on session
   * create/start): walks every WhatsApp conversation this Zernio account already holds and every
   * message in each, feeding them through the same `callbacks.onMessage` a live webhook delivery uses
   * — so a conversation that existed before this session's webhook was registered (or during a stretch
   * it was broken) still shows up in `getChats`. Each message carries its own `id` (the platform
   * message id, confirmed identical to what a webhook delivery and `sendTextMessage`/`sendMedia`
   * report), so the gateway's existing dedup-by-id keeps a re-run safe — no second dedup layer here.
   *
   * Bounded so one account's full history can never hang this call or balloon memory:
   * `MAX_HISTORY_CONVERSATIONS` conversations, `MAX_HISTORY_MESSAGES` messages total. Hitting either
   * cap stops the walk where it is (newest conversations are listed first by Zernio, so the oldest
   * history is what gets left out) and is reported back, not hidden.
   */
  async syncHistory(): Promise<{ conversations: number; messages: number; truncated: boolean }> {
    this.ensureReady();
    const MAX_HISTORY_CONVERSATIONS = 200;
    const MAX_HISTORY_MESSAGES = 2000;
    const myDigits = (this.phone ?? '').replace(/\D/g, '');

    let conversations = 0;
    let messages = 0;
    let truncated = false;
    let conversationCursor: string | undefined;

    conversationLoop: while (conversations < MAX_HISTORY_CONVERSATIONS) {
      const page = await listInboxConversations(this.config, this.config.accountId, conversationCursor);
      for (const conversation of page.conversations) {
        if (conversations >= MAX_HISTORY_CONVERSATIONS) {
          truncated = true;
          break conversationLoop;
        }
        conversations++;
        const participantDigits = (conversation.participantId ?? '').replace(/\D/g, '');
        if (participantDigits.length < 5) {
          this.logger.warn('Zernio history sync skipped a conversation with no identifiable participant', {
            sessionId: this.config.sessionId,
            conversationId: conversation.id,
          });
          continue;
        }
        const chatId = `${participantDigits}@c.us`;
        this.conversations.set(chatId, conversation.id);

        let messageCursor: string | undefined;
        messageLoop: while (true) {
          if (messages >= MAX_HISTORY_MESSAGES) {
            truncated = true;
            break conversationLoop;
          }
          const msgPage = await getInboxConversationMessages(this.config, conversation.id, this.config.accountId, messageCursor);
          for (const historyMessage of msgPage.messages) {
            if (messages >= MAX_HISTORY_MESSAGES) {
              truncated = true;
              break conversationLoop;
            }
            this.emitHistoryMessage(historyMessage, chatId, myDigits);
            messages++;
          }
          if (!msgPage.nextCursor) break messageLoop;
          messageCursor = msgPage.nextCursor;
        }
      }
      if (!page.nextCursor) break conversationLoop;
      conversationCursor = page.nextCursor;
    }

    this.logger.log('Zernio history sync finished', {
      sessionId: this.config.sessionId,
      conversations,
      messages,
      truncated,
    });
    return { conversations, messages, truncated };
  }

  /** Maps one `/v1/inbox/conversations/{id}/messages` row (NOT a webhook payload — different field
   * names, see {@link getInboxConversationMessages}) to the neutral `IncomingMessage` and hands it to
   * `callbacks.onMessage`, same as a live delivery. `direction` decides `fromMe` directly instead of
   * being inferred, since history includes this session's own past sends. */
  private emitHistoryMessage(historyMessage: ZernioHistoryMessage, chatId: string, myDigits: string): void {
    const fromMe = historyMessage.direction === 'outgoing';
    const media = this.extractMedia(historyMessage.attachments);
    const incoming: IncomingMessage = {
      id: historyMessage.id,
      from: fromMe ? `${myDigits}@c.us` : chatId,
      to: fromMe ? chatId : `${myDigits}@c.us`,
      chatId,
      body: historyMessage.message ?? '',
      type: media ? media.type : 'text',
      timestamp: this.toUnixSeconds(historyMessage.createdAt),
      fromMe,
      isGroup: false,
      kind: chatKind(chatId),
      ...(media ? { media: media.media } : {}),
    };
    this.callbacks.onMessage?.(incoming);
  }

  /** Best-effort sender phone, digits only — tries every shape Zernio's docs/SDK have shown for `sender`. */
  private extractSenderDigits(message: Record<string, unknown>, conversation: Record<string, unknown>): string | undefined {
    const sender = message.sender;
    const fromSenderObject =
      sender && typeof sender === 'object'
        ? asString((sender as Record<string, unknown>).phone) ??
          asString((sender as Record<string, unknown>).msisdn) ??
          asString((sender as Record<string, unknown>).id)
        : undefined;
    const raw =
      fromSenderObject ??
      asString(sender) ??
      asString(message.from) ??
      asString(conversation.participant_id) ??
      asString(conversation.participantId);
    if (!raw) return undefined;
    // Strip anything that isn't a digit (a `+55...`, a `@c.us`/`@s.whatsapp.net` suffix, or a raw E.164 string).
    const digits = raw.replace(/\D/g, '');
    return digits.length >= 5 ? digits : undefined;
  }

  /** Unix seconds from whatever Zernio sent: an ISO string, seconds, or milliseconds. Falls back to now. */
  private toUnixSeconds(value: unknown): number {
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value > 1e12 ? Math.floor(value / 1000) : Math.floor(value);
    }
    if (typeof value === 'string') {
      const parsed = Date.parse(value);
      if (!Number.isNaN(parsed)) return Math.floor(parsed / 1000);
      const asNumber = Number(value);
      if (Number.isFinite(asNumber)) return asNumber > 1e12 ? Math.floor(asNumber / 1000) : Math.floor(asNumber);
    }
    return Math.floor(Date.now() / 1000);
  }

  /**
   * Best-effort first attachment, mapped to the neutral media shape. Out of scope (documented, not
   * implemented): multiple attachments per message — only the first is kept, matching the single
   * `media` slot `IncomingMessage` has room for.
   */
  private extractMedia(attachments: unknown): { type: IncomingMessage['type']; media: NonNullable<IncomingMessage['media']> } | undefined {
    if (!Array.isArray(attachments) || attachments.length === 0) return undefined;
    const first = attachments[0] as Record<string, unknown>;
    const url = asString(pick(first, 'url', 'attachment_url', 'attachmentUrl'));
    const mimetype = asString(pick(first, 'mimetype', 'mime_type', 'mimeType', 'content_type')) ?? 'application/octet-stream';
    if (!url) return undefined;
    // No bytes are downloaded here (out of scope: would need an authenticated fetch of Zernio's
    // media URL) — the media is reported `omitted`, same contract a size-capped download uses, so a
    // consumer already knows to treat it as "arrived, not fetched" rather than silently losing it.
    const kind = mimetype.split('/')[0];
    const type: IncomingMessage['type'] =
      kind === 'image' ? 'image' : kind === 'video' ? 'video' : kind === 'audio' ? 'audio' : 'document';
    return { type, media: { mimetype, omitted: true, filename: asString(pick(first, 'filename', 'name')) } };
  }

  /** Zernio's `attachmentUrl` must be a public URL; a caller-supplied Buffer/base64 is uploaded first. A caller-supplied `http(s)://` URL is passed through as-is. */
  private async resolveAttachmentUrl(media: MediaInput): Promise<string> {
    if (typeof media.data === 'string' && /^https?:\/\//i.test(media.data)) {
      return media.data;
    }
    const buffer = Buffer.isBuffer(media.data) ? media.data : Buffer.from(media.data, 'base64');
    return uploadMediaDirect(this.config, buffer, media.mimetype, media.filename ?? 'file');
  }

  async sendImageMessage(chatId: string, media: MediaInput): Promise<MessageResult> {
    return this.sendMedia(chatId, media, 'image');
  }

  async sendVideoMessage(chatId: string, media: MediaInput): Promise<MessageResult> {
    return this.sendMedia(chatId, media, 'video');
  }

  async sendAudioMessage(chatId: string, media: MediaInput): Promise<MessageResult> {
    // Zernio's Direct API attachmentType has no 'voice'/ptt distinction — every WhatsApp audio send
    // through it is a plain audio file, never a mic-bubble voice note. ptt is silently ignored rather
    // than throwing, matching how a caller that didn't ask for ptt is served either way.
    return this.sendMedia(chatId, media, 'audio');
  }

  async sendDocumentMessage(chatId: string, media: MediaInput): Promise<MessageResult> {
    return this.sendMedia(chatId, media, 'file');
  }

  sendStickerMessage(): Promise<MessageResult> {
    return this.unsupported('sendStickerMessage');
  }

  sendAlbumMessage(): Promise<{ albumId: string }> {
    return this.unsupported('sendAlbumMessage');
  }

  sendLocationMessage(): Promise<MessageResult> {
    return this.unsupported('sendLocationMessage');
  }

  sendContactMessage(): Promise<MessageResult> {
    return this.unsupported('sendContactMessage');
  }

  sendPollMessage(): Promise<MessageResult> {
    return this.unsupported('sendPollMessage');
  }

  sendInteractiveMessage(): Promise<MessageResult> {
    return this.unsupported('sendInteractiveMessage');
  }

  replyToMessage(): Promise<MessageResult> {
    return this.unsupported('replyToMessage');
  }

  forwardMessage(): Promise<MessageResult> {
    return this.unsupported('forwardMessage');
  }

  reactToMessage(): Promise<void> {
    return this.unsupported('reactToMessage');
  }

  getMessageReactions(): Promise<MessageReaction[]> {
    return this.unsupported('getMessageReactions');
  }

  getMessageReceipts(): Promise<MessageReceipts> {
    return this.unsupported('getMessageReceipts');
  }

  deleteMessage(): Promise<{ id?: string; engineChatId?: string } | string | void> {
    return this.unsupported('deleteMessage');
  }

  editMessage(): Promise<MessageResult> {
    return this.unsupported('editMessage');
  }

  starMessage(): Promise<void> {
    return this.unsupported('starMessage');
  }

  votePoll(): Promise<void> {
    return this.unsupported('votePoll');
  }

  clickButton(): Promise<MessageResult> {
    return this.unsupported('clickButton');
  }

  pinMessage(): Promise<void> {
    return this.unsupported('pinMessage');
  }

  unpinMessage(): Promise<void> {
    return this.unsupported('unpinMessage');
  }

  getChatHistory(): Promise<IncomingMessage[]> {
    return this.unsupported('getChatHistory');
  }

  // ---------------------------------------------------------------------------
  // Contacts
  // ---------------------------------------------------------------------------

  getContacts(): Promise<Contact[]> {
    return this.unsupported('getContacts');
  }

  getContactById(): Promise<Contact | null> {
    return this.unsupported('getContactById');
  }

  checkNumberExists(): Promise<boolean> {
    return this.unsupported('checkNumberExists');
  }

  /**
   * The Cloud API has no "does this number have WhatsApp" pre-check the way WhatsApp Web does —
   * sending is the only way to find out, and the send path's own error handling covers a number that
   * turns out not to have WhatsApp. So this normalizes digits and answers the neutral chat id directly,
   * never refusing a well-formed number and never asking Zernio anything.
   */
  async getNumberId(number: string): Promise<string | null> {
    this.ensureReady();
    const digits = number.replace(/\D/g, '');
    return digits.length >= 5 ? `${digits}@c.us` : null;
  }

  resolveContactPhone(): Promise<string | null> {
    return this.unsupported('resolveContactPhone');
  }

  getContactLid(): Promise<string | null> {
    return this.unsupported('getContactLid');
  }

  getProfilePicture(): Promise<string | null> {
    return this.unsupported('getProfilePicture');
  }

  blockContact(): Promise<void> {
    return this.unsupported('blockContact');
  }

  unblockContact(): Promise<void> {
    return this.unsupported('unblockContact');
  }

  getBlockedContacts(): Promise<string[]> {
    return this.unsupported('getBlockedContacts');
  }

  upsertContact(): Promise<void> {
    return this.unsupported('upsertContact');
  }

  deleteContact(): Promise<void> {
    return this.unsupported('deleteContact');
  }

  // ---------------------------------------------------------------------------
  // Groups
  // ---------------------------------------------------------------------------

  getGroups(): Promise<Group[]> {
    return this.unsupported('getGroups');
  }

  getGroupInfo(): Promise<GroupInfo | null> {
    return this.unsupported('getGroupInfo');
  }

  createGroup(): Promise<Group> {
    return this.unsupported('createGroup');
  }

  addParticipants(): Promise<ParticipantOperationResult[]> {
    return this.unsupported('addParticipants');
  }

  removeParticipants(): Promise<ParticipantOperationResult[]> {
    return this.unsupported('removeParticipants');
  }

  promoteParticipants(): Promise<ParticipantOperationResult[]> {
    return this.unsupported('promoteParticipants');
  }

  demoteParticipants(): Promise<ParticipantOperationResult[]> {
    return this.unsupported('demoteParticipants');
  }

  leaveGroup(): Promise<void> {
    return this.unsupported('leaveGroup');
  }

  setGroupSubject(): Promise<void> {
    return this.unsupported('setGroupSubject');
  }

  setGroupDescription(): Promise<void> {
    return this.unsupported('setGroupDescription');
  }

  getGroupInviteCode(): Promise<string> {
    return this.unsupported('getGroupInviteCode');
  }

  revokeGroupInviteCode(): Promise<string> {
    return this.unsupported('revokeGroupInviteCode');
  }

  joinGroupViaInviteCode(): Promise<string> {
    return this.unsupported('joinGroupViaInviteCode');
  }

  getGroupJoinInfo(): Promise<GroupJoinInfo> {
    return this.unsupported('getGroupJoinInfo');
  }

  setGroupMessagesAdminsOnly(): Promise<void> {
    return this.unsupported('setGroupMessagesAdminsOnly');
  }

  setGroupInfoAdminsOnly(): Promise<void> {
    return this.unsupported('setGroupInfoAdminsOnly');
  }

  setGroupPicture(): Promise<void> {
    return this.unsupported('setGroupPicture');
  }

  deleteGroupPicture(): Promise<void> {
    return this.unsupported('deleteGroupPicture');
  }

  setGroupMemberAddMode(): Promise<void> {
    return this.unsupported('setGroupMemberAddMode');
  }

  setGroupEphemeral(): Promise<void> {
    return this.unsupported('setGroupEphemeral');
  }

  setGroupMemberLabel(): Promise<void> {
    return this.unsupported('setGroupMemberLabel');
  }

  getGroupMembershipRequests(): Promise<GroupMembershipRequest[]> {
    return this.unsupported('getGroupMembershipRequests');
  }

  approveGroupMembershipRequests(): Promise<ParticipantOperationResult[]> {
    return this.unsupported('approveGroupMembershipRequests');
  }

  rejectGroupMembershipRequests(): Promise<ParticipantOperationResult[]> {
    return this.unsupported('rejectGroupMembershipRequests');
  }

  // ---------------------------------------------------------------------------
  // Calls
  // ---------------------------------------------------------------------------

  rejectCall(): Promise<void> {
    return this.unsupported('rejectCall');
  }

  createCallLink(): Promise<string> {
    return this.unsupported('createCallLink');
  }

  // ---------------------------------------------------------------------------
  // Profile
  // ---------------------------------------------------------------------------

  setProfileName(): Promise<void> {
    return this.unsupported('setProfileName');
  }

  setProfileStatus(): Promise<void> {
    return this.unsupported('setProfileStatus');
  }

  setProfilePicture(): Promise<void> {
    return this.unsupported('setProfilePicture');
  }

  deleteProfilePicture(): Promise<void> {
    return this.unsupported('deleteProfilePicture');
  }

  // ---------------------------------------------------------------------------
  // Labels
  // ---------------------------------------------------------------------------

  getLabels(): Promise<Label[]> {
    return this.unsupported('getLabels');
  }

  getLabelById(): Promise<Label | null> {
    return this.unsupported('getLabelById');
  }

  getChatLabels(): Promise<Label[]> {
    return this.unsupported('getChatLabels');
  }

  addLabelToChat(): Promise<void> {
    return this.unsupported('addLabelToChat');
  }

  upsertLabel(): Promise<void> {
    return this.unsupported('upsertLabel');
  }

  deleteLabel(): Promise<void> {
    return this.unsupported('deleteLabel');
  }

  getChatsByLabel(): Promise<ChatSummary[]> {
    return this.unsupported('getChatsByLabel');
  }

  removeLabelFromChat(): Promise<void> {
    return this.unsupported('removeLabelFromChat');
  }

  // ---------------------------------------------------------------------------
  // Channels
  // ---------------------------------------------------------------------------

  getSubscribedChannels(): Promise<Channel[]> {
    return this.unsupported('getSubscribedChannels');
  }

  getChannelById(): Promise<Channel | null> {
    return this.unsupported('getChannelById');
  }

  subscribeToChannel(): Promise<Channel> {
    return this.unsupported('subscribeToChannel');
  }

  unsubscribeFromChannel(): Promise<void> {
    return this.unsupported('unsubscribeFromChannel');
  }

  getChannelMessages(): Promise<ChannelMessage[]> {
    return this.unsupported('getChannelMessages');
  }

  createChannel(): Promise<Channel> {
    return this.unsupported('createChannel');
  }

  deleteChannel(): Promise<void> {
    return this.unsupported('deleteChannel');
  }

  muteChannel(): Promise<void> {
    return this.unsupported('muteChannel');
  }

  demoteChannelAdmin(): Promise<void> {
    return this.unsupported('demoteChannelAdmin');
  }

  transferChannelOwnership(): Promise<void> {
    return this.unsupported('transferChannelOwnership');
  }

  // ---------------------------------------------------------------------------
  // Status
  // ---------------------------------------------------------------------------

  getContactStatuses(): Promise<Status[]> {
    return this.unsupported('getContactStatuses');
  }

  getContactStatus(): Promise<Status[]> {
    return this.unsupported('getContactStatus');
  }

  postTextStatus(): Promise<StatusResult> {
    return this.unsupported('postTextStatus');
  }

  postImageStatus(): Promise<StatusResult> {
    return this.unsupported('postImageStatus');
  }

  postVideoStatus(): Promise<StatusResult> {
    return this.unsupported('postVideoStatus');
  }

  postVoiceStatus(): Promise<StatusResult> {
    return this.unsupported('postVoiceStatus');
  }

  deleteStatus(): Promise<void> {
    return this.unsupported('deleteStatus');
  }

  // ---------------------------------------------------------------------------
  // Catalog
  // ---------------------------------------------------------------------------

  getCatalog(): Promise<Catalog | null> {
    return this.unsupported('getCatalog');
  }

  getProducts(): Promise<PaginatedProducts> {
    return this.unsupported('getProducts');
  }

  getProduct(): Promise<Product | null> {
    return this.unsupported('getProduct');
  }

  sendProduct(): Promise<MessageResult> {
    return this.unsupported('sendProduct');
  }

  sendCatalog(): Promise<MessageResult> {
    return this.unsupported('sendCatalog');
  }

  // ---------------------------------------------------------------------------
  // Chats
  // ---------------------------------------------------------------------------

  /**
   * Served from the gateway's own `messages` table (see {@link StoredChatPreviewSource}), never a live
   * Zernio request: the Cloud API has no "list my chats" call. A session with no stored message yet —
   * brand new, or one whose only traffic predates this slice — answers an empty list, not an error.
   */
  async getChats(): Promise<ChatSummary[]> {
    this.ensureReady();
    if (!this.storedChatPreviews) return [];
    const digits = (this.phone ?? '').replace(/\D/g, '');
    if (!digits) return [];
    const ownIds = [`${digits}@c.us`, digits];
    const previews = await this.storedChatPreviews.latestPerChat(this.config.sessionId, ownIds, 0);
    return previews.map(preview => ({
      id: preview.chatId,
      name: preview.name ?? userPart(preview.chatId),
      isGroup: false,
      kind: chatKind(preview.chatId),
      unreadCount: 0,
      timestamp: preview.timestamp,
      ...(preview.body ? { lastMessage: preview.body } : {}),
      ...(preview.type ? { lastMessageType: preview.type } : {}),
      archived: false,
      pinned: false,
      muted: false,
    }));
  }

  sendSeen(): Promise<boolean> {
    return this.unsupported('sendSeen');
  }

  markUnread(): Promise<boolean> {
    return this.unsupported('markUnread');
  }

  deleteChat(): Promise<boolean> {
    return this.unsupported('deleteChat');
  }

  archiveChat(): Promise<boolean> {
    return this.unsupported('archiveChat');
  }

  pinChat(): Promise<boolean> {
    return this.unsupported('pinChat');
  }

  muteChat(): Promise<void> {
    return this.unsupported('muteChat');
  }

  clearChatMessages(): Promise<boolean> {
    return this.unsupported('clearChatMessages');
  }

  sendChatState(): Promise<void> {
    return this.unsupported('sendChatState');
  }

  setOnlinePresence(): Promise<void> {
    return this.unsupported('setOnlinePresence');
  }

  subscribeToPresence(): Promise<void> {
    return this.unsupported('subscribeToPresence');
  }
}
