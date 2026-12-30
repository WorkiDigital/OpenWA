// The written half of the public /docs page. The endpoint reference is generated (reference.generated.json).

export type Lang = 'pt' | 'en';
type Text = Record<Lang, string>;

export type Block =
  | { kind: 'h'; text: Text }
  | { kind: 'p'; text: Text }
  | { kind: 'note'; text: Text }
  | { kind: 'code'; code: string }
  | { kind: 'table'; head: Record<Lang, string[]>; rows: Record<Lang, string[][]> };

export interface Guide {
  id: string;
  group: Text;
  title: Text;
  lead: Text;
  blocks: Block[];
}

const p = (pt: string, en: string): Block => ({ kind: 'p', text: { pt, en } });
const h = (pt: string, en: string): Block => ({ kind: 'h', text: { pt, en } });
const note = (pt: string, en: string): Block => ({ kind: 'note', text: { pt, en } });
const code = (value: string): Block => ({ kind: 'code', code: value });

/** `{base}` is replaced by the address the page is served from. */
export const GUIDES: Guide[] = [
  {
    id: 'inicio',
    group: { pt: 'Primeiros passos', en: 'Getting started' },
    title: { pt: 'Visão geral', en: 'Overview' },
    lead: { pt: 'Como chamar a API da Zappro.', en: 'How to call the Zappro API.' },
    blocks: [
      p(
        'A Zappro é um gateway de WhatsApp com API REST. Todas as rotas ficam em {base}/api e recebem e devolvem JSON.',
        'Zappro is a WhatsApp gateway with a REST API. Every route lives under {base}/api and speaks JSON.',
      ),
      h('Autenticação', 'Authentication'),
      p(
        'Autentique cada chamada com a sua chave de API no cabeçalho X-API-Key. A chave é criada no painel, em Chaves API, e pode ser limitada a sessões específicas. Os papéis são viewer (leitura), operator (envio e operação) e admin.',
        'Authenticate every call with your API key in the X-API-Key header. Keys are created in the panel, under API Keys, and can be limited to specific sessions. Roles are viewer (read), operator (send and operate) and admin.',
      ),
      code('curl {base}/api/sessions \\\n  -H "X-API-Key: SUA_CHAVE"'),
      h('ID da conversa', 'Chat id'),
      p(
        'Destinos usam o ID da conversa: número com país e DDD seguido de @c.us (pessoa) ou o ID terminado em @g.us (grupo).',
        'Targets use the chat id: country and area code plus number followed by @c.us (person), or an id ending in @g.us (group).',
      ),
      code('5585999999999@c.us\n120363000000000000@g.us'),
      note(
        'Os nomes técnicos continuam com "openwa", por exemplo os cabeçalhos X-OpenWA-*.',
        'Technical names keep "openwa", for example the X-OpenWA-* headers.',
      ),
    ],
  },
  {
    id: 'conectar',
    group: { pt: 'Primeiros passos', en: 'Getting started' },
    title: { pt: 'Conectar um número', en: 'Connect a number' },
    lead: { pt: 'Crie uma sessão e ligue um número a ela.', en: 'Create a session and link a number to it.' },
    blocks: [
      p(
        '1. Crie a sessão. 2. Inicie. 3. Leia o QR Code, ou peça o código de pareamento.',
        '1. Create the session. 2. Start it. 3. Scan the QR code, or ask for a pairing code.',
      ),
      code(
        'curl -X POST {base}/api/sessions \\\n  -H "X-API-Key: SUA_CHAVE" -H "Content-Type: application/json" \\\n  -d \'{"name":"atendimento"}\'\n\ncurl -X POST {base}/api/sessions/SESSAO/start -H "X-API-Key: SUA_CHAVE"\ncurl {base}/api/sessions/SESSAO/qr -H "X-API-Key: SUA_CHAVE"\n\n# código em vez de QR / code instead of QR\ncurl -X POST {base}/api/sessions/SESSAO/pairing-code \\\n  -H "X-API-Key: SUA_CHAVE" -H "Content-Type: application/json" \\\n  -d \'{"phoneNumber":"5585999999999"}\'',
      ),
      p(
        'Para que outra pessoa conecte o próprio número, gere no painel um link de conexão (ou POST /api/sessions/SESSAO/pairing-link). Ele vale 15 minutos e só serve para sessão iniciada e ainda sem número.',
        'To let someone else connect their own number, create a connection link in the panel (or POST /api/sessions/SESSAO/pairing-link). It lasts 15 minutes and only works for a started session with no number yet.',
      ),
    ],
  },
  {
    id: 'enviar',
    group: { pt: 'Mensagens', en: 'Messages' },
    title: { pt: 'Enviar mensagens', en: 'Send messages' },
    lead: { pt: 'Texto e mídia para pessoas e grupos.', en: 'Text and media to people and groups.' },
    blocks: [
      h('Texto', 'Text'),
      code(
        'curl -X POST {base}/api/sessions/SESSAO/messages/send-text \\\n  -H "X-API-Key: SUA_CHAVE" -H "Content-Type: application/json" \\\n  -d \'{"chatId":"5585999999999@c.us","text":"Olá!"}\'',
      ),
      h('Mídia', 'Media'),
      p(
        'Imagem, vídeo, áudio e documento aceitam url ou base64.',
        'Image, video, audio and document take url or base64.',
      ),
      code(
        'POST /api/sessions/SESSAO/messages/send-image\n{\n  "chatId": "5585999999999@c.us",\n  "url": "https://example.com/foto.jpg",\n  "caption": "Legenda"\n}',
      ),
      h('Repetições', 'Retries'),
      p(
        'Para não duplicar um envio ao repetir a chamada, mande o cabeçalho Idempotency-Key com um valor único por mensagem.',
        'To avoid sending twice when you retry, pass an Idempotency-Key header with a unique value per message.',
      ),
    ],
  },
  {
    id: 'botoes',
    group: { pt: 'Mensagens', en: 'Messages' },
    title: { pt: 'Botões e lista', en: 'Buttons and lists' },
    lead: { pt: 'Mensagens com opções para a pessoa tocar.', en: 'Messages with options to tap.' },
    blocks: [
      note(
        'Recurso não oficial, só no motor Baileys (outros respondem 501). Validado no iPhone; no Android ainda não foi testado. Não envie botões e lista na mesma mensagem: ela não aparece no iPhone.',
        'Unofficial, Baileys engine only (others answer 501). Checked on iPhone; not yet tested on Android. Do not send buttons and a list in the same message: it does not show on iPhone.',
      ),
      h('Tipos de botão', 'Button types'),
      {
        kind: 'table',
        head: { pt: ['Tipo', 'O que faz', 'Campos'], en: ['Type', 'What it does', 'Fields'] },
        rows: {
          pt: [
            ['reply', 'Resposta rápida', 'text, id'],
            ['url', 'Abre um link', 'text, url'],
            ['call', 'Liga para um número', 'text, phone'],
            ['copy', 'Copia um código', 'text, code'],
          ],
          en: [
            ['reply', 'Quick reply', 'text, id'],
            ['url', 'Opens a link', 'text, url'],
            ['call', 'Calls a number', 'text, phone'],
            ['copy', 'Copies a code', 'text, code'],
          ],
        },
      },
      p(
        'Limites: text da mensagem 1024, title e footer 60, texto do botão 25, até 10 botões.',
        'Limits: message text 1024, title and footer 60, button label 25, up to 10 buttons.',
      ),
      code(
        'POST /api/sessions/SESSAO/messages/send-interactive\n{\n  "chatId": "5585999999999@c.us",\n  "text": "Como podemos ajudar?",\n  "buttons": [\n    { "type": "reply", "id": "vendas", "text": "Vendas" },\n    { "type": "url", "text": "Abrir site", "url": "https://example.com" }\n  ]\n}',
      ),
      h('Lista', 'List'),
      p(
        'Lista: buttonText até 20, até 10 linhas no total; cada linha tem id, title (até 24) e description opcional (até 72).',
        'List: buttonText up to 20, up to 10 rows in total; each row has id, title (up to 24) and an optional description (up to 72).',
      ),
      code(
        'POST /api/sessions/SESSAO/messages/send-interactive\n{\n  "chatId": "5585999999999@c.us",\n  "text": "Conheça os planos",\n  "list": {\n    "buttonText": "Ver planos",\n    "sections": [\n      { "title": "Planos", "rows": [\n        { "id": "basico", "title": "Básico", "description": "1 número" }\n      ] }\n    ]\n  }\n}',
      ),
    ],
  },
  {
    id: 'pix',
    group: { pt: 'Mensagens', en: 'Messages' },
    title: { pt: 'Cartão Pix', en: 'Pix card' },
    lead: { pt: 'Envie sua chave Pix em um cartão.', en: 'Send your Pix key as a card.' },
    blocks: [
      note(
        'Recurso experimental e não oficial (Baileys). Mostra o cartão com a chave; não cria cobrança nem confirma pagamento.',
        'Experimental and unofficial (Baileys). It shows a card with the key; it creates no charge and confirms no payment.',
      ),
      code(
        'POST /api/sessions/SESSAO/messages/send-pix\n{\n  "chatId": "5585999999999@c.us",\n  "pixKey": "pagamentos@example.com",\n  "keyType": "EMAIL",\n  "merchantName": "Minha Loja"\n}',
      ),
      p(
        'keyType: CPF, CNPJ, PHONE, EMAIL ou EVP (chave aleatória). merchantName até 25 caracteres.',
        'keyType: CPF, CNPJ, PHONE, EMAIL or EVP (random key). merchantName up to 25 characters.',
      ),
    ],
  },
  {
    id: 'ligacao',
    group: { pt: 'Ligações', en: 'Calls' },
    title: { pt: 'Ligação de voz', en: 'Voice call' },
    lead: { pt: 'Ligue para um número pela sessão.', en: 'Call a number from a session.' },
    blocks: [
      note(
        'Experimental, pela conexão não oficial: há risco de bloqueio do número. A ligação é real. Toca por até 60 s e a conversa dura até 10 min. A gravação tem as duas vozes (você à esquerda, a pessoa à direita): avise que está gravando. Exige chave operator.',
        'Experimental, over the unofficial connection: the number can be blocked. The call is real. It rings up to 60 s and lasts up to 10 min. The recording holds both voices (you left, them right): say that you are recording. Needs an operator key.',
      ),
      {
        kind: 'table',
        head: {
          pt: ['Rota (/api/sessions/SESSAO/test-call)', 'Função'],
          en: ['Route (/api/sessions/SESSAO/test-call)', 'Purpose'],
        },
        rows: {
          pt: [
            ['GET', 'Estado da ligação'],
            ['POST {"number":"5585999999999"}', 'Liga'],
            [
              'POST /audio {"mic":"<base64>","cursor":0}',
              'Envia áudio e recebe a voz do outro lado (PCM 16 bits, mono, 16 kHz)',
            ],
            ['POST /hangup', 'Desliga'],
            ['GET /recording', 'Baixa a gravação (WAV) com as duas vozes, em estéreo'],
          ],
          en: [
            ['GET', 'Call state'],
            ['POST {"number":"5585999999999"}', 'Places the call'],
            [
              'POST /audio {"mic":"<base64>","cursor":0}',
              'Sends audio and receives the other side (16-bit mono PCM, 16 kHz)',
            ],
            ['POST /hangup', 'Hangs up'],
            ['GET /recording', 'Downloads the recording of both voices, in stereo (WAV)'],
          ],
        },
      },
      p('No painel, use a página Testar ligação.', 'In the panel, use the Test call page.'),
    ],
  },
  {
    id: 'webhooks',
    group: { pt: 'Integrações', en: 'Integrations' },
    title: { pt: 'Webhooks', en: 'Webhooks' },
    lead: { pt: 'Receba os eventos no seu servidor.', en: 'Get events on your server.' },
    blocks: [
      p(
        'A Zappro avisa o seu servidor por POST quando algo acontece.',
        'Zappro notifies your server with a POST when something happens.',
      ),
      h('Criar', 'Create'),
      code(
        'POST /api/sessions/SESSAO/webhooks\n{\n  "url": "https://seu-servidor.com/webhook",\n  "events": ["message.received", "session.status"],\n  "secret": "um-segredo-seu"\n}',
      ),
      h('Conteúdo da entrega', 'Delivery body'),
      code(
        '{\n  "event": "message.received",\n  "timestamp": "...",\n  "sessionId": "...",\n  "idempotencyKey": "...",\n  "deliveryId": "...",\n  "data": { }\n}',
      ),
      h('Assinatura', 'Signature'),
      p(
        'Com secret, cada entrega traz X-OpenWA-Signature: sha256=<hex>, o HMAC-SHA256 do corpo exato. Confira antes de confiar e use idempotencyKey para ignorar repetições.',
        'With a secret, each delivery carries X-OpenWA-Signature: sha256=<hex>, the HMAC-SHA256 of the exact body. Verify it before trusting, and use idempotencyKey to ignore repeats.',
      ),
      code(
        "const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');\nconst ok = signature.length === expected.length &&\n  crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));",
      ),
      h('Eventos de mensagem', 'Message events'),
      p(
        'Valem para conversas privadas e grupos. Diferencie pelo ID da conversa: o de grupo termina em @g.us.',
        'They cover private chats and groups. Tell them apart by the chat id: a group id ends in @g.us.',
      ),
      {
        kind: 'table',
        head: { pt: ['Evento', 'Quando acontece'], en: ['Event', 'When it happens'] },
        rows: {
          pt: [
            ['message.received', 'Quando uma mensagem é recebida'],
            ['message.sent', 'Quando uma mensagem é enviada'],
            ['message.ack', 'Quando o status de entrega ou leitura de uma mensagem muda'],
            [
              'message.receipt',
              'Cada destinatário que recebe, lê ou reproduz uma mensagem de grupo ou status que você enviou (somente Baileys; não incluído em *)',
            ],
            ['message.failed', 'Quando a entrega de uma mensagem enviada falha'],
            ['message.revoked', 'Quando uma mensagem é apagada para todos'],
            ['message.reaction', 'Quando uma reação é adicionada, alterada ou removida'],
            ['message.edited', 'Quando uma mensagem é editada'],
            ['presence.update', 'Quando um chat inscrito fica online, digita ou fica offline'],
            [
              'event.response',
              'Quando um convidado responde a um evento do WhatsApp (vai, não vai, talvez) (somente Baileys)',
            ],
            ['poll.vote', 'Quando alguém marca ou desmarca opções de uma enquete'],
            ['chat.update', 'Quando um chat é silenciado, deixa de ser silenciado, é arquivado ou desarquivado'],
            ['status.received', 'Quando um contato publica um status'],
          ],
          en: [
            ['message.received', 'When a message is received'],
            ['message.sent', 'When a message is sent'],
            ['message.ack', "When a message's delivery or read status changes"],
            [
              'message.receipt',
              'Each recipient receiving, reading or playing a group or status message you sent (Baileys only; not included in *)',
            ],
            ['message.failed', 'When an outgoing message fails to deliver'],
            ['message.revoked', 'When a message is deleted for everyone'],
            ['message.reaction', 'When a reaction is added, changed or removed'],
            ['message.edited', 'When a message is edited'],
            ['presence.update', 'When a subscribed chat comes online, types or goes offline'],
            [
              'event.response',
              'When a guest answers a WhatsApp event invitation (going, not going, maybe) (Baileys only)',
            ],
            ['poll.vote', 'When a voter selects or clears options on a poll'],
            ['chat.update', 'When a chat is muted, unmuted, archived or unarchived'],
            ['status.received', 'When a contact posts a status'],
          ],
        },
      },
      h('Eventos de grupo', 'Group events'),
      {
        kind: 'table',
        head: { pt: ['Evento', 'Quando acontece', 'Dados'], en: ['Event', 'When it happens', 'Data'] },
        rows: {
          pt: [
            [
              'group.join',
              'Quando participantes entram em um grupo ou são adicionados',
              'groupId, participantIds, timestamp, actorId?',
            ],
            [
              'group.leave',
              'Quando participantes saem de um grupo ou são removidos',
              'groupId, participantIds, timestamp, actorId?',
            ],
            [
              'group.update',
              'Quando o nome, a descrição ou as configurações de um grupo mudam',
              'groupId, participantIds, timestamp, actorId?, changes?',
            ],
            [
              'group.join_request',
              'Quando alguém pede para entrar em um grupo administrado por esta sessão',
              'groupId, participantIds, timestamp, actorId?',
            ],
          ],
          en: [
            [
              'group.join',
              'When participants join or are added to a group',
              'groupId, participantIds, timestamp, actorId?',
            ],
            [
              'group.leave',
              'When participants leave or are removed from a group',
              'groupId, participantIds, timestamp, actorId?',
            ],
            [
              'group.update',
              "When a group's name, description or settings change",
              'groupId, participantIds, timestamp, actorId?, changes?',
            ],
            [
              'group.join_request',
              'When someone asks to join a group this session administers',
              'groupId, participantIds, timestamp, actorId?',
            ],
          ],
        },
      },
      note(
        'No Baileys, quando o seu número é adicionado a um grupo, group.join traz só o ID dele. group.join_request pode não disparar em pedidos feitos pelo link de convite.',
        'On Baileys, when your number is added to a group, group.join lists only its own id. group.join_request may not fire for requests made through an invite link.',
      ),
      h('Eventos de ligação', 'Call events'),
      {
        kind: 'table',
        head: { pt: ['Evento', 'Quando acontece'], en: ['Event', 'When it happens'] },
        rows: {
          pt: [
            ['call.received', 'Quando uma chamada recebida começa a tocar'],
            ['call.accepted', 'Quando uma chamada é atendida (somente Baileys)'],
            ['call.rejected', 'Quando uma chamada é recusada (somente Baileys)'],
            ['call.missed', 'Quando uma chamada não é atendida (somente Baileys)'],
          ],
          en: [
            ['call.received', 'When an incoming call starts ringing'],
            ['call.accepted', 'When a call is answered (Baileys only)'],
            ['call.rejected', 'When a call is declined (Baileys only)'],
            ['call.missed', 'When a call goes unanswered (Baileys only)'],
          ],
        },
      },
      h('Eventos de sessão', 'Session events'),
      {
        kind: 'table',
        head: { pt: ['Evento', 'Quando acontece'], en: ['Event', 'When it happens'] },
        rows: {
          pt: [
            ['session.status', 'Quando o status de uma sessão muda'],
            ['session.qr', 'Quando um código QR é gerado'],
            ['session.authenticated', 'Quando uma sessão é pareada e fica pronta'],
            ['session.disconnected', 'Quando uma sessão se desconecta'],
            ['session.reconnect_loop', 'Quando uma sessão continua sem conseguir se reconectar'],
            ['session.restriction', 'Quando o WhatsApp restringe a conta ou remove uma restrição'],
          ],
          en: [
            ['session.status', "When a session's status changes"],
            ['session.qr', 'When QR code is generated'],
            ['session.authenticated', 'When a session is paired and ready'],
            ['session.disconnected', 'When a session disconnects'],
            ['session.reconnect_loop', 'When a session keeps failing to reconnect'],
            ['session.restriction', 'When WhatsApp restricts the account or lifts a restriction'],
          ],
        },
      },
    ],
  },
  {
    id: 'mcp',
    group: { pt: 'Integrações', en: 'Integrations' },
    title: { pt: 'MCP (agentes de IA)', en: 'MCP (AI agents)' },
    lead: { pt: 'Deixe um agente de IA usar a Zappro.', en: 'Let an AI agent use Zappro.' },
    blocks: [
      p(
        'Quando o servidor tem MCP_ENABLED=true, agentes se conectam em {base}/mcp com o mesmo cabeçalho X-API-Key. Por padrão só há ferramentas de leitura; MCP_READONLY=false libera as de envio. A ligação pode ser controlada por TestCallStatus, TestCallStart e TestCallHangup.',
        'When the server has MCP_ENABLED=true, agents connect to {base}/mcp with the same X-API-Key header. Only read tools are offered by default; MCP_READONLY=false adds the sending ones. Calls can be driven with TestCallStatus, TestCallStart and TestCallHangup.',
      ),
    ],
  },
  {
    id: 'erros',
    group: { pt: 'Referência', en: 'Reference' },
    title: { pt: 'Erros', en: 'Errors' },
    lead: { pt: 'O que cada código de resposta quer dizer.', en: 'What each response code means.' },
    blocks: [
      {
        kind: 'table',
        head: { pt: ['Código', 'Significado'], en: ['Code', 'Meaning'] },
        rows: {
          pt: [
            ['400', 'Campo inválido ou desconhecido, ou sessão não ativa'],
            ['401', 'Chave ausente ou inválida'],
            ['403', 'A chave não tem permissão'],
            ['404', 'Não encontrado'],
            ['409', 'Conflito ou motor ainda não pronto: tente de novo'],
            ['422', 'Idempotency-Key já usada em outro pedido'],
            ['429', 'Limite de requisições: espere e tente de novo'],
            ['501', 'O motor da sessão não oferece o recurso'],
            ['503', 'O WhatsApp não aceitou o envio ou demorou demais'],
          ],
          en: [
            ['400', 'Invalid or unknown field, or session not active'],
            ['401', 'Missing or invalid key'],
            ['403', 'The key lacks permission'],
            ['404', 'Not found'],
            ['409', 'Conflict or engine not ready: retry'],
            ['422', 'Idempotency-Key already used by a different request'],
            ['429', 'Rate limited: wait and retry'],
            ['501', "The session's engine does not offer this"],
            ['503', 'WhatsApp did not take the send, or took too long'],
          ],
        },
      },
    ],
  },
];
