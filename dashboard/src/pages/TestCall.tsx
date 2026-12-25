import { useEffect, useRef, useState } from 'react';
import { Loader2, Phone, PhoneOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { PageHeader } from '../components/PageHeader';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useRole } from '../hooks/useRole';
import { useSessionsQuery } from '../hooks/queries';
import { testCallApi, testPixApi, type TestCallState } from '../services/api';
import './NumberChecker.css';

// Experimental page for the calls test branch. Its text is Portuguese only until the feature is approved.
const STATUS_TEXT: Record<TestCallState['status'], string> = {
  offering: 'Chamando…',
  ringing: 'Tocando no celular…',
  connecting: 'Atendeu, conectando o áudio…',
  active: 'Em ligação: fale alguma coisa no celular',
  ended: 'Ligação encerrada',
};

const END_TEXT: Record<string, string> = {
  hangup: 'você desligou',
  'no-answer': 'ninguém atendeu em 60 segundos',
  'time-limit': 'fim do tempo do teste (45 segundos)',
  failed: 'a ligação falhou',
};

const POLL_MS = 1_000;

export function TestCall() {
  const { t } = useTranslation();
  useDocumentTitle(t('nav.testCall'));
  const { canWrite } = useRole();
  const { data: sessions = [] } = useSessionsQuery();
  const ready = sessions.filter(s => s.status === 'ready' && s.engine !== 'zernio');
  const [chosen, setChosen] = useState('');
  const session = ready.some(s => s.id === chosen) ? chosen : (ready[0]?.id ?? '');

  const [number, setNumber] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [call, setCall] = useState<TestCallState | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  const [audio, setAudio] = useState<{ id: string; url: string } | null>(null);
  const audioUrl = useRef('');

  const running = !!call && call.status !== 'ended';
  const digits = number.replace(/\D/g, '');

  useEffect(() => {
    if (!session) return;
    let live = true;
    const refresh = () =>
      testCallApi
        .status(session)
        .then(answer => {
          if (!live) return;
          setEnabled(answer.enabled);
          setCall(answer.call);
        })
        .catch(() => undefined);
    void refresh();
    const timer = running || starting ? setInterval(() => void refresh(), POLL_MS) : undefined;
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [session, running, starting]);

  const finishedId = call?.status === 'ended' && call.hasRecording ? call.id : '';
  useEffect(() => {
    if (!finishedId || !session) return;
    let live = true;
    void testCallApi
      .recording(session)
      .then(blob => {
        if (!live) return;
        URL.revokeObjectURL(audioUrl.current);
        audioUrl.current = URL.createObjectURL(blob);
        setAudio({ id: finishedId, url: audioUrl.current });
      })
      .catch((err: unknown) => live && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      live = false;
    };
  }, [finishedId, session]);
  useEffect(() => () => URL.revokeObjectURL(audioUrl.current), []);

  const [pixStatus, setPixStatus] = useState('');
  const sendPix = async () => {
    setPixStatus('Enviando…');
    try {
      await testPixApi.send(session, `${digits}@c.us`);
      setPixStatus(`Pix de teste enviado para ${digits}.`);
    } catch (err) {
      setPixStatus(`Erro: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const start = async () => {
    setError('');
    setStarting(true);
    try {
      setCall((await testCallApi.start(session, digits)).call);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setStarting(false);
    }
  };

  const hangup = async () => {
    try {
      setCall((await testCallApi.hangup(session)).call);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="number-checker">
      <PageHeader
        title={t('nav.testCall')}
        subtitle="Liga pela conexão da própria OpenWA, toca uma melodia e grava o que a outra pessoa falar."
      />
      <div className="nc-grid">
        <div className="nc-card">
          <h2 className="nc-card-title">Fazer uma ligação de teste</h2>
          {!enabled && <p role="status">O teste de ligação está desligado neste servidor.</p>}
          <div className="nc-form-group">
            <label htmlFor="tc-session" className="nc-label">
              Sessão que vai ligar
            </label>
            <select
              id="tc-session"
              className="nc-input"
              value={session}
              onChange={e => setChosen(e.target.value)}
              disabled={ready.length === 0 || running || starting}
            >
              {ready.length === 0 && <option value="">Nenhuma sessão conectada</option>}
              {ready.map(s => (
                <option key={s.id} value={s.id}>
                  {s.name} {s.phone ? `(${s.phone})` : ''}
                </option>
              ))}
            </select>
          </div>
          <div className="nc-form-group">
            <label htmlFor="tc-number" className="nc-label">
              Número que vai receber
            </label>
            <div className="nc-input-row">
              <input
                id="tc-number"
                type="tel"
                dir="ltr"
                className="nc-input"
                placeholder="5585999999999"
                value={number}
                onChange={e => setNumber(e.target.value)}
                readOnly={running || starting}
              />
              {running ? (
                <button className="nc-btn nc-btn-secondary" onClick={() => void hangup()} disabled={!canWrite}>
                  <PhoneOff size={18} /> Desligar
                </button>
              ) : (
                <button
                  className="nc-btn nc-btn-primary"
                  onClick={() => void start()}
                  disabled={!canWrite || !enabled || !session || starting || digits.length < 8 || digits.length > 15}
                >
                  {starting ? <Loader2 size={18} className="animate-spin" /> : <Phone size={18} />} Testar ligação
                </button>
              )}
            </div>
            <span className="nc-hint">Com código do país e DDD. Use um celular que esteja com você.</span>
          </div>
          {error && (
            <div className="error-banner" role="alert">
              <span className="error-banner-text">{error}</span>
            </div>
          )}
        </div>

        <div className="nc-card">
          <h2 className="nc-card-title">Pix de teste</h2>
          <p>Envia o cartão Pix (chave fictícia teste@exemplo.com) para o número acima.</p>
          <button
            className="nc-btn nc-btn-primary"
            onClick={() => void sendPix()}
            disabled={!canWrite || !session || digits.length < 8 || digits.length > 15}
          >
            Enviar Pix de teste
          </button>
          {pixStatus && <p role="status">{pixStatus}</p>}
        </div>

        <div className="nc-card" role="status">
          <h2 className="nc-card-title">Resultado</h2>
          {!call ? (
            <p>Nenhum teste feito ainda.</p>
          ) : (
            <>
              <p>
                <strong>{STATUS_TEXT[call.status]}</strong>
                {call.status === 'ended' && call.endReason && ` (${END_TEXT[call.endReason] ?? call.endReason})`}
              </p>
              <ul>
                <li>Atendeu: {call.answeredAt ? 'sim' : 'não'}</li>
                <li>Áudio recebido: {call.heardSeconds} s</li>
                <li>Voz captada: {call.heardPeak >= 0.02 ? 'sim' : 'não'}</li>
              </ul>
              {call.error && <p>Erro: {call.error}</p>}
              {audio && audio.id === call.id && (
                <div>
                  <p>Gravação da outra pessoa:</p>
                  <audio controls src={audio.url} />
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
