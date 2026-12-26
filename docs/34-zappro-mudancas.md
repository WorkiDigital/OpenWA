# 34 - Zappro: mudanças do fork Worki

Registro do que foi alterado neste fork (até 26/12/2026). **Zappro** é o nome visível do produto;
repositório, serviços, URLs e cabeçalhos da API continuam com "openwa" (por exemplo, `X-API-Key`
e `X-OpenWA-*`), para não quebrar integrações.

## Situação de cada item

| Item                                                                                              | Onde está                               | Situação                                                                                            |
| ------------------------------------------------------------------------------------------------- | --------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Atualização para o OpenWA 0.41.5                                                                  | produção                                | publicado                                                                                           |
| Painel reorganizado (menu no topo no desktop, sem botão de recolher, cartões de sessão compactos) | produção                                | publicado                                                                                           |
| Correções: sessões Zernio iniciam sozinhas; 15 min para migrações no boot                         | produção                                | publicado                                                                                           |
| Botões interativos (`send-interactive`)                                                           | versão que funciona no iPhone: só teste | resposta, link, ligar e copiar confirmados no iPhone em 26/12; produção ainda tem a versão anterior |
| Lista (formato clássico)                                                                          | produção e teste                        | confirmada no iPhone                                                                                |
| Botões e lista no Testador de mensagens                                                           | só teste                                | tela ainda não conferida por uso                                                                    |
| Nome, logo provisório e favicon Zappro                                                            | produção e teste                        | publicado                                                                                           |
| Ligação de voz com som ao vivo e gravação                                                         | só teste                                | experimental                                                                                        |
| Cartão Pix (`send-pix`)                                                                           | produção e teste                        | confirmado no celular (recurso não oficial)                                                         |

- Produção: branch `main`, serviço `openwa` no EasyPanel.
- Teste: branch `ligacoes-teste`, serviço `openwa-teste`. **Não fazer merge dessa branch na `main`**
  sem aprovar os itens experimentais. Depois de cada deploy, a sessão de teste precisa ser iniciada de novo.

## Botões e lista

Endpoint `POST /api/sessions/{sessionId}/messages/send-interactive` (motor Baileys; sessões Zernio
respondem 501). Detalhes em [06 - API Specification](06-api-specification.md) e exemplos em
[07 - API Collection](07-api-collection.md).

- Mensagem só com lista usa a lista clássica (`listMessage` + nó `biz > list`). A lista no formato
  native flow era aceita pelo servidor, mas não aparecia no celular.
- Botões (branch de teste): nó `biz > interactive(native_flow) > native_flow(v=9, name=mixed)`,
  `messageVersion: 1`, sem nó `bot` e sem cabeçalho de texto (o `title` vai em negrito no corpo).
  Com o nó `bot`, as mensagens ficavam em "enviada" e nunca eram entregues.
- **Botão junto com lista na mesma mensagem não aparece no iPhone.** Envie duas mensagens.
- O toque em resposta rápida e em item de lista chega no webhook `message.received` como
  `button: { id, text }`. Link, ligar e copiar código não geram evento.
- Confirmado só em iPhone. Android não foi testado.
- "Entregue" não garante que o botão foi desenhado: confira na tela do celular.

## Cartão Pix

`POST /api/sessions/{sessionId}/messages/send-pix`

```json
{ "chatId": "5585999999999@c.us", "pixKey": "chave@exemplo.com", "keyType": "EMAIL", "merchantName": "Loja" }
```

`keyType`: `CPF`, `CNPJ`, `PHONE`, `EMAIL` ou `EVP` (chave aleatória). `merchantName`: até 25 caracteres.

- Só apresenta a chave com botão de copiar. **Não cria cobrança nem confirma pagamento.**
- Precisa do nó `<biz native_flow_name="payment_info"/>`. Com o nó `native_flow` genérico, a mensagem
  é entregue e não aparece.
- Não é um recurso oficial do WhatsApp para contas conectadas por QR code; pode deixar de funcionar.
- No **Testador de mensagens** do painel há o tipo **Pix** (por enquanto só no painel de teste).

## Ligação de voz (experimental)

Usa a biblioteca `baileys-voip` 0.1.3 na própria conexão da sessão. Ligada pela variável
`CALLS_TEST_ENABLED=true`.

| Rota (`/api/sessions/{sessionId}/test-call`)           | Função                                         |
| ------------------------------------------------------ | ---------------------------------------------- |
| `GET`                                                  | estado do teste                                |
| `POST` com `{ "number": "5585999999999" }`             | liga                                           |
| `POST /audio` com `{ "mic": "<base64>", "cursor": 0 }` | envia o microfone e recebe a voz do outro lado |
| `POST /hangup`                                         | desliga                                        |
| `GET /recording`                                       | baixa a gravação (WAV) do outro lado           |

- Áudio PCM 16 bits, mono, 16 kHz, trocado por HTTP a cada 180 ms (fora do limite de requisições).
- Na página **Testar ligação**: "Falar e ouvir pelo computador", escolha de microfone e de saída de
  áudio (saída só em Chrome/Edge), desligar o microfone e tom de chamando. Sem marcar a opção, toca
  uma melodia.
- Limites: 60 s tocando e 3 min de conversa. A gravação fica só em memória: vale a da última ligação.
- Em 26/12 o servidor recebeu 179 s de voz numa ligação atendida. Falta confirmar se quem atende ouve
  bem o microfone do computador, o atraso, o eco e o tom de chamando.

## Pendências

- Publicar em produção os botões corrigidos, os tipos Pix, botões e lista do testador (aguarda aprovação).
- Recusar botão junto com lista na API, com mensagem de erro.
- Testar botões e lista no Android.
- Confirmar o som ao vivo nos dois sentidos da ligação.
- Venda de acesso à plataforma (multiempresa): em espera. O desenho está em
  [28 - Multi-tenancy](28-multitenancy.md), ainda não implementado.
