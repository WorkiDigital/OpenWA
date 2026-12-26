import {
  buildInteractiveRelay,
  INTERACTIVE_RELAY_KEY,
  isInteractiveRelay,
  validateInteractive,
} from './baileys-interactive';

describe('[G-API fork] baileys-interactive', () => {
  it('builds quick replies, CTAs and a list as native-flow buttons with the biz node', () => {
    const relay = buildInteractiveRelay({
      text: 'Escolha',
      title: 'Loja',
      footer: 'G-API',
      buttons: [
        { type: 'reply', id: 'sim', text: 'Sim' },
        { type: 'url', text: 'Site', url: 'https://g-api.com' },
        { type: 'call', text: 'Ligar', phone: '5511999998888' },
        { type: 'copy', text: 'Copiar Pix', code: 'chave@pix.com' },
      ],
      list: { buttonText: 'Ver opções', sections: [{ title: 'Bolos', rows: [{ id: 'b1', title: 'Chocolate' }] }] },
    });
    expect(isInteractiveRelay(relay)).toBe(true);
    const { message, additionalNodes } = relay[INTERACTIVE_RELAY_KEY];
    const im = (message as { interactiveMessage: Record<string, any> }).interactiveMessage;
    expect(im.body).toEqual({ text: '*Loja*\n\nEscolha' });
    expect(im.header).toBeUndefined();
    expect(im.nativeFlowMessage.messageVersion).toBe(1);
    expect(im.footer).toEqual({ text: 'G-API' });
    const names = im.nativeFlowMessage.buttons.map((b: { name: string }) => b.name);
    expect(names).toEqual(['quick_reply', 'cta_url', 'cta_call', 'cta_copy', 'single_select']);
    expect(JSON.parse(im.nativeFlowMessage.buttons[0].buttonParamsJson)).toEqual({ display_text: 'Sim', id: 'sim' });
    expect(JSON.parse(im.nativeFlowMessage.buttons[4].buttonParamsJson).sections[0].rows[0]).toMatchObject({
      id: 'b1',
      title: 'Chocolate',
    });
    expect(additionalNodes[0].tag).toBe('biz');
  });

  it('wraps in viewOnceMessage for the viewonce variant', () => {
    const relay = buildInteractiveRelay({
      text: 'x',
      buttons: [{ type: 'reply', id: 'a', text: 'A' }],
      variant: 'viewonce',
    });
    const msg = relay[INTERACTIVE_RELAY_KEY].message as { viewOnceMessage: { message: Record<string, unknown> } };
    expect(msg.viewOnceMessage.message.interactiveMessage).toBeDefined();
  });

  it('validates', () => {
    expect(validateInteractive({ text: 'x' })).toMatch(/buttons or a list/);
    expect(validateInteractive({ text: '', buttons: [{ type: 'reply', id: 'a', text: 'A' }] })).toMatch(/text/);
    expect(
      validateInteractive({
        text: 'x',
        buttons: [
          { type: 'reply', id: 'a', text: 'A' },
          { type: 'reply', id: 'a', text: 'B' },
        ],
      }),
    ).toMatch(/Duplicated/);
    expect(validateInteractive({ text: 'x', buttons: [{ type: 'reply', id: 'a', text: 'A' }] })).toBeNull();
  });
});

describe('[G-API fork] classic list', () => {
  it('sends a list-only message as a classic listMessage with the biz list node', () => {
    const relay = buildInteractiveRelay({
      chatId: 'x@c.us',
      text: 'Escolha o setor',
      list: {
        buttonText: 'Setores',
        sections: [
          {
            rows: [
              { id: 'menu:1', title: 'Celulares' },
              { id: 'menu:2', title: 'Acessórios' },
            ],
          },
        ],
      },
    } as never)[INTERACTIVE_RELAY_KEY];
    expect(relay.message).toEqual({
      listMessage: {
        description: 'Escolha o setor',
        buttonText: 'Setores',
        listType: 1,
        sections: [
          {
            title: '',
            rows: [
              { title: 'Celulares', description: '', rowId: 'menu:1' },
              { title: 'Acessórios', description: '', rowId: 'menu:2' },
            ],
          },
        ],
      },
    });
    expect(relay.additionalNodes).toEqual([
      { tag: 'biz', attrs: {}, content: [{ tag: 'list', attrs: { type: 'product_list', v: '2' } }] },
    ]);
  });
});

describe('buildInteractiveRelay (Pix)', () => {
  it('sends a payment_info button with the static key and no body', () => {
    const relay = buildInteractiveRelay({
      text: 'x',
      buttons: [{ type: 'pix', text: 'Loja', key: 'a@b.com', keyType: 'EMAIL' }],
    });
    const msg = relay.__gapiInteractiveRelay.message.interactiveMessage as {
      body?: unknown;
      nativeFlowMessage: { buttons: { name: string; buttonParamsJson: string }[] };
    };
    expect(msg.body).toBeUndefined();
    expect(relay.__gapiInteractiveRelay.additionalNodes).toEqual([
      { tag: 'biz', attrs: { native_flow_name: 'payment_info' } },
    ]);
    const [button] = msg.nativeFlowMessage.buttons;
    expect(button.name).toBe('payment_info');
    expect(JSON.parse(button.buttonParamsJson).payment_settings[0].pix_static_code).toEqual({
      merchant_name: 'Loja',
      key: 'a@b.com',
      key_type: 'EMAIL',
    });
  });
});
