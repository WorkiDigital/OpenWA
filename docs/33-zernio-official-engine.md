# 33 - Zernio Official Engine

## 33.1 Overview

OpenWA's two built-in engines (Baileys, whatsapp-web.js) both talk the **unofficial** WhatsApp Web
protocol — fast and free, but carrying the ban risk the README's "Before you connect a number"
section documents. This adds a third, optional engine, **Zernio**, that instead sends through
[Zernio](https://zernio.com)'s WhatsApp channel — which is itself the **official Meta WhatsApp
Business Cloud API** (Direct Send / templates, a verified WABA, Meta's own delivery and quality
tiers), not WhatsApp Web. A Zernio-backed session appears in the dashboard's Sessions list and chat
session switcher right alongside ordinary sessions, marked with an **Official** badge, so an operator
can keep both an unofficial number and an official one in the same panel.

This is a deliberately thin slice, not a third full engine. It exists to send text and media through
an already-connected Zernio WhatsApp number from inside OpenWA — nothing more. See §33.4 for exactly
what throws `501 Not Implemented`.

## 33.2 How it fits the existing architecture

Every other engine choice in OpenWA is a single deployment-wide setting (`ENGINE_TYPE`): the whole
gateway runs Baileys or whatsapp-web.js, never a mix. Zernio breaks that pattern on purpose — it is
chosen **per session**, stored in that session's own `config.engine` (the same JSON column every
session already has, read today for `autoRejectCalls` and the reconnect settings; no database
migration). Every session without `config.engine` keeps running the deployment's `ENGINE_TYPE`
exactly as before this existed.

```mermaid
flowchart LR
    SESSION["Session row<br/>config.engine = 'zernio'"] --> FACTORY["EngineFactory.create()"]
    FACTORY -->|engineType override| ZPLUGIN["ZernioPlugin"]
    FACTORY -->|no override: ENGINE_TYPE| OTHER["whatsapp-web.js / baileys plugin"]
    ZPLUGIN --> ADAPTER["ZernioAdapter"]
    ADAPTER -->|createInboxConversation / sendInboxMessage / upload-direct| ZAPI["Zernio API<br/>zernio.com/api"]
    ZAPI --> META["Meta WhatsApp<br/>Business Cloud API"]
```

`ZernioPlugin`/`ZernioAdapter` (`src/engine/builtin/zernio/`, `src/engine/adapters/zernio.adapter.ts`)
implement the same `IWhatsAppEngine` interface the other two adapters do, so every module that sends a
message (`MessageSendService`, the REST send-* routes, MCP, the SDKs) works unmodified: it never knows
the active engine is Zernio. `EngineFactory` registers and enables all three built-in engines at boot
(not only the configured one), since Zernio has to be available whichever `ENGINE_TYPE` the deployment
defaults to.

## 33.3 Creating a Zernio session

No QR, no pairing code: a Zernio session is already a live, verified number on Zernio's side, so
creating it just points OpenWA at that number.

**Dashboard:** Sessions → New Session → set Engine to "Zernio (official Meta Cloud API)" → enter the
Zernio account id and API key. The session goes straight to `ready` once started (no QR step).

**API:**

```bash
curl -X POST https://your-gateway/api/sessions \
  -H "Authorization: Bearer <admin key>" -H "Content-Type: application/json" \
  -d '{
    "name": "official-number",
    "config": { "engine": "zernio", "zernioAccountId": "<zernio account id>", "zernioApiKey": "<zernio api key>" }
  }'
```

`zernioAccountId` is Zernio's own WhatsApp account id (from its dashboard or `accounts.listAccounts`
in its SDK/MCP — **not** a Meta WABA or phone-number id). Both fields are required together; omitting
either on a `config.engine: "zernio"` create answers `400`. `POST /sessions/:id/start` then validates
the account against `GET /v1/whatsapp/number-info` and reports `ready` immediately on success, or
`failed` with Zernio's own error otherwise (an unknown account id, a revoked API key).

The API key is stored as sent, in the session's `config` column — like `proxyUrl`'s credentials, it is
not separately encrypted at rest (OpenWA has no general secrets-encryption layer yet). It is never
included in `GET /sessions` or any other response; only the derived `engine` field is (`"zernio"` or
absent).

## 33.4 What works, and what answers 501

**Implemented**, through Zernio's Inbox API:

- `sendTextMessage` — business-initiated **Direct Send (UTILITY only)** when no conversation is resolved
  yet; replies into an existing conversation use ordinary inbox messages without a Direct Send category
  (subject to WhatsApp's 24-hour customer service window).
- `sendImageMessage` / `sendVideoMessage` / `sendAudioMessage` / `sendDocumentMessage` — a public
  `http(s)://` URL is passed straight through; base64/Buffer data is uploaded via Zernio's
  `/v1/media/upload-direct` first. `ptt` (voice-note bubble) is **not** supported — Zernio's WhatsApp
  attachment API has no such distinction, so an audio send always goes out as a plain audio file.
- `getChats` — the Cloud API has no "list my chats" call of its own, so this is served entirely from
  the gateway's own `messages` table (the same `StoredChatPreviewService` Baileys uses to rebuild its
  list after a restart, since WhatsApp resyncs it no chat history either): one row per chat, newest
  message first, built from whatever this session has already sent or received via the webhook
  (§33.5). A brand-new session, or one whose only traffic predates this slice, answers an empty list —
  never an error — until the first message goes out or arrives. Never makes a live Zernio request.
- `getNumberId` — the Cloud API has no "does this number have WhatsApp" pre-check the way WhatsApp Web
  does; sending is the only way to find out. This normalizes the input to digits and answers the
  neutral `<digits>@c.us` directly, accepting any well-formed number without asking Zernio anything —
  a number that turns out not to have WhatsApp still fails at send time, through the existing send
  error path, not here.

**Everything else throws `EngineNotSupportedError` (HTTP 501)** — the exact contract Baileys and
whatsapp-web.js already use for their own gaps (see `docs/29-engine-capability-matrix.md`): groups,
channels, catalog, polls, status/stories, labels, reactions, read receipts, presence, and
`getContacts`/`checkNumberExists` (no contact list or live number lookup — `getChats`/`getNumberId`
above are the two history/lookup methods this slice does implement, both without calling Zernio).

## 33.5 Receiving messages (inbound webhook)

Zernio has no persistent socket to push inbound events over the way Baileys/whatsapp-web.js do —
every message it relays arrives as an HTTP webhook. Creating a Zernio session therefore also:

1. Generates a random per-session secret (`config.zernioWebhookSecret`, never returned by any API
   response — not even to the dashboard, which only ever shows the URL).
2. Best-effort registers `POST {BASE_URL}/api/zernio-webhook/<sessionId>` with Zernio
   (`POST /v1/webhooks/settings`, `events: ["message.received", "message.delivered", "message.read",
   "message.failed"]`), signed with that secret.

Step 2 only runs when `BASE_URL` is set to something other than `localhost`/`127.0.0.1` — Zernio's
servers cannot reach a loopback address, so there is nothing useful to register in that case (or in
dev without `BASE_URL` at all). When it is skipped, or the Zernio API call itself fails (account over
its webhook cap, Zernio down), the session still works for **sending**; the dashboard's session card
shows the webhook URL for the operator to paste into Zernio's own dashboard (Settings → Webhooks) by
hand. Nothing about sending depends on this working.

**Verifying a delivery** (`src/modules/zernio-webhook/`): the route is `@Public()` — Zernio has no
OpenWA API key to present — so `X-Zernio-Signature` (lowercase hex HMAC-SHA256 of the raw request
body, keyed by that session's secret; the documented legacy alias `X-Late-Signature` is accepted too)
is the *only* thing standing between this endpoint and an attacker-supplied message. The raw bytes
are hashed, never a re-serialized copy of the parsed JSON (which can disagree byte-for-byte and would
make every real delivery fail), and the comparison is `constantTimeEqual` (same helper the rest of the
gateway's public auth surfaces use), not a plain `!==` some of Zernio's own sample code uses. A
session id that exists but runs another engine answers the same `404` as one that does not exist at
all, so an unauthenticated caller cannot use this route to enumerate session ids or engine choices.

**Mapping.** A verified delivery is handed to `ZernioAdapter.handleInboundWebhookMessage`, which maps
it to the gateway's neutral `IncomingMessage` and calls `onMessage` — from there it is indistinguishable
from a Baileys/whatsapp-web.js inbound message: persisted, emitted over the websocket, and fired
through the `message:received` hook and webhook egress like any other.

**Payload uncertainty.** Zernio has not published a complete JSON schema for `message.received` at
the time of writing. The mapping is built from its docs pages, generated SDK models (an
`InboxWebhookMessage`: `id`, `conversation_id`, `platform`, `platform_message_id`, `text`,
`attachments[]`, `sender`, `sent_at`) and third-party guides, not from a confirmed real payload, and
reads every field defensively across the name variants those sources disagree on (`text` vs `body`,
`sent_at` vs `timestamp`, a `sender` as an object vs a bare string, and so on). The full raw payload is
logged at `debug` on every delivery specifically so a mapping gap is diagnosable from a real message
instead of guessed at twice — if an expected message does not show up, check the gateway's debug log
for `Zernio inbound webhook payload` and compare the actual shape against `zernio.adapter.ts`.

**Out of scope in this slice** (documented, not implemented): multiple attachments per message (only
the first is kept), downloading the attachment's bytes (reported with `omitted: true` — arrived, not
fetched), delivery-id dedup (Zernio's own docs say the same event can be redelivered; relied on the
existing message pipeline's own dedup-by-id instead of adding a second one here), reactions, and
anything group-shaped (the Cloud API's WhatsApp groups are not the same concept Baileys/whatsapp-web.js
expose). Read receipts the recipient sends back for a message this session **sent** are covered below
(§33.5.1) — this section is about inbound *messages*, not delivery status of outbound ones.

### 33.5.1 Delivery/read status of a sent message

A message this session sent can advance past `sent`: Zernio's `message.delivered`, `message.read` and
`message.failed` webhook events (`message.played`, the voice-note-listened variant, is treated the same
as `read`) are mapped to the gateway's neutral `DeliveryStatus` and handed to
`ZernioAdapter.handleInboundWebhookStatus`, which calls `onMessageAck` exactly as Baileys/whatsapp-web.js
do for their own acks — the same forward-only merge in `message-status.util.ts` applies, so a
late/out-of-order delivery can never downgrade a tick already shown as read. `message.held` (an interim
pacing hold Zernio can report before a terminal state) carries no neutral status and is not subscribed
to.

The event names above are the real wire values, confirmed against the `@zernio/node` SDK's published
webhook payload type (`WebhookPayloadMessageDeliveryStatus`) — not guessed. The same payload-shape
uncertainty as §33.5's inbound-message mapping applies: `platform_message_id` (the same id
`sendTextMessage`/`sendMedia` return as `MessageResult.id`) is read ahead of the generic `id` field so
the ack lands on the row the gateway actually stored the send under.

**Still not covered**: presence (`setOnlinePresence`/`subscribeToPresence`) and marking an *inbound*
message as read from this side (`sendSeen`) — both continue to answer `501`. This slice is only about
the tick on a message this session sent.

**Cross-tenant guard.** It is not confirmed whether Zernio scopes webhook *delivery* to the one
account a webhook was registered for, or fires every registered URL for every account under the API
key. Routing is already by this session's own URL path, and additionally, when a delivery's payload
names an account id at all, `handleInboundWebhookMessage` drops it unless it matches this session's
own `zernioAccountId` — logged, not silently accepted, if it names a different one. A payload that
names no account id at all is still processed (routing-by-URL is itself a real signal), with a debug
log noting the cross-check could not be made.

### 33.5.2 Backfilling pre-existing history

The webhook (§33.5) only covers messages that arrive *after* it exists. Anything that happened on the
WhatsApp number through Zernio before the session's webhook was registered — or during a stretch it
was broken — is invisible to `getChats`/the dashboard's Chats page until it is imported. `POST
/sessions/:sessionId/zernio/sync-history` (`SESSIONS_LIFECYCLE` capability, `OPERATOR` role, `400` for
a non-Zernio session) does that import, on demand — it never runs on its own, not on session create and
not on start, so an operator is never surprised by a large backfill they did not ask for. The dashboard
exposes it as a "Sync history" button on a Zernio session's card, shown only while the session is
started.

It walks `GET /v1/inbox/conversations` (one page of this account's WhatsApp conversations at a time,
`cursor`-paginated) and, for each, `GET /v1/inbox/conversations/{id}/messages` (oldest first), mapping
every message — both directions — to the gateway's neutral `IncomingMessage` and feeding it to
`callbacks.onMessage`, the same entry point a live webhook delivery or a Baileys/whatsapp-web.js inbound
message uses. A message already stored (its id round-trips byte for byte with what the webhook and
`sendTextMessage`/`sendMedia` report) is simply overwritten by the existing persistence layer's own
upsert — no separate dedup here. `direction: "outgoing"` becomes `fromMe: true`, so a sync also recovers
this session's own past sends, not only what it received.

Confirmed against `@zernio/node`'s generated types (`ListInboxConversationsData/Response`,
`GetInboxConversationMessagesData/Response`), not guessed — note the message list's field names differ
from the webhook's (`message` not `text`, `createdAt` not `sent_at`, an explicit `direction` instead of
one only the webhook infers), so `ZernioAdapter` maps them with their own function rather than reusing
`handleInboundWebhookMessage`.

**Bounded, synchronously**: at most 200 conversations and 2000 messages per call (newest conversations
first, per Zernio's own listing order, so the oldest history is what a cap leaves out). The response
names `conversations`/`messages` actually imported and `truncated: true` when a cap was hit — call it
again to keep walking a conversation list, though a conversation already fully imported re-reads its
messages for free (cheap, no duplicate rows) rather than being skippable outright in this slice. An
account with more history than the caps allow needs more than one call; this is not automated yet.

## 33.6 Known platform and implementation limits

- **Direct Send is UTILITY-only.** Meta's Direct Send (used here when no conversation id is resolved) needs no
  pre-approved template) refuses marketing content. A WhatsApp Business Account not yet eligible for
  Direct Send gets every send refused with Zernio's `DIRECT_SEND_NOT_ELIGIBLE`/`DIRECT_SEND_BLOCKED`,
  surfaced as a `403`. This is a platform/account state, not an OpenWA bug — see §33.7.
- **A caption-less media send to a brand-new chat is refused**, not silently dropped: WhatsApp
  requires text (or a template) to start a business-initiated conversation, so media alone cannot open
  one. Send a text first, or include a caption.
- **Per-chat conversation ids are cached in memory only**, inside the running `ZernioAdapter`
  instance — lost on a gateway restart or session stop/start. The next send to a chat after that
  simply re-resolves it (`createInboxConversation` is itself idempotent per Zernio's contract), at the
  cost of one extra API call; it does not fail.
- **Send volume is capped by Meta's own messaging-limit tier and display-name approval** for the
  connected number (see `GET /v1/whatsapp/number-info`'s `health_status.can_send_message` and
  `messaging_limit_tier`), entirely outside OpenWA's control.

## 33.7 Troubleshooting

| Symptom                                                | Cause                                                                 | Fix                                                                         |
| ------------------------------------------------------| -----------------------------------------------------------------------| -----------------------------------------------------------------------------|
| Session create answers `400` for a zernio session      | `zernioAccountId` or `zernioApiKey` missing                            | Both are required together when `config.engine` is `'zernio'`              |
| Session goes to `failed` right after start             | Zernio refused the account (bad id/key, account not connected)        | Check `GET /v1/whatsapp/number-info` for that account id directly on Zernio |
| Send fails with "Direct Send not eligible/blocked"     | The WhatsApp Business Account isn't eligible for Meta Direct Send      | Use an approved template instead (not implemented by this adapter), or ask Zernio/Meta to enable Direct Send for the account |
| Send fails with "a media message... needs a caption"   | First media send to a brand-new chat, no caption, no open conversation | Add a caption, or send a text message to that chat first                   |
| Voice note sent as a plain audio file, not a mic bubble | Zernio's attachment API has no `ptt`                                   | Expected — see §33.4; use a Baileys/whatsapp-web.js session for real voice notes |
| Every group/channel/catalog/status call answers `501`  | Out of scope for this engine (§33.4)                                   | Expected; use a Baileys/whatsapp-web.js session for those features         |
| A WhatsApp reply never shows up in the dashboard       | Webhook not registered with Zernio yet (BASE_URL unset/local, or auto-registration failed) | Copy the URL shown on the session card into Zernio → Settings → Webhooks (events: `message.received`) |
| Webhook delivery answers `401`                         | Missing/wrong `X-Zernio-Signature`, or `config.zernioWebhookSecret` isn't set on this session | Re-register the webhook with the secret OpenWA generated (not a value you choose) — see §33.5 |
| Webhook delivery answers `503`                         | Signature verified, but this session has no live Zernio engine (stopped) | Start the session; Zernio retries failed deliveries on its own schedule     |
