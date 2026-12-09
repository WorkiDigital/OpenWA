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

- `sendTextMessage` — business-initiated **Direct Send (UTILITY only)** when no conversation is open
  yet, otherwise sent into the existing one.
- `sendImageMessage` / `sendVideoMessage` / `sendAudioMessage` / `sendDocumentMessage` — a public
  `http(s)://` URL is passed straight through; base64/Buffer data is uploaded via Zernio's
  `/v1/media/upload-direct` first. `ptt` (voice-note bubble) is **not** supported — Zernio's WhatsApp
  attachment API has no such distinction, so an audio send always goes out as a plain audio file.

**Everything else throws `EngineNotSupportedError` (HTTP 501)** — the exact contract Baileys and
whatsapp-web.js already use for their own gaps (see `docs/29-engine-capability-matrix.md`): groups,
channels, catalog, polls, status/stories, labels, reactions, read receipts, presence, chat history
reads, profile writes, and **every inbound path** — a Zernio session's `GET /sessions/:id/chats` or
`GET /sessions/:id/messages/:chatId` history is empty, and no `message.received` ever fires for it.
Zernio's own webhooks (`message.received`, `conversation.started`) are not wired into OpenWA in this
slice; that is the natural next step if this engine grows beyond sending.

## 33.5 Known platform and implementation limits

- **Direct Send is UTILITY-only.** Meta's Direct Send (used here so a brand-new number needs no
  pre-approved template) refuses marketing content. A WhatsApp Business Account not yet eligible for
  Direct Send gets every send refused with Zernio's `DIRECT_SEND_NOT_ELIGIBLE`/`DIRECT_SEND_BLOCKED`,
  surfaced as a `403`. This is a platform/account state, not an OpenWA bug — see §33.6.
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

## 33.6 Troubleshooting

| Symptom                                                | Cause                                                                 | Fix                                                                         |
| ------------------------------------------------------| -----------------------------------------------------------------------| -----------------------------------------------------------------------------|
| Session create answers `400` for a zernio session      | `zernioAccountId` or `zernioApiKey` missing                            | Both are required together when `config.engine` is `'zernio'`              |
| Session goes to `failed` right after start             | Zernio refused the account (bad id/key, account not connected)        | Check `GET /v1/whatsapp/number-info` for that account id directly on Zernio |
| Send fails with "Direct Send not eligible/blocked"     | The WhatsApp Business Account isn't eligible for Meta Direct Send      | Use an approved template instead (not implemented by this adapter), or ask Zernio/Meta to enable Direct Send for the account |
| Send fails with "a media message... needs a caption"   | First media send to a brand-new chat, no caption, no open conversation | Add a caption, or send a text message to that chat first                   |
| Voice note sent as a plain audio file, not a mic bubble | Zernio's attachment API has no `ptt`                                   | Expected — see §33.4; use a Baileys/whatsapp-web.js session for real voice notes |
| Every group/channel/catalog/status call answers `501`  | Out of scope for this engine (§33.4)                                   | Expected; use a Baileys/whatsapp-web.js session for those features         |
