"""Trade classification: fine-tuned BanglishBERT (ELECTRA) + TF-IDF/MultinomialNB.

The two models are ensembled with a weighted average of class probabilities.
If BanglishBERT fails to load, the NB model alone serves predictions.
"""
from __future__ import annotations

import json
import logging
from pathlib import Path

import joblib
import numpy as np

from .common import (
    EXPLICIT_TRADE_TERMS,
    TRADE_COLOR,
    TRADE_DISPLAY,
    TRADES,
    clean_text,
    contains_any,
)

log = logging.getLogger("kajcall.trade")

BERT_WEIGHT = 0.65
NB_WEIGHT = 0.35
BERT_MAX_LENGTH = 64  # from skill artifact: bert_max_length


class TfidfNbTradeModel:
    name = "tfidf_nb_trade"

    def __init__(self, model_dir: Path):
        self.vectorizer = joblib.load(model_dir / "tfidf_vectorizer.joblib")  # FeatureUnion(word, char_wb)
        self.nb = joblib.load(model_dir / "multinomial_nb.joblib")
        labels = json.loads((model_dir / "labels.json").read_text(encoding="utf-8"))
        self.id2label = {int(k): v for k, v in labels["id2label"].items()}
        assert [self.id2label[i] for i in range(len(self.id2label))] == TRADES, "label order mismatch"
        n_feats = self.nb.n_features_in_
        names = self.vectorizer.get_feature_names_out()
        assert len(names) == n_feats, f"vectorizer emits {len(names)} features, NB expects {n_feats}"
        # Keep only word-level features for human-readable cues.
        self._word_idx = np.array([i for i, n in enumerate(names) if n.startswith("word__")])
        self._word_names = np.array([names[i][len("word__"):] for i in self._word_idx])
        log.info("TF-IDF+NB loaded: %d features (%d word-level)", n_feats, len(self._word_idx))

    def predict_proba(self, texts: list[str]) -> np.ndarray:
        x = self.vectorizer.transform(texts)
        return self.nb.predict_proba(x)

    def cues(self, text: str, class_idx: int, top_n: int = 4) -> list[str]:
        """Tokens whose NB log-likelihood most favours the predicted class."""
        x = self.vectorizer.transform([text]).tocsr()
        logp = self.nb.feature_log_prob_
        margin = logp[class_idx] - np.delete(logp, class_idx, axis=0).max(axis=0)
        row = x[0]
        words = set(text.split())
        scored: list[tuple[float, str]] = []
        word_pos = {j: k for k, j in enumerate(self._word_idx)}
        for j, v in zip(row.indices, row.data):
            k = word_pos.get(j)
            if k is None:
                continue
            tok = str(self._word_names[k])
            # sklearn's \w token pattern splits Bengali at vowel signs; only keep
            # cues that read as real substrings of the caller's sentence.
            if tok in ("num",) or len(tok) < 2 or tok not in text:
                continue
            if not all(part in words for part in tok.split()):
                continue
            scored.append((v * margin[j], tok))
        scored.sort(reverse=True)
        out: list[str] = []
        for s, tok in scored:
            if s <= 0:
                break
            if any(tok in o or o in tok for o in out):
                continue
            out.append(tok)
            if len(out) >= top_n:
                break
        return out


class BanglishBertTradeModel:
    name = "banglishbert_trade"

    def __init__(self, model_dir: Path, device: str):
        import torch
        from transformers import AutoModelForSequenceClassification, AutoTokenizer

        self.torch = torch
        self.device = device
        self.tokenizer = AutoTokenizer.from_pretrained(str(model_dir))
        self.model = AutoModelForSequenceClassification.from_pretrained(str(model_dir))
        self.model.to(device).eval()
        id2label = {int(k): v for k, v in self.model.config.id2label.items()}
        assert [id2label[i] for i in range(len(id2label))] == TRADES, "BERT label order mismatch"
        log.info("BanglishBERT loaded on %s", device)

    def predict_proba(self, texts: list[str]) -> np.ndarray:
        enc = self.tokenizer(
            texts,
            padding=True,
            truncation=True,
            max_length=BERT_MAX_LENGTH,
            return_tensors="pt",
        )
        enc = {k: v.to(self.device) for k, v in enc.items() if k in ("input_ids", "attention_mask", "token_type_ids")}
        with self.torch.inference_mode():
            logits = self.model(**enc).logits
        return self.torch.softmax(logits.float(), dim=-1).cpu().numpy()


class TradeClassifier:
    """Ensemble facade used by the API layer."""

    def __init__(self, nb: TfidfNbTradeModel | None, bert: BanglishBertTradeModel | None):
        if nb is None and bert is None:
            raise RuntimeError("No trade model available")
        self.nb = nb
        self.bert = bert

    @property
    def mode(self) -> str:
        if self.nb and self.bert:
            return "banglishbert+tfidf_nb_ensemble"
        return "banglishbert" if self.bert else "tfidf_nb"

    def predict(self, transcript: str) -> dict:
        text = clean_text(transcript)
        parts: dict[str, list[float]] = {}
        probs = np.zeros(len(TRADES))
        weight = 0.0
        if self.bert is not None:
            pb = self.bert.predict_proba([text])[0]
            parts["banglishbert"] = [round(float(p), 4) for p in pb]
            probs += BERT_WEIGHT * pb
            weight += BERT_WEIGHT
        if self.nb is not None:
            pn = self.nb.predict_proba([text])[0]
            parts["tfidf_nb"] = [round(float(p), 4) for p in pn]
            probs += NB_WEIGHT * pn
            weight += NB_WEIGHT
        probs /= weight
        idx = int(np.argmax(probs))
        label = TRADES[idx]
        explicit = contains_any(transcript, EXPLICIT_TRADE_TERMS[label])
        cues = self.nb.cues(text, idx) if self.nb else []
        if explicit:
            cues = list(dict.fromkeys(explicit + cues))[:4]
        if not cues:
            cues = [w for w in text.split() if w != "<num>" and len(w) > 2][:2]
        order = np.argsort(-probs)
        return {
            "label": label,
            "trade": TRADE_DISPLAY[label],
            "confidence": round(float(probs[idx]), 4),
            "probs": {TRADES[i]: float(probs[i]) for i in range(len(TRADES))},
            "probabilities": [
                {
                    "trade": TRADE_DISPLAY[TRADES[i]],
                    "label": TRADES[i],
                    "score": round(float(probs[i]) * 100, 1),
                    "color": TRADE_COLOR[TRADES[i]],
                }
                for i in order[:4]
            ],
            "cues": cues,
            "implicit_match": not explicit,
            "components": parts,
            "clean_text": text,
        }
