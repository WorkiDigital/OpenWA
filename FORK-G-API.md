# Fork G-API do OpenWA

Este fork adiciona ao OpenWA o envio de **botões e listas interativas** (native flow) no motor **Baileys**.

## O que muda

- `POST /api/sessions/{sessionId}/messages/send-interactive`: botões de resposta rápida, link, ligação,
  copiar código (Pix) e lista de opções. Corpo: `chatId`, `text`, `title?`, `footer?`, `buttons?`, `list?`,
  `variant?` (`native` ou `viewonce`).
- Lista sozinha (sem `buttons` e sem `variant`) sai no formato clássico (`listMessage`), que aparece no
  celular. Misturada com botões ou com `viewonce`, sai em native flow e pode não aparecer.
- O clique do cliente já chega no webhook `message.received` como `button: { id, text }` (recurso original do OpenWA).

Arquivos: `src/engine/adapters/baileys-interactive.ts` (montagem da mensagem),
`src/engine/adapters/baileys-messaging.ts` (envio com `relayMessage` + nó `biz`),
`src/modules/message/dto/send-interactive.dto.ts`, `message-send.service.ts`, `message.controller.ts`.

## Avisos

- **Não oficial.** O WhatsApp só documenta botões na API oficial (Cloud API). Em alguns aparelhos
  a mensagem pode aparecer como "não suportada" ou não aparecer. Teste antes de usar em produção.
- Só funciona com `ENGINE_TYPE=baileys`. No `whatsapp-web.js` a rota responde 501.

## Atualizar com o OpenWA original

No GitHub, use **Sync fork** na página deste repositório. Se houver conflito, os trechos marcados com
`[G-API fork]` são os que precisam ser mantidos.
