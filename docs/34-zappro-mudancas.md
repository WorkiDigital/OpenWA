# 34 - Zappro: mudanças do fork Worki

Registro do que foi alterado neste fork (até 27/12/2026). **Zappro** é o nome visível do produto;
repositório, serviços, URLs e cabeçalhos da API continuam com "openwa" (por exemplo, `X-API-Key`
e `X-OpenWA-*`), para não quebrar integrações.

## Situação de cada item

| Item                                                                                              | Onde está        | Situação                                                                 |
| ------------------------------------------------------------------------------------------------- | ---------------- | ------------------------------------------------------------------------ |
| Atualização para o OpenWA 0.41.5                                                                  | produção         | publicado                                                                |
| Painel reorganizado (menu no topo no desktop, sem botão de recolher, cartões de sessão compactos) | produção         | publicado                                                                |
| Correções: sessões Zernio iniciam sozinhas; 15 min para migrações no boot                         | produção         | publicado                                                                |
| Botões interativos (`send-interactive`)                                                           | produção e teste | resposta, link, ligar e copiar confirmados no iPhone (no teste) em 26/12 |
| Lista (formato clássico)                                                                          | produção e teste | confirmada no iPhone                                                     |
| Botões, lista e Pix no Testador de mensagens                                                      | produção e teste | tela ainda não conferida por uso                                         |
| Nome, logo provisório e favicon Zappro                                                            | produção e teste | publicado                                                                |
| Logo e favicon no azul do painel, com o desenho no topo                                           | produção         | publicado em 27/12                                                       |
| Tipo da última mensagem sem texto na lista de conversas                                           | produção         | publicado em 27/12; falta conferir nas conversas                         |
| Ligação de voz com som ao vivo e gravação                                                         | produção e teste | experimental                                                             |
| Ligação de teste pelo MCP (`TestCallStatus`, `TestCallStart`, `TestCallHangup`)                   | produção         | experimental                                                             |
| Cartão Pix (`send-pix`)                                                                           | produção e teste | confirmado no celular (recurso não oficial)                              |

- Produção: branch `main`, serviço `openwa` no EasyPanel.
- Teste: branch `ligacoes-teste`, serviço `openwa-teste`. **Não fazer merge dessa branch na `main`**
  sem aprovar os itens experimentais. Depois de cada deploy, a sessão de teste precisa ser iniciada de novo.

## Botões e lista

Endpoint `POST /api/sessions/{sessionId}/messages/send-interactive` (motor Baileys; sessões Zernio
respondem 501). Detalhes em [06 - API Specification](06-api-specification.md) e exemplos em
[07 - API Collection](07-api-collection.md).

- Mensagem só com lista usa a lista clássica (`listMessage` + nó `biz > list`). A lista no formato
  native flow era aceita pelo servidor, mas não aparecia no celular.
- Botões: nó `biz > interactive(native_flow) > native_flow(v=9, name=mixed)`,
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
- No **Testador de mensagens** do painel há o tipo **Pix**.

## Ligação de voz (experimental)

Usa a biblioteca `baileys-voip` 0.1.3 na própria conexão da sessão. Ligada pela variável
`CALLS_TEST_ENABLED=true`, já definida no `Dockerfile`. Para desligar, defina
`CALLS_TEST_ENABLED=false` nas variáveis do serviço.

| Rota (`/api/sessions/{sessionId}/test-call`)           | Função                                         |
| ------------------------------------------------------ | ---------------------------------------------- |
| `GET`                                                  | estado do teste                                |
| `POST` com `{ "number": "5585999999999" }`             | liga                                           |
| `POST /audio` com `{ "mic": "<base64>", "cursor": 0 }` | envia o microfone e recebe a voz do outro lado |
| `POST /hangup`                                         | desliga                                        |
| `GET /recording`                                       | baixa a gravação (WAV) das duas vozes          |

- Áudio PCM 16 bits, mono, 16 kHz, trocado por HTTP a cada 180 ms (fora do limite de requisições).
- Na página **Testar ligação**: "Falar e ouvir pelo computador", escolha de microfone e de saída de
  áudio (saída só em Chrome/Edge), desligar o microfone e tom de chamando. Sem marcar a opção, toca
  uma melodia.
- Limites: 60 s tocando e 10 min de conversa. A gravação fica só em memória: vale a da última ligação.
- A gravação é um WAV estéreo de 16 kHz: a nossa voz (o que entrou na chamada, inclusive a melodia)
  à esquerda e a da outra pessoa à direita. 10 min ocupam cerca de 38 MB. Avise quem atende que a
  ligação está sendo gravada.
- `GET` do estado e `POST /audio` ficam fora do limite de requisições.
- A duração acima de 3 min e a gravação dos dois lados ainda não foram validadas numa ligação real.
- Em 26/12 o servidor recebeu 179 s de voz numa ligação atendida. Na produção, quem atendeu ouviu o
  microfone do computador (confirmado pelo dono). Atraso, eco e tom de chamando não foram avaliados.
- Em 27/12, um teste enviou uma fala gravada pelo mesmo `POST /audio` usado pelo microfone. A chamada
  foi atendida e encerrada pelo destinatário após cerca de 9 s; o arquivo tinha 12 s. Ainda falta
  confirmar com o destinatário se a fala foi ouvida com clareza do início ao fim. Isso demonstra o
  envio de áudio para a chamada, mas não uma conversa automática em tempo real.
- O MCP expõe `TestCallStatus`, `TestCallStart` e `TestCallHangup` para consultar, iniciar e encerrar
  essa ligação de teste. Exigem chave OPERATOR com acesso à sessão; o início requer Baileys e
  `CALLS_TEST_ENABLED=true`. Chaves limitadas a chats não podem usá-los. Áudio ao vivo e gravação
  continuam na página de teste e na API REST.

## Marca no painel

- O logo (login), o ícone do topo do painel e o favicon usam o azul do painel (`#315bd9`). O topo
  mostra o mesmo desenho do favicon.

## Página de documentação (`/docs`)

- Página pública do painel, em português e inglês (`?lang=en`), para quem integra a API: guias e a
  lista das rotas. Não pede login, não chama a API e não mostra dados da instalação.
- Formato de site de documentação: abas Guias (`/docs/<guia>`) e Referência da API
  (`/docs/api/<grupo>`), menu lateral agrupado, busca (Ctrl K), botão de copiar nos exemplos,
  "Nesta página" e anterior/próximo.
- O link "Ver documentação" da tela de login abre essa página. Dentro do painel, o item "Documentação" do menu também
  (em nova aba).
- O guia de Webhooks explica os 27 eventos em tabelas (mensagem, grupo, ligação e sessão).
- Guias: `dashboard/src/docs/guides.ts`. Lista de rotas: gerada do `openapi.json` com
  `node scripts/generate-docs-reference.mjs`; descrições em português em
  `dashboard/src/docs/summaries.pt.json`. Um teste do painel falha se ficarem desatualizadas.

## Exclusão no painel

- Corrigido o erro "Response with null body status cannot have body" ao excluir (modelo e outras ações
  que respondem 204): a exclusão era feita, mas o painel mostrava erro.

## Vídeo e áudio na conversa

- Vídeo e áudio que a lista não traz junto aparecem como "🎥 Vídeo" ou "🎤 Mensagem de voz" (antes, "Mídia"),
  e o clique abre o player na própria conversa em vez de baixar o arquivo.

## Topo do painel

- Logo e botões em cima, menu inteiro embaixo, mais alto e centralizado. Sem rolagem lateral: em telas
  menores o menu quebra em duas linhas.

## Lista de conversas

- Quando a última mensagem não tem texto (áudio, mensagem de voz, foto ou vídeo sem legenda,
  figurinha, documento), a lista mostra o ícone e o tipo, por exemplo "🎤 Mensagem de voz".

## Conversão de áudio ligada

- A imagem passa a subir com `MEDIA_CONVERSION_ENABLED=true`: o CRM converte a mensagem de voz para Ogg/Opus
  antes de enviar. Uma variável definida no serviço vale mais que a da imagem.

## Pendências

- A ligação foi para produção em 26/12 ainda como experimental. Usa a conexão não oficial e há
  risco de bloqueio do número.
- Recusar botão junto com lista na API, com mensagem de erro.
- Testar botões e lista no Android.
- Avaliar atraso, eco e tom de chamando na ligação.
- Para conversar com um assistente durante a chamada: consumir o áudio recebido por `POST /audio`,
  transcrever a fala, gerar a resposta e transmitir sua síntese de voz como PCM mono 16 kHz pelo
  campo `mic`. Medir latência e interrupções, e validar o fluxo completo numa chamada atendida.
- O [protótipo de transporte](../scripts/test-call-audio-bridge.py) troca áudio PCM nos dois sentidos
  durante uma chamada de teste já ativa e salva a voz recebida em WAV. Ele não inicia chamadas e
  ainda não implementa transcrição, geração de resposta nem síntese de voz.
- Venda de acesso à plataforma (multiempresa): em espera. O desenho está em
  [28 - Multi-tenancy](28-multitenancy.md), ainda não implementado.
