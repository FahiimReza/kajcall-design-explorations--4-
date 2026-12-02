import { TRADE_ACCENTS } from '../data/catalog';
import {
  AsrTranscribeResponse,
  JobDispatchRequest,
  JobDispatchResponse,
  KajCallTrade,
  LiveCallRecord,
  LiveCallStatus,
  LiveEvent,
  NlpClassifyResponse,
  OpsStats,
  ServiceHealth,
  WorkerProfile,
} from '../types/kajcall';

/*
 * KajCall API client. Production behaviour only: every function talks to the
 * real services and reports `offline` / `null` when they are unreachable —
 * there is no mock data, heuristic classifier or simulated dispatch.
 */

// Empty base = same-origin: Vite proxies /api/* to Spring Boot and FastAPI.
// Set VITE_BACKEND_URL / VITE_ML_URL to call them directly.
export const BACKEND_BASE_URL = import.meta.env.VITE_BACKEND_URL ?? '';
export const ML_BASE_URL = import.meta.env.VITE_ML_URL ?? '';

async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs = 2200
): Promise<Response> {
  const controller = new AbortController();
  const id = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    window.clearTimeout(id);
  }
}

function normalizeTrade(raw?: string): KajCallTrade {
  const val = (raw || '').toLowerCase();
  if (val.includes('electr')) return 'Electrician';
  if (val.includes('plumb')) return 'Plumber';
  if (val.includes('paint')) return 'Painter';
  if (val.includes('mason') || val.includes('rajmistri')) return 'Mason';
  if (val.includes('carp') || val.includes('kath')) return 'Carpenter';
  return 'General Labor';
}

function normalizeWorker(raw: Record<string, unknown>, idx: number): WorkerProfile {
  const trade = normalizeTrade(String(raw.trade ?? raw.skill ?? raw.category ?? ''));
  const area = String(raw.area ?? raw.location ?? raw.ward ?? '');
  const distanceKm = Number(raw.distanceKm ?? raw.distance_km ?? 0);
  return {
    id: String(raw.id ?? `W-${100 + idx}`),
    name: String(raw.name ?? raw.fullName ?? ''),
    phone: String(raw.phone ?? raw.phoneNumber ?? ''),
    trade,
    area,
    dailyWageBdt: Number(raw.dailyWageBdt ?? raw.daily_wage_bdt ?? raw.dailyWage ?? raw.wage ?? 0),
    rating: Number(raw.rating ?? 0),
    completedJobs: Number(raw.completedJobs ?? raw.completed_jobs ?? 0),
    distanceKm,
    etaMin: Number(raw.etaMin ?? raw.eta_min ?? Math.max(5, Math.round(distanceKm * 4.3 + 3))),
    available:
      raw.available !== undefined
        ? Boolean(raw.available)
        : String(raw.status ?? '').toUpperCase() === 'ACTIVE',
    verified: raw.verified !== undefined ? Boolean(raw.verified) : false,
    skills: Array.isArray(raw.skills) ? raw.skills.map(String) : [],
    x: Number(raw.x ?? 50),
    y: Number(raw.y ?? 50),
    latitude: raw.latitude !== undefined ? Number(raw.latitude) : undefined,
    longitude: raw.longitude !== undefined ? Number(raw.longitude) : undefined,
  };
}

// =========================================================================
// SERVICE HEALTH (:8080 Spring Boot & :8001 FastAPI ML) — LIVE or OFFLINE
// =========================================================================
export async function checkServicesHealth(): Promise<ServiceHealth> {
  const springStart = performance.now();
  const mlStart = performance.now();

  const [springRes, mlRes] = await Promise.allSettled([
    fetchWithTimeout(`${BACKEND_BASE_URL}/api/health`, { method: 'GET' }, 1800),
    fetchWithTimeout(`${ML_BASE_URL}/api/ml/health`, { method: 'GET' }, 1800),
  ]);

  let springBoot: ServiceHealth['springBoot'] = 'offline';
  let springError: string | undefined;
  if (springRes.status === 'fulfilled' && springRes.value.ok) {
    springBoot = 'live';
  } else {
    springError =
      springRes.status === 'rejected' ? 'Spring Boot :8080 unreachable' : `HTTP ${springRes.value.status}`;
  }

  let mlService: ServiceHealth['mlService'] = 'offline';
  let mlError: string | undefined;
  if (mlRes.status === 'fulfilled' && mlRes.value.ok) {
    mlService = 'live';
  } else {
    mlError = mlRes.status === 'rejected' ? 'FastAPI ML :8001 unreachable' : `HTTP ${mlRes.value.status}`;
  }

  return {
    springBoot,
    mlService,
    lastCheckedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    springLatencyMs: Math.round(performance.now() - springStart),
    mlLatencyMs: Math.round(performance.now() - mlStart),
    springError,
    mlError,
  };
}

// =========================================================================
// SPRING BOOT BACKEND CLIENT (:8080)
// =========================================================================
export async function fetchWorkers(filters?: {
  area?: string;
  trade?: string;
  maxWageBdt?: number;
  availableOnly?: boolean;
}): Promise<{ workers: WorkerProfile[]; source: 'live' | 'offline'; error?: string }> {
  try {
    const params = new URLSearchParams();
    if (filters?.area && filters.area !== 'All') params.set('area', filters.area);
    if (filters?.trade && filters.trade !== 'All') params.set('trade', filters.trade);
    if (filters?.maxWageBdt) params.set('maxWage', String(filters.maxWageBdt));
    if (filters?.availableOnly) params.set('available', 'true');

    const query = params.toString();
    const res = await fetchWithTimeout(
      `${BACKEND_BASE_URL}/api/workers${query ? `?${query}` : ''}`,
      { method: 'GET', headers: { Accept: 'application/json' } },
      2500
    );
    if (!res.ok) throw new Error(`Spring Boot responded with HTTP ${res.status}`);

    const payload = await res.json();
    const rawList: Record<string, unknown>[] = Array.isArray(payload)
      ? payload
      : Array.isArray(payload?.content)
      ? payload.content
      : Array.isArray(payload?.workers)
      ? payload.workers
      : [];
    return { workers: rawList.map(normalizeWorker), source: 'live' };
  } catch (err) {
    return {
      workers: [],
      source: 'offline',
      error: err instanceof Error ? err.message : 'Spring Boot :8080 unreachable',
    };
  }
}

/** POST /api/match — rank + SMS-dispatch real workers. Returns status FAILED when :8080 is offline. */
export async function dispatchWorkerJob(req: JobDispatchRequest): Promise<JobDispatchResponse> {
  try {
    const res = await fetchWithTimeout(
      `${BACKEND_BASE_URL}/api/match`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          callerPhone: req.callerPhone,
          area: req.area,
          trade: req.trade,
          transcript: req.transcript,
          urgency: req.urgency,
          maxDailyWageBdt: req.maxDailyWageBdt,
          qty: req.qty,
          strategy: req.strategy,
          workerIds: req.preferredWorkerIds,
          latitude: req.latitude,
          longitude: req.longitude,
        }),
      },
      8000
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const data = await res.json();
    const matchedRaw: Record<string, unknown>[] = Array.isArray(data.matchedWorkers) ? data.matchedWorkers : [];
    const matchedWorkers = matchedRaw.map(normalizeWorker);
    const status = String(data.status ?? 'QUEUED') as JobDispatchResponse['status'];
    return {
      jobId: String(data.jobId ?? ''),
      callId: data.callId ? String(data.callId) : undefined,
      status,
      matchedWorkers,
      smsSentCount: Number(data.smsSentCount ?? 0),
      strategy: req.strategy,
      source: 'live',
      timestamp: new Date().toLocaleTimeString(),
      smsPreview: String(data.smsPreview ?? ''),
      message: String(data.message ?? `${matchedWorkers.length} worker(s) matched`),
    };
  } catch (err) {
    return {
      jobId: '',
      status: 'FAILED',
      matchedWorkers: [],
      smsSentCount: 0,
      strategy: req.strategy,
      source: 'offline',
      timestamp: new Date().toLocaleTimeString(),
      smsPreview: '',
      message: `Dispatch not sent · Spring Boot :8080 offline (${err instanceof Error ? err.message : 'unreachable'})`,
    };
  }
}

/** PATCH /api/workers/{id}/availability — ok:false when :8080 is offline (nothing is faked). */
export async function toggleWorkerAvailability(
  workerId: string,
  available: boolean
): Promise<{ ok: boolean; source: 'live' | 'offline' }> {
  try {
    const res = await fetchWithTimeout(
      `${BACKEND_BASE_URL}/api/workers/${encodeURIComponent(workerId)}/availability`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ available }),
      },
      1800
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return { ok: true, source: 'live' };
  } catch {
    return { ok: false, source: 'offline' };
  }
}

// =========================================================================
// FASTAPI ML SERVICE CLIENT (:8001) — null when the service is offline
// =========================================================================
export async function classifyTradeNlp(transcript: string, language = 'auto'): Promise<NlpClassifyResponse | null> {
  const started = performance.now();
  try {
    const res = await fetchWithTimeout(
      `${ML_BASE_URL}/api/nlp/classify-trade`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transcript, language }),
      },
      6000
    );
    if (!res.ok) throw new Error(`FastAPI ML HTTP ${res.status}`);

    const data = await res.json();
    const trade = normalizeTrade(String(data.trade ?? 'General Labor'));
    const rawConf = Number(data.confidence ?? 0);
    const confidence = rawConf <= 1 ? Math.round(rawConf * 100) : Math.round(rawConf);
    const probsRaw: Record<string, unknown>[] = Array.isArray(data.probabilities) ? data.probabilities : [];
    return {
      trade,
      confidence,
      implicit_match: Boolean(data.implicit_match ?? false),
      cues: Array.isArray(data.cues) ? data.cues.map(String) : [],
      probabilities: probsRaw.map((p) => {
        const t = normalizeTrade(String(p.trade ?? p.label ?? ''));
        return { trade: t, score: Math.round(Number(p.score ?? 0)), color: TRADE_ACCENTS[t] };
      }),
      source: 'live',
      latencyMs: Math.round(performance.now() - started),
      note: 'Live prediction from FastAPI ML (:8001)',
    };
  } catch {
    return null;
  }
}

export type AsrErrorCode =
  | 'offline'
  | 'timeout'
  | 'empty_upload'
  | 'decode_failed'
  | 'too_short'
  | 'no_speech'
  | 'no_transcript'
  | 'asr_failed'
  | 'not_loaded'
  | 'http_error';

export type AsrOutcome =
  | { ok: true; data: AsrTranscribeResponse }
  | { ok: false; code: AsrErrorCode; message: string };

function fileNameFor(blob: Blob): string {
  if (blob instanceof File && blob.name) return blob.name;
  const t = blob.type || '';
  const ext = t.includes('ogg') ? 'ogg' : t.includes('mp4') || t.includes('aac') ? 'm4a' : t.includes('wav') ? 'wav' : t.includes('mpeg') ? 'mp3' : 'webm';
  return `voice.${ext}`;
}

/**
 * POST /api/asr/transcribe (FastAPI :8001, fine-tuned Whisper). Returns the real transcript or
 * the service's structured error (decode_failed, no_speech, too_short, not_loaded, …) — never a
 * substitute transcript.
 */
export async function transcribeAudio(audioBlob: Blob | File, languageHint = 'bn'): Promise<AsrOutcome> {
  if (!audioBlob || audioBlob.size === 0) {
    return { ok: false, code: 'empty_upload', message: 'No audio captured (0 bytes).' };
  }
  const started = performance.now();
  let res: Response;
  try {
    const formData = new FormData();
    formData.append('file', audioBlob, fileNameFor(audioBlob));
    formData.append('hint_language', languageHint);
    res = await fetchWithTimeout(`${ML_BASE_URL}/api/asr/transcribe`, { method: 'POST', body: formData }, 45000);
  } catch (err) {
    const aborted = err instanceof DOMException && err.name === 'AbortError';
    return aborted
      ? { ok: false, code: 'timeout', message: 'Speech recognition timed out (45 s).' }
      : { ok: false, code: 'offline', message: 'Speech recognition unavailable · FastAPI ML :8001 offline.' };
  }

  let body: Record<string, unknown> = {};
  try {
    body = await res.json();
  } catch {
    /* non-JSON error page */
  }
  if (!res.ok) {
    // ML service errors: {engine: "error", transcript: "", code, message, detail}
    if (typeof body.code === 'string' && typeof body.message === 'string') {
      return { ok: false, code: body.code as AsrErrorCode, message: body.message };
    }
    const detail = body.detail as { code?: string; message?: string } | string | undefined;
    if (detail && typeof detail === 'object') {
      return { ok: false, code: (detail.code as AsrErrorCode) ?? 'http_error', message: detail.message ?? `HTTP ${res.status}` };
    }
    return { ok: false, code: 'http_error', message: typeof detail === 'string' ? detail : `ASR HTTP ${res.status}` };
  }

  const langRaw = String(body.language ?? languageHint).toLowerCase();
  const language: AsrTranscribeResponse['language'] = langRaw.includes('en')
    ? 'English'
    : langRaw.includes('bn') || langRaw.includes('bangla')
    ? 'Bangla'
    : 'Banglish';
  const confRaw = Number(body.confidence ?? 0);
  return {
    ok: true,
    data: {
      transcript: String(body.transcript ?? ''),
      language,
      confidence: confRaw <= 1 ? Math.round(confRaw * 100) : Math.round(confRaw),
      source: 'live',
      latencyMs: Math.round(performance.now() - started),
      note: 'Transcribed live via FastAPI Whisper ASR (:8001)',
    },
  };
}

// =========================================================================
// LIVE OPS FEED (:8080) — real call lifecycle, events, KPIs, operator gate
// =========================================================================
const LIVE_STATUSES: LiveCallStatus[] = ['LIVE', 'NEEDS_REVIEW', 'MATCHED', 'SMS_DISPATCHED', 'COMPLETED'];

const toMs = (v: unknown): number | null => {
  if (!v) return null;
  const t = Date.parse(String(v));
  return Number.isNaN(t) ? null : t;
};

/** Map a Spring Boot CallDto onto the CallRecord shape the Admin renderers already use. */
export function normalizeLiveCall(raw: Record<string, unknown>): LiveCallRecord {
  const trade = normalizeTrade(String(raw.trade ?? raw.tradeKey ?? 'General Labor'));
  const status = (LIVE_STATUSES.includes(String(raw.status) as LiveCallStatus)
    ? String(raw.status)
    : 'LIVE') as LiveCallStatus;
  const probsRaw = Array.isArray(raw.probabilities) ? (raw.probabilities as Record<string, unknown>[]) : [];
  const probabilities = probsRaw.map((p) => {
    const t = normalizeTrade(String(p.trade ?? p.label ?? ''));
    return { trade: t, score: Math.round(Number(p.score ?? 0)), color: TRADE_ACCENTS[t] };
  });
  const workersRaw = Array.isArray(raw.workers) ? (raw.workers as Record<string, unknown>[]) : [];
  const workers = workersRaw.map((w) => ({
    id: String(w.id),
    name: String(w.name ?? ''),
    latitude: w.latitude !== undefined ? Number(w.latitude) : undefined,
    longitude: w.longitude !== undefined ? Number(w.longitude) : undefined,
    x: Number(w.x ?? 50),
    y: Number(w.y ?? 50),
    distanceKm: Number(w.distanceKm ?? 1),
    etaMin: Number(w.etaMin ?? 10),
    rating: String(w.rating ?? '4.5'),
    phone: String(w.phone ?? ''),
    dailyWageBdt: Number(w.dailyWageBdt ?? 0) || undefined,
  }));
  const lang = String(raw.lang ?? 'Banglish');
  const confidence = Math.round(Number(raw.confidence ?? 0));
  return {
    id: String(raw.id),
    jobId: String(raw.jobId ?? ''),
    area: String(raw.area ?? 'Banani'),
    phone: String(raw.phone ?? ''),
    lang: (lang === 'Bangla' || lang === 'English' ? lang : 'Banglish') as LiveCallRecord['lang'],
    offset: 0,
    asrAccuracy: Number(raw.asrAccuracy ?? 100),
    lowConfidence: status === 'NEEDS_REVIEW',
    implicitMatch: Boolean(raw.implicitMatch),
    transcript: String(raw.transcript ?? ''),
    trade,
    tradeAccent: TRADE_ACCENTS[trade],
    confidence,
    probabilities: probabilities.length > 0 ? probabilities : [{ trade, score: confidence, color: TRADE_ACCENTS[trade] }],
    cues: Array.isArray(raw.cues) ? (raw.cues as unknown[]).map(String) : [],
    urgent: Boolean(raw.urgent),
    when: String(raw.when ?? 'ASAP'),
    qty: Number(raw.qty ?? 1),
    poolFunnel: String(raw.poolFunnel ?? '—'),
    acceptedCount: Number(raw.acceptedCount ?? 0),
    workers,
    status,
    createdAtMs: toMs(raw.createdAt) ?? Date.now(),
    matchedAtMs: toMs(raw.matchedAt),
    dispatchedAtMs: toMs(raw.dispatchedAt),
    completedAtMs: toMs(raw.completedAt),
    classifierSource: String(raw.classifierSource ?? ''),
    guardrailFlagged: Boolean(raw.guardrailFlagged),
    repeatCount: Number(raw.repeatCount ?? 0),
    smsSentCount: Number(raw.smsSentCount ?? 0),
    assignedWorkerId: raw.assignedWorkerId ? String(raw.assignedWorkerId) : null,
    latitude: Number(raw.latitude ?? 23.79),
    longitude: Number(raw.longitude ?? 90.4),
  };
}

async function getJson<T>(path: string, timeoutMs = 2500): Promise<T | null> {
  try {
    const res = await fetchWithTimeout(`${BACKEND_BASE_URL}${path}`, { headers: { Accept: 'application/json' } }, timeoutMs);
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function postJson<T>(path: string, body: unknown, timeoutMs = 12000): Promise<T | null> {
  try {
    const res = await fetchWithTimeout(
      `${BACKEND_BASE_URL}${path}`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
      timeoutMs
    );
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

/** GET /api/calls → null when :8080 is unreachable (caller falls back to mock data). */
export async function fetchLiveCalls(): Promise<LiveCallRecord[] | null> {
  const data = await getJson<Record<string, unknown>[]>('/api/calls');
  return Array.isArray(data) ? data.map(normalizeLiveCall) : null;
}

export async function fetchCall(id: string): Promise<LiveCallRecord | null> {
  const data = await getJson<Record<string, unknown>>(`/api/calls/${encodeURIComponent(id)}`);
  return data ? normalizeLiveCall(data) : null;
}

export async function fetchEvents(limit = 30): Promise<LiveEvent[] | null> {
  const data = await getJson<Record<string, unknown>[]>(`/api/events?limit=${limit}`);
  if (!Array.isArray(data)) return null;
  return data.map((e) => ({
    id: Number(e.id),
    callId: String(e.callId ?? ''),
    type: String(e.type ?? ''),
    source: String(e.source ?? ''),
    msg: String(e.msg ?? ''),
    warn: Boolean(e.warn),
    createdAtMs: toMs(e.createdAt) ?? Date.now(),
  }));
}

export async function fetchOpsStats(): Promise<OpsStats | null> {
  const d = await getJson<Record<string, unknown>>('/api/stats');
  if (!d) return null;
  return {
    activeCalls: Number(d.activeCalls ?? 0),
    completedToday: Number(d.completedToday ?? 0),
    matchedToday: Number(d.matchedToday ?? 0),
    needsReview: Number(d.needsReview ?? 0),
    workersAvailable: Number(d.workersAvailable ?? 0),
    workersTotal: Number(d.workersTotal ?? 0),
    smsToday: Number(d.smsToday ?? 0),
    avgSecondsToYes: d.avgSecondsToYes == null ? null : Number(d.avgSecondsToYes),
    serverTimeMs: toMs(d.serverTime) ?? Date.now(),
  };
}

export interface LiveCallActionResult {
  call: LiveCallRecord;
  smsPreview: string | null;
  matchedWorkers: WorkerProfile[];
  dispatchMessage: string | null;
}

function toActionResult(data: Record<string, unknown> | null): LiveCallActionResult | null {
  if (!data || !data.call) return null;
  const dispatch = (data.dispatch ?? null) as Record<string, unknown> | null;
  const matchedRaw =
    dispatch && Array.isArray(dispatch.matchedWorkers) ? (dispatch.matchedWorkers as Record<string, unknown>[]) : [];
  return {
    call: normalizeLiveCall(data.call as Record<string, unknown>),
    smsPreview: dispatch?.smsPreview ? String(dispatch.smsPreview) : null,
    matchedWorkers: matchedRaw.map(normalizeWorker),
    dispatchMessage: dispatch?.message ? String(dispatch.message) : null,
  };
}

/** POST /api/calls/simulate — backend runs ML classify + guardrail + GBDT match + SMS. */
export async function simulateCall(req: {
  transcript: string;
  area: string;
  urgent?: boolean;
  language?: string;
  asrConfidence?: number | null;
  callerPhone?: string;
  maxDailyWageBdt?: number;
}): Promise<LiveCallActionResult | null> {
  return toActionResult(
    await postJson<Record<string, unknown>>('/api/calls/simulate', {
      transcript: req.transcript,
      area: req.area,
      urgent: req.urgent ?? true,
      language: req.language ?? 'auto',
      asrConfidence: req.asrConfidence ?? null,
      callerPhone: req.callerPhone,
      maxDailyWageBdt: req.maxDailyWageBdt,
    })
  );
}

/** POST /api/calls/{id}/override — operator gate (ASSIGN / REPEAT / DISPATCH). */
export async function overrideCall(
  id: string,
  body: {
    action: 'ASSIGN' | 'REPEAT' | 'DISPATCH';
    trade?: string;
    workerId?: string;
    transcript?: string;
    asrConfidence?: number | null;
  }
): Promise<LiveCallActionResult | null> {
  return toActionResult(await postJson<Record<string, unknown>>(`/api/calls/${encodeURIComponent(id)}/override`, body));
}

export interface SmsReplyResult {
  accepted: boolean;
  jobCode: string | null;
  reason: string;
  clientSms: string | null;
}

/** POST /api/sms/reply — a worker's "YES J-1027". */
export async function replySms(from: string, body: string): Promise<SmsReplyResult | null> {
  const d = await postJson<Record<string, unknown>>('/api/sms/reply', { from, body }, 6000);
  if (!d) return null;
  return {
    accepted: Boolean(d.accepted),
    jobCode: d.jobCode ? String(d.jobCode) : null,
    reason: String(d.reason ?? ''),
    clientSms: d.clientSms ? String(d.clientSms) : null,
  };
}

/** POST /api/admin/reset-calls — delete all calls/SMS/events and seed the initial call set. */
export async function resetCallData(): Promise<{ removedCalls: number; seededCalls: number } | null> {
  const d = await postJson<Record<string, unknown>>('/api/admin/reset-calls', {}, 15000);
  return d ? { removedCalls: Number(d.removedCalls ?? 0), seededCalls: Number(d.seededCalls ?? 0) } : null;
}
