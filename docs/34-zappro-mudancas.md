# 34 - Zappro: mudanças do fork Worki

Registro do que foi alterado neste fork (até 24/12/2026). **Zappro** é o nome visível do produto;
repositório, serviços, URLs e cabeçalhos da API continuam com "openwa" (por exemplo, `X-API-Key`
e `X-OpenWA-*`), para não quebrar integrações.

## Situação de cada item

| Item | Onde está | Situação |
| --- | --- | --- |
| Atualização para o OpenWA 0.41.5 | produção | publicado |
| Painel reorganizado (menu no topo no desktop, sem botão de recolher, cartões de sessão compactos) | produção | publicado |
| Correções: sessões Zernio iniciam sozinhas; 15 min para migrações no boot | produção | publicado |
| Botões interativos (`send-interactive`) | produção | respostas rápidas confirmadas no celular |
| Lista (formato clássico) | produção | confirmada no celular |
| Nome, logo provisório e favicon Zappro | produção e teste | publicado |
| Ligação de voz com gravação | só teste | experimental |
| Cartão Pix (`send-pix`) | produção e teste | experimental, exibição no celular a confirmar |

- Produção: branch `main`, serviço `openwa` no EasyPanel.
- Teste: branch `ligacoes-teste`, serviço `openwa-teste`. **Não fazer merge dessa branch na `main`**
  sem aprovar os itens experimentais. Depois de cada deploy, a sessão de teste precisa ser iniciada de novo.

## Botões e lista

Endpoint `POST /api/sessions/{sessionId}/messages/send-interactive` (motor Baileys; sessões Zernio
respondem 501). Detalhes em [06 - API Specification](06-api-specification.md) e exemplos em
[07 - API Collection](07-api-collection.md).

- Mensagem só com lista usa a lista clássica (`listMessage` + nó `biz > list`). A lista no formato
  native flow era aceita pelo servidor, mas não aparecia no celular.
- Lista junto com botões, ou `variant: viewonce`, usa native flow e pode não aparecer.
- O botão `copy` (copiar código, por exemplo uma chave Pix) ainda não foi testado no celular.

## Cartão Pix (experimental)

`POST /api/sessions/{sessionId}/messages/send-pix`

```json
{ "chatId": "5585999999999@c.us", "pixKey": "chave@exemplo.com", "keyType": "EMAIL", "merchantName": "Loja" }
```

`keyType`: `CPF`, `CNPJ`, `PHONE`, `EMAIL` ou `EVP` (chave aleatória). `merchantName`: até 25 caracteres.

- Só apresenta a chave com botão de copiar. **Não cria cobrança nem confirma pagamento.**
- Precisa do nó `<biz native_flow_name="payment_info"/>`. Com o nó `native_flow` genérico, a mensagem
  é entregue e não aparece.
- Não é um recurso oficial do WhatsApp para contas conectadas por QR code; pode deixar de funcionar.
- Na página **Test call** do painel de teste (não existe na produção) há um botão que envia um Pix com chave fictícia.

## Ligação de voz (experimental)

Usa a biblioteca `baileys-voip` 0.1.3 na própria conexão da sessão. Ligada pela variável
`CALLS_TEST_ENABLED=true`.

| Rota (`/api/sessions/{sessionId}/test-call`) | Função |
| --- | --- |
| `GET` | estado do teste |
| `POST` com `{ "number": "5585999999999" }` | liga e toca uma melodia |
| `POST /hangup` | desliga |
| `GET /recording` | baixa a gravação (WAV) do outro lado |

- Limites: 60 s tocando e 45 s de conversa. A gravação fica só em memória e se perde no reinício.
- A chamada foi atendida e a melodia ouvida; a captação da voz do outro lado não foi confirmada.

## Pendências

- Confirmar o cartão Pix no celular.
- Testar o botão `copy` no celular.
- Confirmar a gravação de voz.
- Venda de acesso à plataforma (multiempresa): em espera. O desenho está em
  [28 - Multi-tenancy](28-multitenancy.md), ainda não implementado.
