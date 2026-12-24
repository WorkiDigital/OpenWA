import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { sessionApi, type Session } from '../services/api';
import { isValidProxyUrl } from '../utils/sessionForm';
import { useToast } from './useToast';

export interface UseSessionCreateFormArgs {
  onCreated: (session: Session) => void;
  onFailed: (message: string) => void;
}

export interface SessionCreateForm {
  showCreateModal: boolean;
  setShowCreateModal: (open: boolean) => void;
  newSessionName: string;
  setNewSessionName: (name: string) => void;
  useProxy: boolean;
  setUseProxy: (enabled: boolean) => void;
  proxyUrl: string;
  setProxyUrl: (url: string) => void;
  /** 'default' is either unofficial engine (whichever ENGINE_TYPE the deployment runs); 'zernio' is the official Meta Cloud API via Zernio. */
  engineChoice: 'default' | 'zernio';
  setEngineChoice: (choice: 'default' | 'zernio') => void;
  zernioAccountId: string;
  setZernioAccountId: (id: string) => void;
  zernioApiKey: string;
  setZernioApiKey: (key: string) => void;
  creating: boolean;
  handleCreate: () => Promise<void>;
}

/**
 * Owns the "New Session" modal: its open/closed state, the typed name, and the in-flight `creating`
 * flag. This is a separate feature from onboarding a session onto WhatsApp — `handleCreate` never
 * touches `qrData`/pairing state and never opens the QR modal (that's `handleStart`/`handleShowQR`).
 * Its only outward edges are the created `Session` and a failure message: the page owns appending to
 * `sessions` and invalidating the shared query cache, so this hook stays independent of that state.
 */
export function useSessionCreateForm({ onCreated, onFailed }: UseSessionCreateFormArgs): SessionCreateForm {
  const { t } = useTranslation();
  const toast = useToast();
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newSessionName, setNewSessionName] = useState('');
  const [useProxy, setUseProxy] = useState(false);
  const [proxyUrl, setProxyUrl] = useState('');
  const [engineChoice, setEngineChoice] = useState<'default' | 'zernio'>('default');
  const [zernioAccountId, setZernioAccountId] = useState('');
  const [zernioApiKey, setZernioApiKey] = useState('');
  const [creating, setCreating] = useState(false);
  const creatingRef = useRef(false);
  // Counts what turns the form into a newer draft: an edit, or the modal opening again. A create that answers after
  // either leaves that draft alone. Closing the modal is not one, so a cancelled create still clears the form.
  const draftEdits = useRef(0);
  const edited =
    <T>(set: (value: T) => void) =>
    (value: T) => {
      draftEdits.current += 1;
      set(value);
    };

  const resetProxyFields = () => {
    setUseProxy(false);
    setProxyUrl('');
  };

  const resetEngineFields = () => {
    setEngineChoice('default');
    setZernioAccountId('');
    setZernioApiKey('');
  };

  // Anything typed into the proxy/Zernio fields is dropped when the modal closes, however it
  // closes. A cancelled create otherwise leaves a credentialed value in memory for the life of the
  // page, and prefills it the next time the modal opens.
  useEffect(() => {
    if (!showCreateModal) {
      resetProxyFields();
      resetEngineFields();
    }
  }, [showCreateModal]);

  const handleCreate = async () => {
    if (creatingRef.current) return;
    if (!newSessionName.trim()) return;
    // Guarded here rather than only on the Create button: the name field's Enter key calls this
    // directly, so a button-only check creates a session with no proxy while the toggle says on.
    if (useProxy && !isValidProxyUrl(proxyUrl.trim())) return;
    if (engineChoice === 'zernio' && (!zernioAccountId.trim() || !zernioApiKey.trim())) return;
    creatingRef.current = true;
    const submittedAt = draftEdits.current;
    try {
      setCreating(true);
      const newSession = await sessionApi.create(newSessionName, {
        ...(useProxy && proxyUrl.trim() ? { proxyUrl: proxyUrl.trim() } : {}),
        ...(engineChoice === 'zernio'
          ? { engine: 'zernio' as const, zernioAccountId: zernioAccountId.trim(), zernioApiKey: zernioApiKey.trim() }
          : {}),
      });
      if (draftEdits.current === submittedAt) {
        setNewSessionName('');
        resetProxyFields();
        resetEngineFields();
        setShowCreateModal(false);
      }
      toast.success(t('sessions.create.successTitle'), t('sessions.create.successDesc', { name: newSession.name }));
      onCreated(newSession);
    } catch (err) {
      const msg = err instanceof Error ? err.message : t('sessions.create.errorDefault');
      toast.error(t('sessions.create.errorTitle'), msg);
      onFailed(msg);
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }
  };

  return {
    showCreateModal,
    setShowCreateModal: (open: boolean) => {
      if (open) draftEdits.current += 1;
      setShowCreateModal(open);
    },
    newSessionName,
    setNewSessionName: edited(setNewSessionName),
    useProxy,
    setUseProxy: edited(setUseProxy),
    proxyUrl,
    setProxyUrl: edited(setProxyUrl),
    engineChoice,
    setEngineChoice: edited(setEngineChoice),
    zernioAccountId,
    setZernioAccountId: edited(setZernioAccountId),
    zernioApiKey,
    setZernioApiKey: edited(setZernioApiKey),
    creating,
    handleCreate,
  };
}
