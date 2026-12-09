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
  getWhatsAppNumberInfo,
  sendInboxMessage,
  uploadMediaDirect,
  type ZernioAttachmentType,
} from './zernio-api';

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

  constructor(private readonly config: ZernioAdapterConfig) {}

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

  /** Resolves the Zernio conversation id for `chatId` (a phone number), creating it with `openingText` when none is cached yet. */
  private async resolveConversation(chatId: string, openingText: string): Promise<string> {
    const cached = this.conversations.get(chatId);
    if (cached) return cached;
    const result = await createInboxConversation(this.config, this.config.accountId, chatId, openingText);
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
    const result = await createInboxConversation(this.config, this.config.accountId, chatId, text);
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
      const opened = await createInboxConversation(this.config, this.config.accountId, chatId, media.caption);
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

  getNumberId(): Promise<string | null> {
    return this.unsupported('getNumberId');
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

  getChats(): Promise<ChatSummary[]> {
    return this.unsupported('getChats');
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
