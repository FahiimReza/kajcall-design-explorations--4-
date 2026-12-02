import { useCallback, useEffect, useRef, useState } from 'react';
import { BACKEND_BASE_URL } from '../services/kajcallApi';
import { ActiveRecording, RecordedVoice, openMicrophone, startVoiceRecording } from '../lib/audio';

/**
 * Free, peer-to-peer WebRTC voice calling for the KajCall dialer.
 *
 * Signaling goes over plain HTTP polling to Spring Boot (/api/webrtc/rooms/...),
 * media flows browser↔browser using Google's public STUN server. No Twilio,
 * no SIP trunk, no paid service.
 *
 *   caller  → POST /rooms                 (creates roomId, persisted as VoiceCallRoom)
 *           → POST /rooms/{id}/offer
 *   callee  → GET  /rooms/{id}?role=callee (reads offer)
 *           → POST /rooms/{id}/answer
 *   both    → POST /rooms/{id}/candidate   (trickle ICE)
 *           → GET  /rooms/{id}?role=me&candidateOffset=n (other side's ICE)
 *           → POST /rooms/{id}/hangup      (also sent via sendBeacon on page close)
 *
 * Remote ICE candidates are queued until setRemoteDescription() has completed
 * (pc.remoteDescription set), then flushed in order.
 */

export type WebRtcRole = 'caller' | 'callee';
export type WebRtcCallState =
  | 'idle'
  | 'requesting-mic'
  | 'waiting'
  | 'connecting'
  | 'connected'
  | 'ended'
  | 'error';

const ICE_SERVERS: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];
const POLL_MS = 700;

interface RoomState {
  roomId: string;
  status: string;
  offer: { type: RTCSdpType; sdp: string } | null;
  answer: { type: RTCSdpType; sdp: string } | null;
  candidates: Array<{ candidate: string; sdpMid: string | null; sdpMLineIndex: number | null; usernameFragment?: string }>;
  nextCandidateOffset: number;
  ended: boolean;
}

class RoomNotFoundError extends Error {}

const api = (path: string) => `${BACKEND_BASE_URL}/api/webrtc${path}`;

async function postJson<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(api(path), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 404) throw new RoomNotFoundError('Room not found');
  if (!res.ok) throw new Error(`Signaling ${path} → HTTP ${res.status}`);
  return res.json() as Promise<T>;
}

export type RecordClipResult = { ok: true; voice: RecordedVoice } | { ok: false; error: string };

export function useWebRtcVoiceCall() {
  const [state, setState] = useState<WebRtcCallState>('idle');
  const [roomId, setRoomId] = useState<string | null>(null);
  const [role, setRole] = useState<WebRtcRole | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [durationSec, setDurationSec] = useState(0);
  const [iceState, setIceState] = useState<string>('new');
  const [recording, setRecording] = useState(false);
  /** Remote audio exists but the browser blocked autoplay → needs a user tap (resumeAudio). */
  const [audioBlocked, setAudioBlocked] = useState(false);
  /** Local mic stream (for the input level meter). */
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const pollRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const candidateOffsetRef = useRef(0);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const answerSentRef = useRef(false);
  const roomRef = useRef<string | null>(null);
  const connectedOnceRef = useRef(false);

  const stopTimers = () => {
    if (pollRef.current) window.clearInterval(pollRef.current);
    if (timerRef.current) window.clearInterval(timerRef.current);
    pollRef.current = null;
    timerRef.current = null;
  };

  const teardown = useCallback((finalState: WebRtcCallState = 'ended') => {
    stopTimers();
    const pc = pcRef.current;
    if (pc) {
      pc.ontrack = null;
      pc.onicecandidate = null;
      pc.onconnectionstatechange = null;
      pc.oniceconnectionstatechange = null;
      pc.getSenders().forEach((s) => s.track?.stop());
      pc.close();
    }
    pcRef.current = null;
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    setLocalStream(null);
    remoteStreamRef.current = null;
    if (remoteAudioRef.current) {
      remoteAudioRef.current.pause();
      remoteAudioRef.current.srcObject = null;
    }
    pendingIceRef.current = [];
    answerSentRef.current = false;
    candidateOffsetRef.current = 0;
    connectedOnceRef.current = false;
    setAudioBlocked(false);
    setMuted(false);
    setState(finalState);
  }, []);

  /** Start (or retry) remote playback; browsers require a user gesture if autoplay was blocked. */
  const playRemote = useCallback(async () => {
    const el = remoteAudioRef.current;
    if (!el || !remoteStreamRef.current) return;
    if (el.srcObject !== remoteStreamRef.current) el.srcObject = remoteStreamRef.current;
    el.muted = false;
    try {
      await el.play();
      setAudioBlocked(false);
    } catch {
      setAudioBlocked(true);
    }
  }, []);

  const flushPendingIce = async (pc: RTCPeerConnection) => {
    if (!pc.remoteDescription) return; // never add ICE before setRemoteDescription completed
    const pending = pendingIceRef.current.splice(0);
    for (const c of pending) {
      try {
        await pc.addIceCandidate(c);
      } catch {
        /* stale/duplicate candidate — ignore */
      }
    }
  };

  const createPeer = useCallback(
    async (id: string, myRole: WebRtcRole) => {
      setState('requesting-mic');
      const local = await openMicrophone(); // throws a readable message (insecure origin, denied, busy…)
      localStreamRef.current = local;
      setLocalStream(local);

      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
      pcRef.current = pc;
      local.getTracks().forEach((track) => pc.addTrack(track, local));

      const remote = new MediaStream();
      remoteStreamRef.current = remote;
      pc.ontrack = (ev) => {
        const tracks = ev.streams[0]?.getTracks() ?? [ev.track];
        tracks.forEach((t) => {
          if (!remote.getTracks().includes(t)) remote.addTrack(t);
        });
        playRemote();
      };
      pc.onicecandidate = (ev) => {
        if (!ev.candidate) return;
        const c = ev.candidate.toJSON();
        postJson(`/rooms/${id}/candidate`, {
          role: myRole,
          candidate: c.candidate,
          sdpMid: c.sdpMid,
          sdpMLineIndex: c.sdpMLineIndex,
          usernameFragment: c.usernameFragment,
        }).catch(() => undefined);
      };
      pc.oniceconnectionstatechange = () => setIceState(pc.iceConnectionState);
      pc.onconnectionstatechange = () => {
        const cs = pc.connectionState;
        if (cs === 'connected') {
          connectedOnceRef.current = true;
          setError(null);
          setState('connected');
          playRemote();
          if (!timerRef.current) {
            const started = Date.now();
            timerRef.current = window.setInterval(() => setDurationSec(Math.round((Date.now() - started) / 1000)), 500);
          }
        } else if (cs === 'disconnected') {
          // Transient network blip: WebRTC usually recovers on its own.
          setError('Connection unstable · reconnecting…');
          setState('connecting');
        } else if (cs === 'failed') {
          setError('Peer connection failed (NAT/firewall). STUN-only calls need both devices on reachable networks.');
          setState('error');
        } else if (cs === 'connecting') {
          setState((s) => (s === 'connected' ? s : 'connecting'));
        }
      };
      return pc;
    },
    [playRemote]
  );

  const poll = useCallback(
    (id: string, myRole: WebRtcRole) => {
      let busy = false;
      const tick = async () => {
        if (busy) return;
        busy = true;
        try {
          const res = await fetch(api(`/rooms/${id}?role=${myRole}&candidateOffset=${candidateOffsetRef.current}`));
          if (res.status === 404) throw new RoomNotFoundError(`Room ${id} not found — check the code or ask the caller for a new link.`);
          if (!res.ok) throw new Error(`Signaling HTTP ${res.status}`);
          const room = (await res.json()) as RoomState;
          const pc = pcRef.current;
          if (!pc) return;
          if (room.ended) {
            if (!connectedOnceRef.current && myRole === 'callee') {
              setError(`Call ${id} has already ended.`);
              teardown('error');
            } else {
              teardown('ended');
            }
            return;
          }
          if (myRole === 'caller' && room.answer && !pc.remoteDescription) {
            await pc.setRemoteDescription(room.answer);
            setState((s) => (s === 'connected' ? s : 'connecting'));
          }
          if (myRole === 'callee' && room.offer && !pc.remoteDescription) {
            await pc.setRemoteDescription(room.offer);
          }
          if (myRole === 'callee' && pc.remoteDescription && !answerSentRef.current) {
            answerSentRef.current = true;
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            await postJson(`/rooms/${id}/answer`, { type: answer.type, sdp: answer.sdp, role: 'callee' });
            setState((s) => (s === 'connected' ? s : 'connecting'));
          }
          if (room.candidates.length > 0) {
            candidateOffsetRef.current = room.nextCandidateOffset;
            pendingIceRef.current.push(
              ...room.candidates.map((c) => ({
                candidate: c.candidate,
                sdpMid: c.sdpMid,
                sdpMLineIndex: c.sdpMLineIndex,
                usernameFragment: c.usernameFragment,
              }))
            );
          }
          await flushPendingIce(pc);
        } catch (e) {
          if (e instanceof RoomNotFoundError) {
            setError(e.message);
            teardown('error');
            return;
          }
          setError(e instanceof Error ? e.message : 'Signaling error');
        } finally {
          busy = false;
        }
      };
      tick();
      pollRef.current = window.setInterval(tick, POLL_MS);
    },
    [teardown]
  );

  /** Caller side (12724 dialer): creates a room and sends an SDP offer. */
  const startCall = useCallback(
    async (opts: { roomId?: string; jobCode?: string; callerPhone?: string } = {}) => {
      teardown('idle');
      setError(null);
      setDurationSec(0);
      try {
        const room = await postJson<{ roomId: string }>('/rooms', {
          roomId: opts.roomId,
          jobCode: opts.jobCode,
          callerPhone: opts.callerPhone,
        });
        const id = room.roomId;
        roomRef.current = id;
        setRoomId(id);
        setRole('caller');
        const pc = await createPeer(id, 'caller');
        const offer = await pc.createOffer({ offerToReceiveAudio: true });
        await pc.setLocalDescription(offer);
        await postJson(`/rooms/${id}/offer`, { type: offer.type, sdp: offer.sdp, role: 'caller' });
        setState('waiting');
        poll(id, 'caller');
        return id;
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not start call');
        const id = roomRef.current;
        if (id) postJson(`/rooms/${id}/hangup`).catch(() => undefined);
        teardown('error');
        return null;
      }
    },
    [createPeer, poll, teardown]
  );

  /** Callee side (operator / worker tab or phone): joins an existing room. */
  const joinCall = useCallback(
    async (id: string) => {
      const room = id.trim().toUpperCase();
      if (!room) return;
      teardown('idle');
      setError(null);
      setDurationSec(0);
      roomRef.current = room;
      setRoomId(room);
      setRole('callee');
      try {
        const res = await fetch(api(`/rooms/${room}?role=callee&candidateOffset=0`));
        if (res.status === 404) throw new RoomNotFoundError(`Room ${room} not found — check the code or ask the caller for a new link.`);
        await createPeer(room, 'callee');
        setState('waiting');
        poll(room, 'callee');
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not join call');
        teardown('error');
      }
    },
    [createPeer, poll, teardown]
  );

  const hangUp = useCallback(async () => {
    const id = roomRef.current;
    teardown('ended');
    if (id) await postJson(`/rooms/${id}/hangup`).catch(() => undefined);
  }, [teardown]);

  /** Really mutes the mic: toggles track.enabled on the live MediaStream. Returns the new muted state. */
  const toggleMute = useCallback((): boolean => {
    const stream = localStreamRef.current;
    if (!stream) return false;
    const next = !muted;
    stream.getAudioTracks().forEach((t) => (t.enabled = !next));
    setMuted(next);
    return next;
  }, [muted]);

  /** Speaker toggle doubles as the user gesture that unlocks blocked autoplay. */
  const setSpeakerVolume = useCallback(
    (loud: boolean) => {
      if (remoteAudioRef.current) remoteAudioRef.current.volume = loud ? 1 : 0.75;
      playRemote();
    },
    [playRemote]
  );

  const resumeAudio = useCallback(() => playRemote(), [playRemote]);

  /**
   * Record a clip for Whisper ASR. 'local' = my mic, 'remote' = the other party (never silently
   * swapped for my own mic), 'mix' = both via WebAudio.
   */
  const recordClip = useCallback(
    async (seconds = 6, source: 'local' | 'remote' | 'mix' = 'local'): Promise<RecordClipResult> => {
      const local = localStreamRef.current;
      const remote = remoteStreamRef.current;
      const remoteLive = !!remote && remote.getAudioTracks().some((t) => t.readyState === 'live');
      let stream: MediaStream | null = null;
      let ctx: AudioContext | null = null;
      if (source === 'local') {
        if (!local) return { ok: false, error: 'No local microphone stream (call not active).' };
        if (local.getAudioTracks().every((t) => !t.enabled)) return { ok: false, error: 'Your mic is muted — unmute to record.' };
        stream = local;
      } else if (source === 'remote') {
        if (!remoteLive) return { ok: false, error: 'No audio from the other party yet — wait until the call is connected.' };
        stream = remote;
      } else {
        if (!local) return { ok: false, error: 'No local microphone stream (call not active).' };
        ctx = new AudioContext();
        await ctx.resume().catch(() => undefined);
        const dest = ctx.createMediaStreamDestination();
        ctx.createMediaStreamSource(local).connect(dest);
        if (remoteLive && remote) ctx.createMediaStreamSource(remote).connect(dest);
        stream = dest.stream;
      }
      setRecording(true);
      try {
        const rec = await startVoiceRecording(stream);
        await new Promise((r) => window.setTimeout(r, seconds * 1000));
        const voice = await rec.stop();
        return { ok: true, voice };
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : 'Recording failed' };
      } finally {
        setRecording(false);
        ctx?.close().catch(() => undefined);
      }
    },
    []
  );

  /**
   * Start/stop call recording: begins capturing `source` and returns the live recording.
   * Call `stop()` (resolves the clip) or `cancel()` yourself — used by the explicit
   * "Record call / Stop & Send" control.
   */
  const startClip = useCallback(
    async (
      source: 'local' | 'remote' | 'mix' = 'local'
    ): Promise<{ ok: true; recording: ActiveRecording } | { ok: false; error: string }> => {
      const local = localStreamRef.current;
      const remote = remoteStreamRef.current;
      const remoteLive = !!remote && remote.getAudioTracks().some((t) => t.readyState === 'live');
      let stream: MediaStream | null = null;
      let ctx: AudioContext | null = null;
      if (source === 'local') {
        if (!local) return { ok: false, error: 'No local microphone stream (call not active).' };
        if (local.getAudioTracks().every((t) => !t.enabled)) return { ok: false, error: 'Your mic is muted — unmute to record.' };
        stream = local;
      } else if (source === 'remote') {
        if (!remoteLive || !remote) return { ok: false, error: 'No audio from the other party yet — wait until the call is connected.' };
        stream = remote;
      } else {
        if (!local) return { ok: false, error: 'No local microphone stream (call not active).' };
        ctx = new AudioContext();
        await ctx.resume().catch(() => undefined);
        const dest = ctx.createMediaStreamDestination();
        ctx.createMediaStreamSource(local).connect(dest);
        if (remoteLive && remote) ctx.createMediaStreamSource(remote).connect(dest);
        stream = dest.stream;
      }
      try {
        const rec = await startVoiceRecording(stream);
        setRecording(true);
        const done = () => {
          setRecording(false);
          ctx?.close().catch(() => undefined);
        };
        return {
          ok: true,
          recording: {
            ...rec,
            stop: () => rec.stop().finally(done),
            cancel: () => {
              rec.cancel();
              done();
            },
          },
        };
      } catch (e) {
        ctx?.close().catch(() => undefined);
        return { ok: false, error: e instanceof Error ? e.message : 'Recording failed' };
      }
    },
    []
  );

  // Hang up when the tab is closed / navigated away, and on unmount.
  useEffect(() => {
    const onPageHide = () => {
      const id = roomRef.current;
      if (pcRef.current && id) navigator.sendBeacon?.(api(`/rooms/${id}/hangup`));
    };
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      onPageHide();
      teardown('ended');
    };
  }, [teardown]);

  const active = state === 'requesting-mic' || state === 'waiting' || state === 'connecting' || state === 'connected';
  const shareUrl = roomId ? `${window.location.origin}${window.location.pathname}?room=${roomId}` : null;

  return {
    state,
    active,
    roomId,
    role,
    error,
    muted,
    durationSec,
    iceState,
    recording,
    audioBlocked,
    localStream,
    shareUrl,
    remoteAudioRef,
    startCall,
    joinCall,
    hangUp,
    toggleMute,
    setSpeakerVolume,
    resumeAudio,
    recordClip,
    startClip,
  };
}
