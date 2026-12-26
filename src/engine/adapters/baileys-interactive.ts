/**
 * [G-API fork] Interactive messages (native-flow buttons and lists) for the Baileys engine.
 *
 * WhatsApp only documents these for the official Business API. A linked-device client can still send
 * them by building the `interactiveMessage` protobuf itself and adding the `biz` stanza node that the
 * official clients add — which Baileys' `sendMessage` does not do. Rendering is NOT guaranteed: some
 * clients (older apps, some iOS/Web versions) show "message not supported" or nothing. Two wire
 * variants are offered so they can be tried without a redeploy.
 */
import { randomBytes } from 'crypto';
import type { BinaryNode } from '@whiskeysockets/baileys';
import type { InteractiveButton, InteractiveInput } from '../interfaces/whatsapp-engine.interface';

/** Marker key: content carrying it is relayed with `relayMessage` instead of `sendMessage`. */
export const INTERACTIVE_RELAY_KEY = '__gapiInteractiveRelay' as const;

export interface InteractiveRelayContent {
  [INTERACTIVE_RELAY_KEY]: {
    /** WAMessageContent passed to generateWAMessageFromContent. */
    message: Record<string, unknown>;
    additionalNodes: BinaryNode[];
  };
}

export function isInteractiveRelay(content: unknown): content is InteractiveRelayContent {
  return typeof content === 'object' && content !== null && INTERACTIVE_RELAY_KEY in content;
}

export const MAX_INTERACTIVE_BUTTONS = 10;
export const MAX_LIST_ROWS = 10;

function nativeFlowButton(button: InteractiveButton): { name: string; buttonParamsJson: string } {
  switch (button.type) {
    case 'reply':
      return { name: 'quick_reply', buttonParamsJson: JSON.stringify({ display_text: button.text, id: button.id }) };
    case 'url':
      return {
        name: 'cta_url',
        buttonParamsJson: JSON.stringify({ display_text: button.text, url: button.url, merchant_url: button.url }),
      };
    case 'call':
      return {
        name: 'cta_call',
        buttonParamsJson: JSON.stringify({ display_text: button.text, phone_number: button.phone }),
      };
    case 'copy':
      return {
        name: 'cta_copy',
        buttonParamsJson: JSON.stringify({ display_text: button.text, id: button.code, copy_code: button.code }),
      };
    case 'pix': {
      // Cartão Pix nativo (`payment_info`). Valores zerados: só apresenta a chave, não cobra.
      const zero = { value: 0, offset: 100 };
      return {
        name: 'payment_info',
        buttonParamsJson: JSON.stringify({
          currency: 'BRL',
          total_amount: zero,
          reference_id: randomBytes(8).toString('hex').toUpperCase(),
          type: 'physical-goods',
          order: {
            status: 'pending',
            subtotal: zero,
            order_type: 'ORDER',
            items: [{ name: '', amount: zero, quantity: 0, sale_amount: zero }],
          },
          payment_settings: [
            {
              type: 'pix_static_code',
              pix_static_code: { merchant_name: button.text, key: button.key, key_type: button.keyType },
            },
          ],
          share_payment_status: false,
        }),
      };
    }
  }
}

/** Validation shared by the engine and the REST layer. Returns an error message, or null when valid. */
export function validateInteractive(input: InteractiveInput): string | null {
  if (!input.text?.trim()) return 'text is required';
  const buttons = input.buttons ?? [];
  if (!buttons.length && !input.list) return 'Provide buttons or a list';
  if (buttons.length + (input.list ? 1 : 0) > MAX_INTERACTIVE_BUTTONS) {
    return `At most ${MAX_INTERACTIVE_BUTTONS} buttons (a list counts as one)`;
  }
  if (buttons.some(b => b.type === 'pix') && (buttons.length > 1 || input.list)) {
    return 'The Pix button must be the only button of the message';
  }
  const ids = new Set<string>();
  for (const b of buttons) {
    if (!b.text?.trim()) return 'Every button needs a text';
    if (b.type === 'reply') {
      if (!b.id?.trim()) return 'Every reply button needs an id';
      if (ids.has(b.id)) return `Duplicated button id: ${b.id}`;
      ids.add(b.id);
    }
  }
  if (input.list) {
    if (!input.list.buttonText?.trim()) return 'list.buttonText is required';
    const rows = input.list.sections.flatMap(s => s.rows);
    if (!rows.length) return 'The list needs at least one row';
    if (rows.length > MAX_LIST_ROWS) return `At most ${MAX_LIST_ROWS} rows in the list`;
    for (const r of rows) {
      if (!r.id?.trim() || !r.title?.trim()) return 'Every list row needs an id and a title';
      if (ids.has(r.id)) return `Duplicated id: ${r.id}`;
      ids.add(r.id);
    }
  }
  return null;
}

/**
 * [G-API fork] List-only messages use the CLASSIC `listMessage` (SINGLE_SELECT) with the
 * `<biz><list type="product_list" v="2"/></biz>` node and no viewOnce wrapper. The native-flow
 * `single_select` list does not render on iOS (and often not on Android or Web either), while the
 * classic list is reported to render on iOS, Android and Web. Taps come back as
 * `listResponseMessage.singleSelectReply.selectedRowId`, already mapped to `button.id`.
 */
export function buildClassicListRelay(input: InteractiveInput): InteractiveRelayContent {
  const list = input.list!;
  const listMessage: Record<string, unknown> = {
    description: input.text,
    buttonText: list.buttonText,
    listType: 1, // SINGLE_SELECT
    sections: list.sections.map(s => ({
      title: s.title ?? '',
      rows: s.rows.map(r => ({ title: r.title, description: r.description ?? '', rowId: r.id })),
    })),
    ...(input.title ? { title: input.title } : {}),
    ...(input.footer ? { footerText: input.footer } : {}),
  };
  return {
    [INTERACTIVE_RELAY_KEY]: {
      message: { listMessage },
      additionalNodes: [{ tag: 'biz', attrs: {}, content: [{ tag: 'list', attrs: { type: 'product_list', v: '2' } }] }],
    },
  };
}

/** Builds the protobuf content and stanza nodes for an interactive message. Pure (unit-tested). */
export function buildInteractiveRelay(input: InteractiveInput): InteractiveRelayContent {
  // Só lista (sem botões): lista clássica, que aparece em mais aparelhos
  if (input.list && !(input.buttons ?? []).length && input.variant !== 'viewonce') return buildClassicListRelay(input);
  const buttons = (input.buttons ?? []).map(nativeFlowButton);
  if (input.list) {
    buttons.push({
      name: 'single_select',
      buttonParamsJson: JSON.stringify({
        title: input.list.buttonText,
        sections: input.list.sections.map(s => ({
          title: s.title ?? '',
          rows: s.rows.map(r => ({ header: '', title: r.title, description: r.description ?? '', id: r.id })),
        })),
      }),
    });
  }

  // O cartão Pix vai sem corpo, cabeçalho ou rodapé
  const isPix = (input.buttons ?? []).some(b => b.type === 'pix');
  const interactiveMessage: Record<string, unknown> = isPix
    ? {
        nativeFlowMessage: {
          buttons,
          messageParamsJson: JSON.stringify({ from: 'api', templateId: randomBytes(16).toString('hex') }),
        },
      }
    : {
        // Sem cabeçalho de texto: há relato de o iPhone esconder a mensagem. O título vai em negrito no corpo.
        body: { text: input.title ? `*${input.title}*\n\n${input.text}` : input.text },
        nativeFlowMessage: { buttons, messageParamsJson: '', messageVersion: 1 },
        ...(input.footer ? { footer: { text: input.footer } } : {}),
      };

  const message =
    input.variant === 'viewonce'
      ? {
          viewOnceMessage: {
            message: {
              messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 },
              interactiveMessage,
            },
          },
        }
      : { interactiveMessage };

  const nativeFlowNodes: BinaryNode[] = [
    {
      tag: 'biz',
      attrs: {},
      content: [
        {
          tag: 'interactive',
          attrs: { type: 'native_flow', v: '1' },
          content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' } }],
        },
      ],
    },
  ];

  // O cartão Pix só aparece com este nó; o `native_flow` genérico é aceito pelo servidor mas não renderiza.
  const additionalNodes: BinaryNode[] = isPix
    ? [{ tag: 'biz', attrs: { native_flow_name: 'payment_info' } }]
    : nativeFlowNodes;

  return { [INTERACTIVE_RELAY_KEY]: { message, additionalNodes } };
}
