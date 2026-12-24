import { getClientId } from "./client-id";
import { float32ToInt16LE, int16LEToFloat32 } from "./pcm";
import {
  CAPTURE_PROCESSOR_NAME,
  CAPTURE_WORKLET_URL,
  PLAYBACK_PROCESSOR_NAME,
  PLAYBACK_WORKLET_URL,
  SAMPLE_RATE,
} from "../constants/audio";

export type OpenCall = {
  micStream: MediaStream;
  remoteStream: MediaStream | null;
  close: () => void;
};

const MIC_TIMEOUT_MS = 15_000;

const stopTracks = (stream: MediaStream) => stream.getTracks().forEach((t) => t.stop());

/**
 * Opens the microphone before a call is placed or accepted, so nobody's phone
 * rings for a call this computer cannot speak on. Some audio drivers never
 * answer getUserMedia, hence the timeout.
 */
export const getMic = (micDeviceId: string | null): Promise<MediaStream> =>
  new Promise((resolve, reject) => {
    let expired = false;
    const timer = setTimeout(() => {
      expired = true;
      reject(
        new Error(
          "O computador não liberou o microfone. Feche outros programas que usam o microfone, reinicie o navegador e tente de novo.",
        ),
      );
    }, MIC_TIMEOUT_MS);
    navigator.mediaDevices
      .getUserMedia({ audio: micDeviceId ? { deviceId: { exact: micDeviceId } } : true })
      .then(
        (stream) => {
          clearTimeout(timer);
          if (expired) stopTracks(stream);
          else resolve(stream);
        },
        (e: Error) => {
          clearTimeout(timer);
          reject(new Error(`Não foi possível abrir o microfone (${e.name}).`));
        },
      );
  });

export const openCall = async (
  sid: string,
  callId: string,
  micStream: MediaStream,
): Promise<OpenCall> => {
  const scheme = location.protocol === "https:" ? "wss" : "ws";
  const ws = new WebSocket(
    `${scheme}://${location.host}/api/sessions/${sid}/calls/${callId}/audio?clientId=${encodeURIComponent(getClientId())}`,
  );
  ws.binaryType = "arraybuffer";
  // Listen right away: the socket can open while the audio worklets are loading.
  const opened = new Promise<void>((resolve, reject) => {
    ws.onopen = () => resolve();
    ws.onerror = () => reject(new Error("Falha ao conectar o áudio da ligação."));
  });
  opened.catch(() => {});

  const ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
  await ctx.audioWorklet.addModule(CAPTURE_WORKLET_URL);
  await ctx.audioWorklet.addModule(PLAYBACK_WORKLET_URL);
  await ctx.resume();

  const micSource = ctx.createMediaStreamSource(micStream);
  const captureNode = new AudioWorkletNode(ctx, CAPTURE_PROCESSOR_NAME);
  captureNode.port.onmessage = (e: MessageEvent<Float32Array>) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(float32ToInt16LE(e.data));
  };
  micSource.connect(captureNode);
  captureNode.connect(ctx.destination);

  const playbackNode = new AudioWorkletNode(ctx, PLAYBACK_PROCESSOR_NAME);
  const streamDest = ctx.createMediaStreamDestination();
  playbackNode.connect(streamDest);
  ws.onmessage = (e: MessageEvent<ArrayBuffer>) => {
    playbackNode.port.postMessage(int16LEToFloat32(e.data));
  };

  try {
    await opened;
  } catch (e) {
    stopTracks(micStream);
    void ctx.close();
    throw e;
  }

  return {
    micStream,
    remoteStream: streamDest.stream,
    close: () => {
      try {
        micStream.getTracks().forEach((t) => t.stop());
      } catch {}
      try {
        ctx.close();
      } catch {}
      try {
        ws.close();
      } catch {}
    },
  };
};
