import { useEffect, useRef, useState } from 'react';
import { Loader2, Phone, PhoneOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { PageHeader } from '../components/PageHeader';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useRole } from '../hooks/useRole';
import { useSessionsQuery } from '../hooks/queries';
import { testCallApi, type TestCallState } from '../services/api';
import { canChooseOutput, LiveCallAudio } from '../utils/liveCallAudio';
import './NumberChecker.css';

// Experimental page for the calls test branch. Its text is Portuguese only until the feature is approved.
const STATUS_TEXT: Record<TestCallState['status'], string> = {
  offering: 'Chamando…',
  ringing: 'Tocando no celular…',
  connecting: 'Atendeu, conectando o áudio…',
  active: 'Em ligação',
  ended: 'Ligação encerrada',
};

const END_TEXT: Record<string, string> = {
  hangup: 'você desligou',
  'no-answer': 'ninguém atendeu em 60 segundos',
  'time-limit': 'fim do tempo do teste (10 minutos)',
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

  const live = useRef<LiveCallAudio | null>(null);
  const [talk, setTalk] = useState(true);
  const [muted, setMuted] = useState(false);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [microphone, setMicrophone] = useState('');
  const [speaker, setSpeaker] = useState('');

  const running = !!call && call.status !== 'ended';
  const closeAudio = () => {
    live.current?.close();
    live.current = null;
  };
  const fail = (err: unknown) => setError(err instanceof Error ? err.message : String(err));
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

  // The exchange starts when the other side answers and everything closes with the call.
  const status = call?.status;
  useEffect(() => {
    live.current?.ringing(status === 'offering' || status === 'ringing');
    if (status === 'active') live.current?.start(session);
    if (status === 'ended') closeAudio();
  }, [status, session]);
  useEffect(() => closeAudio, []);

  const start = async () => {
    setError('');
    setStarting(true);
    setMuted(false);
    closeAudio();
    try {
      // Before dialing, so a refused microphone does not ring anybody.
      if (talk) {
        live.current = new LiveCallAudio();
        await live.current.useMicrophone(microphone);
        if (speaker) await live.current.useSpeaker(speaker);
        setDevices(await navigator.mediaDevices.enumerateDevices());
      }
      // The previous result must not close the audio just opened.
      setCall(null);
      setCall((await testCallApi.start(session, digits)).call);
    } catch (err) {
      closeAudio();
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setStarting(false);
    }
  };

  const toggleMute = () => {
    if (!live.current) return;
    live.current.muted = !muted;
    setMuted(!muted);
  };
  const chooseMicrophone = (id: string) => {
    setMicrophone(id);
    live.current?.useMicrophone(id).catch(fail);
  };
  const chooseSpeaker = (id: string) => {
    setSpeaker(id);
    live.current?.useSpeaker(id).catch(fail);
  };
  const options = (kind: MediaDeviceKind) =>
    devices
      .filter(d => d.kind === kind && d.deviceId && d.deviceId !== 'default')
      .map(d => (
        <option key={d.deviceId} value={d.deviceId}>
          {d.label || d.deviceId.slice(0, 8)}
        </option>
      ));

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
        subtitle="Liga pela conexão da própria OpenWA. Fale pelo computador ou toque uma melodia; a ligação é gravada, com as duas vozes."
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
          <div className="nc-form-group">
            <label className="nc-label">
              <input
                type="checkbox"
                checked={talk}
                disabled={running || starting}
                onChange={e => setTalk(e.target.checked)}
              />{' '}
              Falar e ouvir pelo computador
            </label>
            <span className="nc-hint">Use fone de ouvido para não dar eco. Sem marcar, toca só a melodia.</span>
          </div>
          {talk && (
            <>
              <div className="nc-form-group">
                <label htmlFor="tc-mic" className="nc-label">
                  Microfone
                </label>
                <select
                  id="tc-mic"
                  className="nc-input"
                  value={microphone}
                  onChange={e => chooseMicrophone(e.target.value)}
                >
                  <option value="">Padrão do computador</option>
                  {options('audioinput')}
                </select>
              </div>
              {canChooseOutput && (
                <div className="nc-form-group">
                  <label htmlFor="tc-speaker" className="nc-label">
                    Saída de áudio
                  </label>
                  <select
                    id="tc-speaker"
                    className="nc-input"
                    value={speaker}
                    onChange={e => chooseSpeaker(e.target.value)}
                  >
                    <option value="">Padrão do computador</option>
                    {options('audiooutput')}
                  </select>
                </div>
              )}
              <span className="nc-hint">A lista de aparelhos aparece depois que você permitir o microfone.</span>
              {running && (
                <button className="nc-btn nc-btn-secondary" onClick={toggleMute} aria-pressed={muted}>
                  {muted ? 'Ligar microfone' : 'Desligar microfone'}
                </button>
              )}
            </>
          )}
          {error && (
            <div className="error-banner" role="alert">
              <span className="error-banner-text">{error}</span>
            </div>
          )}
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
                  <p>Gravação (você à esquerda, a outra pessoa à direita). Avise que a ligação é gravada.</p>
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
