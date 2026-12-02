import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Pause,
  Play,
  RotateCcw,
  Search,
  MapPin,
  PhoneCall,
  Cpu,
  GitBranch,
  Radio,
  MessageSquare,
  UserCheck,
  ShieldAlert,
  Zap,
  Waves,
  Activity,
  Sparkles,
  Mic,
  Upload,
  Send,
  Plus,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { DHAKA_AREAS, STAGE_ENDS, STAGE_NAMES } from '../../data/catalog';
import {
  overrideCall,
  replySms,
  resetCallData,
  simulateCall,
  transcribeAudio,
} from '../../services/kajcallApi';
import { ActiveRecording, micSupport, startVoiceRecording } from '../../lib/audio';
import { MicLevelMeter } from '../MicLevelMeter';
import { useLiveOpsFeed } from '../../hooks/useLiveOpsFeed';
import { DHANMONDI, DispatchLeafletMap, RankedWorkerMarker } from './DispatchLeafletMap';
import {
  CallFilter,
  CallRecord,
  CallUiState,
  DispatchStrategy,
  KajCallTrade,
  LiveCallRecord,
  LiveCallStatus,
  ServiceHealth,
  StageState,
  WorkerCandidate,
  WorkerProfile,
} from '../../types/kajcall';
import { ServiceStatusBar } from '../ServiceStatusBar';
import {
  KAJ_SPRING,
  PANEL_ENTRY_VARIANTS,
  STAGGER_CONTAINER_VARIANTS,
  STAGGER_ITEM_VARIANTS,
  SubtlePulseDot,
} from '../../lib/animations';

interface AdminMonitorProps {
  health: ServiceHealth;
  checkingHealth: boolean;
  onRefreshHealth: () => void;
}

interface CustomEventLog {
  id: string;
  callId: string;
  msg: string;
  warn: boolean;
  createdAtTick: number;
  createdAtMs: number;
}

const AVAILABLE_TRADES = ['Painter', 'Mason', 'Plumber', 'Electrician', 'Carpenter', 'General Labor'];

/**
 * Real backend status → pipeline tick (STAGE_ENDS = [3, 9, 12, 16, 19, 24]).
 * The UI animates up to this tick but never past it, so stages only light up
 * once Spring Boot has actually reached them.
 */
const STATUS_TARGET_TICK: Record<LiveCallStatus, number> = {
  LIVE: 12, // 01 call · 02 ASR · 03 ML done → 04 match active
  NEEDS_REVIEW: 12, // held at 03 (halt) → operator queue
  MATCHED: 16, // 04 done → 05 SMS active
  SMS_DISPATCHED: 19, // 05 done → 06 awaiting YES
  COMPLETED: 24, // all six stages done
};

/** The concurrent-progress list and call pills show only the most recent calls. */
const MAX_VISIBLE_CALLS = 6;

/**
 * Overall progress per active stage (01 Call … 06 Connect). "Awaiting YES" (stage 06 active)
 * is pinned at 80 %; only a COMPLETED call (worker said YES) reaches 100 %.
 */
const STAGE_PROGRESS_PCT = [8, 22, 38, 52, 66, 80] as const;
const HALTED_PROGRESS_PCT = 38; // stopped at stage 03 (ML) waiting for the operator

/**
 * Strict status rules for rendering: COMPLETED counts only when a worker's YES was
 * accepted; otherwise the call is still awaiting YES (or matching).
 */
/**
 * The four user-facing call states. LIVE/MATCHED → live (moving through 01–05),
 * NEEDS_REVIEW → halt (operator queue), SMS_DISPATCHED → waiting (for a worker YES),
 * COMPLETED → done (YES confirmed).
 */
/**
 * State as the operator sees it right now. `POST /api/calls/simulate` finishes matching + SMS
 * within one request, so a new call is already SMS_DISPATCHED on its first poll; while its
 * pipeline is still animating through 01–05 it stays LIVE, and only becomes WAITING when it
 * reaches 06 "Awaiting YES" (t ≥ 19). Likewise HALT once it halts at 03 (t ≥ 12), DONE at t ≥ 24.
 * Never runs ahead of the real status (t is capped at the status target).
 */
function uiStateAt(status: LiveCallStatus, t: number): CallUiState {
  if (status === 'NEEDS_REVIEW') return t >= STAGE_ENDS[2] ? 'halt' : 'live';
  if (status === 'SMS_DISPATCHED') return t >= STAGE_ENDS[4] ? 'waiting' : 'live';
  if (status === 'COMPLETED') return t >= STAGE_ENDS[5] ? 'done' : t >= STAGE_ENDS[4] ? 'waiting' : 'live';
  return 'live';
}

const UI_STATE_LABEL: Record<CallUiState, string> = { live: 'LIVE', halt: 'HALT', waiting: 'WAITING', done: 'DONE' };
const UI_STATE_TEXT: Record<CallUiState, string> = {
  live: 'text-sky-300',
  halt: 'text-amber-400',
  waiting: 'text-violet-300',
  done: 'text-emerald-400',
};
const UI_STATE_BADGE: Record<CallUiState, string> = {
  live: 'border-sky-500/40 bg-sky-500/10 text-sky-300',
  halt: 'border-amber-500/50 bg-amber-500/10 text-amber-300',
  waiting: 'border-violet-400/40 bg-violet-500/10 text-violet-300',
  done: 'border-emerald-500/50 bg-emerald-500/10 text-emerald-300',
};

/** Placeholder so derived visuals never dereference undefined while there are no calls. */
const NO_CALL: CallRecord = {
  id: '—',
  jobId: '—',
  area: '—',
  phone: '',
  lang: 'Banglish',
  offset: 0,
  asrAccuracy: 0,
  lowConfidence: false,
  transcript: '',
  trade: '—',
  tradeAccent: '#64748B',
  confidence: 0,
  probabilities: [],
  cues: [],
  urgent: false,
  when: '—',
  qty: 0,
  poolFunnel: '—',
  acceptedCount: 0,
  workers: [],
};

function effectiveStatus(call: LiveCallRecord): LiveCallStatus {
  if (call.status === 'COMPLETED' && call.acceptedCount === 0) {
    return call.smsSentCount > 0 ? 'SMS_DISPATCHED' : 'MATCHED';
  }
  return call.status;
}

/**
 * Event Stream labels: turn raw backend model/source identifiers into compact names so the
 * narrow column doesn't wrap mid-identifier (e.g. "ml:banglishbert+tfidf_nb_ensemble").
 */
const MODEL_LABELS: Array<[RegExp, string]> = [
  [/ml:banglishbert\+tfidf_nb_ensemble/g, 'BanglishBERT + TF-IDF'],
  [/ml:banglishbert(?!\w)/g, 'BanglishBERT'],
  [/ml:tfidf_nb(?!\w)/g, 'TF-IDF NB'],
  [/ml:gbdt_dual_objective_ranker(?:[+-](?:balanced|fastest))?/g, 'GBDT Ranker'],
  [/gbdt_dual_objective_ranker/g, 'GBDT Ranker'],
  [/heuristic:(?:balanced|fastest)/g, 'heuristic ranking'],
  [/fallback:keywords/g, 'keyword classifier'],
  [/operator\+none/g, 'operator'],
  [/operator\+/g, 'operator + '],
  [/operator-override/g, 'operator override'],
  [/\bvia seed\b/g, 'via initial data'],
];

function formatEventMsg(msg: string): string {
  return MODEL_LABELS.reduce((out, [re, label]) => out.replace(re, label), msg);
}

/** Same projection the backend uses for ranked workers (client pin at 50 % / 53 %, ring ≈ 5 km). */
function radarProject(callLat: number, callLon: number, lat: number, lon: number): [number, number, number] {
  const eastKm = (lon - callLon) * 111.32 * Math.cos((callLat * Math.PI) / 180);
  const northKm = (lat - callLat) * 110.57;
  const x = Math.max(6, Math.min(94, 50 + (eastKm / 5) * 24));
  const y = Math.max(6, Math.min(94, 53 - (northKm / 5) * 30));
  return [x, y, Math.hypot(eastKm, northKm)];
}

function formatAge(sec: number): string {
  if (sec < 3) return 'now';
  if (sec < 60) return `${Math.round(sec)}s`;
  if (sec < 3600) return `${Math.round(sec / 60)}m`;
  return `${Math.round(sec / 3600)}h`;
}

function getStageState(call: CallRecord, stageIdx: number, t: number, isResolved: boolean): StageState {
  if (call.lowConfidence && !isResolved && t >= 12) {
    if (stageIdx === 2) return 'halt';
    if (stageIdx > 2) return 'lock';
  }
  if (t >= STAGE_ENDS[stageIdx]) return 'done';
  if (t >= (stageIdx > 0 ? STAGE_ENDS[stageIdx - 1] : 0)) return 'active';
  return 'idle';
}

function getStageSummary(
  call: CallRecord,
  stageIdx: number,
  st: StageState,
  t: number,
  effectiveTrade: string,
  effectiveConf: number,
  isResolved: boolean
): string {
  const words = call.transcript.split(' ');
  const n = words.length;
  const shown = t < 3 ? 0 : t >= 9 ? n : Math.min(n, Math.floor(((t - 3) / 6) * n) + 1);
  const acceptedNames = call.workers
    .slice(0, call.acceptedCount)
    .map((w) => w.name.split(' ')[0])
    .join(' + ');

  if (st === 'idle') return 'Queued';
  if (st === 'lock') return 'Paused';
  if (stageIdx === 0) return st === 'done' ? call.lang : 'Ringing';
  if (stageIdx === 1) return st === 'done' ? `${n} words · ${call.asrAccuracy}%` : `${shown}/${n} words`;
  if (stageIdx === 2) {
    if (st === 'halt') return `Low ${effectiveConf}% · Review`;
    if (st === 'done') return isResolved ? `${effectiveTrade} · Verified` : `${effectiveTrade} ${effectiveConf}%`;
    return 'Classifying';
  }
  if (stageIdx === 3) return st === 'done' ? `${call.workers.length} ranked · 5 km` : 'Searching';
  if (stageIdx === 4) return st === 'done' ? `${call.workers.length} SMS sent` : 'Sending SMS';
  return st === 'done' ? `${acceptedNames} YES` : 'Awaiting YES';
}

export const AdminMonitor: React.FC<AdminMonitorProps> = ({
  health,
  checkingHealth,
  onRefreshHealth,
}) => {
  /** Animation clock only: eases each call's pipeline toward its real backend stage. */
  const [tick, setTick] = useState<number>(0);
  const [paused, setPaused] = useState<boolean>(false);
  const [selectedId, setSelectedId] = useState<string>('');
  const [filter, setFilter] = useState<CallFilter>('live');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [strategy, setStrategy] = useState<DispatchStrategy>('balanced');
  const [selectedWorkerId, setSelectedWorkerId] = useState<string | null>(null);
  const [manualTradeChoice, setManualTradeChoice] = useState<Record<string, string>>({});
  const [customEvents, setCustomEvents] = useState<CustomEventLog[]>([]);
  const [activeNode, setActiveNode] = useState<string>('ml');
  const [nodeMode, setNodeMode] = useState<'concurrent' | 'single'>('concurrent');
  const [nodeAnim, setNodeAnim] = useState<'pulse' | 'laser' | 'orbit' | 'glide'>('pulse');

  // Live Call + ML (:8001) & Dispatch (:8080) Injector State
  const [injectorOpen, setInjectorOpen] = useState<boolean>(false);
  const [newTranscript, setNewTranscript] = useState<string>(
    'Bhai bathroom er tap bhenge pani porche, urgent ekjon mistri pathan'
  );
  const [newArea, setNewArea] = useState<string>('Banani');
  const [newUrgent, setNewUrgent] = useState<boolean>(true);
  const [injecting, setInjecting] = useState<boolean>(false);
  const [transcribingAudio, setTranscribingAudio] = useState<boolean>(false);
  const [recordingMic, setRecordingMic] = useState<boolean>(false);
  const [dispatchNotice, setDispatchNotice] = useState<string | null>(null);
  /** Injector mic recording (null when idle); auto-stops after 30 s. */
  const [micRec, setMicRec] = useState<ActiveRecording | null>(null);
  const micRecRef = useRef<ActiveRecording | null>(null);
  const micStopTimerRef = useRef<number | null>(null);
  /** Last ASR / mic problem shown inline in the injector (also logged to the Event Stream). */
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);

  // ---- Real backend state (:8080 + PostgreSQL), polled every 2 s ----------
  const feed = useLiveOpsFeed(2000, paused);
  const live = feed.live;
  /** Per-call animated tick, eased toward the tick of its real backend status. */
  const [displayT, setDisplayT] = useState<Record<string, number>>({});
  const lastAnimatedTickRef = useRef<number>(tick);
  /** Operator pressed "Ask to repeat": the injector re-captures voice for this call. */
  const [repeatTargetId, setRepeatTargetId] = useState<string | null>(null);
  const [pendingAsrConfidence, setPendingAsrConfidence] = useState<number | null>(null);
  /** Language Whisper heard for the transcript in the box (sent with the call). */
  const [pendingAsrLanguage, setPendingAsrLanguage] = useState<string | null>(null);

  const pushLocalEvent = (callId: string, msg: string, warn = false) =>
    setCustomEvents((prev) => [
      { id: `${callId}-${Date.now()}-${prev.length}`, callId, msg, warn, createdAtTick: tick, createdAtMs: Date.now() },
      ...prev,
    ]);

  useEffect(() => {
    if (paused) return;
    const timer = window.setInterval(() => {
      setTick((prev) => prev + 1);
    }, 950);
    return () => window.clearInterval(timer);
  }, [paused]);

  // Ease each live call's tick toward its status target (+1 per clock tick, never past it).
  useEffect(() => {
    if (!live) return;
    const advance = tick !== lastAnimatedTickRef.current;
    lastAnimatedTickRef.current = tick;
    setDisplayT((prev) => {
      const next: Record<string, number> = {};
      const now = Date.now();
      feed.calls.forEach((c) => {
        const target = STATUS_TARGET_TICK[c.status];
        const fresh = now - c.createdAtMs < 20000;
        const cur = prev[c.id] ?? (fresh ? 0 : target);
        next[c.id] = cur > target ? target : advance && cur < target ? cur + 1 : cur;
      });
      return next;
    });
  }, [tick, live, feed.calls]);

  const computedCalls = useMemo(() => {
    if (!live) return [];
    return feed.calls.map((rawCall) => {
      const status = effectiveStatus(rawCall);
      const call = { ...rawCall, status, lowConfidence: status === 'NEEDS_REVIEW' };
      const target = STATUS_TARGET_TICK[status];
      const t = Math.min(displayT[call.id] ?? target, target);
      // NEEDS_REVIEW is never "Verified": an operator decision only counts once the call has left review.
      const inReview = status === 'NEEDS_REVIEW';
      const isAssigned = !inReview && call.classifierSource === 'operator-override';
      const isResolved = !inReview && (isAssigned || call.repeatCount > 0);
      const isCompleted = status === 'COMPLETED' && t >= STAGE_ENDS[5];
      const isHalted = inReview && t >= 12;
      const activeStageIdx = isHalted
        ? 2
        : Math.min(5, STAGE_ENDS.findIndex((end) => t < end) === -1 ? 5 : STAGE_ENDS.findIndex((end) => t < end));
      const orderedWorkers =
        strategy === 'fastest' ? [...call.workers].sort((a, b) => a.etaMin - b.etaMin) : call.workers;
      return {
        call: { ...(call as CallRecord), workers: orderedWorkers },
        t,
        isCompleted,
        isHalted,
        isResolved,
        isAssigned,
        activeStageIdx,
        status: status as LiveCallStatus | undefined,
        uiState: uiStateAt(status, t),
        createdAtMs: rawCall.createdAtMs,
      };
    });
  }, [strategy, live, feed.calls, displayT]);

  const filteredCalls = useMemo(() => {
    return computedCalls.filter(({ call, uiState }) => {
      // Tabs follow the real backend status (Live / Halt / Waiting / Done).
      if (uiState !== filter) return false;

      const q = searchQuery.trim().toLowerCase();
      if (!q) return true;
      return (
        call.id.toLowerCase().includes(q) ||
        call.area.toLowerCase().includes(q) ||
        call.trade.toLowerCase().includes(q) ||
        call.transcript.toLowerCase().includes(q)
      );
    });
  }, [computedCalls, filter, searchQuery]);

  // Newest first; the concurrent list and pills show at most MAX_VISIBLE_CALLS of the filtered set.
  const visibleCalls = useMemo(
    () => [...filteredCalls].sort((a, b) => b.createdAtMs - a.createdAtMs).slice(0, MAX_VISIBLE_CALLS),
    [filteredCalls]
  );

  // Keep the pipeline, telemetry and radar on a row the operator can actually see: when the tab
  // changes, or the selected call leaves the filtered list, focus the first (newest) visible call.
  useEffect(() => {
    if (!live || visibleCalls.length === 0) return;
    if (!visibleCalls.some((c) => c.call.id === selectedId)) {
      setSelectedId(visibleCalls[0].call.id);
      setSelectedWorkerId(null);
    }
  }, [live, visibleCalls, selectedId]);

  const focused = useMemo(() => {
    return (
      computedCalls.find((c) => c.call.id === selectedId) ||
      visibleCalls[0] ||
      computedCalls[0] || {
        call: NO_CALL,
        t: 0,
        isCompleted: false,
        isHalted: false,
        isResolved: false,
        isAssigned: false,
        activeStageIdx: 0,
        status: undefined as LiveCallStatus | undefined,
        uiState: 'live' as CallUiState,
        createdAtMs: 0,
      }
    );
  }, [computedCalls, visibleCalls, selectedId]);
  const hasData = live && computedCalls.length > 0;

  const queueItems = useMemo(() => {
    return computedCalls.filter((c) => c.isHalted);
  }, [computedCalls]);

  // KPIs per user-facing state (real statuses, not animation progress).
  const stats = live ? feed.stats : null;
  const stateCounts: Record<CallUiState, number> = { live: 0, halt: 0, waiting: 0, done: 0 };
  computedCalls.forEach((c) => {
    stateCounts[c.uiState] += 1;
  });
  const doneTodayCount = stats ? stats.completedToday : 0;
  const avgYesLabel = stats && stats.avgSecondsToYes != null ? `avg ${stats.avgSecondsToYes} s to YES` : 'no YES yet';
  const workersAvailableLabel = stats ? `${stats.workersAvailable} / ${stats.workersTotal}` : '—';

  const eventStream = useMemo(() => {
    if (!live) return [];
    const now = Date.now();
    const items = [
      ...feed.events.map((e) => ({ key: `ev-${e.id}`, callId: e.callId, msg: e.msg, warn: e.warn, at: e.createdAtMs })),
      ...customEvents.map((ce) => ({ key: ce.id, callId: ce.callId, msg: ce.msg, warn: ce.warn, at: ce.createdAtMs })),
    ];
    items.sort((a, b) => b.at - a.at);
    return items.slice(0, 9).map((e) => ({
      key: e.key,
      time: formatAge(Math.max(0, (now - e.at) / 1000)),
      callId: e.callId.replace('C-', '#'),
      msg: formatEventMsg(e.msg),
      warn: e.warn,
    }));
    // tick keeps the relative "12s / 3m" ages fresh
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customEvents, tick, live, feed.events]);

  const handleAssignTrade = async (callId: string) => {
    const chosenTrade = manualTradeChoice[callId] || focused.call.trade;
    // Real operator gate: Spring Boot re-runs matching + SMS for this call.
    const res = await overrideCall(callId, { action: 'ASSIGN', trade: chosenTrade });
    if (!res) pushLocalEvent(callId, 'Override failed · :8080 offline', true);
    await feed.refresh();
    // Resumed calls animate on from stage 03 → they show under Live, then Waiting.
    setFilter('live');
    setSelectedId(callId);
  };

  const handleAskRepeat = async (callId: string) => {
    // Log the IVR repeat on the backend, then re-capture the caller's voice for the SAME call.
    const res = await overrideCall(callId, { action: 'REPEAT' });
    if (!res) pushLocalEvent(callId, 'Repeat request failed · :8080 offline', true);
    setRepeatTargetId(callId);
    setNewTranscript('');
    setPendingAsrConfidence(null);
    setInjectorOpen(true);
    await feed.refresh();
    setFilter('halt'); // still held until the caller repeats
    setSelectedId(callId);
  };

  const [resetMenuOpen, setResetMenuOpen] = useState<boolean>(false);
  const [reseeding, setReseeding] = useState<boolean>(false);

  const handleReseedTestCalls = async () => {
    setResetMenuOpen(false);
    setReseeding(true);
    const res = await resetCallData();
    setCustomEvents([]);
    setDisplayT({});
    setRepeatTargetId(null);
    setSelectedWorkerId(null);
    setDispatchNotice(
      res
        ? `Calls reset · removed ${res.removedCalls} · seeded ${res.seededCalls} initial calls`
        : 'Reset failed · :8080 offline'
    );
    await feed.refresh();
    setSelectedId('');
    setReseeding(false);
  };

  const handleRefreshLive = () => {
    setResetMenuOpen(false);
    setCustomEvents([]);
    setDisplayT({});
    setRepeatTargetId(null);
    setDispatchNotice(null);
    setSelectedWorkerId(null);
    feed.refresh();
  };

  /** Audio → FastAPI Whisper; fills the transcript box (then "Classify & Inject" places the call). */
  const transcribeIntoInjector = async (blob: Blob, label: string) => {
    setTranscribingAudio(true);
    setVoiceError(null);
    const asr = await transcribeAudio(blob, 'bn');
    if (asr.ok) {
      if (asr.data.transcript) setNewTranscript(asr.data.transcript);
      setPendingAsrConfidence(asr.data.confidence / 100);
      setPendingAsrLanguage(asr.data.language);
      pushLocalEvent(repeatTargetId ?? 'C-ASR', `ASR · ${label} · ${asr.data.confidence}% in ${asr.data.latencyMs}ms`);
    } else {
      setPendingAsrConfidence(null);
      setVoiceError(asr.message);
      pushLocalEvent(repeatTargetId ?? 'C-ASR', `ASR failed · ${asr.message}`, true);
    }
    setTranscribingAudio(false);
  };

  const handleAudioUpload = async (file: File) => {
    await transcribeIntoInjector(file, `${file.name}`);
  };

  const stopMicRecording = async () => {
    const rec = micRecRef.current;
    if (!rec) return;
    if (micStopTimerRef.current) window.clearTimeout(micStopTimerRef.current);
    micStopTimerRef.current = null;
    micRecRef.current = null;
    setMicRec(null);
    setRecordingMic(false);
    try {
      const voice = await rec.stop();
      await transcribeIntoInjector(voice.blob, `${(voice.durationMs / 1000).toFixed(1)} s ${voice.mimeType.split(';')[0]}`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Recording failed';
      setVoiceError(msg);
      pushLocalEvent('C-ASR', msg, true);
    }
  };

  const handleToggleMicRecord = async () => {
    if (micRecRef.current) {
      await stopMicRecording();
      return;
    }
    setVoiceError(null);
    try {
      const rec = await startVoiceRecording();
      micRecRef.current = rec;
      setMicRec(rec);
      setRecordingMic(true);
      micStopTimerRef.current = window.setTimeout(() => {
        stopMicRecording();
      }, 30000);
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not start the microphone';
      setVoiceError(msg);
      pushLocalEvent('C-ASR', msg, true);
    }
  };

  // Release the mic if the monitor unmounts mid-recording.
  useEffect(
    () => () => {
      if (micStopTimerRef.current) window.clearTimeout(micStopTimerRef.current);
      micRecRef.current?.cancel();
    },
    []
  );

  const handleInjectLiveCall = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTranscript.trim()) return;
    setInjecting(true);
    // Real pipeline: Spring Boot → FastAPI classify + guardrail → GBDT/HMM match → SMS.
    const res = repeatTargetId
      ? await overrideCall(repeatTargetId, {
          action: 'REPEAT',
          transcript: newTranscript.trim(),
          asrConfidence: pendingAsrConfidence,
        })
      : await simulateCall({
          transcript: newTranscript.trim(),
          area: newArea,
          urgent: newUrgent,
          asrConfidence: pendingAsrConfidence,
          language: pendingAsrConfidence != null && pendingAsrLanguage ? pendingAsrLanguage : 'auto',
        });
    if (!res) {
      pushLocalEvent(repeatTargetId ?? 'C-NEW', 'Call not created · Spring Boot :8080 offline', true);
      setInjecting(false);
      return;
    }
    const id = res.call.id;
    setManualTradeChoice((prev) => ({ ...prev, [id]: res.call.trade }));
    if (res.dispatchMessage) setDispatchNotice(`${res.call.jobId}: ${res.dispatchMessage}`);
    setRepeatTargetId(null);
    setPendingAsrConfidence(null);
    setPendingAsrLanguage(null);
    // Pull the new row first, then focus it (switching to its state tab) and replay its pipeline.
    await feed.refresh();
    // The call replays its pipeline from 01, so it starts under Live and moves on as it progresses.
    setFilter('live');
    setSelectedId(id);
    setSelectedWorkerId(null);
    setDisplayT((prev) => ({ ...prev, [id]: repeatTargetId ? 3 : 0 }));
    setInjecting(false);
    setInjectorOpen(false);
  };

  const handleMarkWorkerYes = async () => {
    if (!selectedWorker) return;
    const res = await replySms(selectedWorker.phone, `YES ${fCall.jobId}`);
    setDispatchNotice(
      res
        ? res.accepted
          ? `${fCall.jobId}: ${selectedWorker.name} replied YES · client SMS sent`
          : `${fCall.jobId}: YES not accepted (${res.reason})`
        : 'SMS reply failed · :8080 offline'
    );
    await feed.refresh();
  };

  const handleDispatchSelectedWorker = async () => {
    if (!selectedWorker) return;
    const res = await overrideCall(fCall.id, { action: 'DISPATCH', workerId: selectedWorker.id });
    setDispatchNotice(
      res ? `${fCall.jobId}: ${res.dispatchMessage ?? `SMS sent to ${selectedWorker.name}`}` : 'Dispatch failed · :8080 offline'
    );
    await feed.refresh();
  };

  // Focused call derived visuals
  const fCall = focused.call;
  const fT = focused.t;
  const words = fCall.transcript.split(' ');
  const shownWords = fT < 3 ? 0 : fT >= 9 ? words.length : Math.min(words.length, Math.floor(((fT - 3) / 6) * words.length) + 1);
  const mlOn = fT >= 9;
  const matchOn = !fCall.lowConfidence && fT >= 12;
  const smsOn = !fCall.lowConfidence && fT >= 16;
  // Live: a YES only exists once Spring Boot marks the call COMPLETED (SMS_DISPATCHED also sits at t = 19).
  const fStatus = focused.status;
  const yesOn = !fCall.lowConfidence && fT >= 19 && (!fStatus || fStatus === 'COMPLETED');
  /** Done: a worker's YES is on record — no more dispatching for this call. */
  const jobConfirmed = fStatus === 'COMPLETED' || fCall.acceptedCount > 0;
  const speaking = fT >= 1 && fT < 9;

  const selectedWorker: WorkerCandidate | null =
    fCall.workers.find((w) => w.id === selectedWorkerId) || (matchOn ? fCall.workers[0] : null);

  const focusedLive = live ? feed.calls.find((c) => c.id === fCall.id) : undefined;
  const mapCenter: [number, number] = focusedLive ? [focusedLive.latitude, focusedLive.longitude] : DHANMONDI;

  // Other available workers within ~9 km of the call (slate dots at their real position).
  const ambientLatLngs: Array<[number, number]> = useMemo(() => {
    if (!focusedLive) return [];
    return feed.workers
      .filter((w) => w.available && w.latitude !== undefined && w.longitude !== undefined)
      .filter((w) => !fCall.workers.some((cw) => cw.id === w.id))
      .filter((w) => radarProject(focusedLive.latitude, focusedLive.longitude, w.latitude as number, w.longitude as number)[2] <= 9)
      .slice(0, 24)
      .map((w) => [w.latitude as number, w.longitude as number] as [number, number]);
  }, [focusedLive, feed.workers, fCall.workers]);

  // Ranked workers 1-3: same visibility / accepted / ping rules as the original radar.
  const rankedMarkers: RankedWorkerMarker[] = fCall.workers
    .map((w, idx) =>
      w.latitude === undefined || w.longitude === undefined
        ? null
        : {
            id: w.id,
            name: w.name,
            latitude: w.latitude,
            longitude: w.longitude,
            distanceKm: w.distanceKm,
            rank: idx + 1,
            visible: matchOn && fT >= 12 + idx,
            accepted: yesOn && idx < fCall.acceptedCount,
            picked: selectedWorker?.id === w.id,
            pinging: smsOn && !yesOn && matchOn && fT >= 12 + idx,
          }
    )
    .filter((m): m is RankedWorkerMarker => m !== null);
  const rankedKey = JSON.stringify(rankedMarkers);
  // Stable reference between polls unless something visible changed.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stableRanked = useMemo(() => rankedMarkers, [rankedKey]);
  const ambientKey = JSON.stringify(ambientLatLngs);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stableAmbient = useMemo(() => ambientLatLngs, [ambientKey]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stableCenter = useMemo(() => mapCenter, [mapCenter[0], mapCenter[1]]);

  // Node-Graph Workflow dark palette tokens
  const shellClass = 'bg-[#0B0D12] text-[#EDF2F7]';
  const surfaceClass = 'bg-[#12161F] border border-[#222938]';
  const mutedText = 'text-slate-400';
  const dividerClass = 'border-[#222938]';

  const fontStyle: React.CSSProperties = {
    fontFamily: "'DM Sans', 'Hind Siliguri', sans-serif",
  };

  const displayFontStyle: React.CSSProperties = {
    fontFamily: "'Outfit', 'Hind Siliguri', sans-serif",
  };

  const renderDispatchMap = (heightClass: string) => (
    <div>
      <div
        className={`relative ${heightClass} rounded-xl overflow-hidden border bg-[#0B1013] border-[#1F292E]`}
      >
        {/* Real OpenStreetMap (CARTO dark): 5 km ring, client pin, ranked + nearby workers */}
        <DispatchLeafletMap
          center={stableCenter}
          showRadius={mlOn && !fCall.lowConfidence}
          ranked={stableRanked}
          ambient={stableAmbient}
          ambientDim={!(matchOn || mlOn)}
          onSelectWorker={(id) => setSelectedWorkerId(id)}
        />

        {/* Area subtle label */}
        <div className="absolute z-[1000] top-3 left-3 text-xs font-medium px-2.5 py-1 rounded-md border bg-[#111619]/90 border-[#222D33] text-slate-300">
          {fCall.area} · 5 km
        </div>

        {/* Dispatch strategy toggle on map */}
        <div className="absolute z-[1000] top-3 right-3 flex items-center gap-1 p-0.5 rounded-lg border text-xs bg-[#111619]/95 border-[#222D33]">
          <button
            onClick={() => setStrategy('balanced')}
            className={`px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              strategy === 'balanced' ? 'bg-emerald-500/20 text-emerald-300' : mutedText
            }`}
          >
            Balanced
          </button>
          <button
            onClick={() => setStrategy('fastest')}
            className={`px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              strategy === 'fastest' ? 'bg-emerald-500/20 text-emerald-300' : mutedText
            }`}
          >
            Fastest ETA
          </button>
        </div>

        {/* Bottom Map Status Caption */}
        <div
          className={`absolute z-[1000] left-3 bottom-3 px-2.5 py-1.5 rounded-lg border text-xs font-medium pointer-events-none ${
            focused.isHalted
              ? 'bg-amber-950/90 border-amber-700/60 text-amber-300'
              : 'bg-[#111619]/90 border-[#222D33] text-emerald-300'
          }`}
        >
          {focused.isHalted
            ? 'Matching paused · awaiting operator decision'
            : fT < 9
            ? 'Waiting for ML trade classification…'
            : !matchOn
            ? 'Filtering workers within 5 km…'
            : yesOn
            ? 'First YES accepted · client SMS queued'
            : smsOn
            ? 'SMS alerts delivered · awaiting reply'
            : 'Ranking top 3 nearby workers'}
        </div>
      </div>

      {/* Interactive selected worker strip + quick dispatch */}
      <div className={`mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs ${mutedText}`}>
        <span>{matchOn ? `${fCall.poolFunnel} workers (pool → trade → 5 km)` : 'Pool filter runs once trade is identified'}</span>
        {selectedWorker && matchOn && (
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="font-mono tabular-nums font-medium text-emerald-400">
              {selectedWorker.name} · {selectedWorker.dailyWageBdt ? `৳${selectedWorker.dailyWageBdt}/d · ` : ''}{selectedWorker.etaMin}m ETA · ★ {selectedWorker.rating}
            </span>
            {jobConfirmed ? (
              <span className="px-2.5 py-1 rounded-md border border-emerald-500/30 bg-emerald-500/5 text-emerald-300/90 font-semibold flex items-center gap-1 cursor-default select-none">
                <UserCheck className="w-3 h-3" />
                Confirmed · YES
              </span>
            ) : (
            <button
              onClick={handleDispatchSelectedWorker}
              className="px-2.5 py-1 rounded-md bg-emerald-500/20 border border-emerald-500/50 text-emerald-300 hover:bg-emerald-500/30 font-semibold flex items-center gap-1 cursor-pointer transition-colors"
            >
              <Send className="w-3 h-3" />
              Dispatch SMS
            </button>
            )}
            {/* A worker can only reply YES after the SMS went out: Waiting (SMS_DISPATCHED, stage 06). */}
            {live && focused.uiState === 'waiting' && !jobConfirmed && (
              <button
                onClick={handleMarkWorkerYes}
                className="px-2.5 py-1 rounded-md bg-emerald-500/20 border border-emerald-500/50 text-emerald-300 hover:bg-emerald-500/30 font-semibold flex items-center gap-1 cursor-pointer transition-colors"
              >
                <UserCheck className="w-3 h-3" />
                Mark YES
              </button>
            )}
          </div>
        )}
      </div>
      <AnimatePresence>
        {dispatchNotice && (
          <motion.div
            key={dispatchNotice}
            variants={PANEL_ENTRY_VARIANTS}
            initial="initial"
            animate="animate"
            exit="exit"
            className="mt-2 px-3 py-1.5 rounded-lg border border-emerald-500/40 bg-emerald-950/30 text-xs font-mono text-emerald-300"
          >
            {formatEventMsg(dispatchNotice)}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );

  /** Shown instead of the pipeline when :8080 is offline or there are no calls (no demo data). */
  const renderEmptyState = () => {
    const offline = !live;
    return (
      <section className={`${surfaceClass} rounded-xl px-6 py-14 flex flex-col items-center text-center gap-3`}>
        <div
          className={`w-11 h-11 rounded-full grid place-items-center border ${
            offline ? 'border-rose-500/50 bg-rose-500/10 text-rose-400' : 'border-sky-500/40 bg-sky-500/10 text-sky-300'
          }`}
        >
          <Activity className="w-5 h-5" />
        </div>
        <h3 className="text-sm font-bold text-slate-100">
          {offline ? 'Spring Boot :8080 is offline' : 'No calls yet'}
        </h3>
        <p className={`max-w-md text-xs leading-relaxed ${mutedText}`}>
          {offline
            ? 'Live calls, the pipeline, radar, operator queue and event stream appear here once the backend is reachable. Start it with start-kajcall.ps1, then press Probe APIs.'
            : 'Use “Test Live Call (ML)” to place a call through the full pipeline, or Reset → Reset Calls to seed the initial call set.'}
        </p>
      </section>
    );
  };

  const renderOperatorQueue = () => (
    <section className={`${surfaceClass} rounded-xl p-4 sm:p-5`}>
      <div className="flex items-center justify-between gap-2 mb-3">
        <h3 className="text-xs font-bold tracking-wider uppercase opacity-75">
          Operator Queue
        </h3>
        <span className={`text-xs font-mono tabular-nums ${queueItems.length > 0 ? 'text-amber-400 font-semibold' : mutedText}`}>
          {queueItems.length} waiting
        </span>
      </div>

      {queueItems.length === 0 ? (
        <div className={`py-4 text-sm ${mutedText}`}>
          All active calls exceed the 60% ML confidence threshold. Low-confidence calls route here automatically.
        </div>
      ) : (
        <motion.div
          variants={STAGGER_CONTAINER_VARIANTS}
          initial="hidden"
          animate="visible"
          className="space-y-3"
        >
          {queueItems.map(({ call }) => {
            const pickedTrade = manualTradeChoice[call.id] || call.trade;
            return (
              <motion.div
                key={call.id}
                variants={STAGGER_ITEM_VARIANTS}
                layout="position"
                className="p-3.5 rounded-lg border bg-amber-950/20 border-amber-700/50"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-mono font-semibold tabular-nums">
                    {call.id} · {call.area}
                  </span>
                  <span className="font-mono tabular-nums font-semibold text-amber-300">
                    Confidence {call.confidence}%
                  </span>
                </div>

                <p className="mt-2 text-base font-semibold leading-snug">
                  “{call.transcript}”
                </p>

                <p className="mt-1 text-xs text-amber-200/80">
                  ML best guess: {call.trade} ({call.confidence}%). Held before worker SMS dispatch.
                </p>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <select
                    aria-label={`Select trade for ${call.id}`}
                    value={pickedTrade}
                    onChange={(e) =>
                      setManualTradeChoice((prev) => ({ ...prev, [call.id]: e.target.value }))
                    }
                    className="min-h-[38px] px-2.5 rounded-lg border text-xs font-medium bg-[#090C0E] border-[#2A353C] text-slate-100"
                  >
                    {AVAILABLE_TRADES.map((tr) => (
                      <option key={tr} value={tr}>
                        {tr}
                      </option>
                    ))}
                  </select>

                  <button
                    onClick={() => handleAssignTrade(call.id)}
                    className="min-h-[38px] px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors bg-amber-400 text-slate-950 hover:bg-amber-300"
                  >
                    Assign {pickedTrade}
                  </button>

                  <button
                    onClick={() => handleAskRepeat(call.id)}
                    className="min-h-[38px] px-3 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors border-amber-700/60 text-amber-200 hover:bg-amber-950/50"
                  >
                    Ask to repeat
                  </button>
                </div>
              </motion.div>
            );
          })}
        </motion.div>
      )}
    </section>
  );

  const renderEventStream = () => (
    <section className={`${surfaceClass} rounded-xl p-4 sm:p-5 flex-1`}>
      <div className="flex items-center justify-between gap-2 mb-3">
        <h3 className="text-xs font-bold tracking-wider uppercase opacity-75">
          Event Stream
        </h3>
        <span className={`text-xs ${mutedText}`}>All calls</span>
      </div>

      <motion.div
        variants={STAGGER_CONTAINER_VARIANTS}
        initial="hidden"
        animate="visible"
        className={`divide-y ${dividerClass}`}
      >
        {eventStream.map((ev) => (
          <motion.div
            key={ev.key}
            variants={STAGGER_ITEM_VARIANTS}
            className="py-2 first:pt-0 last:pb-0 flex items-baseline gap-2.5 text-xs font-mono"
          >
            <span className={`w-8 shrink-0 tabular-nums ${mutedText}`}>{ev.time}</span>
            <span
              className={`shrink-0 font-semibold tabular-nums ${
                ev.warn ? 'text-amber-400' : 'text-sky-400'
              }`}
            >
              {ev.callId}
            </span>
            <span className="min-w-0 leading-relaxed text-slate-300">
              {ev.msg}
            </span>
          </motion.div>
        ))}
      </motion.div>
    </section>
  );

  const renderToolbarAndMetrics = () => (
    <div className="space-y-4">
      {/* Unified Hairline KPI Strip */}
      <motion.div
        variants={PANEL_ENTRY_VARIANTS}
        initial="initial"
        animate="animate"
        className={`${surfaceClass} rounded-xl px-5 py-4 flex flex-wrap items-center justify-between gap-6`}
      >
        <div className={`grid grid-cols-2 sm:grid-cols-5 gap-6 sm:gap-0 flex-1 sm:divide-x ${dividerClass}`}>
          <div className="sm:pr-6">
            <div className={`text-xs ${mutedText} flex items-center gap-2`}>
              <span>Live</span>
              <SubtlePulseDot active={!paused && stateCounts.live > 0} colorClass="bg-sky-400" sizeClass="w-1.5 h-1.5" />
            </div>
            <div className="mt-0.5 text-2xl font-bold tabular-nums text-sky-300" style={displayFontStyle}>
              {live ? stateCounts.live : '—'}
            </div>
          </div>
          <div className="sm:px-6">
            <div className={`text-xs ${mutedText}`}>Halt · operator queue</div>
            <div
              className={`mt-0.5 text-2xl font-bold tabular-nums ${stateCounts.halt > 0 ? 'text-amber-400' : ''}`}
              style={displayFontStyle}
            >
              {live ? stateCounts.halt : '—'}
            </div>
          </div>
          <div className="sm:px-6">
            <div className={`text-xs ${mutedText}`}>Waiting · YES reply</div>
            <div className="mt-0.5 text-2xl font-bold tabular-nums text-violet-300" style={displayFontStyle}>
              {live ? stateCounts.waiting : '—'}
            </div>
          </div>
          <div className="sm:px-6">
            <div className={`text-xs ${mutedText}`}>Done today</div>
            <div className="mt-0.5 text-2xl font-bold tabular-nums text-emerald-400" style={displayFontStyle}>
              {live ? doneTodayCount : '—'}
            </div>
            <div className={`text-[11px] ${mutedText}`}>{live ? avgYesLabel : 'offline'}</div>
          </div>
          <div className="sm:pl-6">
            <div className={`text-xs ${mutedText}`}>Workers available</div>
            <div className="mt-0.5 text-2xl font-bold tabular-nums" style={displayFontStyle}>
              {workersAvailableLabel}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => {
              setInjectorOpen((o) => !o);
              setRepeatTargetId(null);
            }}
            className={`min-h-[38px] px-3.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              injectorOpen
                ? 'border-sky-400 bg-sky-500 text-slate-950'
                : 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
            Test Live Call (ML)
          </button>

          <button
            onClick={() => setPaused((p) => !p)}
            className="min-h-[38px] px-3.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors border-[#28343C] bg-[#161D22] text-slate-100 hover:bg-[#1E272E]"
          >
            {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
            {paused ? 'Resume feed' : 'Pause feed'}
          </button>

          <div className="relative">
            <motion.button
              whileTap={{ scale: 0.97 }}
              onClick={() => setResetMenuOpen((o) => !o)}
              disabled={reseeding || !live}
              aria-haspopup={live ? 'menu' : undefined}
              aria-expanded={live ? resetMenuOpen : undefined}
              title={live ? 'Refresh live state or reset calls' : 'Spring Boot :8080 offline'}
              className="min-h-[38px] px-3 rounded-lg border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors border-[#28343C] text-slate-300 hover:bg-white/5 disabled:opacity-60"
            >
              <RotateCcw className={`w-3.5 h-3.5 ${reseeding ? 'animate-spin' : ''}`} />
              {reseeding ? 'Resetting…' : 'Reset'}
            </motion.button>
            <AnimatePresence>
              {live && resetMenuOpen && (
                <motion.div
                  key="reset-menu"
                  role="menu"
                  variants={PANEL_ENTRY_VARIANTS}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                  className="absolute right-0 top-[calc(100%+6px)] z-30 w-64 p-1.5 rounded-xl border bg-[#12161F] border-[#28343C] shadow-xl"
                >
                  <button
                    role="menuitem"
                    onClick={handleRefreshLive}
                    className="w-full text-left px-3 py-2 rounded-lg hover:bg-white/5 cursor-pointer"
                  >
                    <div className="text-xs font-semibold text-slate-100">Refresh live state</div>
                    <div className="text-[11px] text-slate-400">Re-sync calls, workers & events from :8080</div>
                  </button>
                  <button
                    role="menuitem"
                    onClick={handleReseedTestCalls}
                    className="w-full text-left px-3 py-2 rounded-lg hover:bg-amber-950/40 cursor-pointer"
                  >
                    <div className="text-xs font-semibold text-amber-300">Reset Calls</div>
                    <div className="text-[11px] text-slate-400">
                      Deletes all calls, SMS & events · seeds initial data (C-4021…)
                    </div>
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </motion.div>

      {/* Filter & Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 rounded-lg border bg-[#111619] border-[#1F292E]">
          {(
            [
              ['live', `Live (${stateCounts.live})`],
              ['halt', `Halt (${stateCounts.halt})`],
              ['waiting', `Waiting (${stateCounts.waiting})`],
              ['done', `Done (${stateCounts.done})`],
            ] as Array<[CallFilter, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setFilter(key)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                filter === key
                  ? 'bg-emerald-500 text-slate-950'
                  : `${mutedText} hover:text-slate-200`
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className={`w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 ${mutedText}`} />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter by ID, area, or trade..."
            aria-label="Filter calls by ID, area, or trade"
            className="w-full min-h-[38px] pl-8 pr-3 rounded-lg border text-xs outline-none transition-colors bg-[#111619] border-[#1F292E] text-slate-100 placeholder:text-slate-500 focus:border-emerald-500"
          />
        </div>
      </div>
    </div>
  );

  const renderFocusedTranscriptAndML = () => (
    <div className="space-y-4">
      {/* Live Transcript */}
      <div className={`pb-4 border-b ${dividerClass}`}>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-0.5 h-5" aria-hidden="true">
              {Array.from({ length: 8 }).map((_, i) => (
                <div
                  key={i}
                  className="w-0.5 h-5 rounded-full origin-center bg-emerald-400"
                  style={{
                    animation: speaking
                      ? `kaj-eq ${0.45 + (i % 4) * 0.14}s ease-in-out infinite`
                      : undefined,
                    transform: speaking ? undefined : 'scaleY(0.22)',
                    opacity: speaking ? 1 : 0.4,
                  }}
                />
              ))}
            </div>
            <span className={`text-xs font-bold tracking-wider uppercase ${mutedText}`}>
              Live Transcript
            </span>
          </div>
          <span className={`text-xs font-mono tabular-nums ${mutedText}`}>
            {fT >= 3 ? `Multilingual ASR · ${fCall.asrAccuracy}%` : 'Connecting audio…'}
          </span>
        </div>

        <p className="text-xl sm:text-2xl font-medium leading-relaxed tracking-tight" style={displayFontStyle}>
          {words.map((word, idx) => {
            const clean = word.toLowerCase().replace(/[.,!?]/g, '');
            const isCue = mlOn && fCall.cues.includes(clean) && !fCall.lowConfidence;
            return (
              <span
                key={idx}
                className={`transition-opacity duration-300 ${
                  isCue ? 'bg-amber-400/20 text-amber-300 rounded px-1' : ''
                }`}
                style={{ opacity: idx < shownWords ? 1 : 0.18 }}
              >
                {word}{' '}
              </span>
            );
          })}
        </p>
      </div>

      {/* ML Trade + Entities */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div>
          <div className="flex items-baseline justify-between gap-2 mb-3">
            <div>
              <div className={`text-xs font-semibold uppercase tracking-wider ${mutedText}`}>
                ML Trade Classification
              </div>
              <div className="flex flex-wrap items-center gap-2 mt-0.5">
                <span className="text-base font-bold">
                  {mlOn
                    ? focused.isAssigned
                      ? `${fCall.trade} (Operator verified)`
                      : fCall.lowConfidence
                      ? `Best guess: ${fCall.trade}`
                      : fCall.trade
                    : 'Classifying…'}
                </span>
                {mlOn && fCall.implicitMatch && (
                  <span className="text-[11px] font-mono text-amber-300">
                    · implicit_match
                  </span>
                )}
              </div>
            </div>
            <div
              className="text-2xl font-bold tabular-nums"
              style={{ color: mlOn ? fCall.tradeAccent : undefined }}
            >
              {mlOn ? `${fCall.confidence}%` : '…'}
            </div>
          </div>

          <div className="space-y-2.5">
            {fCall.probabilities.map((prob) => {
              const scoreVal = focused.isAssigned && prob.trade === fCall.trade ? 100 : prob.score;
              return (
                <div key={prob.trade} className="flex items-center gap-3 text-xs">
                  <span className={`w-24 shrink-0 ${mutedText}`}>{prob.trade}</span>
                  <div className="flex-1 h-1.5 rounded-full overflow-hidden bg-[#1B2328]">
                    <div
                      className="h-full rounded-full transition-all duration-700"
                      style={{
                        width: mlOn ? `${scoreVal}%` : '0%',
                        backgroundColor: prob.color,
                      }}
                    />
                  </div>
                  <span className="w-9 text-right font-mono tabular-nums text-xs">
                    {mlOn ? `${scoreVal}%` : '–'}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <div>
          <div className={`text-xs font-semibold uppercase tracking-wider mb-2.5 ${mutedText}`}>
            Extracted Cues & Job Entities
          </div>
          <div className="text-xs font-mono mb-3 text-amber-300">
            {mlOn ? fCall.cues.join(' · ') : 'Listening for trade keywords…'}
          </div>
          <div className={`grid grid-cols-2 gap-x-4 gap-y-3 pt-2 border-t ${dividerClass} text-xs`}>
            <div>
              <div className={mutedText}>Urgency</div>
              <div className="font-semibold mt-0.5">{mlOn ? (fCall.urgent ? 'Urgent' : 'Normal') : '…'}</div>
            </div>
            <div>
              <div className={mutedText}>When</div>
              <div className="font-semibold mt-0.5">{mlOn ? fCall.when : '…'}</div>
            </div>
            <div>
              <div className={mutedText}>Workers needed</div>
              <div className="font-semibold mt-0.5 tabular-nums">{mlOn ? fCall.qty : '…'}</div>
            </div>
            <div>
              <div className={mutedText}>Area</div>
              <div className="font-semibold mt-0.5">{fCall.area}</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  // =========================================================================
  // NODE-GRAPH WORKFLOW CANVAS (Concurrent Multi-Flow + Single DAG)
  // =========================================================================
  const CALL_COLORS: Record<string, { hex: string; dot: string; text: string }> = {
    'C-4021': { hex: '#38BDF8', dot: 'bg-sky-400', text: 'text-sky-300' },
    'C-4022': { hex: '#34D399', dot: 'bg-emerald-400', text: 'text-emerald-300' },
    'C-4023': { hex: '#A78BFA', dot: 'bg-violet-400', text: 'text-violet-300' },
    'C-4024': { hex: '#FBBF24', dot: 'bg-amber-400', text: 'text-amber-300' },
    'C-4025': { hex: '#F472B6', dot: 'bg-pink-400', text: 'text-pink-300' },
    'C-4026': { hex: '#2DD4BF', dot: 'bg-teal-400', text: 'text-teal-300' },
  };

    // Concurrent aggregates across all visible calls
    const stageBuckets = STAGE_NAMES.map((_, stageIdx) => {
      const activeHere = visibleCalls.filter((item) => {
        const st = getStageState(item.call, stageIdx, item.t, item.isResolved);
        return st === 'active' || st === 'halt';
      });
      const doneHere = visibleCalls.filter((item) => {
        const st = getStageState(item.call, stageIdx, item.t, item.isResolved);
        return st === 'done';
      });
      return { activeHere, doneHere };
    });

    const haltedCalls = computedCalls.filter((c) => c.isHalted);

    const animOptions: Array<{
      id: 'pulse' | 'laser' | 'orbit' | 'glide';
      label: string;
      icon: React.ComponentType<{ className?: string }>;
    }> = [
      { id: 'pulse', label: 'Pulse Stream', icon: Zap },
      { id: 'laser', label: 'Laser Sweep', icon: Sparkles },
      { id: 'orbit', label: 'Orbit Radar', icon: Waves },
      { id: 'glide', label: 'Fluid Glide', icon: Activity },
    ];

    type PipelineItem = typeof focused;
    const focusedCallId = fCall.id;

    /** One FLOW PIPELINE card (header, status pill, stage nodes 01–06) for a single call. */
    const renderPipelineCard = (item: PipelineItem) => {
      // Shadow the focused-call names so the node markup reads this card's call.
      const focused = item;
      const fCall = item.call;
      const fT = item.t;
      const mlOn = fT >= 9;
      const isSelectedCard = fCall.id === focusedCallId;
      const selectThisCall = () => {
        if (fCall.id === focusedCallId) return;
        setSelectedId(fCall.id);
        setSelectedWorkerId(null);
      };

      // Stage state for this card's call
    const stInbound = getStageState(fCall, 0, fT, focused.isResolved);
    const stAsr = getStageState(fCall, 1, fT, focused.isResolved);
    const stMl = getStageState(fCall, 2, fT, focused.isResolved);
    const stMatch = getStageState(fCall, 3, fT, focused.isResolved);
    const stSms = getStageState(fCall, 4, fT, focused.isResolved);
    const stConnect = getStageState(fCall, 5, fT, focused.isResolved);

    const branchOperator = focused.isHalted || focused.isAssigned;
    const branchDirect = !focused.isHalted && fT >= 12;

    const selectedCallColor = CALL_COLORS[fCall.id] || CALL_COLORS['C-4021'];

    const edgeColor = (active: boolean, done: boolean, warn = false) => {
      if (warn) return '#F59E0B';
      if (done) return '#10B981';
      if (active) return selectedCallColor.hex;
      return '#263042';
    };

    const nodeCardStyle = (
      nodeId: string,
      st: StageState,
      isOperatorNode = false
    ): string => {
      const selectedRing = isSelectedCard && activeNode === nodeId ? 'ring-2 ring-sky-400/80' : '';
      if (isOperatorNode) {
        if (focused.isHalted) return `bg-[#1D160B] border-amber-500/80 text-amber-100 ${selectedRing}`;
        if (focused.isAssigned) return `bg-[#101F1A] border-emerald-500/70 text-emerald-100 ${selectedRing}`;
        return `bg-[#12161F]/70 border-[#222938] text-slate-500 ${selectedRing}`;
      }
      if (st === 'done') return `bg-[#111B19] border-emerald-500/60 text-slate-100 ${selectedRing}`;
      if (st === 'active') return `bg-[#121927] border-sky-400/90 text-white shadow-[0_0_20px_rgba(56,189,248,0.12)] ${selectedRing}`;
      if (st === 'halt') return `bg-[#1D160B] border-amber-500/80 text-amber-100 ${selectedRing}`;
      return `bg-[#12161F] border-[#222938] text-slate-400 ${selectedRing}`;
    };

    const renderConcurrentFooter = (stageIdx: number) => {
      const bucket = stageBuckets[stageIdx];
      const othersActive = bucket.activeHere.filter((item) => item.call.id !== fCall.id);
      return (
        <div className="mt-2 pt-1.5 border-t border-white/10 space-y-1">
          <div className="flex items-center justify-between gap-1 text-[10px] font-mono text-slate-400">
            <span>
              {othersActive.length > 0
                ? `+${othersActive.map((o) => o.call.id).join(', ')} here`
                : `${bucket.doneHere.length}/${computedCalls.length} done`}
            </span>
          </div>
          <div className="flex items-center gap-1">
            {computedCalls.map((item) => {
              const st = getStageState(item.call, stageIdx, item.t, item.isResolved);
              const cStyle = CALL_COLORS[item.call.id] || CALL_COLORS['C-4021'];
              const isSelectedCall = item.call.id === fCall.id;
              return (
                <span
                  key={item.call.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedId(item.call.id);
                    setSelectedWorkerId(null);
                  }}
                  title={`${item.call.id}: ${st}`}
                  className={`flex-1 rounded-full transition-all cursor-pointer ${
                    isSelectedCall ? 'h-1.5 ring-1 ring-white/80' : 'h-1 opacity-75 hover:opacity-100'
                  } ${
                    st === 'done'
                      ? cStyle.dot
                      : st === 'active'
                      ? cStyle.dot
                      : st === 'halt'
                      ? 'bg-amber-500'
                      : 'bg-slate-700/60'
                  }`}
                />
              );
            })}
          </div>
        </div>
      );
    };

    const edge12Active = stAsr === 'active';
    const edge12Done = stInbound === 'done';
    const edge23Active = stMl === 'active';
    const edge23Done = stAsr === 'done';
    const edge34aActive = stMatch === 'active';
    const edge34aDone = branchDirect && !focused.isAssigned;
    const edge34bActive = focused.isHalted;
    const edge34bDone = focused.isAssigned;
    const edge4a5Active = stSms === 'active';
    const edge4a5Done = stMatch === 'done';
    const edge56Active = stConnect === 'active';
    const edge56Done = stConnect === 'done';

    const dagPaths = [
      { id: 'e12', d: 'M 218 175 C 242 175, 242 175, 266 175', active: edge12Active, done: edge12Done, warn: false },
      { id: 'e23', d: 'M 468 175 C 492 175, 492 175, 516 175', active: edge23Active, done: edge23Done, warn: false },
      { id: 'e34a', d: 'M 730 148 C 760 148, 755 92, 785 92', active: edge34aActive, done: edge34aDone, warn: false },
      { id: 'e34b', d: 'M 730 206 C 760 206, 755 292, 785 292', active: edge34bActive, done: edge34bDone, warn: edge34bActive },
      { id: 'e4b4a', d: 'M 892 225 C 892 198, 892 184, 892 158', active: false, done: edge34bDone, warn: false },
      { id: 'e4a5', d: 'M 996 92 C 1022 92, 1022 92, 1048 92', active: edge4a5Active, done: edge4a5Done, warn: false },
      { id: 'e56', d: 'M 1146 158 C 1146 188, 1146 198, 1146 226', active: edge56Active, done: edge56Done, warn: false },
    ];

      return (
                    <motion.section
            key={fCall.id}
            layout="position"
            variants={PANEL_ENTRY_VARIANTS}
            initial="initial"
            animate="animate"
            exit="exit"
            // Any click / keyboard focus inside a card makes it the focused call, so Node Telemetry,
            // the Dispatch Radar and the Operator Queue below follow whichever pipeline was touched.
            onClickCapture={selectThisCall}
            onFocusCapture={selectThisCall}
            aria-label={`Flow pipeline ${fCall.id}`}
            aria-current={isSelectedCard ? 'true' : undefined}
            className={`rounded-2xl border bg-[#0D1017] overflow-x-auto transition-colors ${
              isSelectedCard && nodeMode === 'concurrent'
                ? 'border-sky-500/70 shadow-[0_0_24px_rgba(56,189,248,0.10)]'
                : 'border-[#222938] hover:border-slate-600'
            }`}
            style={{
              backgroundImage: 'radial-gradient(#21293A 1px, transparent 1px)',
              backgroundSize: '22px 22px',
            }}
          >
            {/* Active Selected Call Flow Indicator Header */}
            <div className="px-5 py-2.5 border-b border-[#222938]/80 bg-[#0F141E]/85 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2.5">
                <SubtlePulseDot
                  active={!focused.isCompleted && !focused.isHalted}
                  colorClass={selectedCallColor.dot}
                  sizeClass="w-2 h-2"
                />
                <span className="font-mono font-bold text-white tabular-nums">
                  FLOW PIPELINE · {fCall.id}
                </span>
                <span className="text-slate-400">
                  {fCall.area} · {fCall.lang} · {fCall.trade} ({fCall.confidence}%)
                </span>
              </div>
              <div className="flex items-center gap-3 font-mono text-[11px]">
                <span
                  className={`px-2 py-0.5 rounded-full border border-current/40 font-bold tracking-wider ${UI_STATE_TEXT[item.uiState]}`}
                >
                  {UI_STATE_LABEL[item.uiState].toUpperCase()}
                </span>
                <span
                  className={
                    focused.isHalted
                      ? 'text-amber-400 font-semibold'
                      : focused.isCompleted
                      ? 'text-emerald-400 font-semibold'
                      : selectedCallColor.text
                  }
                >
                  {focused.isHalted
                    ? 'HALTED AT STAGE 03 · OPERATOR REVIEW'
                    : focused.isCompleted
                    ? 'COMPLETED · CLIENT & WORKER CONNECTED'
                    : `STAGE 0${focused.activeStageIdx + 1} · ${STAGE_NAMES[focused.activeStageIdx].toUpperCase()}`}
                </span>
              </div>
            </div>

            <div className="relative w-[1260px] h-[395px] mx-auto">
              {/* SVG Bezier Edges + Traveling Signal Packets */}
              <svg
                className="absolute inset-0 w-full h-full pointer-events-none"
                viewBox="0 0 1260 395"
                fill="none"
              >
                {dagPaths.map((edge) => {
                  const strokeCol = edgeColor(edge.active, edge.done, edge.warn);
                  return (
                    <g key={`${fCall.id}-${edge.id}`}>
                      {(edge.active || edge.done) && (
                        <path
                          d={edge.d}
                          stroke={strokeCol}
                          strokeWidth="6"
                          strokeOpacity={edge.active ? 0.24 : 0.12}
                          strokeLinecap="round"
                        />
                      )}
                      <path
                        d={edge.d}
                        stroke={strokeCol}
                        strokeWidth="2.4"
                        strokeDasharray={
                          nodeAnim === 'laser' && edge.active
                            ? '10 6'
                            : edge.active
                            ? '6 6'
                            : edge.id === 'e4b4a' && !edge.done
                            ? '4 4'
                            : undefined
                        }
                        style={
                          edge.active || (edge.id === 'e4b4a' && edge.done)
                            ? {
                                animation: `kaj-flow ${
                                  nodeAnim === 'laser' ? '0.45s' : '0.8s'
                                } linear infinite`,
                              }
                            : undefined
                        }
                      />
                      {edge.active && nodeAnim !== 'glide' && (
                        <>
                          <circle r="4.5" fill={strokeCol} opacity="0.95">
                            <animateMotion
                              dur={nodeAnim === 'laser' ? '1.1s' : '1.7s'}
                              repeatCount="indefinite"
                              path={edge.d}
                            />
                          </circle>
                          {(nodeAnim === 'orbit' || nodeAnim === 'pulse') && (
                            <circle r="9" fill={strokeCol} opacity="0.25">
                              <animateMotion
                                dur="1.7s"
                                repeatCount="indefinite"
                                path={edge.d}
                              />
                            </circle>
                          )}
                          {nodeAnim === 'orbit' && (
                            <circle r="3.5" fill="#FFFFFF" opacity="0.85">
                              <animateMotion
                                dur="1.7s"
                                begin="0.85s"
                                repeatCount="indefinite"
                                path={edge.d}
                              />
                            </circle>
                          )}
                        </>
                      )}
                    </g>
                  );
                })}
              </svg>

              {/* Node 1: Inbound Gateway */}
              <button
                onClick={() => setActiveNode('inbound')}
                style={{ left: 22, top: 102, width: 196 }}
                className={`absolute text-left rounded-xl border p-3 transition-all cursor-pointer ${nodeCardStyle(
                  'inbound',
                  stInbound,
                  false
                )}`}
              >
                <div className="flex items-center justify-between text-[11px] font-mono opacity-80">
                  <span className="flex items-center gap-1.5">
                    <PhoneCall className="w-3.5 h-3.5 text-sky-400" />
                    01 · GATEWAY
                  </span>
                  <span>12724</span>
                </div>
                <div className="mt-1.5 text-sm font-bold text-white truncate">
                  {fCall.id} · {fCall.area}
                </div>
                <div className="mt-1 text-xs opacity-75 tabular-nums">
                  {fCall.lang} · {stInbound === 'done' ? 'Connected' : 'Ringing'}
                </div>
                {nodeMode === 'concurrent' && renderConcurrentFooter(0)}
              </button>

              {/* Node 2: Multilingual ASR */}
              <button
                onClick={() => setActiveNode('asr')}
                style={{ left: 266, top: 102, width: 202 }}
                className={`absolute text-left rounded-xl border p-3 transition-all cursor-pointer ${nodeCardStyle(
                  'asr',
                  stAsr,
                  false
                )}`}
              >
                <div className="flex items-center justify-between text-[11px] font-mono opacity-80">
                  <span className="flex items-center gap-1.5">
                    <Radio className="w-3.5 h-3.5 text-emerald-400" />
                    02 · SPEECH→TEXT
                  </span>
                  <span className="tabular-nums">{fCall.asrAccuracy}%</span>
                </div>
                <div className="mt-1.5 text-sm font-bold text-white truncate">
                  Multilingual ASR
                </div>
                <div className="mt-1 text-xs opacity-80 line-clamp-2 leading-snug">
                  “{fCall.transcript}”
                </div>
                {nodeMode === 'concurrent' && renderConcurrentFooter(1)}
              </button>

              {/* Node 3: ML Trade Classifier */}
              <button
                onClick={() => setActiveNode('ml')}
                style={{ left: 516, top: 96, width: 214 }}
                className={`absolute text-left rounded-xl border p-3 transition-all cursor-pointer ${nodeCardStyle(
                  'ml',
                  stMl,
                  false
                )}`}
              >
                <div className="flex items-center justify-between text-[11px] font-mono opacity-80">
                  <span className="flex items-center gap-1.5">
                    <Cpu className="w-3.5 h-3.5 text-amber-400" />
                    03 · ML CLASSIFIER
                  </span>
                  <GitBranch className="w-3.5 h-3.5" />
                </div>
                <div className="mt-1.5 flex items-baseline justify-between">
                  <span className="text-sm font-bold text-white">
                    {mlOn ? fCall.trade : 'Classifying…'}
                  </span>
                  <span className="font-mono text-sm font-bold tabular-nums text-amber-300">
                    {mlOn ? `${fCall.confidence}%` : '…'}
                  </span>
                </div>
                <div className="mt-2 pt-2 border-t border-white/10 flex items-center justify-between text-[11px] font-mono">
                  <span className="text-emerald-400">≥50% → Match</span>
                  <span className="text-amber-400">&lt;50% → Review</span>
                </div>
                {nodeMode === 'concurrent' && renderConcurrentFooter(2)}
              </button>

              {/* Node 4A: Spatial Match */}
              <button
                onClick={() => setActiveNode('match')}
                style={{ left: 785, top: 26, width: 210 }}
                className={`absolute text-left rounded-xl border p-3 transition-all cursor-pointer ${nodeCardStyle(
                  'match',
                  stMatch,
                  false
                )}`}
              >
                <div className="flex items-center justify-between text-[11px] font-mono opacity-80">
                  <span className="flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-emerald-400" />
                    04A · SPATIAL MATCH
                  </span>
                  <span>5 km</span>
                </div>
                <div className="mt-1.5 text-sm font-bold text-white">
                  {stMatch === 'done'
                    ? `${fCall.workers.length} Ranked (${strategy})`
                    : stMatch === 'active'
                    ? 'Filtering radius…'
                    : stMatch === 'lock'
                    ? 'Paused (<50%)'
                    : 'Standby'}
                </div>
                <div className="mt-1 text-xs opacity-75 tabular-nums">
                  Pool {fCall.poolFunnel}
                </div>
                {nodeMode === 'concurrent' && renderConcurrentFooter(3)}
              </button>

              {/* Node 4B: Interactive Human Operator Gate */}
              <div
                onClick={() => setActiveNode('operator')}
                style={{ left: 785, top: 226, width: 215 }}
                className={`absolute text-left rounded-xl border p-3 transition-all cursor-pointer ${nodeCardStyle(
                  'operator',
                  stMl,
                  true
                )}`}
              >
                <div className="flex items-center justify-between text-[11px] font-mono">
                  <span className="flex items-center gap-1.5">
                    <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
                    04B · OPERATOR GATE
                  </span>
                  <span>
                    {focused.isHalted
                      ? 'ACTIVE'
                      : focused.isAssigned
                      ? 'RESOLVED'
                      : 'IDLE'}
                  </span>
                </div>

                {focused.isHalted ? (
                  <div className="mt-2 space-y-2" onClick={(e) => e.stopPropagation()}>
                    <div className="text-xs font-medium text-amber-200">
                      {fCall.id} ({fCall.confidence}%) · “{fCall.transcript}”
                    </div>
                    <div className="flex items-center gap-1.5">
                      <select
                        aria-label={`Assign trade in node for ${fCall.id}`}
                        value={manualTradeChoice[fCall.id] || fCall.trade}
                        onChange={(e) =>
                          setManualTradeChoice((prev) => ({
                            ...prev,
                            [fCall.id]: e.target.value,
                          }))
                        }
                        className="flex-1 min-w-0 h-8 px-2 rounded bg-[#0B0D12] border border-amber-600/60 text-xs text-white"
                      >
                        {AVAILABLE_TRADES.map((tr) => (
                          <option key={tr} value={tr}>
                            {tr}
                          </option>
                        ))}
                      </select>
                      <button
                        onClick={() => handleAssignTrade(fCall.id)}
                        className="h-8 px-2.5 rounded bg-amber-400 text-slate-950 text-xs font-bold hover:bg-amber-300 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Assign
                      </button>
                      <button
                        onClick={() => handleAskRepeat(fCall.id)}
                        className="h-8 px-2 rounded border border-amber-500/50 text-amber-200 text-xs hover:bg-amber-950/60 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Repeat
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-1.5 text-xs opacity-80">
                    {branchOperator
                      ? `Approved ${fCall.trade} → Routed to Match`
                      : haltedCalls.length > 0
                      ? `${haltedCalls[0].call.id} waiting review in queue`
                      : 'Operator branch triggers when ML < 60%'}
                  </div>
                )}
              </div>

              {/* Node 5: Worker SMS */}
              <button
                onClick={() => setActiveNode('sms')}
                style={{ left: 1048, top: 26, width: 192 }}
                className={`absolute text-left rounded-xl border p-3 transition-all cursor-pointer ${nodeCardStyle(
                  'sms',
                  stSms,
                  false
                )}`}
              >
                <div className="flex items-center justify-between text-[11px] font-mono opacity-80">
                  <span className="flex items-center gap-1.5">
                    <MessageSquare className="w-3.5 h-3.5 text-sky-400" />
                    05 · SMS DISPATCH
                  </span>
                </div>
                <div className="mt-1.5 text-sm font-bold text-white">
                  {stSms === 'done'
                    ? `${fCall.workers.length} SMS Delivered`
                    : stSms === 'active'
                    ? 'Sending Unicode SMS…'
                    : stSms === 'lock'
                    ? 'Paused'
                    : 'Waiting'}
                </div>
                <div className="mt-1 text-xs opacity-75">
                  Reply YES {fCall.jobId}
                </div>
                {nodeMode === 'concurrent' && renderConcurrentFooter(4)}
              </button>

              {/* Node 6: Connect */}
              <button
                onClick={() => setActiveNode('connect')}
                style={{ left: 1048, top: 226, width: 192 }}
                className={`absolute text-left rounded-xl border p-3 transition-all cursor-pointer ${nodeCardStyle(
                  'connect',
                  stConnect,
                  false
                )}`}
              >
                <div className="flex items-center justify-between text-[11px] font-mono opacity-80">
                  <span className="flex items-center gap-1.5">
                    <UserCheck className="w-3.5 h-3.5 text-emerald-400" />
                    06 · CONNECT
                  </span>
                </div>
                <div className="mt-1.5 text-sm font-bold text-white">
                  {stConnect === 'done' && fCall.workers[0]
                    ? `${fCall.workers[0].name.split(' ')[0]} · YES`
                    : stConnect === 'active'
                    ? 'Awaiting first YES…'
                    : stConnect === 'lock'
                    ? 'Paused'
                    : 'Pending'}
                </div>
                <div className="mt-1 text-xs opacity-75">
                  {stConnect === 'done' ? 'Client SMS sent' : 'First YES wins'}
                </div>
                {nodeMode === 'concurrent' && renderConcurrentFooter(5)}
              </button>
            </div>
          </motion.section>
      );
    };

    return (
      <div className={`${shellClass} min-h-[calc(100vh-64px)] p-4 sm:p-6 lg:p-8`} style={fontStyle}>
        <div className="max-w-[1440px] mx-auto space-y-5">
          <ServiceStatusBar
            health={health}
            checking={checkingHealth}
            onRefresh={onRefreshHealth}
          />

          {renderToolbarAndMetrics()}

          {/* Interactive Live Call + ML (:8001) & Dispatch (:8080) Injector */}
          <AnimatePresence>
            {injectorOpen && (
              <motion.form
                key="live-call-injector"
                variants={PANEL_ENTRY_VARIANTS}
                initial="initial"
                animate="animate"
                exit="exit"
                onSubmit={handleInjectLiveCall}
                className="bg-[#12161F] border border-sky-500/50 rounded-xl p-4 sm:p-5 space-y-3"
              >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-bold uppercase tracking-wider text-sky-400">
                  {repeatTargetId
                    ? `Caller repeat for ${repeatTargetId} · Re-transcribe & re-classify (:8001 → :8080)`
                    : 'Simulate / Classify Live Voice Call · FastAPI (:8001) + Spring Boot (:8080)'}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    ref={audioInputRef}
                    type="file"
                    accept="audio/*,.wav,.mp3,.webm,.ogg,.oga,.m4a,.mp4,.flac"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleAudioUpload(f);
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => audioInputRef.current?.click()}
                    disabled={transcribingAudio}
                    className="px-2.5 py-1.5 rounded-lg border border-[#28343C] bg-[#0B0D12] hover:border-sky-400 text-xs font-semibold text-slate-200 flex items-center gap-1.5 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5 text-sky-400" />
                    {transcribingAudio ? 'Transcribing…' : 'Upload Audio (:8001 ASR)'}
                  </button>
                  <button
                    type="button"
                    onClick={handleToggleMicRecord}
                    className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                      recordingMic
                        ? 'border-rose-500 bg-rose-500/20 text-rose-300'
                        : 'border-[#28343C] bg-[#0B0D12] hover:border-emerald-400 text-slate-200'
                    }`}
                  >
                    <Mic className="w-3.5 h-3.5" />
                    {recordingMic ? 'Stop & Transcribe' : 'Record Voice'}
                  </button>
                </div>
              </div>

              {(micRec || voiceError || !micSupport().ok) && (
                <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono">
                  {micRec && (
                    <span className="flex items-center gap-2 text-rose-200">
                      <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
                      REC · speak now (auto-stops at 30 s)
                      <MicLevelMeter stream={micRec.stream} bars={18} />
                    </span>
                  )}
                  {!micRec && (voiceError || (!micSupport().ok && (micSupport() as { reason: string }).reason)) && (
                    <span className="text-rose-400">
                      {voiceError ?? (micSupport() as { reason: string }).reason}
                    </span>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-center">
                <input
                  type="text"
                  value={newTranscript}
                  onChange={(e) => setNewTranscript(e.target.value)}
                  placeholder="Type Bangla, Banglish, or English request (e.g. 'bhai bathroom er tap nosto')"
                  className="lg:col-span-6 min-h-[40px] px-3 rounded-lg border bg-[#0B0D12] border-[#222938] text-sm text-white placeholder:text-slate-500 outline-none focus:border-sky-400"
                />
                <select
                  aria-label="Dhaka area for new call"
                  value={newArea}
                  onChange={(e) => setNewArea(e.target.value)}
                  className="lg:col-span-2 min-h-[40px] px-3 rounded-lg border bg-[#0B0D12] border-[#222938] text-xs text-white"
                >
                  {DHAKA_AREAS.map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setNewUrgent((u) => !u)}
                  className={`lg:col-span-2 min-h-[40px] px-3 rounded-lg border text-xs font-semibold cursor-pointer ${
                    newUrgent
                      ? 'border-amber-500/60 bg-amber-950/30 text-amber-300'
                      : 'border-[#222938] bg-[#0B0D12] text-slate-300'
                  }`}
                >
                  {newUrgent ? 'Urgency: ASAP' : 'Urgency: Normal'}
                </button>
                <button
                  type="submit"
                  disabled={injecting}
                  className="lg:col-span-2 min-h-[40px] px-4 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold cursor-pointer disabled:opacity-60"
                >
                  {injecting ? 'Classifying…' : repeatTargetId ? 'Re-classify Call' : 'Classify & Inject'}
                </button>
              </div>
              </motion.form>
            )}
          </AnimatePresence>

          {!hasData ? (
            renderEmptyState()
          ) : (
          <>
          {/* Node View Mode Switcher + Animation Style Selector + Call Legend */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="inline-flex items-center gap-1 p-1 rounded-lg border bg-[#12161F] border-[#222938]">
                <button
                  onClick={() => setNodeMode('concurrent')}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    nodeMode === 'concurrent'
                      ? 'bg-sky-500 text-slate-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  All Concurrent Flows ({visibleCalls.length}
                  {filteredCalls.length > visibleCalls.length ? ` of ${filteredCalls.length}` : ''})
                </button>
                <button
                  onClick={() => setNodeMode('single')}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    nodeMode === 'single'
                      ? 'bg-sky-500 text-slate-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Single Call Focus
                </button>
              </div>

              {/* Animation Option Selector */}
              <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg border bg-[#12161F] border-[#222938]">
                {animOptions.map((opt) => {
                  const Icon = opt.icon;
                  const active = nodeAnim === opt.id;
                  return (
                    <button
                      key={opt.id}
                      onClick={() => setNodeAnim(opt.id)}
                      className={`px-2.5 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                        active
                          ? 'bg-emerald-500 text-slate-950'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {visibleCalls.map(({ call, isCompleted, isHalted, uiState }) => {
                const active = call.id === fCall.id;
                const cStyle = CALL_COLORS[call.id] || CALL_COLORS['C-4021'];
                return (
                  <motion.button
                    key={call.id}
                    whileTap={{ scale: 0.97 }}
                    transition={KAJ_SPRING}
                    onClick={() => {
                      setSelectedId(call.id);
                      setSelectedWorkerId(null);
                    }}
                    className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      active
                        ? 'bg-[#172030] border-sky-400 text-white'
                        : 'bg-[#12161F] border-[#222938] text-slate-300 hover:border-slate-500'
                    }`}
                  >
                    <SubtlePulseDot
                      active={!isCompleted && !isHalted}
                      colorClass={cStyle.dot}
                      sizeClass="w-2 h-2"
                    />
                    <span className="font-mono tabular-nums">{call.id}</span>
                    <span className={`font-mono text-[11px] ${UI_STATE_TEXT[uiState]}`}>
                      {UI_STATE_LABEL[uiState]}
                    </span>
                  </motion.button>
                );
              })}
            </div>
          </div>

          {/* FLOW PIPELINE cards: one per visible call (All Concurrent Flows) or just the focused call (Single Call Focus) */}
          <div className="space-y-4">
            <AnimatePresence initial={false}>
              {(nodeMode === 'concurrent' ? visibleCalls : [focused]).map((item) => renderPipelineCard(item))}
            </AnimatePresence>
          </div>

          {/* ALL CONCURRENT CALL FLOWS — Parallel Connected Node Chains */}
          {nodeMode === 'concurrent' && (
            <section className={`${surfaceClass} rounded-xl overflow-hidden`}>
              <div className="px-5 py-3 border-b border-[#222938] flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-3">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                    All Concurrent Call Progresses · Live Connected Chains
                  </h3>
                  <span className="text-xs font-mono text-emerald-400">
                    {animOptions.find((a) => a.id === nodeAnim)?.label}
                  </span>
                </div>
                <span className="text-xs text-slate-400">
                  {filteredCalls.length > visibleCalls.length
                    ? `${visibleCalls.length} most recent of ${filteredCalls.length} · `
                    : ''}
                  Click any call row to inspect transcript & radar below
                </span>
              </div>

              <motion.div
                key={`concurrent-list-${filter}`}
                variants={STAGGER_CONTAINER_VARIANTS}
                initial="hidden"
                animate="visible"
                className="divide-y divide-[#222938]"
              >
                {visibleCalls.length === 0 && (
                  <div className="px-5 py-6 flex items-center gap-3 text-xs text-slate-400">
                    <span
                      className={`px-1.5 py-0.5 rounded border font-mono text-[10px] font-bold tracking-wide ${UI_STATE_BADGE[filter]}`}
                    >
                      {UI_STATE_LABEL[filter]}
                    </span>
                    <span>
                      No {UI_STATE_LABEL[filter].toLowerCase()} calls right now
                      {filter === 'live' ? ' · new hotline calls appear here while they move through 01–05' : ''}.
                    </span>
                  </div>
                )}
                {visibleCalls.map(({ call, t, isCompleted, isHalted, isResolved, activeStageIdx, uiState }) => {
                  const isSel = call.id === fCall.id;
                  const cStyle = CALL_COLORS[call.id] || CALL_COLORS['C-4021'];
                  const pct = isCompleted
                    ? 100
                    : isHalted
                    ? HALTED_PROGRESS_PCT
                    : STAGE_PROGRESS_PCT[Math.min(5, activeStageIdx)];

                  return (
                    <motion.div
                      key={call.id}
                      variants={STAGGER_ITEM_VARIANTS}
                      layout="position"
                      onClick={() => {
                        setSelectedId(call.id);
                        setSelectedWorkerId(null);
                      }}
                      className={`px-5 py-3.5 grid grid-cols-1 xl:grid-cols-12 gap-4 items-center cursor-pointer transition-colors ${
                        isSel ? 'bg-[#172030]/75' : 'hover:bg-[#151A25]'
                      }`}
                    >
                      {/* Call Identity + Quote */}
                      <div className="xl:col-span-3 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <SubtlePulseDot
                              active={!isCompleted && !isHalted}
                              colorClass={cStyle.dot}
                              sizeClass="w-2.5 h-2.5"
                            />
                            <span className="font-mono text-sm font-bold text-white tabular-nums">
                              {call.id}
                            </span>
                            <span className="text-xs text-slate-400 truncate">
                              {call.area} · {call.lang}
                            </span>
                          </div>
                          <span
                            className={`font-mono text-xs font-bold tabular-nums ${
                              isHalted
                                ? 'text-amber-400'
                                : isCompleted
                                ? 'text-emerald-400'
                                : cStyle.text
                            }`}
                          >
                            {pct}%
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded border font-mono text-[10px] font-bold tracking-wide ${UI_STATE_BADGE[uiState]}`}
                          >
                            {UI_STATE_LABEL[uiState]}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-slate-300 truncate">
                          “{call.transcript}”
                        </p>
                      </div>

                      {/* 6 Connected Pipeline Nodes + Animated Connector Beams */}
                      <div className="xl:col-span-9 flex flex-col sm:flex-row items-stretch sm:items-center gap-2 sm:gap-0">
                        {STAGE_NAMES.map((stageLabel, idx) => {
                          const st = getStageState(call, idx, t, isResolved);
                          const summary = getStageSummary(
                            call,
                            idx,
                            st,
                            t,
                            call.trade,
                            call.confidence,
                            isResolved
                          );
                          const stageStart = idx === 0 ? 0 : STAGE_ENDS[idx - 1];
                          const stageEnd = STAGE_ENDS[idx];
                          const stageProgress =
                            st === 'done'
                              ? 100
                              : st === 'halt'
                              ? 52
                              : st === 'active'
                              ? Math.min(94, Math.max(16, Math.round(((t - stageStart + 0.6) / (stageEnd - stageStart)) * 100)))
                              : 0;

                          const nextSt = idx < 5 ? getStageState(call, idx + 1, t, isResolved) : 'idle';
                          const linkHot = st === 'done' && (nextSt === 'active' || nextSt === 'halt');
                          const linkDone = st === 'done' && nextSt === 'done';

                          return (
                            <React.Fragment key={stageLabel}>
                              <motion.div
                                layout
                                transition={{ type: 'spring', stiffness: 360, damping: 30 }}
                                className={`relative flex-1 min-w-0 rounded-xl p-[1.5px] overflow-hidden ${
                                  st === 'active' && nodeAnim === 'laser'
                                    ? 'bg-transparent'
                                    : ''
                                }`}
                              >
                                {/* Laser Sweep Conic Rotating Border */}
                                {st === 'active' && nodeAnim === 'laser' && (
                                  <div
                                    aria-hidden="true"
                                    className="absolute left-1/2 top-1/2 w-[260%] h-[260%] pointer-events-none"
                                    style={{
                                      background: `conic-gradient(from 0deg, transparent 0deg, ${cStyle.hex} 70deg, transparent 150deg)`,
                                      animation: 'kaj-orbit 2s linear infinite',
                                    }}
                                  />
                                )}

                                {/* Fluid Glide Spring Active Frame */}
                                {st === 'active' && nodeAnim === 'glide' && (
                                  <motion.div
                                    layoutId={`glide-frame-${call.id}`}
                                    transition={{ type: 'spring', stiffness: 340, damping: 28 }}
                                    className="absolute inset-0 rounded-xl border-2 pointer-events-none z-20"
                                    style={{
                                      borderColor: cStyle.hex,
                                      boxShadow: `0 0 18px ${cStyle.hex}33`,
                                    }}
                                  />
                                )}

                                <div
                                  className={`relative z-10 h-full px-2.5 py-2 rounded-[10px] border text-left overflow-hidden transition-colors ${
                                    st === 'done'
                                      ? 'bg-[#0F1E19] border-emerald-500/45 text-slate-100'
                                      : st === 'active'
                                      ? nodeAnim === 'laser'
                                        ? 'bg-[#0E1624] border-transparent text-white'
                                        : nodeAnim === 'glide'
                                        ? 'bg-[#111B2B] border-transparent text-white'
                                        : 'bg-[#111B2B] border-sky-400/80 text-white'
                                      : st === 'halt'
                                      ? 'bg-[#21180B] border-amber-500 text-amber-100'
                                      : 'bg-[#0D1017] border-[#202736] text-slate-500'
                                  }`}
                                >
                                  {/* Pulse Stream Shimmer Sweep Overlay */}
                                  {st === 'active' && nodeAnim === 'pulse' && (
                                    <div
                                      aria-hidden="true"
                                      className="absolute inset-y-0 w-1/2 pointer-events-none"
                                      style={{
                                        background: `linear-gradient(90deg, transparent, ${cStyle.hex}22, transparent)`,
                                        animation: 'kaj-shimmer 1.8s ease-in-out infinite',
                                      }}
                                    />
                                  )}

                                  <div className="relative flex items-center justify-between text-[10px] font-mono opacity-80">
                                    <span>0{idx + 1}</span>
                                    {st === 'active' && nodeAnim === 'orbit' ? (
                                      <span className="relative flex items-center justify-center w-3.5 h-3.5">
                                        <span
                                          className="absolute inset-0 rounded-full"
                                          style={{
                                            border: `1.5px solid ${cStyle.hex}`,
                                            animation: 'kaj-ripple 1.2s ease-out infinite',
                                          }}
                                        />
                                        <span
                                          className="w-1.5 h-1.5 rounded-full"
                                          style={{ backgroundColor: cStyle.hex }}
                                        />
                                      </span>
                                    ) : (
                                      <span>
                                        {st === 'done' ? '✓' : st === 'active' ? '●' : st === 'halt' ? '!' : '·'}
                                      </span>
                                    )}
                                  </div>

                                  <div className="relative text-[11px] font-semibold truncate mt-0.5">
                                    {stageLabel === 'Speech to text' ? 'STT' : stageLabel}
                                  </div>
                                  <div className="relative text-[11px] opacity-85 truncate">
                                    {summary}
                                  </div>

                                  {/* Live Progress Bar inside Node */}
                                  <div className="relative mt-1.5 h-[2.5px] rounded-full bg-white/10 overflow-hidden">
                                    <div
                                      className="h-full rounded-full transition-all duration-700"
                                      style={{
                                        width: `${stageProgress}%`,
                                        backgroundColor:
                                          st === 'halt'
                                            ? '#F59E0B'
                                            : st === 'done'
                                            ? '#10B981'
                                            : cStyle.hex,
                                      }}
                                    />
                                  </div>
                                </div>
                              </motion.div>

                              {/* Animated Horizontal Connector Beam between Nodes */}
                              {idx < 5 && (
                                <div className="hidden sm:flex items-center w-4 shrink-0 relative h-4">
                                  <div
                                    className="w-full h-[2px] rounded-full overflow-hidden relative"
                                    style={{
                                      backgroundColor: linkDone
                                        ? '#10B981'
                                        : linkHot
                                        ? `${cStyle.hex}55`
                                        : '#202736',
                                    }}
                                  >
                                    {linkHot && (
                                      <div
                                        className="absolute inset-y-0 w-2.5 rounded-full"
                                        style={{
                                          backgroundColor: cStyle.hex,
                                          animation: `kaj-shimmer ${
                                            nodeAnim === 'laser' ? '0.65s' : '1.1s'
                                          } linear infinite`,
                                        }}
                                      />
                                    )}
                                  </div>
                                </div>
                              )}
                            </React.Fragment>
                          );
                        })}
                      </div>
                    </motion.div>
                  );
                })}
              </motion.div>
            </section>
          )}

          {/* Bottom Node Telemetry & Map Inspector */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            <div className={`lg:col-span-5 ${surfaceClass} rounded-xl p-5`}>
              <div className="flex items-center justify-between gap-2 pb-3 mb-4 border-b border-[#222938]">
                <span className="font-mono text-xs font-bold uppercase tracking-wider text-sky-400">
                  Node Telemetry · {activeNode.toUpperCase()}
                </span>
                <span className="font-mono text-xs text-slate-400 tabular-nums">
                  {fCall.id} · {fCall.jobId}
                </span>
              </div>
              {renderFocusedTranscriptAndML()}
            </div>

            <div className={`lg:col-span-4 ${surfaceClass} rounded-xl p-5`}>
              <div className="flex items-center justify-between gap-2 mb-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                  Dhaka Dispatch Radar
                </h3>
                <span className="text-xs text-slate-400">{fCall.area}</span>
              </div>
              {renderDispatchMap('h-[320px]')}
            </div>

            <div className="lg:col-span-3 flex flex-col gap-5">
              {renderOperatorQueue()}
              {renderEventStream()}
            </div>
          </div>
          </>
          )}
        </div>
      </div>
  );
};
