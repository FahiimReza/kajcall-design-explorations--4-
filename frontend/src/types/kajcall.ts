export type ViewMode = 'admin' | 'dispatch' | 'mobile';
/** The four user-facing call states (Live, Halt, Waiting, Done); also the filter tabs. */
export type CallUiState = 'live' | 'halt' | 'waiting' | 'done';
export type CallFilter = CallUiState;
export type DispatchStrategy = 'balanced' | 'fastest';
export type DataSource = 'live' | 'offline';
export type MlSource = 'live' | 'offline';

export type KajCallTrade =
  | 'Electrician'
  | 'Plumber'
  | 'Painter'
  | 'Mason'
  | 'Carpenter'
  | 'General Labor';

export interface WorkerCandidate {
  id: string;
  name: string;
  /** Real position (OpenStreetMap radar markers). */
  latitude?: number;
  longitude?: number;
  x: number;
  y: number;
  distanceKm: number;
  etaMin: number;
  rating: string;
  phone: string;
  dailyWageBdt?: number;
}

export interface WorkerProfile {
  id: string;
  name: string;
  phone: string;
  trade: KajCallTrade;
  area: string;
  dailyWageBdt: number;
  rating: number;
  completedJobs: number;
  distanceKm: number;
  etaMin: number;
  available: boolean;
  verified: boolean;
  skills: string[];
  x: number;
  y: number;
  latitude?: number;
  longitude?: number;
}

export interface TradeProbability {
  trade: string;
  score: number;
  color: string;
}

export interface CallRecord {
  id: string;
  jobId: string;
  area: string;
  phone: string;
  lang: 'Banglish' | 'Bangla' | 'English';
  offset: number;
  asrAccuracy: number;
  lowConfidence: boolean;
  implicitMatch?: boolean;
  transcript: string;
  trade: string;
  tradeAccent: string;
  confidence: number;
  probabilities: TradeProbability[];
  cues: string[];
  urgent: boolean;
  when: string;
  qty: number;
  poolFunnel: string;
  acceptedCount: number;
  workers: WorkerCandidate[];
}

export type StageState = 'idle' | 'active' | 'done' | 'halt' | 'lock';

/** Real call lifecycle persisted by Spring Boot (PostgreSQL). */
export type LiveCallStatus = 'LIVE' | 'NEEDS_REVIEW' | 'MATCHED' | 'SMS_DISPATCHED' | 'COMPLETED';

/** A CallRecord hydrated from GET /api/calls, plus lifecycle metadata. */
export interface LiveCallRecord extends CallRecord {
  status: LiveCallStatus;
  createdAtMs: number;
  matchedAtMs: number | null;
  dispatchedAtMs: number | null;
  completedAtMs: number | null;
  classifierSource: string;
  guardrailFlagged: boolean;
  repeatCount: number;
  smsSentCount: number;
  assignedWorkerId: string | null;
  latitude: number;
  longitude: number;
}

export interface LiveEvent {
  id: number;
  callId: string;
  type: string;
  source: string;
  msg: string;
  warn: boolean;
  createdAtMs: number;
}

export interface OpsStats {
  activeCalls: number;
  completedToday: number;
  matchedToday: number;
  needsReview: number;
  workersAvailable: number;
  workersTotal: number;
  smsToday: number;
  avgSecondsToYes: number | null;
  serverTimeMs: number;
}

export interface MobileScenario {
  id: string;
  label: string;
  area: string;
  areaBn: string;
  trade: KajCallTrade;
  tradeBn: string;
  jobCode: string;
  workerName: string;
  workerPhone: string;
  dailyWageBdt: number;
  distanceBn: string;
  etaBn: string;
  urgencyBn: string;
  callerLine: string;
  workerSms: string;
  clientSms: string;
}

export interface NlpClassifyRequest {
  transcript: string;
  language?: string;
}

export interface NlpClassifyResponse {
  trade: KajCallTrade;
  confidence: number;
  implicit_match: boolean;
  cues: string[];
  probabilities: TradeProbability[];
  source: MlSource;
  latencyMs: number;
  note?: string;
}

export interface AsrTranscribeResponse {
  transcript: string;
  language: 'Bangla' | 'Banglish' | 'English';
  confidence: number;
  source: MlSource;
  latencyMs: number;
  note?: string;
}

export interface JobDispatchRequest {
  callerPhone: string;
  area: string;
  trade: KajCallTrade;
  transcript: string;
  urgency: 'ASAP' | 'Today' | 'Scheduled';
  maxDailyWageBdt: number;
  qty: number;
  strategy: DispatchStrategy;
  preferredWorkerIds?: string[];
  latitude?: number;
  longitude?: number;
}

export interface JobDispatchResponse {
  jobId: string;
  callId?: string;
  status: 'DISPATCHED' | 'QUEUED' | 'HELD_FOR_REVIEW' | 'FAILED';
  matchedWorkers: WorkerProfile[];
  smsSentCount: number;
  strategy: DispatchStrategy;
  source: DataSource;
  timestamp: string;
  smsPreview: string;
  message: string;
}

export interface ServiceHealth {
  springBoot: 'checking' | 'live' | 'offline';
  mlService: 'checking' | 'live' | 'offline';
  lastCheckedAt: string | null;
  springLatencyMs?: number;
  mlLatencyMs?: number;
  springError?: string;
  mlError?: string;
}
