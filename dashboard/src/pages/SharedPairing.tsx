import { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, QrCode } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { API_BASE_URL } from '../services/api';
import './SharedPairing.css';

/** A separate page: no dashboard session, cookies, navigation or admin API access. */
export function SharedPairing() {
  const { t } = useTranslation();
  const [state, setState] = useState<'waiting' | 'connected' | 'invalid' | 'retry'>('waiting');
  const [qrCode, setQrCode] = useState<string | null>(null);
  const [credential] = useState(() => {
    const match = /^#([A-Za-z0-9-]+)\.([A-Za-z0-9_-]{43})$/.exec(window.location.hash);
    return match ? { id: match[1], token: match[2] } : null;
  });
  useEffect(() => {
    if (!credential) {
      setState('invalid');
      return;
    }
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const response = await fetch(`${API_BASE_URL}/sessions/${encodeURIComponent(credential.id)}/pairing-link`, {
          headers: { Authorization: `Bearer ${credential.token}` },
          credentials: 'omit',
          cache: 'no-store',
          signal: controller.signal,
          referrerPolicy: 'no-referrer',
        });
        if (controller.signal.aborted) return;
        if ([401, 403, 404].includes(response.status)) {
          setQrCode(null);
          setState('invalid');
          return;
        }
        if (!response.ok) throw new Error('Temporary error');
        const data = (await response.json()) as { status: 'waiting' | 'connected'; qrCode?: string };
        if (controller.signal.aborted) return;
        setQrCode(data.qrCode ?? null);
        setState(data.status);
        if (data.status === 'connected') return;
      } catch {
        if (controller.signal.aborted) return;
        setQrCode(null);
        setState('retry');
      }
      timer = setTimeout(() => void poll(), 3000);
    };
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [credential]);

  return (
    <main className="shared-pairing-page">
      <section className="shared-pairing-panel">
        {state === 'connected' ? <CheckCircle2 size={36} /> : <QrCode size={36} />}
        <h1>{t('sessions.share.title')}</h1>
        {state === 'connected' ? (
          <p role="status">{t('sessions.share.connected')}</p>
        ) : state === 'invalid' ? (
          <p role="alert">{t('sessions.share.invalid')}</p>
        ) : (
          <>
            <div className="shared-pairing-code">
              {qrCode ? <img src={qrCode} alt={t('sessions.pairing.tabQr')} /> : <Loader2 className="animate-spin" />}
            </div>
            {state === 'retry' ? (
              <p role="status">{t('sessions.share.retry')}</p>
            ) : !qrCode ? (
              <p role="status">{t('sessions.qr.generating')}</p>
            ) : null}
            <ol>
              <li>{t('sessions.share.stepOne')}</li>
              <li>{t('sessions.share.stepTwo')}</li>
              <li>{t('sessions.share.stepThree')}</li>
            </ol>
          </>
        )}
      </section>
    </main>
  );
}
