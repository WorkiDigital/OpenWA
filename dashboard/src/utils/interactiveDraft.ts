// What the message tester holds while a buttons or list message is being written.
export type InteractiveButtonKind = 'url' | 'reply' | 'call' | 'copy';

export interface InteractiveDraft {
  title: string;
  footer: string;
  buttons: { type: InteractiveButtonKind; text: string; value: string }[];
  buttonText: string;
  rows: { title: string; description: string }[];
}

export const emptyInteractiveDraft: InteractiveDraft = {
  title: '',
  footer: '',
  buttons: [{ type: 'url', text: '', value: '' }],
  buttonText: '',
  rows: [{ title: '', description: '' }],
};

export function isInteractiveReady(kind: 'buttons' | 'list', draft: InteractiveDraft): boolean {
  if (kind === 'buttons') {
    return draft.buttons.every(b => b.text.trim() !== '' && (b.type === 'reply' || b.value.trim() !== ''));
  }
  return draft.buttonText.trim() !== '' && draft.rows.every(r => r.title.trim() !== '');
}

export function toInteractiveBody(kind: 'buttons' | 'list', chatId: string, text: string, draft: InteractiveDraft) {
  const valueKey = { url: 'url', call: 'phone', copy: 'code' } as const;
  return {
    chatId,
    text,
    ...(draft.title.trim() ? { title: draft.title.trim() } : {}),
    ...(draft.footer.trim() ? { footer: draft.footer.trim() } : {}),
    ...(kind === 'buttons'
      ? {
          buttons: draft.buttons.map((b, i) => ({
            type: b.type,
            text: b.text.trim(),
            ...(b.type === 'reply' ? { id: `btn_${i + 1}` } : { [valueKey[b.type]]: b.value.trim() }),
          })),
        }
      : {
          list: {
            buttonText: draft.buttonText.trim(),
            sections: [
              {
                rows: draft.rows.map((r, i) => ({
                  id: `item_${i + 1}`,
                  title: r.title.trim(),
                  ...(r.description.trim() ? { description: r.description.trim() } : {}),
                })),
              },
            ],
          },
        }),
  };
}
