import { useEffect, useState } from 'react';

/**
 * Shared microphone / recording helpers for the dialer, the Admin injector and WebRTC calls.
 *
 * Browsers only expose `navigator.mediaDevices` on secure origins (https:// or localhost),
 * and MediaRecorder output differs per browser (Chrome/Firefox: WebM/Opus, Safari: MP4/AAC).
 * Everything here reports a concrete, actionable reason instead of failing silently.
 */

export const MIC_INSECURE_MESSAGE =
  'Mic requires https:// or localhost. On a phone, use adb reverse tcp:5173 tcp:5173 and open http://localhost:5173, or serve the UI over https.';

export type MicSupport = { ok: true } | { ok: false; reason: string };

export function micSupport(): MicSupport {
  if (typeof window === 'undefined') return { ok: false, reason: 'No browser environment' };
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    return { ok: false, reason: MIC_INSECURE_MESSAGE };
  }
  return { ok: true };
}

export function recorderSupport(): MicSupport {
  const mic = micSupport();
  if (!mic.ok) return mic;
  if (typeof MediaRecorder === 'undefined') {
    return { ok: false, reason: 'This browser cannot record audio (MediaRecorder unsupported).' };
  }
  return { ok: true };
}

/** Map getUserMedia / MediaRecorder failures to a message the operator can act on. */
export function describeMicError(err: unknown): string {
  const name = err instanceof DOMException || err instanceof Error ? err.name : '';
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return 'Microphone permission denied. Allow the mic for this site (address-bar lock icon → Microphone → Allow), and check OS privacy settings.';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'No microphone found. Connect or enable an input device.';
    case 'NotReadableError':
    case 'TrackStartError':
      return 'Microphone is busy or blocked by the system (another app may be using it).';
    case 'OverconstrainedError':
      return 'The microphone does not support the requested audio settings.';
    case 'SecurityError':
      return MIC_INSECURE_MESSAGE;
    case 'AbortError':
      return 'Microphone start was interrupted. Try again.';
    default:
      return err instanceof Error && err.message ? `Microphone error: ${err.message}` : 'Microphone error.';
  }
}

/** 'granted' | 'denied' | 'prompt' | 'unknown' (Permissions API is not available everywhere). */
export async function micPermissionState(): Promise<PermissionState | 'unknown'> {
  try {
    const status = await navigator.permissions?.query({ name: 'microphone' as PermissionName });
    return status?.state ?? 'unknown';
  } catch {
    return 'unknown';
  }
}

export const VOICE_CONSTRAINTS: MediaStreamConstraints = {
  audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
  video: false,
};

/** Acquire the mic or throw an Error whose message is already user-readable. */
export async function openMicrophone(): Promise<MediaStream> {
  const support = micSupport();
  if (!support.ok) throw new Error(support.reason);
  try {
    return await navigator.mediaDevices.getUserMedia(VOICE_CONSTRAINTS);
  } catch (err) {
    throw new Error(describeMicError(err));
  }
}

const MIME_CANDIDATES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];

export function pickRecorderMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  return MIME_CANDIDATES.find((m) => MediaRecorder.isTypeSupported(m));
}

/** File extension for the upload name so the ASR service sees what it is getting. */
export function extensionForMime(mime: string): string {
  if (mime.includes('ogg')) return 'ogg';
  if (mime.includes('mp4') || mime.includes('aac')) return 'm4a';
  if (mime.includes('wav')) return 'wav';
  if (mime.includes('mpeg') || mime.includes('mp3')) return 'mp3';
  return 'webm';
}

/** Below this the clip is almost certainly empty (header only / instantly stopped). */
export const MIN_VOICE_BLOB_BYTES = 2000;

export interface RecordedVoice {
  blob: Blob;
  mimeType: string;
  durationMs: number;
  fileName: string;
}

export interface ActiveRecording {
  stream: MediaStream;
  mimeType: string;
  startedAt: number;
  /** Stop and resolve the recorded clip. Rejects with a readable message if it is empty. */
  stop: () => Promise<RecordedVoice>;
  /** Abort without producing a clip. */
  cancel: () => void;
}

/**
 * Record from `source` (an existing stream, e.g. a WebRTC track) or open the mic.
 * When the mic was opened here, its tracks are stopped on stop()/cancel().
 */
export async function startVoiceRecording(source?: MediaStream): Promise<ActiveRecording> {
  const support = recorderSupport();
  if (!support.ok) throw new Error(support.reason);
  const ownsStream = !source;
  const stream = source ?? (await openMicrophone());
  if (stream.getAudioTracks().length === 0) {
    throw new Error('No audio track to record.');
  }
  const mimeType = pickRecorderMimeType();
  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(stream, mimeType ? { mimeType, audioBitsPerSecond: 64000 } : undefined);
  } catch (err) {
    if (ownsStream) stream.getTracks().forEach((t) => t.stop());
    throw new Error(`Could not start recorder: ${err instanceof Error ? err.message : String(err)}`);
  }
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };
  const startedAt = performance.now();
  recorder.start(250);

  const release = () => {
    if (ownsStream) stream.getTracks().forEach((t) => t.stop());
  };

  return {
    stream,
    mimeType: recorder.mimeType || mimeType || 'audio/webm',
    startedAt,
    stop: () =>
      new Promise<RecordedVoice>((resolve, reject) => {
        const finish = () => {
          release();
          const type = recorder.mimeType || mimeType || 'audio/webm';
          const blob = new Blob(chunks, { type });
          const durationMs = Math.round(performance.now() - startedAt);
          if (blob.size < MIN_VOICE_BLOB_BYTES) {
            reject(new Error(`Recording is empty (${blob.size} bytes). Check that the mic is not muted and speak for at least a second.`));
            return;
          }
          resolve({ blob, mimeType: type, durationMs, fileName: `voice-${Date.now()}.${extensionForMime(type)}` });
        };
        if (recorder.state === 'inactive') {
          finish();
          return;
        }
        recorder.onstop = finish;
        recorder.onerror = () => {
          release();
          reject(new Error('Recorder failed while capturing audio.'));
        };
        recorder.stop();
      }),
    cancel: () => {
      try {
        if (recorder.state !== 'inactive') recorder.stop();
      } catch {
        /* already stopped */
      }
      release();
    },
  };
}

/**
 * Live input level 0..1 for a stream via Web Audio AnalyserNode (RMS, ~20 fps).
 * Returns 0 when there is no stream or the track is muted (enabled=false).
 */
export function useAudioLevel(stream: MediaStream | null): number {
  const [level, setLevel] = useState(0);
  useEffect(() => {
    if (!stream || stream.getAudioTracks().length === 0 || typeof AudioContext === 'undefined') {
      setLevel(0);
      return;
    }
    const ctx = new AudioContext();
    ctx.resume().catch(() => undefined);
    const src = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.6;
    src.connect(analyser);
    const buf = new Float32Array(analyser.fftSize);
    let raf = 0;
    let last = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (now - last < 50) return;
      last = now;
      const enabled = stream.getAudioTracks().some((t) => t.enabled && t.readyState === 'live');
      if (!enabled) {
        setLevel(0);
        return;
      }
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i += 1) sum += buf[i] * buf[i];
      const rms = Math.sqrt(sum / buf.length);
      // Speech RMS is ~0.01–0.2; map to 0..1 on a soft log-ish curve.
      setLevel(Math.min(1, Math.sqrt(rms * 6)));
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      src.disconnect();
      ctx.close().catch(() => undefined);
    };
  }, [stream]);
  return level;
}
