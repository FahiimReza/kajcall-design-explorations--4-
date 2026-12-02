"""Fine-tuned Whisper (Dhaka Bangla / Banglish slang) speech recogniser."""
from __future__ import annotations

import io
import logging
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

import numpy as np

from .common import detect_language

log = logging.getLogger("kajcall.asr")

SAMPLE_RATE = 16_000
CHUNK_SECONDS = 30
FFMPEG_TIMEOUT_SEC = 30


class AudioDecodeError(Exception):
    """Uploaded bytes could not be turned into 16 kHz mono PCM."""


_EXT_BY_MIME = {"webm": ".webm", "ogg": ".ogg", "mp4": ".m4a", "m4a": ".m4a", "aac": ".m4a",
                "mpeg": ".mp3", "mp3": ".mp3", "wav": ".wav", "x-wav": ".wav", "flac": ".flac"}


def _suffix(filename: str | None, content_type: str | None) -> str:
    ext = Path(filename or "").suffix.lower()
    if ext:
        return ext
    sub = (content_type or "").split(";")[0].split("/")[-1].lower()
    return _EXT_BY_MIME.get(sub, ".bin")


def find_ffmpeg() -> str | None:
    """System ffmpeg on PATH, else the binary bundled by `imageio-ffmpeg` (pip), else None."""
    exe = shutil.which("ffmpeg")
    if exe:
        return exe
    try:
        import imageio_ffmpeg

        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:  # noqa: BLE001 - package missing or no binary for this platform
        return None


def decode_audio(data: bytes, filename: str | None = None, content_type: str | None = None) -> np.ndarray:
    """Decode browser/recorded audio (WebM/Opus, Ogg, MP4/AAC, MP3, WAV, FLAC) to 16 kHz mono float32.

    ffmpeg reads from a temp file (seekable input + a format hint from the extension) and has a
    timeout. Without ffmpeg only WAV/FLAC/Ogg (libsndfile) are supported. Raises AudioDecodeError
    with a readable reason instead of letting a fake/empty transcript through.
    """
    ffmpeg = find_ffmpeg()
    ffmpeg_error = None
    if ffmpeg:
        fd, path = tempfile.mkstemp(prefix="kajcall-asr-", suffix=_suffix(filename, content_type))
        try:
            with os.fdopen(fd, "wb") as fh:
                fh.write(data)
            proc = subprocess.run(
                [ffmpeg, "-nostdin", "-hide_banner", "-loglevel", "error", "-i", path,
                 "-vn", "-ac", "1", "-ar", str(SAMPLE_RATE), "-f", "f32le", "pipe:1"],
                capture_output=True,
                check=False,
                timeout=FFMPEG_TIMEOUT_SEC,
            )
            if proc.returncode == 0 and proc.stdout:
                return np.frombuffer(proc.stdout, dtype=np.float32).copy()
            ffmpeg_error = proc.stderr.decode(errors="ignore").strip()[:300] or "no audio stream"
            log.warning("ffmpeg decode failed: %s", ffmpeg_error)
        except subprocess.TimeoutExpired as exc:
            raise AudioDecodeError(f"ffmpeg timed out after {FFMPEG_TIMEOUT_SEC}s") from exc
        finally:
            try:
                os.remove(path)
            except OSError:
                pass
    # Fallback: libsndfile (WAV/FLAC/Ogg Vorbis) without ffmpeg.
    try:
        import soundfile as sf

        audio, sr = sf.read(io.BytesIO(data), dtype="float32", always_2d=True)
    except Exception as exc:  # noqa: BLE001
        if ffmpeg:
            raise AudioDecodeError(f"unsupported or corrupt audio ({ffmpeg_error})") from exc
        raise AudioDecodeError(
            "no ffmpeg found (PATH or imageio-ffmpeg), so WebM/Opus/MP4 browser recordings cannot be decoded "
            "(pip install imageio-ffmpeg, or winget install Gyan.FFmpeg)"
        ) from exc
    audio = audio.mean(axis=1)
    if sr != SAMPLE_RATE:
        import scipy.signal as sps

        audio = sps.resample_poly(audio, SAMPLE_RATE, sr).astype(np.float32)
    return audio


def analyze_speech(audio: np.ndarray) -> dict:
    """Cheap energy VAD on 30 ms frames: total duration, RMS and seconds of voiced audio."""
    duration = len(audio) / SAMPLE_RATE
    if audio.size == 0:
        return {"duration_sec": 0.0, "rms": 0.0, "speech_sec": 0.0, "peak": 0.0}
    frame = int(SAMPLE_RATE * 0.03)
    n = len(audio) // frame
    rms_total = float(np.sqrt(np.mean(audio.astype(np.float64) ** 2)))
    peak = float(np.max(np.abs(audio)))
    if n == 0:
        return {"duration_sec": duration, "rms": rms_total, "speech_sec": 0.0, "peak": peak}
    frames = audio[: n * frame].reshape(n, frame).astype(np.float64)
    frame_rms = np.sqrt(np.mean(frames ** 2, axis=1))
    noise_floor = float(np.percentile(frame_rms, 20))
    # Adaptive, but capped so loud continuous speech is never mistaken for the noise floor.
    threshold = max(0.006, min(noise_floor * 2.5, 0.02))
    speech_sec = float(np.sum(frame_rms > threshold)) * 0.03
    return {"duration_sec": round(duration, 2), "rms": round(rms_total, 5),
            "speech_sec": round(speech_sec, 2), "peak": round(peak, 4)}


class WhisperAsr:
    name = "whisper-banspeech-dhaka-slang-final"

    def __init__(self, model_dir: Path, device: str):
        import torch
        from transformers import WhisperForConditionalGeneration, WhisperProcessor

        self.torch = torch
        self.device = device
        self.dtype = torch.float16 if device == "cuda" else torch.float32
        self.processor = WhisperProcessor.from_pretrained(str(model_dir))
        self.model = WhisperForConditionalGeneration.from_pretrained(str(model_dir), dtype=self.dtype)
        self.model.to(device).eval()
        lang_to_id = getattr(self.model.generation_config, "lang_to_id", {}) or {}
        self.id_to_lang = {v: k.strip("<|>") for k, v in lang_to_id.items()}
        log.info("Whisper loaded on %s (%s)", device, self.dtype)

    def _detect(self, feats) -> str | None:
        try:
            with self.torch.inference_mode():
                ids = self.model.detect_language(feats)
            return self.id_to_lang.get(int(ids.reshape(-1)[0]))
        except Exception:  # noqa: BLE001 - detection is advisory only
            return None

    def transcribe(self, audio: np.ndarray, language_hint: str | None = "bn") -> dict:
        if audio.size == 0:
            return {"transcript": "", "language": "Bangla", "confidence": 0.0, "duration_sec": 0.0}
        peak = float(np.abs(audio).max())
        if peak > 0:
            audio = audio / max(peak, 1e-3) * 0.95
        chunk = SAMPLE_RATE * CHUNK_SECONDS
        texts: list[str] = []
        token_probs: list[float] = []
        hint = (language_hint or "auto").lower()
        lang: str | None = None
        if hint.startswith("en"):
            lang = "en"
        elif hint.startswith(("bn", "bangla", "bengali", "auto")):
            lang = "bn"  # Dhaka hotline default; may switch to 'en' after detection below
        detected: str | None = None
        for start in range(0, len(audio), chunk):
            piece = audio[start:start + chunk]
            if len(piece) < SAMPLE_RATE * 0.3:
                continue
            feats = self.processor(piece, sampling_rate=SAMPLE_RATE, return_tensors="pt").input_features
            feats = feats.to(self.device, dtype=self.dtype)
            if start == 0 and lang == "bn":
                # A 'bn' hint forces Bengali script even for English speech, which
                # garbles it; honour Whisper's own detection when it says English.
                detected = self._detect(feats)
                if detected == "en":
                    lang = "en"
            gen_kwargs = {"task": "transcribe", "max_new_tokens": 220, "no_repeat_ngram_size": 6,
                          "return_dict_in_generate": True, "output_scores": True}
            if lang:
                gen_kwargs["language"] = lang
            with self.torch.inference_mode():
                out = self.model.generate(feats, **gen_kwargs)
            text = self.processor.batch_decode(out.sequences, skip_special_tokens=True)[0].strip()
            if text:
                texts.append(text)
            try:
                scores = self.model.compute_transition_scores(out.sequences, out.scores, normalize_logits=True)
                probs = scores[0].float().exp().cpu().numpy()
                token_probs.extend([float(p) for p in probs if np.isfinite(p)])
            except Exception:  # noqa: BLE001 - confidence is best-effort
                pass
        transcript = " ".join(texts).strip()
        confidence = float(np.mean(token_probs)) if token_probs else 0.0
        return {
            "transcript": transcript,
            "language": detect_language(transcript) if transcript else "Bangla",
            "confidence": round(confidence, 4),
            "duration_sec": round(len(audio) / SAMPLE_RATE, 2),
            "decode_language": lang,
            "detected_language": detected,
        }
