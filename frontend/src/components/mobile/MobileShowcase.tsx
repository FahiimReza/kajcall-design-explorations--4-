import React, { useEffect, useRef, useState } from 'react';
import {
  Phone,
  PhoneOff,
  Delete,
  Mic,
  MicOff,
  Grid3X3,
  Volume2,
  RotateCcw,
  Send,
  ShieldCheck,
  CheckCheck,
  Play,
  Cpu,
  Radio,
  MapPin,
  MessageSquare,
  ArrowRight,
  Upload,
  Sparkles,
  Wifi,
} from 'lucide-react';
import { useAiHotlineCall } from '../../hooks/useAiHotlineCall';
import { AnimatePresence, motion } from 'motion/react';
import { AREA_BN, CALLER_SCRIPTS, CallerScript, DHAKA_AREAS, TRADE_BN } from '../../data/catalog';
import {
  fetchCall,
  replySms,
  simulateCall,
  transcribeAudio,
} from '../../services/kajcallApi';
import { ActiveRecording, RecordedVoice, micPermissionState, micSupport, startVoiceRecording } from '../../lib/audio';
import { MicLevelMeter } from '../MicLevelMeter';
import { KajCallTrade, LiveCallStatus, MobileScenario, ServiceHealth } from '../../types/kajcall';

/**
 * Real call status → highest pipeline tick the phones may animate to
 * (worker SMS appears at t ≥ 14, client confirmation at t ≥ 19).
 */
/** Idle phone content for a caller script — no job or worker until the backend creates a real call. */
function idleScenario(script: CallerScript): MobileScenario {
  return {
    id: script.id,
    label: script.label,
    area: script.area,
    areaBn: AREA_BN[script.area] || script.area,
    trade: script.trade,
    tradeBn: TRADE_BN[script.trade],
    jobCode: '—',
    workerName: '—',
    workerPhone: '',
    dailyWageBdt: 0,
    distanceBn: '—',
    etaBn: '—',
    urgencyBn: 'জরুরি! সময়: এখনই',
    callerLine: script.callerLine,
    workerSms: '',
    clientSms: '',
  };
}

const MOBILE_STATUS_CAP: Record<LiveCallStatus, number> = {
  LIVE: 12,
  NEEDS_REVIEW: 10,
  MATCHED: 13,
  SMS_DISPATCHED: 18,
  COMPLETED: 19,
};
import { ServiceStatusBar } from '../ServiceStatusBar';
import {
  KAJ_SPRING,
  PANEL_ENTRY_VARIANTS,
  STAGGER_CONTAINER_VARIANTS,
  STAGGER_ITEM_VARIANTS,
  SubtlePulseDot,
  VIEW_SCALE_VARIANTS,
} from '../../lib/animations';

interface MobileShowcaseProps {
  health: ServiceHealth;
  checkingHealth: boolean;
  onRefreshHealth: () => void;
}

const DIAL_KEYS: Array<[string, string]> = [
  ['1', ''],
  ['2', 'ABC'],
  ['3', 'DEF'],
  ['4', 'GHI'],
  ['5', 'JKL'],
  ['6', 'MNO'],
  ['7', 'PQRS'],
  ['8', 'TUV'],
  ['9', 'WXYZ'],
  ['*', ''],
  ['0', '+'],
  ['#', ''],
];

const HOTLINE = '12724';

export const MobileShowcase: React.FC<MobileShowcaseProps> = ({
  health,
  checkingHealth,
  onRefreshHealth,
}) => {
  const [scenarioIdx, setScenarioIdx] = useState<number>(0);
  const [customMode, setCustomMode] = useState<boolean>(false);
  const [customInput, setCustomInput] = useState<string>(
    'ভাই বাথরুমের কল নষ্ট হয়ে গেছে, দ্রুত মিস্ত্রি পাঠান'
  );
  const [customArea, setCustomArea] = useState<string>('Dhanmondi');
  const [customMlNote, setCustomMlNote] = useState<string>('');
  const [processingCustom, setProcessingCustom] = useState<boolean>(false);
  /** Custom Voice: an in-progress mic recording (null when idle). */
  const [voiceRec, setVoiceRec] = useState<ActiveRecording | null>(null);
  const voiceRecRef = useRef<ActiveRecording | null>(null);
  const voiceStopTimerRef = useRef<number | null>(null);

  const [digits, setDigits] = useState<string>('');
  const [phase, setPhase] = useState<'dial' | 'live'>('dial');
  const [t, setT] = useState<number>(0);
  const [err, setErr] = useState<boolean>(false);
  /** Dialed 12724 while Spring Boot :8080 is offline. */
  const [offlineErr, setOfflineErr] = useState<boolean>(false);
  const [muted, setMuted] = useState<boolean>(false);
  const [speaker, setSpeaker] = useState<boolean>(false);

  const audioInputRef = useRef<HTMLInputElement | null>(null);

  // ---- Live AI call: dial 12724 → the AI answers, records, and dispatches on its own ----
  /** Set below once the pipeline helpers exist; the hook calls it with each finished caller turn. */
  const utteranceRef = useRef<(voice: RecordedVoice) => void>(() => undefined);
  const ai = useAiHotlineCall((voice) => utteranceRef.current(voice));
  const [liveMode, setLiveMode] = useState<boolean>(false);
  const [liveHeard, setLiveHeard] = useState<boolean>(false);
  const [liveNote, setLiveNote] = useState<string>('');
  const asrRetriesRef = useRef<number>(0);
  const liveCallActive = liveMode && ai.active;

  // ---- Real backend call (:8080 + PostgreSQL) driving the phone timeline ----
  const springLive = health.springBoot === 'live';
  /** True while the phones are following a real CallSession created on :8080. */
  const [backendMode, setBackendMode] = useState<boolean>(false);
  const [backendCallId, setBackendCallId] = useState<string | null>(null);
  const [backendStatus, setBackendStatus] = useState<LiveCallStatus | null>(null);
  const [backendNote, setBackendNote] = useState<string>('');

  /** Scenario rebuilt from the real backend call (job code, matched worker, real SMS). */
  const [liveScenario, setLiveScenario] = useState<MobileScenario | null>(null);

  const scenario: MobileScenario =
    liveScenario ?? idleScenario(CALLER_SCRIPTS[scenarioIdx]);

  // Poll the real call every 2 s while it is on screen.
  useEffect(() => {
    if (!backendMode || !backendCallId || phase !== 'live') return;
    let cancelled = false;
    const tickPoll = async () => {
      const c = await fetchCall(backendCallId);
      if (!cancelled && c) setBackendStatus(c.status);
    };
    tickPoll();
    const id = window.setInterval(tickPoll, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [backendMode, backendCallId, phase]);

  /**
   * Highest tick the timeline may reach. It only advances toward a real call's status
   * (or holds on a live WebRTC call); with no backend call it never runs on its own.
   */
  const backendCap: number | null = backendMode
    ? backendCallId && backendStatus
      ? MOBILE_STATUS_CAP[backendStatus]
      : 3 // request in flight: stay on "in call"
    : liveCallActive
    ? null
    : 0;

  useEffect(() => {
    if (phase !== 'live') return;
    if (t >= 19) return;
    if (backendCap !== null && t >= backendCap) return;
    if (liveCallActive) {
      // Hold on "calling…" until the mic is open (the AI answers at once), then hold
      // in-call until the caller's words have been transcribed by Whisper.
      const answered = ai.state !== 'connecting';
      if (!answered && t >= 2) return;
      if (answered && t < 3) {
        setT(3);
        return;
      }
      if (!liveHeard && t >= 3) return;
    }
    const timer = window.setInterval(() => {
      setT((prev) => (prev < 19 ? prev + 1 : prev));
    }, 700);
    return () => window.clearInterval(timer);
  }, [phase, t, liveCallActive, ai.state, liveHeard, backendCap]);

  const isDial = phase === 'dial';
  const isCalling = phase === 'live' && t < 3;
  const isInCall = phase === 'live' && t >= 3 && t < 19;
  const isMatched = phase === 'live' && t >= 19;
  const workerSmsArrived = phase === 'live' && t >= 14;

  const sec = liveCallActive ? ai.durationSec : Math.max(0, Math.round((t - 3) * 0.7));
  const timerStr = `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;

  const startLiveHotlineCall = () => {
    setLiveHeard(false);
    setLiveNote('');
    asrRetriesRef.current = 0;
    ai.start();
  };

  /**
   * Create a real CallSession via POST /api/calls/simulate (Spring Boot runs the
   * FastAPI classifier + guardrail, GBDT/HMM matching and worker SMS), then let
   * its polled status drive the phone timeline. Returns false when :8080 is offline.
   */
  const startBackendCall = async (
    transcriptText: string,
    area: string,
    base: MobileScenario | null,
    asrConfidence: number | null = null,
    language: string = 'auto'
  ): Promise<boolean> => {
    if (!springLive || !transcriptText.trim()) return false;
    setBackendMode(true);
    setBackendCallId(null);
    setBackendStatus(null);
    setBackendNote('Creating call on :8080…');
    const res = await simulateCall({
      transcript: transcriptText,
      area,
      urgent: true,
      asrConfidence,
      language,
      callerPhone: '01712-900412',
    });
    if (!res) {
      setBackendMode(false);
      setBackendNote('Spring Boot :8080 offline · call not placed');
      setPhase('dial');
      setT(0);
      return false;
    }
    const c = res.call;
    const mw = res.matchedWorkers[0];
    const cw = c.workers[0];
    const trade = c.trade as KajCallTrade;
    const tradeBn = TRADE_BN[trade] ?? c.trade;
    const areaBn = AREA_BN[area] || area;
    const name = mw?.name ?? cw?.name ?? base?.workerName ?? '—';
    const phone = mw?.phone ?? cw?.phone ?? base?.workerPhone ?? '';
    const wage = mw?.dailyWageBdt ?? cw?.dailyWageBdt ?? base?.dailyWageBdt ?? 0;
    const dist = mw?.distanceKm ?? cw?.distanceKm ?? 1;
    const eta = mw?.etaMin ?? cw?.etaMin ?? 10;
    setLiveScenario({
      id: base ? `${base.id}-live` : 'custom-live',
      label: base ? base.label : `${c.trade} · ${area}`,
      area,
      areaBn,
      trade,
      tradeBn,
      jobCode: c.jobId,
      workerName: name,
      workerPhone: phone,
      dailyWageBdt: wage,
      distanceBn: `${dist} কিমি`,
      etaBn: `${eta} মিনিটে`,
      urgencyBn: 'জরুরি! সময়: এখনই',
      callerLine: transcriptText,
      workerSms: res.smsPreview ?? '',
      // Replaced by the real client SMS when the worker's YES is accepted.
      clientSms: `কাজকল: ${tradeBn} ${name} আপনার কাজ নিয়েছেন। ফোন: ${phone}। দৈনিক ৳${wage}, প্রায় ${eta} মিনিটে পৌঁছাবেন।`,
    });
    setBackendCallId(c.id);
    setBackendStatus(c.status);
    setBackendNote(
      `${c.id} · ${c.jobId} · ${c.trade} ${c.confidence}% · ${c.status}${
        c.status === 'NEEDS_REVIEW' ? ' · held for operator (Admin Monitor)' : ''
      }`
    );
    return true;
  };

  const handlePressKey = (key: string) => {
    if (phase !== 'dial') return;
    if (digits.length >= 11) return;
    setDigits((prev) => prev + key);
    setErr(false);
    setOfflineErr(false);
  };

  const hotlineOffline = !springLive && !liveMode;

  const handleCall = () => {
    if (digits === HOTLINE && hotlineOffline) {
      setOfflineErr(true);
      return;
    }
    if (digits === HOTLINE) {
      setOfflineErr(false);
      setPhase('live');
      setT(0);
      setErr(false);
      if (liveMode) startLiveHotlineCall();
      else startBackendCall(scenario.callerLine, scenario.area, scenario);
    } else if (digits.length > 0) {
      setErr(true);
    }
  };

  const handleQuickStart = () => {
    setDigits(HOTLINE);
    if (hotlineOffline) {
      setOfflineErr(true);
      return;
    }
    setOfflineErr(false);
    setPhase('live');
    setT(0);
    setErr(false);
    if (liveMode) startLiveHotlineCall();
    else startBackendCall(scenario.callerLine, scenario.area, scenario);
  };

  const handleReset = () => {
    if (ai.active) ai.hangUp();
    setBackendMode(false);
    setBackendCallId(null);
    setBackendStatus(null);
    setBackendNote('');
    setLiveScenario(null);
    setLiveHeard(false);
    setPhase('dial');
    setT(0);
    setDigits('');
    setErr(false);
    setMuted(false);
    setSpeaker(false);
  };

  const handleToggleMute = () => {
    // In a live call this really disables the mic track (track.enabled = false).
    if (liveCallActive) setMuted(ai.toggleMute());
    else setMuted((m) => !m);
  };

  const handleToggleSpeaker = () => {
    setSpeaker((s) => !s);
  };

  /**
   * One finished caller turn (the AI detected the caller stopped talking):
   * Whisper :8001 → POST /api/calls/simulate :8080 → pipeline + Admin Monitor.
   * If Whisper finds no words, the AI simply listens again (up to 2 more times).
   */
  const handleCallerTurn = async (voice: RecordedVoice) => {
    setLiveNote(`Heard ${(voice.durationMs / 1000).toFixed(1)} s · transcribing via :8001 Whisper…`);
    const asr = await transcribeAudio(voice.blob, 'bn');
    if (!asr.ok) {
      if (asrRetriesRef.current < 2) {
        asrRetriesRef.current += 1;
        setLiveNote(`${asr.message} — please say it again, I'm listening…`);
        ai.listenAgain();
      } else {
        setLiveNote(`ASR: ${asr.message}`);
        ai.finish();
      }
      return;
    }
    setCustomInput(asr.data.transcript);
    setLiveNote(`Heard (${asr.data.confidence}%, ${asr.data.language}): “${asr.data.transcript}”`);
    ai.finish();
    const placed = await runCustomCallPipeline(asr.data.transcript, {
      keepCall: true,
      asrConfidence: asr.data.confidence / 100,
      language: asr.data.language,
    });
    if (!placed) setLiveNote('Call not placed · Spring Boot :8080 offline');
    setLiveHeard(true);
  };
  utteranceRef.current = (voice) => {
    void handleCallerTurn(voice);
  };

  const handleWorkerReplyYes = async () => {
    if (backendMode && backendCallId && scenario.workerPhone) {
      // Real SMS handshake: POST /api/sms/reply "YES J-xxxx" from the matched worker.
      const res = await replySms(scenario.workerPhone, `YES ${scenario.jobCode}`);
      if (res?.accepted) {
        const clientSms = res.clientSms;
        if (clientSms) setLiveScenario((s) => (s ? { ...s, clientSms } : s));
        setBackendStatus('COMPLETED');
        setBackendNote(`${backendCallId} · ${scenario.jobCode} · ${scenario.workerName} replied YES · COMPLETED`);
        setT(19);
      } else {
        setBackendNote(`YES not accepted · ${res?.reason ?? ':8080 unreachable'}`);
      }
      return;
    }
  };

  const runCustomCallPipeline = async (
    transcriptText: string,
    opts: { keepCall?: boolean; asrConfidence?: number | null; language?: string } = {}
  ): Promise<boolean> => {
    if (!transcriptText.trim()) {
      if (opts.keepCall) setLiveHeard(true);
      return false;
    }
    setProcessingCustom(true);
    const ok = await startBackendCall(transcriptText, customArea, null, opts.asrConfidence ?? null, opts.language ?? 'auto');
    setProcessingCustom(false);
    if (!ok) {
      setCustomMlNote('Call not placed · Spring Boot :8080 offline');
      return false;
    }
    setCustomMlNote('');
    if (opts.keepCall) {
      // Live WebRTC call stays up; the pipeline continues from "ML trade" on real status.
      setT((prev) => Math.max(prev, 8));
    } else {
      setDigits(HOTLINE);
      setPhase('live');
      setT(0);
    }
    return true;
  };

  /** Audio → Whisper (:8001) → POST /api/calls/simulate (:8080) → phones + pipeline nodes. */
  const transcribeAndDial = async (blob: Blob, label: string) => {
    setProcessingCustom(true);
    setCustomMlNote(`Transcribing ${label} via :8001 Whisper…`);
    const asr = await transcribeAudio(blob, 'bn');
    if (!asr.ok) {
      setProcessingCustom(false);
      setCustomMlNote(`ASR: ${asr.message}`);
      return;
    }
    setCustomInput(asr.data.transcript);
    setCustomMlNote(`Heard (${asr.data.confidence}%): “${asr.data.transcript}” · placing call…`);
    const placed = await runCustomCallPipeline(asr.data.transcript, {
      asrConfidence: asr.data.confidence / 100,
      language: asr.data.language,
    });
    if (placed) setCustomMlNote(`Heard (${asr.data.confidence}%): “${asr.data.transcript}”`);
  };

  const handleCustomAudioFile = async (file: File) => {
    await transcribeAndDial(file, `${file.name} (${Math.round(file.size / 1024)} KB)`);
  };

  const clearVoiceTimer = () => {
    if (voiceStopTimerRef.current) window.clearTimeout(voiceStopTimerRef.current);
    voiceStopTimerRef.current = null;
  };

  const stopCustomVoice = async () => {
    const rec = voiceRecRef.current;
    if (!rec) return;
    clearVoiceTimer();
    voiceRecRef.current = null;
    setVoiceRec(null);
    try {
      const voice = await rec.stop();
      await transcribeAndDial(voice.blob, `${(voice.durationMs / 1000).toFixed(1)} s ${voice.mimeType.split(';')[0]}`);
    } catch (e) {
      setCustomMlNote(e instanceof Error ? e.message : 'Recording failed');
    }
  };

  /** Record Voice: click to start (mic level shows live), click again — or 20 s — to send to Whisper. */
  const handleCustomVoiceToggle = async () => {
    if (voiceRecRef.current) {
      await stopCustomVoice();
      return;
    }
    try {
      const rec = await startVoiceRecording();
      voiceRecRef.current = rec;
      setVoiceRec(rec);
      setCustomMlNote('Recording… speak your request in Bangla / Banglish / English, then press Stop & Send.');
      voiceStopTimerRef.current = window.setTimeout(() => {
        stopCustomVoice();
      }, 20000);
    } catch (e) {
      setCustomMlNote(e instanceof Error ? e.message : 'Could not start the microphone');
    }
  };

  // Release the mic if the screen unmounts mid-recording.
  useEffect(
    () => () => {
      clearVoiceTimer();
      voiceRecRef.current?.cancel();
    },
    []
  );

  // Surface mic problems up front (insecure LAN origin / permission already denied).
  useEffect(() => {
    if (!customMode && !liveMode) return;
    const support = micSupport();
    if (!support.ok) {
      (liveMode ? setLiveNote : setCustomMlNote)(support.reason);
      return;
    }
    micPermissionState().then((state) => {
      if (state === 'denied') {
        (liveMode ? setLiveNote : setCustomMlNote)(
          'Microphone permission is blocked for this site — allow it via the address-bar lock icon, then reload.'
        );
      }
    });
  }, [customMode, liveMode]);

  const fontStyle: React.CSSProperties = {
    fontFamily: "'DM Sans', 'Hind Siliguri', sans-serif",
  };

  const displayFontStyle: React.CSSProperties = {
    fontFamily: "'Outfit', 'Hind Siliguri', sans-serif",
  };

  const phoneStateKey = isDial ? 'dial' : isCalling ? 'calling' : isInCall ? 'incall' : 'matched';

  const renderCallerPhone = () => (
    <motion.div
      variants={PANEL_ENTRY_VARIANTS}
      initial="initial"
      animate="animate"
      className="w-[340px] sm:w-[356px] h-[720px] rounded-[46px] border-[8px] flex flex-col overflow-hidden relative shrink-0 shadow-xl bg-[#101413] border-[#25302B] text-[#EDF3F0]"
    >
      <div className="pt-3 pb-1 flex justify-center shrink-0">
        <div className="w-20 h-1.5 rounded-full bg-white/15" />
      </div>

      <AnimatePresence mode="wait">
        {isDial && (
          <motion.div
            key={phoneStateKey}
            variants={VIEW_SCALE_VARIANTS}
            initial="initial"
            animate="animate"
            exit="exit"
            className="flex-1 flex flex-col px-6 pt-4 pb-6"
          >
          <div className="flex-1 flex flex-col items-center justify-end pb-5 gap-1.5 min-h-0">
            <div className="h-5 text-xs font-semibold text-emerald-400">
              {digits === HOTLINE ? 'কাজ কল হটলাইন · KajCall' : ''}
            </div>
            <div
              className={`font-semibold tracking-wider text-center min-h-[44px] tabular-nums break-all ${
                digits.length > 8 ? 'text-3xl' : 'text-4xl'
              }`}
              style={displayFontStyle}
            >
              {digits || ' '}
            </div>
            <div
              className={`min-h-[20px] text-xs font-medium text-center ${
                err || offlineErr ? 'text-rose-500' : 'text-slate-400'
              }`}
            >
              {offlineErr
                ? 'সার্ভার অফলাইন · KajCall :8080 offline'
                : err
                ? 'নম্বরটি চালু নেই। 12724 ডায়াল করুন'
                : digits
                ? ''
                : 'ডায়াল করুন 12724'}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-x-4 gap-y-3 justify-items-center">
            {DIAL_KEYS.map(([num, sub]) => (
              <button
                key={num}
                onClick={() => handlePressKey(num)}
                aria-label={`Dial ${num}`}
                className="w-[72px] h-[72px] rounded-full flex flex-col items-center justify-center transition-transform active:scale-95 cursor-pointer bg-[#222B27] hover:bg-[#2B3732] text-[#EDF3F0]"
              >
                <span className="text-2xl font-semibold leading-none tabular-nums">{num}</span>
                <span className="text-[9px] font-semibold tracking-widest mt-1 min-h-[11px] text-slate-400">
                  {sub}
                </span>
              </button>
            ))}
          </div>

          <div className="grid grid-cols-3 gap-4 justify-items-center items-center mt-4">
            <button
              onClick={() => {
                setDigits(HOTLINE);
                setErr(false);
              }}
              className="text-xs font-semibold px-2.5 py-1.5 rounded-lg cursor-pointer whitespace-nowrap text-emerald-300 bg-emerald-950/60 hover:bg-emerald-900/60"
            >
              Fill 12724
            </button>

            <button
              onClick={handleCall}
              aria-label="Start call"
              className="w-[72px] h-[72px] rounded-full bg-[#16A34A] hover:bg-[#15803D] text-white grid place-items-center transition-transform active:scale-95 cursor-pointer shadow-md"
            >
              <Phone className="w-7 h-7 fill-current" />
            </button>

            <button
              onClick={() => {
                setDigits((prev) => prev.slice(0, -1));
                setErr(false);
              }}
              aria-label="Delete digit"
              className="w-12 h-12 rounded-full grid place-items-center cursor-pointer text-slate-400 hover:bg-white/10"
            >
              <Delete className="w-6 h-6" />
            </button>
          </div>
        </motion.div>
        )}

        {isCalling && (
          <motion.div
            key={phoneStateKey}
            variants={VIEW_SCALE_VARIANTS}
            initial="initial"
            animate="animate"
            exit="exit"
            className="flex-1 flex flex-col items-center px-6 pt-14 pb-9"
          >
          <div className="relative w-28 h-28 mt-4">
            <div
              className="absolute inset-0 rounded-full border-2 border-emerald-500"
              style={{ animation: 'kaj-ring 1.6s ease-out infinite' }}
            />
            <div
              className="absolute inset-0 rounded-full border-2 border-emerald-500"
              style={{ animation: 'kaj-ring 1.6s ease-out 0.8s infinite' }}
            />
            <div className="absolute inset-0 rounded-full bg-[#00604A] grid place-items-center">
              <div className="w-9 h-9 rounded-full bg-[#D7263D]" />
            </div>
          </div>

          <div className="mt-8 text-2xl font-bold">কাজ কল হটলাইন</div>
          <div className="mt-1 text-base font-mono tracking-widest tabular-nums text-slate-400">
            12724
          </div>
          <div className="mt-4 text-sm font-semibold text-emerald-400">
            কল হচ্ছে…
          </div>
          {liveCallActive && (
            <div className="mt-3 text-[11px] font-mono text-center text-sky-300 flex items-center justify-center gap-1.5">
              <Wifi className="w-3.5 h-3.5" />
              {ai.state === 'error' ? ai.error : 'Connecting to KajCall AI · allow the microphone'}
            </div>
          )}

          <button
            onClick={handleReset}
            aria-label="Cancel call"
            className="mt-auto w-[68px] h-[68px] rounded-full bg-[#D7263D] hover:bg-rose-700 text-white grid place-items-center cursor-pointer"
          >
            <PhoneOff className="w-6 h-6" />
          </button>
        </motion.div>
        )}

        {isInCall && (
          <motion.div
            key={phoneStateKey}
            variants={VIEW_SCALE_VARIANTS}
            initial="initial"
            animate="animate"
            exit="exit"
            className="flex-1 flex flex-col items-center px-6 pt-12 pb-8"
          >
          <div className="text-center">
            <div className="text-2xl font-bold">কাজ কল হটলাইন</div>
            <div className="mt-1 text-base font-mono tabular-nums text-slate-400">
              {timerStr}
            </div>
          </div>

          <div className="relative w-28 h-28 mt-14">
            <div
              className="absolute inset-0 rounded-full border-2 border-emerald-500"
              style={{ animation: 'kaj-ring 1.8s ease-out infinite' }}
            />
            <div
              className="absolute inset-0 rounded-full border-2 border-emerald-500"
              style={{ animation: 'kaj-ring 1.8s ease-out 0.9s infinite' }}
            />
            <div className="absolute inset-0 rounded-full bg-[#00604A] grid place-items-center">
              <div className="w-9 h-9 rounded-full bg-[#D7263D]" />
            </div>
          </div>

          {liveCallActive && (
            <div className="mt-4 flex flex-col items-center gap-2">
              {ai.stream && <MicLevelMeter stream={ai.stream} label={muted ? 'MIC MUTED' : 'MIC'} />}
            </div>
          )}

          <div className="mt-6 text-xs text-center px-4 text-slate-400">
            {liveCallActive && !liveHeard
              ? ai.state === 'error'
                ? ai.error
                : ai.state === 'speaking'
                ? 'শুনছি… বলা শেষ হলে একটু থামুন (pause when done)'
                : ai.state === 'processing' || ai.state === 'done'
                ? 'Got it — sending to Whisper ASR…'
                : 'কাজ কল AI: আপনার কী সমস্যা, কোথায়? বলুন… (tell us what you need)'
              : t < 13
              ? 'Voice AI listening in Bangla / Banglish…'
              : 'Matching nearest verified worker…'}
          </div>

          <div className="mt-auto grid grid-cols-3 gap-4 w-full justify-items-center">
            <button
              onClick={handleToggleMute}
              className="flex flex-col items-center gap-1.5 text-xs cursor-pointer"
            >
              <span
                className={`w-14 h-14 rounded-full grid place-items-center transition-colors ${
                  muted ? 'bg-emerald-700 text-white' : 'bg-[#222B27] text-slate-200'
                }`}
              >
                {muted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
              </span>
              <span className="text-slate-400">Mute</span>
            </button>

            {liveCallActive ? (
              <button
                onClick={() => {
                  asrRetriesRef.current = 0;
                  setLiveNote('');
                  ai.listenAgain();
                }}
                disabled={ai.state !== 'error' || liveHeard}
                aria-label={ai.state === 'error' ? 'Listen again' : 'AI is listening'}
                className="flex flex-col items-center gap-1.5 text-xs cursor-pointer disabled:cursor-default"
              >
                <span
                  className={`w-14 h-14 rounded-full grid place-items-center transition-colors ${
                    ai.state === 'speaking'
                      ? 'bg-sky-600 text-white'
                      : ai.state === 'error'
                      ? 'bg-rose-600/80 text-white'
                      : 'bg-[#222B27] text-sky-300'
                  }`}
                >
                  <Sparkles
                    className={`w-5 h-5 ${
                      ai.state === 'listening' || ai.state === 'speaking' || ai.state === 'processing' ? 'animate-pulse' : ''
                    }`}
                  />
                </span>
                <span className="text-slate-400">
                  {liveHeard || ai.state === 'done'
                    ? 'Sent'
                    : ai.state === 'error'
                    ? 'Listen again'
                    : ai.state === 'speaking'
                    ? 'Hearing you'
                    : ai.state === 'processing'
                    ? 'Sending'
                    : 'AI listening'}
                </span>
              </button>
            ) : (
              <div className="flex flex-col items-center gap-1.5 text-xs opacity-70">
                <span className="w-14 h-14 rounded-full grid place-items-center bg-[#222B27] text-slate-200">
                  <Grid3X3 className="w-5 h-5" />
                </span>
                <span className="text-slate-400">Keypad</span>
              </div>
            )}

            <button
              onClick={handleToggleSpeaker}
              className="flex flex-col items-center gap-1.5 text-xs cursor-pointer"
            >
              <span
                className={`w-14 h-14 rounded-full grid place-items-center transition-colors ${
                  speaker ? 'bg-emerald-700 text-white' : 'bg-[#222B27] text-slate-200'
                }`}
              >
                <Volume2 className="w-5 h-5" />
              </span>
              <span className="text-slate-400">Speaker</span>
            </button>
          </div>

          <button
            onClick={handleReset}
            aria-label="End call"
            className="mt-6 w-[68px] h-[68px] rounded-full bg-[#D7263D] hover:bg-rose-700 text-white grid place-items-center cursor-pointer"
          >
            <PhoneOff className="w-6 h-6" />
          </button>
        </motion.div>
        )}

        {isMatched && (
          <motion.div
            key={phoneStateKey}
            variants={VIEW_SCALE_VARIANTS}
            initial="initial"
            animate="animate"
            exit="exit"
            className="flex-1 flex flex-col items-center px-5 pt-12 pb-6 bg-gradient-to-b from-[#0E2920] to-[#101413] text-white"
          >
          <div className="text-sm font-medium text-emerald-200/80">
            {new Date().toLocaleDateString('bn-BD', { weekday: 'long', day: 'numeric', month: 'long' })}
          </div>
          <div className="text-6xl font-bold tracking-tight mt-1 tabular-nums" style={displayFontStyle}>
            {new Date().toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit' })}
          </div>

          <div className="w-full mt-10 rounded-2xl p-4 border shadow-lg bg-[#EDF3F0] border-white/20 text-[#1C2B25]">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
              <div className="flex items-center gap-2">
                <span className="w-5 h-5 rounded-md bg-[#00604A] grid place-items-center">
                  <span className="w-2 h-2 rounded-full bg-[#D7263D]" />
                </span>
                <span className="text-slate-900 font-bold">KajCall SMS</span>
              </div>
              <span>এখন</span>
            </div>

            <p className="mt-2.5 text-base font-medium leading-relaxed text-slate-900">
              {scenario.clientSms}
            </p>
          </div>

          <button
            onClick={handleReset}
            className="mt-6 px-4 py-2 rounded-lg text-xs font-semibold border cursor-pointer transition-colors border-white/20 bg-white/10 text-white hover:bg-white/15"
          >
            Dial another call
          </button>

          <div className="mt-auto w-28 h-1 rounded-full bg-current opacity-30" />
        </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );

  const renderWorkerSmartphone = () => (
    <motion.div
      variants={PANEL_ENTRY_VARIANTS}
      initial="initial"
      animate="animate"
      className="w-[340px] sm:w-[356px] h-[720px] rounded-[46px] border-[8px] flex flex-col overflow-hidden shrink-0 shadow-xl bg-[#151B1E] border-[#25302B] text-slate-100"
    >
      <div className="px-5 pt-6 pb-4 border-b border-current/10 flex items-center gap-3">
        <div className="w-10 h-10 rounded-full bg-[#00604A] grid place-items-center shrink-0">
          <div className="w-3.5 h-3.5 rounded-full bg-[#D7263D]" />
        </div>
        <div className="min-w-0">
          <div className="font-bold text-base">KajCall</div>
          <div className="text-xs opacity-65">SMS · কর্মীর ফোন · Worker Handset</div>
        </div>
      </div>

      <div className="flex-1 p-5 flex flex-col">
        <AnimatePresence mode="wait">
          {!workerSmsArrived || !scenario.workerSms ? (
            <motion.div
              key="waiting-sms"
              variants={PANEL_ENTRY_VARIANTS}
              initial="initial"
              animate="animate"
              exit="exit"
              className="my-auto text-center space-y-2 opacity-60"
            >
              <div className="flex justify-center mb-2">
                <SubtlePulseDot active colorClass="bg-sky-400" sizeClass="w-2.5 h-2.5" />
              </div>
              <div className="text-sm font-semibold">Waiting for caller voice request…</div>
              <div className="text-xs">Worker receives 1 plain-text SMS once ML matches trade.</div>
            </motion.div>
          ) : (
            <motion.div
              key={`sms-arrived-${scenario.jobCode}`}
              variants={PANEL_ENTRY_VARIANTS}
              initial="initial"
              animate="animate"
              exit="exit"
            >
              <div className="rounded-2xl rounded-bl-sm p-4 text-base leading-relaxed border bg-[#1D2529] border-[#2A353B] text-slate-100">
                {scenario.workerSms}
              </div>
              <div className="mt-2 text-xs opacity-60 font-mono tabular-nums">
                1 SMS · Unicode · {scenario.workerSms.length} chars · ৳{scenario.dailyWageBdt}/day
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <div className="mt-auto space-y-3">
          {isMatched ? (
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 6 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              transition={KAJ_SPRING}
              className="flex flex-col items-end gap-1.5"
            >
              <div className="bg-[#00604A] text-white rounded-2xl rounded-br-sm px-4 py-2.5 font-mono text-sm font-bold">
                YES {scenario.jobCode}
              </div>
              <div className="flex items-center gap-1 text-xs font-semibold text-emerald-400">
                <CheckCheck className="w-3.5 h-3.5" />
                <span>পৌঁছেছে · Accepted</span>
              </div>
            </motion.div>
          ) : workerSmsArrived ? (
            <motion.button
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              whileTap={{ scale: 0.97 }}
              onClick={handleWorkerReplyYes}
              className="w-full min-h-[46px] px-4 rounded-xl bg-[#00604A] hover:bg-emerald-900 text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors shadow-md"
            >
              <Send className="w-4 h-4" />
              Tap to Reply: YES {scenario.jobCode}
            </motion.button>
          ) : null}

          <div className="p-3 rounded-xl text-xs leading-relaxed flex items-start gap-2 bg-emerald-950/40 text-emerald-200">
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
            <span>ক্লায়েন্টের নম্বর শুধু আপনি রাজি হলেই পাঠানো হয়।</span>
          </div>
        </div>
      </div>
    </motion.div>
  );

  const renderScenarioBar = () => (
    <div className="bg-[#12161F] border border-[#222938] rounded-xl px-5 py-3.5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
            Scenario
          </span>
          <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg border bg-[#090C0E] border-[#1F292E]">
            {CALLER_SCRIPTS.map((sc, idx) => (
              <button
                key={sc.id}
                onClick={() => {
                  setCustomMode(false);
                  setScenarioIdx(idx);
                  handleReset();
                }}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  !customMode && scenarioIdx === idx
                    ? 'bg-emerald-500 text-slate-950'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {sc.label}
              </button>
            ))}
            <button
              onClick={() => setCustomMode(true)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors flex items-center gap-1.5 ${
                customMode
                  ? 'bg-sky-500 text-slate-950'
                  : 'text-sky-300 hover:text-white'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              Custom Voice / ML Call
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              if (liveMode && ai.active) handleReset();
              setLiveMode((v) => !v);
            }}
            aria-pressed={liveMode}
            className={`min-h-[38px] px-3 rounded-lg border text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              liveMode
                ? 'border-sky-400 bg-sky-500/15 text-sky-200'
                : 'border-[#253038] text-slate-300 hover:bg-white/5'
            }`}
          >
            <Wifi className="w-3.5 h-3.5" />
            Live AI Call {liveMode ? 'ON' : 'OFF'}
          </button>

          <button
            onClick={handleQuickStart}
            className="min-h-[38px] px-3.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors bg-emerald-500 text-slate-950 hover:bg-emerald-400"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            Auto-dial 12724
          </button>

          <button
            onClick={handleReset}
            className="min-h-[38px] px-3 rounded-lg border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors border-[#253038] text-slate-200 hover:bg-white/5"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>
        </div>
      </div>

      {customMode && (
        <div className="pt-3 border-t border-[#222938] grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-center">
          <input
            type="text"
            value={customInput}
            onChange={(e) => setCustomInput(e.target.value)}
            placeholder="Speak or type Bangla/Banglish request..."
            className="lg:col-span-4 min-h-[38px] px-3 rounded-lg border bg-[#090C0E] border-[#253038] text-xs text-white outline-none focus:border-sky-400"
          />
          <select
            value={customArea}
            onChange={(e) => setCustomArea(e.target.value)}
            className="lg:col-span-2 min-h-[38px] px-3 rounded-lg border bg-[#090C0E] border-[#253038] text-xs text-white"
          >
            {DHAKA_AREAS.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
          <input
            ref={audioInputRef}
            type="file"
            accept="audio/*,.wav,.mp3,.webm,.ogg,.oga,.m4a,.mp4,.flac"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleCustomAudioFile(f);
            }}
          />
          <button
            type="button"
            onClick={handleCustomVoiceToggle}
            disabled={processingCustom}
            aria-pressed={!!voiceRec}
            className={`lg:col-span-2 min-h-[38px] px-3 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 ${
              voiceRec
                ? 'border-rose-500 bg-rose-500/15 text-rose-200'
                : 'border-[#253038] bg-[#090C0E] hover:border-emerald-400 text-slate-200'
            }`}
          >
            {voiceRec ? <MicOff className="w-3.5 h-3.5 text-rose-300" /> : <Mic className="w-3.5 h-3.5 text-emerald-400" />}
            {voiceRec ? 'Stop & Send' : 'Record Voice'}
          </button>
          <button
            type="button"
            onClick={() => audioInputRef.current?.click()}
            disabled={processingCustom || !!voiceRec}
            className="lg:col-span-2 min-h-[38px] px-3 rounded-lg border border-[#253038] bg-[#090C0E] hover:border-sky-400 text-xs font-semibold text-slate-200 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <Upload className="w-3.5 h-3.5 text-sky-400" />
            Audio (:8001)
          </button>
          <button
            type="button"
            onClick={() => runCustomCallPipeline(customInput)}
            disabled={processingCustom}
            className="lg:col-span-2 min-h-[38px] px-3 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-bold cursor-pointer disabled:opacity-60"
          >
            {processingCustom ? 'Running ML…' : 'Dial with ML'}
          </button>
          {voiceRec && (
            <div className="lg:col-span-12 flex items-center gap-2 text-[11px] font-mono text-rose-200">
              <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
              REC
              <MicLevelMeter stream={voiceRec.stream} bars={18} />
            </div>
          )}
          {customMlNote && (
            <div
              className={`lg:col-span-12 text-[11px] font-mono ${
                /^(ASR:|Mic|Microphone|No |Recording is|Could not|This browser)/.test(customMlNote) ? 'text-rose-400' : 'text-emerald-400'
              }`}
            >
              {customMlNote}
            </div>
          )}
        </div>
      )}

      {backendNote && (
        <div className="pt-3 border-t border-[#222938] flex items-center gap-2 text-[11px] font-mono">
          <SubtlePulseDot
            active={backendMode && backendStatus !== 'COMPLETED'}
            colorClass={backendStatus === 'NEEDS_REVIEW' ? 'bg-amber-400' : backendMode ? 'bg-emerald-400' : 'bg-slate-500'}
          />
          <span className={backendStatus === 'NEEDS_REVIEW' ? 'text-amber-300' : 'text-emerald-400'}>
            Spring Boot :8080 · {backendNote}
          </span>
        </div>
      )}

      {liveMode && (
        <div className="pt-3 border-t border-[#222938] flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2 text-xs font-mono">
            <SubtlePulseDot
              active={ai.active}
              colorClass={
                ai.state === 'error'
                  ? 'bg-rose-500'
                  : ai.state === 'speaking'
                  ? 'bg-sky-400'
                  : ai.active
                  ? 'bg-emerald-400'
                  : 'bg-slate-500'
              }
            />
            <span className={ai.active && ai.state !== 'error' ? 'text-emerald-400' : 'text-slate-300'}>
              {ai.active
                ? `AI CALL · ${ai.state.toUpperCase()}`
                : 'Dial 12724 — the AI answers, records while you talk and dispatches when you pause'}
            </span>
            {ai.active && <span className="text-slate-500 tabular-nums">{timerStr}</span>}
          </div>
          <button
            type="button"
            onClick={handleReset}
            disabled={!ai.active}
            className="ml-auto min-h-[38px] px-3 rounded-lg bg-[#D7263D] hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
            aria-label="Hang up live call"
          >
            <PhoneOff className="w-4 h-4" />
            Hang up
          </button>
          {(ai.error || liveNote) && (
            <div className={`w-full text-[11px] font-mono ${ai.state === 'error' ? 'text-rose-400' : 'text-emerald-400'}`}>
              {ai.state === 'error' ? ai.error : liveNote}
            </div>
          )}
        </div>
      )}
    </div>
  );

  const bridgeNodes = [
    {
      id: 'asr',
      title: '01 · Bangla ASR Node',
      sub: t >= 3 ? `“${scenario.callerLine.slice(0, 46)}…”` : 'Waiting for voice call on 12724',
      active: phase === 'live' && t >= 1 && t < 8,
      done: phase === 'live' && t >= 8,
      jump: 3,
      icon: Radio,
    },
    {
      id: 'ml',
      title: '02 · ML Trade + Area',
      sub:
        backendStatus === 'NEEDS_REVIEW' && t >= 8
          ? `${scenario.tradeBn} · low ML confidence · held for operator review`
          : t >= 8
          ? `${scenario.tradeBn} · ${scenario.areaBn} · ${scenario.urgencyBn}`
          : 'Extracts trade & urgency',
      active: phase === 'live' && t >= 7 && t < 12,
      done: phase === 'live' && t >= 12,
      jump: 8,
      icon: Cpu,
    },
    {
      id: 'match',
      title: '03 · 5 km Spatial Match',
      sub: t >= 12 ? `Ranked ${scenario.workerName} (${scenario.distanceBn})` : 'Filters verified local workers',
      active: phase === 'live' && t >= 11 && t < 15,
      done: phase === 'live' && t >= 15,
      jump: 12,
      icon: MapPin,
    },
    {
      id: 'sms',
      title: '04 · SMS Handshake',
      sub: isMatched ? 'Worker replied YES · Client SMS sent' : workerSmsArrived ? `Awaiting YES ${scenario.jobCode}` : 'Dispatches SMS alert',
      active: phase === 'live' && t >= 14 && t < 19,
      done: isMatched,
      jump: 15,
      icon: MessageSquare,
    },
  ];

  return (
    <div
      className="bg-[#0B0D12] text-[#EDF2F7] min-h-[calc(100vh-64px)] p-4 sm:p-6 lg:p-8"
      style={{
        ...fontStyle,
        backgroundImage: 'radial-gradient(#202737 1px, transparent 1px)',
        backgroundSize: '22px 22px',
      }}
    >
      <div className="max-w-[1400px] mx-auto space-y-6">
        <ServiceStatusBar
          health={health}
          checking={checkingHealth}
          onRefresh={onRefreshHealth}
        />

        {renderScenarioBar()}

        <div className="flex flex-col xl:flex-row items-center justify-center gap-6 py-2">
          {/* Left: Caller Smartphone */}
          <div className="flex flex-col items-center gap-2.5">
            {renderCallerPhone()}
            <span className="text-xs font-mono text-slate-400">
              INPUT NODE · Caller Hotline 12724
            </span>
          </div>

          {/* Center: Connected Processing Nodes */}
          <div className="w-full max-w-[320px] flex flex-col items-center">
            <div className="hidden xl:flex items-center gap-2 text-xs font-mono text-sky-400 mb-3">
              <span>Caller Voice</span>
              <ArrowRight className="w-4 h-4" />
              <span>Live Node Pipeline</span>
              <ArrowRight className="w-4 h-4" />
              <span>Worker SMS</span>
            </div>

            <motion.div
              variants={STAGGER_CONTAINER_VARIANTS}
              initial="hidden"
              animate="visible"
              className="w-full space-y-0"
            >
              {bridgeNodes.map((node, idx) => {
                const Icon = node.icon;
                return (
                  <React.Fragment key={node.id}>
                    <motion.button
                      variants={STAGGER_ITEM_VARIANTS}
                      whileHover={{ x: 2 }}
                      whileTap={{ scale: 0.99 }}
                      aria-label={node.title}
                      className={`w-full text-left rounded-xl border p-4 transition-colors cursor-pointer ${
                        node.done
                          ? 'bg-[#111D1A] border-emerald-500/70 text-white'
                          : node.active
                          ? 'bg-[#131C2B] border-sky-400 text-white ring-2 ring-sky-400/20'
                          : 'bg-[#12161F] border-[#222938] text-slate-400 hover:border-slate-500'
                      }`}
                    >
                      <div className="flex items-center justify-between text-xs font-mono">
                        <span className="flex items-center gap-2 font-bold">
                          <Icon
                            className={`w-4 h-4 ${
                              node.done
                                ? 'text-emerald-400'
                                : node.active
                                ? 'text-sky-400'
                                : 'text-slate-500'
                            }`}
                          />
                          {node.title}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1.5 text-[11px] ${
                            node.done
                              ? 'text-emerald-400'
                              : node.active
                              ? 'text-sky-400'
                              : 'text-slate-500'
                          }`}
                        >
                          {node.active && (
                            <SubtlePulseDot active colorClass="bg-sky-400" sizeClass="w-1.5 h-1.5" />
                          )}
                          {node.done ? 'DONE' : node.active ? 'RUNNING' : 'IDLE'}
                        </span>
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed opacity-85">
                        {node.sub}
                      </p>
                    </motion.button>

                    {idx < bridgeNodes.length - 1 && (
                      <div className="h-6 flex justify-center items-center">
                        <div
                          className={`w-0.5 h-full transition-colors ${
                            node.done ? 'bg-emerald-500' : 'bg-[#252E40]'
                          }`}
                        />
                      </div>
                    )}
                  </React.Fragment>
                );
              })}
            </motion.div>
          </div>

          {/* Right: Worker Handset */}
          <div className="flex flex-col items-center gap-2.5">
            {renderWorkerSmartphone()}
            <span className="text-xs font-mono text-slate-400">
              OUTPUT NODE · Worker SMS Reply
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
