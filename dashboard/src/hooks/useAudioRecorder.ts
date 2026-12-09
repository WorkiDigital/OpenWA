import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * A browser-recorded voice note, as `MediaRecorder` hands it back: real bytes in whatever container
 * the browser chose (`audio/webm;codecs=opus` in Chromium, `audio/mp4` in Safari), never yet in the
 * Ogg/Opus WhatsApp actually renders a mic bubble for — that conversion happens server-side, against
 * `POST /sessions/:id/media/convert/voice`, once the operator presses send.
 */
export interface RecordedAudio {
  blob: Blob;
  mimetype: string;
  durationSeconds: number;
}

export type AudioRecorderStatus = 'idle' | 'requesting' | 'recording' | 'recorded' | 'error';

export interface AudioRecorderState {
  status: AudioRecorderStatus;
  /** Milliseconds elapsed since `start()`, ticking once a second while `status` is 'recording'. */
  elapsedMs: number;
  /** Set only once a recording is staged (`status === 'recorded'`). */
  recording: RecordedAudio | null;
  /** The reason `status` is 'error' — cleared by the next `start()`. */
  error: 'permission' | 'unsupported' | 'empty' | null;
  start: () => Promise<void>;
  /** Stops a live recording and moves to 'recorded'. No-op outside 'recording'. */
  stop: () => void;
  /** Stops (if live) and drops everything without staging it — back to 'idle'. */
  cancel: () => void;
  /** Drops a staged recording — back to 'idle'. No-op outside 'recorded'. */
  discard: () => void;
}

/**
 * Hard ceiling on a single take, independent of `MEDIA_UPLOAD_MAX_BYTES`: Opus at the bitrate browsers
 * pick for voice (~24-32 kbps) keeps even this long a take well under the upload cap, so the limit here
 * exists to end a recording left running by mistake, not to police size.
 */
const MAX_RECORDING_MS = 5 * 60 * 1000;

/** Preferred `MediaRecorder` mime types, most compatible with the server's ffmpeg decode first. */
const PREFERRED_MIME_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];

function pickMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return undefined;
  return PREFERRED_MIME_TYPES.find(type => MediaRecorder.isTypeSupported(type));
}

/**
 * Records a voice note through `getUserMedia` + `MediaRecorder`. Owns the microphone stream end to
 * end: every exit (`stop`, `cancel`, discarding a stale recording, or the component unmounting mid-take)
 * releases every track, so the browser's mic indicator never outlives the composer that asked for it.
 */
export function useAudioRecorder(): AudioRecorderState {
  const [status, setStatus] = useState<AudioRecorderStatus>('idle');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [recording, setRecording] = useState<RecordedAudio | null>(null);
  const [error, setError] = useState<AudioRecorderState['error']>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef(0);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // A stop the caller asked for (user pressed stop/cancel) vs. one MediaRecorder raised on its own
  // (the max-duration timer, or the track ending): only the latter needs ondataavailable's chunks
  // turned into a staged recording from inside the 'stop' handler.
  const stoppingForRef = useRef<'manual-stop' | 'cancel' | 'auto' | null>(null);

  const releaseStream = useCallback(() => {
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
  }, []);

  const clearTick = useCallback(() => {
    if (tickRef.current !== null) {
      clearInterval(tickRef.current);
      tickRef.current = null;
    }
  }, []);

  // Whether the component asking for `start()` is still mounted, checked after every await: the mic
  // permission prompt can sit open for as long as the operator leaves it (switching chats, closing the
  // tab), and a stream granted after that point must be released immediately rather than staged into
  // refs nothing will ever stop.
  const mountedRef = useRef(true);

  // Unmounting mid-recording (closing the room, switching chats) must not leave the mic open.
  useEffect(
    () => () => {
      mountedRef.current = false;
      clearTick();
      recorderRef.current?.stop();
      releaseStream();
    },
    [clearTick, releaseStream],
  );

  const start = useCallback(async () => {
    clearTick();
    chunksRef.current = [];
    setRecording(null);
    setError(null);
    setStatus('requesting');

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setStatus('error');
      setError('unsupported');
      return;
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      if (mountedRef.current) {
        setStatus('error');
        setError('permission');
      }
      return;
    }

    if (!mountedRef.current) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }

    const mimeType = pickMimeType();
    let recorder: MediaRecorder;
    try {
      recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    } catch {
      stream.getTracks().forEach(track => track.stop());
      setStatus('error');
      setError('unsupported');
      return;
    }

    streamRef.current = stream;
    recorderRef.current = recorder;
    stoppingForRef.current = null;

    recorder.ondataavailable = event => {
      if (event.data.size > 0) chunksRef.current.push(event.data);
    };
    recorder.onstop = () => {
      releaseStream();
      clearTick();
      const reason = stoppingForRef.current;
      stoppingForRef.current = null;
      if (reason === 'cancel') {
        chunksRef.current = [];
        return;
      }
      const blob = new Blob(chunksRef.current, { type: recorder.mimeType || mimeType || 'audio/webm' });
      chunksRef.current = [];
      const durationSeconds = Math.round((Date.now() - startedAtRef.current) / 1000);
      if (blob.size === 0) {
        setStatus('error');
        setError('empty');
        return;
      }
      setRecording({ blob, mimetype: blob.type, durationSeconds });
      setStatus('recorded');
    };
    // A track can end on its own (the OS revokes mic access, a Bluetooth headset drops) — surfaced the
    // same as a manual stop rather than left to look like the recording silently hung.
    stream.getAudioTracks().forEach(track => {
      track.onended = () => {
        if (recorderRef.current?.state === 'recording') {
          stoppingForRef.current = 'auto';
          recorderRef.current.stop();
        }
      };
    });

    startedAtRef.current = Date.now();
    setElapsedMs(0);
    recorder.start();
    setStatus('recording');
    tickRef.current = setInterval(() => {
      const elapsed = Date.now() - startedAtRef.current;
      setElapsedMs(elapsed);
      if (elapsed >= MAX_RECORDING_MS && recorderRef.current?.state === 'recording') {
        stoppingForRef.current = 'auto';
        recorderRef.current.stop();
      }
    }, 250);
  }, [clearTick, releaseStream]);

  const stop = useCallback(() => {
    if (recorderRef.current?.state !== 'recording') return;
    stoppingForRef.current = 'manual-stop';
    recorderRef.current.stop();
  }, []);

  const cancel = useCallback(() => {
    clearTick();
    if (recorderRef.current?.state === 'recording') {
      stoppingForRef.current = 'cancel';
      recorderRef.current.stop();
    } else {
      releaseStream();
    }
    chunksRef.current = [];
    setRecording(null);
    setError(null);
    setStatus('idle');
  }, [clearTick, releaseStream]);

  const discard = useCallback(() => {
    setRecording(null);
    setError(null);
    setStatus('idle');
  }, []);

  return { status, elapsedMs, recording, error, start, stop, cancel, discard };
}
