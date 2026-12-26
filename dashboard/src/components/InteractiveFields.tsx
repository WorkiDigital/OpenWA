// Fields of the "buttons" and "list" message types of the message tester (send-interactive).
import { Plus, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { InteractiveDraft, InteractiveButtonKind } from '../utils/interactiveDraft';

interface Props {
  kind: 'buttons' | 'list';
  draft: InteractiveDraft;
  onChange: (draft: InteractiveDraft) => void;
}

const MAX_ITEMS = 10;

export function InteractiveFields({ kind, draft, onChange }: Props) {
  const { t } = useTranslation();
  const set = (patch: Partial<InteractiveDraft>) => onChange({ ...draft, ...patch });
  const setButton = (index: number, patch: Partial<InteractiveDraft['buttons'][number]>) =>
    set({ buttons: draft.buttons.map((b, i) => (i === index ? { ...b, ...patch } : b)) });
  const setRow = (index: number, patch: Partial<InteractiveDraft['rows'][number]>) =>
    set({ rows: draft.rows.map((r, i) => (i === index ? { ...r, ...patch } : r)) });
  const valueLabel = { url: 'buttonUrl', call: 'buttonPhone', copy: 'buttonCode' } as const;

  return (
    <>
      <div className="form-group">
        <label htmlFor="mt-int-title">
          {t('messageTester.interactiveTitle')} ({t('common.optional')})
        </label>
        <input
          id="mt-int-title"
          type="text"
          maxLength={60}
          value={draft.title}
          onChange={e => set({ title: e.target.value })}
        />
      </div>
      <div className="form-group">
        <label htmlFor="mt-int-footer">
          {t('messageTester.interactiveFooter')} ({t('common.optional')})
        </label>
        <input
          id="mt-int-footer"
          type="text"
          maxLength={60}
          value={draft.footer}
          onChange={e => set({ footer: e.target.value })}
        />
      </div>

      {kind === 'buttons' ? (
        <>
          {draft.buttons.map((button, index) => (
            <div className="form-group interactive-item" key={index}>
              <label htmlFor={`mt-btn-${index}`}>
                {t('messageTester.buttonLabel')} {index + 1}
              </label>
              <select
                aria-label={t('messageTester.buttonKind')}
                value={button.type}
                onChange={e => setButton(index, { type: e.target.value as InteractiveButtonKind, value: '' })}
              >
                <option value="url">{t('messageTester.buttonKindUrl')}</option>
                <option value="reply">{t('messageTester.buttonKindReply')}</option>
                <option value="call">{t('messageTester.buttonKindCall')}</option>
                <option value="copy">{t('messageTester.buttonKindCopy')}</option>
              </select>
              <input
                id={`mt-btn-${index}`}
                type="text"
                maxLength={25}
                value={button.text}
                onChange={e => setButton(index, { text: e.target.value })}
              />
              {button.type !== 'reply' && (
                <input
                  type="text"
                  dir="ltr"
                  aria-label={t(`messageTester.${valueLabel[button.type]}`)}
                  placeholder={t(`messageTester.${valueLabel[button.type]}`)}
                  maxLength={button.type === 'url' ? 2048 : button.type === 'call' ? 32 : 512}
                  value={button.value}
                  onChange={e => setButton(index, { value: e.target.value })}
                />
              )}
              {draft.buttons.length > 1 && (
                <button
                  type="button"
                  className="remove-file-btn"
                  onClick={() => set({ buttons: draft.buttons.filter((_, i) => i !== index) })}
                >
                  <X size={14} /> {t('messageTester.removeItem')}
                </button>
              )}
            </div>
          ))}
          {draft.buttons.length < MAX_ITEMS && (
            <button
              type="button"
              className="browse-btn"
              onClick={() => set({ buttons: [...draft.buttons, { type: 'reply', text: '', value: '' }] })}
            >
              <Plus size={14} /> {t('messageTester.addButton')}
            </button>
          )}
        </>
      ) : (
        <>
          <div className="form-group">
            <label htmlFor="mt-list-open">{t('messageTester.listButtonText')}</label>
            <input
              id="mt-list-open"
              type="text"
              maxLength={20}
              value={draft.buttonText}
              onChange={e => set({ buttonText: e.target.value })}
            />
          </div>
          {draft.rows.map((row, index) => (
            <div className="form-group interactive-item" key={index}>
              <label htmlFor={`mt-row-${index}`}>
                {t('messageTester.listItem')} {index + 1}
              </label>
              <input
                id={`mt-row-${index}`}
                type="text"
                maxLength={24}
                value={row.title}
                onChange={e => setRow(index, { title: e.target.value })}
              />
              <input
                type="text"
                maxLength={72}
                aria-label={t('messageTester.listItemDescription')}
                placeholder={t('messageTester.listItemDescription')}
                value={row.description}
                onChange={e => setRow(index, { description: e.target.value })}
              />
              {draft.rows.length > 1 && (
                <button
                  type="button"
                  className="remove-file-btn"
                  onClick={() => set({ rows: draft.rows.filter((_, i) => i !== index) })}
                >
                  <X size={14} /> {t('messageTester.removeItem')}
                </button>
              )}
            </div>
          ))}
          {draft.rows.length < MAX_ITEMS && (
            <button
              type="button"
              className="browse-btn"
              onClick={() => set({ rows: [...draft.rows, { title: '', description: '' }] })}
            >
              <Plus size={14} /> {t('messageTester.addItem')}
            </button>
          )}
        </>
      )}
    </>
  );
}
