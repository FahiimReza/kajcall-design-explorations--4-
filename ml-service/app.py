"""KajCall (কাজ কল) ML inference service — FastAPI on :8001.

Serves all 7 trained checkpoints under ./models:

  whisper-banspeech-dhaka-slang-final  -> POST /api/asr/transcribe
  banglishbert_trade + tfidf_nb_trade  -> POST /api/nlp/classify-trade
  lgbm_fraud_guardrail.joblib          -> POST /api/guardrail/score (also inside classify-trade)
  gbdt_dual_objective_ranker.joblib    -> POST /api/rank/workers
  hmm_worker_reliability.joblib        -> POST /api/rank/reliability (also inside rank/workers)
  skill_gap_recommender.joblib         -> POST /api/recommend/skill-gap

Run:  python app.py      (or)  uvicorn app:app --host 0.0.0.0 --port 8001
Env:  KAJCALL_MODELS_DIR, KAJCALL_DEVICE=cuda|cpu, KAJCALL_SKIP_WHISPER=1
"""
from __future__ import annotations

import logging
import os
import time
import warnings
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Optional

import numpy as np
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from kajcall_ml.common import (
    TRADE_DISPLAY,
    TRADES,
    detect_language,
    extract_wage_bdt,
    haversine_km,
    normalize_trade,
)

warnings.filterwarnings("ignore", category=UserWarning, module="sklearn")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("kajcall.ml")

MODELS_DIR = Path(os.environ.get("KAJCALL_MODELS_DIR", Path(__file__).parent / "models")).resolve()

CHECKPOINTS = [
    "whisper-banspeech-dhaka-slang-final",
    "banglishbert_trade",
    "tfidf_nb_trade",
    "gbdt_dual_objective_ranker.joblib",
    "hmm_worker_reliability.joblib",
    "skill_gap_recommender.joblib",
    "lgbm_fraud_guardrail.joblib",
]


def _pick_device() -> str:
    forced = os.environ.get("KAJCALL_DEVICE")
    if forced:
        return forced
    try:
        import torch

        return "cuda" if torch.cuda.is_available() else "cpu"
    except Exception:  # noqa: BLE001
        return "cpu"


class ModelRegistry:
    """Loads every checkpoint once; each failure is isolated and reported."""

    def __init__(self, models_dir: Path):
        self.dir = models_dir
        self.device = _pick_device()
        self.status: dict[str, dict[str, Any]] = {}
        self.asr = None
        self.trade = None
        self.fraud = None
        self.hmm = None
        self.skills = None
        self.ranker = None

    def _load(self, key: str, fn):
        t0 = time.perf_counter()
        try:
            obj = fn()
            self.status[key] = {"loaded": True, "load_sec": round(time.perf_counter() - t0, 2)}
            return obj
        except Exception as exc:  # noqa: BLE001
            log.exception("Failed to load %s", key)
            self.status[key] = {"loaded": False, "error": f"{type(exc).__name__}: {exc}"[:400]}
            return None

    def load_all(self) -> None:
        from kajcall_ml.tabular import DualObjectiveRanker, FraudGuardrail, HmmReliability, SkillGapRecommender
        from kajcall_ml.trade import BanglishBertTradeModel, TfidfNbTradeModel, TradeClassifier

        log.info("Loading checkpoints from %s on %s", self.dir, self.device)
        nb = self._load("tfidf_nb_trade", lambda: TfidfNbTradeModel(self.dir / "tfidf_nb_trade"))
        bert = self._load("banglishbert_trade", lambda: BanglishBertTradeModel(self.dir / "banglishbert_trade", self.device))
        if nb or bert:
            self.trade = TradeClassifier(nb, bert)
        self.fraud = self._load("lgbm_fraud_guardrail.joblib", lambda: FraudGuardrail.load(self.dir / "lgbm_fraud_guardrail.joblib"))
        self.hmm = self._load("hmm_worker_reliability.joblib", lambda: HmmReliability.load(self.dir / "hmm_worker_reliability.joblib"))
        self.skills = self._load("skill_gap_recommender.joblib", lambda: SkillGapRecommender.load(self.dir / "skill_gap_recommender.joblib"))
        self.ranker = self._load("gbdt_dual_objective_ranker.joblib", lambda: DualObjectiveRanker.load(self.dir / "gbdt_dual_objective_ranker.joblib"))
        if os.environ.get("KAJCALL_SKIP_WHISPER") == "1":
            self.status["whisper-banspeech-dhaka-slang-final"] = {"loaded": False, "error": "skipped (KAJCALL_SKIP_WHISPER=1)"}
        else:
            from kajcall_ml.asr import WhisperAsr

            self.asr = self._load("whisper-banspeech-dhaka-slang-final",
                                  lambda: WhisperAsr(self.dir / "whisper-banspeech-dhaka-slang-final", self.device))
        self._warmup()

    def _warmup(self) -> None:
        try:
            if self.trade:
                self.trade.predict("bhai basar breaker trip kortese electrician lagbe")
            if self.asr:
                self.asr.transcribe(np.zeros(16000, dtype=np.float32) + 1e-4)
        except Exception:  # noqa: BLE001
            log.warning("Warm-up failed", exc_info=True)


registry = ModelRegistry(MODELS_DIR)


@asynccontextmanager
async def lifespan(_: FastAPI):
    registry.load_all()
    loaded = sum(1 for s in registry.status.values() if s.get("loaded"))
    log.info("KajCall ML ready: %d/%d checkpoints loaded", loaded, len(CHECKPOINTS))
    yield


app = FastAPI(title="KajCall ML Service", version="1.0.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:8080"],
    allow_origin_regex=r"https?://(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)(:\d+)?",
    allow_methods=["*"],
    allow_headers=["*"],
)


# --------------------------------------------------------------------------
# Schemas
# --------------------------------------------------------------------------
class ClassifyRequest(BaseModel):
    transcript: str
    language: Optional[str] = "auto"
    offered_wage: Optional[float] = None
    latitude: Optional[float] = None
    longitude: Optional[float] = None


class GuardrailRequest(BaseModel):
    transcript: str = ""
    trade: Optional[str] = None
    offered_wage: Optional[float] = None
    latitude: Optional[float] = None
    longitude: Optional[float] = None


class JobContext(BaseModel):
    trade: Optional[str] = None
    offered_wage: Optional[float] = None
    latitude: float
    longitude: float
    transcript: Optional[str] = ""
    nlp_probabilities: Optional[dict[str, float]] = None
    nlp_confidence: Optional[float] = None
    guardrail_probability: Optional[float] = None


class WorkerCandidateIn(BaseModel):
    id: str
    trade: str
    secondary_trade: Optional[str] = None
    daily_wage: float
    latitude: float
    longitude: float
    distance_km: Optional[float] = None
    skills: list[str] = Field(default_factory=list)
    history: list[str] = Field(default_factory=list)
    rating: Optional[float] = None


class RankRequest(BaseModel):
    job: JobContext
    workers: list[WorkerCandidateIn]
    top_k: Optional[int] = None


class ReliabilityRequest(BaseModel):
    history: list[str] = Field(default_factory=list)


class SkillGapRequest(BaseModel):
    trade: str
    worker_skills: list[str] = Field(default_factory=list)
    transcript: Optional[str] = None
    top_k: Optional[int] = None


def _require(obj, name: str):
    if obj is None:
        raise HTTPException(status_code=503, detail=f"{name} checkpoint not loaded: {registry.status.get(name)}")
    return obj


# --------------------------------------------------------------------------
# Routes
# --------------------------------------------------------------------------
@app.get("/health")
@app.get("/api/ml/health")
def health() -> dict:
    import platform

    gpu = None
    try:
        import torch

        if torch.cuda.is_available():
            gpu = torch.cuda.get_device_name(0)
    except Exception:  # noqa: BLE001
        pass
    loaded = [k for k in CHECKPOINTS if registry.status.get(k, {}).get("loaded")]
    return {
        "status": "ok" if len(loaded) == len(CHECKPOINTS) else ("degraded" if loaded else "down"),
        "service": "kajcall-ml",
        "device": registry.device,
        "gpu": gpu,
        "python": platform.python_version(),
        "models_dir": str(registry.dir),
        "loaded": loaded,
        "checkpoints": {k: registry.status.get(k, {"loaded": False, "error": "not attempted"}) for k in CHECKPOINTS},
        "trade_mode": registry.trade.mode if registry.trade else None,
    }


MIN_AUDIO_SEC = 0.4
MIN_SPEECH_SEC = 0.25


class AsrError(Exception):
    """ASR failure rendered as {engine: "error", transcript: "", code, message, detail} — never a fake transcript."""

    def __init__(self, status: int, code: str, message: str, **extra):
        super().__init__(message)
        self.status, self.code, self.message, self.extra = status, code, message, extra


def _asr_error(status: int, code: str, message: str, **extra) -> AsrError:
    return AsrError(status, code, message, **extra)


@app.exception_handler(AsrError)
async def _asr_error_handler(_request, exc: AsrError):
    from fastapi.responses import JSONResponse

    detail = {"code": exc.code, "message": exc.message, **exc.extra}
    log.warning("ASR %s (%s): %s", exc.status, exc.code, exc.message)
    return JSONResponse(
        status_code=exc.status,
        content={"engine": "error", "transcript": "", "code": exc.code, "message": exc.message, "detail": detail},
    )


@app.post("/api/asr/transcribe")
async def transcribe(
    file: UploadFile = File(...),
    hint_language: Optional[str] = Form(None),
    language: Optional[str] = Form(None),
) -> dict:
    """Browser MediaRecorder WebM/Opus (or Ogg/MP4/WAV/MP3) → 16 kHz mono → Whisper.

    Errors: 400 empty_upload · 415 decode_failed · 422 too_short / no_speech / no_transcript ·
    500 asr_failed · 503 not_loaded. A transcript is only returned when Whisper produced one.
    """
    # `hint_language` (preferred) or legacy `language`: 'bn' (default), 'en', or 'auto'.
    language = (hint_language or language or "bn").strip() or "bn"
    if registry.asr is None:
        raise _asr_error(503, "not_loaded", "Whisper ASR checkpoint is not loaded",
                         status=registry.status.get("whisper-banspeech-dhaka-slang-final"))
    asr = registry.asr
    from kajcall_ml.asr import AudioDecodeError, analyze_speech, decode_audio

    t0 = time.perf_counter()
    data = await file.read()
    if not data:
        raise _asr_error(400, "empty_upload", "The uploaded audio file is empty (0 bytes)")
    try:
        audio = decode_audio(data, file.filename, file.content_type)
    except AudioDecodeError as exc:
        raise _asr_error(415, "decode_failed",
                         f"Could not decode audio ({file.content_type or 'unknown type'}, {len(data)} bytes): {exc}") from exc

    speech = analyze_speech(audio)
    if speech["duration_sec"] < MIN_AUDIO_SEC:
        raise _asr_error(422, "too_short", f"Recording too short ({speech['duration_sec']} s) — speak for at least a second",
                         **speech)
    if speech["speech_sec"] < MIN_SPEECH_SEC:
        raise _asr_error(422, "no_speech", "No speech detected (silence or mic muted)", **speech)

    try:
        out = asr.transcribe(audio, language)
    except Exception as exc:  # noqa: BLE001
        log.exception("Whisper transcription failed")
        raise _asr_error(500, "asr_failed", f"Whisper failed: {type(exc).__name__}: {exc}"[:300]) from exc
    if not out.get("transcript", "").strip():
        raise _asr_error(422, "no_transcript", "Whisper could not recognise any words in the audio", **speech)

    out.update({
        "engine": asr.name,
        "model": asr.name,
        "hint_language": language,
        "device": registry.device,
        "latency_ms": int((time.perf_counter() - t0) * 1000),
        "filename": file.filename,
        "content_type": file.content_type,
        "bytes": len(data),
        "speech": speech,
    })
    return out


def _guardrail(text: str, trade: str, wage: float | None, lat: float | None, lon: float | None) -> dict | None:
    if registry.fraud is None:
        return None
    return registry.fraud.score(text=text, trade=trade, offered_wage=wage, latitude=lat, longitude=lon)


@app.post("/api/nlp/classify-trade")
def classify_trade(req: ClassifyRequest) -> dict:
    clf = _require(registry.trade, "banglishbert_trade")
    if not req.transcript.strip():
        raise HTTPException(status_code=400, detail="transcript is empty")
    t0 = time.perf_counter()
    pred = clf.predict(req.transcript)
    guard = _guardrail(req.transcript, pred["label"], req.offered_wage, req.latitude, req.longitude)
    return {
        "trade": pred["trade"],
        "label": pred["label"],
        "confidence": pred["confidence"],
        "probabilities": pred["probabilities"],
        "all_probabilities": {k: round(v, 4) for k, v in pred["probs"].items()},
        "cues": pred["cues"],
        "implicit_match": pred["implicit_match"],
        "guardrail_flagged": bool(guard and guard["flagged"]),
        "guardrail": guard,
        "language": detect_language(req.transcript) if (req.language or "auto") == "auto" else req.language,
        "extracted_wage_bdt": extract_wage_bdt(req.transcript),
        "model": clf.mode,
        "components": pred["components"],
        "latency_ms": int((time.perf_counter() - t0) * 1000),
    }


@app.post("/api/guardrail/score")
def guardrail_score(req: GuardrailRequest) -> dict:
    _require(registry.fraud, "lgbm_fraud_guardrail.joblib")
    trade = req.trade
    if not trade and registry.trade and req.transcript.strip():
        trade = registry.trade.predict(req.transcript)["label"]
    return _guardrail(req.transcript, normalize_trade(trade), req.offered_wage, req.latitude, req.longitude)


@app.post("/api/rank/reliability")
def reliability(req: ReliabilityRequest) -> dict:
    return _require(registry.hmm, "hmm_worker_reliability.joblib").score(req.history)


@app.post("/api/rank/workers")
def rank_workers(req: RankRequest) -> dict:
    ranker = _require(registry.ranker, "gbdt_dual_objective_ranker.joblib")
    t0 = time.perf_counter()
    job = req.job
    transcript = job.transcript or ""

    probs = job.nlp_probabilities
    if probs:
        probs = {normalize_trade(k): float(v) for k, v in probs.items()}
        total = sum(probs.values())
        if total > 1.5:  # percentages
            probs = {k: v / 100.0 for k, v in probs.items()}
    elif registry.trade and transcript.strip():
        probs = registry.trade.predict(transcript)["probs"]
    else:
        t = normalize_trade(job.trade)
        probs = {k: (0.85 if k == t else 0.03) for k in TRADES}
    predicted = normalize_trade(job.trade) if job.trade else max(probs, key=probs.get)
    nlp_conf = float(job.nlp_confidence) if job.nlp_confidence is not None else max(probs.values())
    if nlp_conf > 1:
        nlp_conf /= 100.0

    wage = job.offered_wage or extract_wage_bdt(transcript)
    if not wage and registry.hmm:
        wage = registry.hmm.trade_medians.get(predicted, registry.hmm.trade_medians.get("default", 1350.0))
    wage = float(wage or 1350.0)

    if job.guardrail_probability is not None:
        fraud_p = float(job.guardrail_probability)
        flagged = fraud_p >= (registry.fraud.threshold if registry.fraud else 0.35)
    else:
        g = _guardrail(transcript, predicted, wage, job.latitude, job.longitude)
        fraud_p, flagged = (g["fraud_probability"], g["flagged"]) if g else (0.05, False)

    required: list[str] = []
    if registry.skills and transcript.strip():
        required = registry.skills.required_skills(transcript, predicted)["required_skills"]

    rows, meta = [], []
    for w in req.workers:
        dist = w.distance_km if w.distance_km is not None else haversine_km(job.latitude, job.longitude, w.latitude, w.longitude)
        wt = normalize_trade(w.trade)
        st = normalize_trade(w.secondary_trade) if w.secondary_trade else None
        trade_prob = max(probs.get(wt, 0.0), probs.get(st, 0.0) if st else 0.0)
        wskills = {s.strip().lower() for s in w.skills}
        overlap = (len(wskills & set(required)) / len(required)) if required else 0.0
        lift = registry.skills.wage_lift(wt, sorted(wskills & set(required))) if (registry.skills and required) else 0.0
        rel = registry.hmm.score(w.history) if registry.hmm else {"reliability_score": 0.7, "state": "unknown"}
        feats = ranker.build_features(
            offered_wage=wage,
            worker_wage=w.daily_wage,
            distance_km=dist,
            nlp_max_conf=nlp_conf,
            nlp_worker_trade_prob=trade_prob,
            nlp_trade_match=(wt == predicted or st == predicted),
            legitimacy_score=1.0 - fraud_p,
            flagged=flagged,
            skill_overlap_ratio=overlap,
            skill_wage_lift_norm=lift / max(wage, 1.0),
            reliability=rel["reliability_score"],
        )
        rows.append(feats)
        meta.append((w, dist, rel))

    scores = ranker.score(rows)
    ranked = []
    for (w, dist, rel), sc, feats in zip(meta, scores, rows):
        ranked.append({
            "id": w.id,
            **sc,
            "distance_km": round(dist, 3),
            "reliability": rel,
            "features": {k: round(v, 4) for k, v in feats.items()},
        })
    ranked.sort(key=lambda r: -r["score"])
    for i, r in enumerate(ranked, start=1):
        r["rank"] = i
    if req.top_k:
        ranked = ranked[: req.top_k]
    return {
        "job": {
            "trade": predicted,
            "trade_display": TRADE_DISPLAY[predicted],
            "offered_wage": wage,
            "required_skills": required,
            "fraud_probability": fraud_p,
            "guardrail_flagged": flagged,
            "nlp_confidence": round(nlp_conf, 4),
        },
        "ranked": ranked,
        "model": ranker.name,
        "weights": {"fit": ranker.fit_w, "accept": ranker.accept_w},
        "latency_ms": int((time.perf_counter() - t0) * 1000),
    }


@app.post("/api/recommend/skill-gap")
def skill_gap(req: SkillGapRequest) -> dict:
    rec = _require(registry.skills, "skill_gap_recommender.joblib")
    return rec.recommend(trade=req.trade, worker_skills=req.worker_skills, transcript=req.transcript, top_k=req.top_k)


@app.post("/api/pipeline/voice-request")
async def voice_pipeline(file: UploadFile = File(...), hint_language: str = Form("bn")) -> dict:
    """ASR -> trade classification -> guardrail in one call."""
    asr = await transcribe(file, hint_language=hint_language, language=None)
    if not asr["transcript"]:
        return {"asr": asr, "nlp": None}
    return {"asr": asr, "nlp": classify_trade(ClassifyRequest(transcript=asr["transcript"]))}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=int(os.environ.get("PORT", "8001")))
