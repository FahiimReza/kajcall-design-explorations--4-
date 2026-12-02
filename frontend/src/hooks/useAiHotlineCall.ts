import { useCallback, useEffect, useRef, useState } from 'react';
import { ActiveRecording, RecordedVoice, openMicrophone, startVoiceRecording } from '../lib/audio';

/**
 * AI-answered hotline call (no second person, no room code).
 *
 * Dial → mic opens → recording starts at once → a voice-activity detector waits for the
 * caller to speak and then to pause → the clip is handed to `onUtterance` (Whisper ASR →
 * POST /api/calls/simulate). Nobody has to accept the call.
 *
 *   idle → connecting → listening (waiting for speech) → speaking → processing → done
 *                                  ↑__________ listenAgain() (e.g. ASR heard nothing) ___|
 */
export type AiCallState = 'idle' | 'connecting' | 'listening' | 'speaking' | 'processing' | 'done' | 'error';

/** Silence after speech that ends the caller's turn. */
const END_SILENCE_MS = 1600;
/** Speech needed before a pause counts as "finished" (ignores coughs / clicks). */
const MIN_SPEECH_MS = 700;
/** Hard cap on one utterance. */
const MAX_UTTERANCE_MS = 30000;
/** Give up waiting if the caller never speaks. */
const NO_SPEECH_TIMEOUT_MS = 15000;
/** Background-noise calibration at the start of each turn. */
const CALIBRATE_MS = 400;

export interface AiHotlineCall {
  state: AiCallState;
  active: boolean;
  /** Mic stream while the call is open (for the level meter). */
  stream: MediaStream | null;
  durationSec: number;
  error: string | null;
  muted: boolean;
  start: () => Promise<void>;
  /** Re-open the caller's turn (after ASR found no words, etc.). */
  listenAgain: () => void;
  /** Mark the call finished; releases the mic. */
  finish: () => void;
  hangUp: () => void;
  toggleMute: () => boolean;
}

export function useAiHotlineCall(onUtterance: (voice: RecordedVoice) => void): AiHotlineCall {
  const [state, setState] = useState<AiCallState>('idle');
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [durationSec, setDurationSec] = useState(0);

  const streamRef = useRef<MediaStream | null>(null);
  const recRef = useRef<ActiveRecording | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number>(0);
  const startedAtRef = useRef<number>(0);
  const onUtteranceRef = useRef(onUtterance);
  onUtteranceRef.current = onUtterance;

  // An errored call stays on screen (with the reason and a retry) until the caller hangs up.
  const active = state !== 'idle';

  // Call timer.
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => {
      setDurationSec(Math.floor((performance.now() - startedAtRef.current) / 1000));
    }, 500);
    return () => window.clearInterval(id);
  }, [active]);

  const stopDetector = () => {
    cancelAnimationFrame(rafRef.current);
    rafRef.current = 0;
    ctxRef.current?.close().catch(() => undefined);
    ctxRef.current = null;
  };

  const releaseAll = useCallback(() => {
    stopDetector();
    recRef.current?.cancel();
    recRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setStream(null);
  }, []);

  /** Record one caller turn; ends on a pause after speech, at the cap, or on timeout. */
  const listen = useCallback(async () => {
    const mic = streamRef.current;
    if (!mic) return;
    stopDetector();
    setError(null);
    setState('listening');

    let rec: ActiveRecording;
    try {
      rec = await startVoiceRecording(mic);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not start recording');
      setState('error');
      releaseAll();
      return;
    }
    recRef.current = rec;

    const ctx = new AudioContext();
    ctxRef.current = ctx;
    ctx.resume().catch(() => undefined);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    ctx.createMediaStreamSource(mic).connect(analyser);
    const buf = new Float32Array(analyser.fftSize);

    const turnStart = performance.now();
    let noiseSum = 0;
    let noiseN = 0;
    let threshold = 0.02;
    let speechMs = 0;
    let lastVoice = 0;
    let last = turnStart;
    let heard = false;

    const endTurn = async (reason: 'pause' | 'cap' | 'timeout') => {
      stopDetector();
      const r = recRef.current;
      recRef.current = null;
      if (!r) return;
      if (reason === 'timeout') {
        r.cancel();
        setError('Did not hear anything — check the mic, then tap Listen again or hang up.');
        setState('error');
        releaseAll();
        return;
      }
      setState('processing');
      try {
        const voice = await r.stop();
        onUtteranceRef.current(voice);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Recording failed');
        setState('error');
        releaseAll();
      }
    };

    const loop = () => {
      rafRef.current = requestAnimationFrame(loop);
      const now = performance.now();
      const dt = now - last;
      last = now;
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i += 1) sum += buf[i] * buf[i];
      const enabled = mic.getAudioTracks().some((t) => t.enabled);
      const rms = enabled ? Math.sqrt(sum / buf.length) : 0;
      const elapsed = now - turnStart;

      if (elapsed < CALIBRATE_MS) {
        noiseSum += rms;
        noiseN += 1;
        return;
      }
      if (noiseN > 0) {
        threshold = Math.min(0.06, Math.max(0.012, (noiseSum / noiseN) * 3));
        noiseN = 0;
      }

      if (rms > threshold) {
        speechMs += dt;
        lastVoice = now;
        if (speechMs >= MIN_SPEECH_MS / 3 && !heard) {
          heard = true;
          setState('speaking');
        }
      }

      if (heard && speechMs >= MIN_SPEECH_MS && now - lastVoice >= END_SILENCE_MS) {
        endTurn('pause');
      } else if (elapsed >= MAX_UTTERANCE_MS) {
        endTurn(heard ? 'cap' : 'timeout');
      } else if (!heard && elapsed >= NO_SPEECH_TIMEOUT_MS) {
        endTurn('timeout');
      }
    };
    rafRef.current = requestAnimationFrame(loop);
  }, [releaseAll]);

  const start = useCallback(async () => {
    releaseAll();
    setError(null);
    setMuted(false);
    setDurationSec(0);
    setState('connecting');
    startedAtRef.current = performance.now();
    try {
      const mic = await openMicrophone();
      streamRef.current = mic;
      setStream(mic);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open the microphone');
      setState('error');
      return;
    }
    await listen();
  }, [listen, releaseAll]);

  const listenAgain = useCallback(() => {
    if (!streamRef.current) {
      start();
      return;
    }
    listen();
  }, [listen, start]);

  const finish = useCallback(() => {
    releaseAll();
    setState('done');
  }, [releaseAll]);

  const hangUp = useCallback(() => {
    releaseAll();
    setError(null);
    setState('idle');
  }, [releaseAll]);

  const toggleMute = useCallback(() => {
    const tracks = streamRef.current?.getAudioTracks() ?? [];
    const next = !muted;
    tracks.forEach((t) => {
      t.enabled = !next;
    });
    setMuted(next);
    return next;
  }, [muted]);

  useEffect(() => () => releaseAll(), [releaseAll]);

  return { state, active, stream, durationSec, error, muted, start, listenAgain, finish, hangUp, toggleMute };
}
