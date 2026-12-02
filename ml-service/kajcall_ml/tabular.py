"""Tabular checkpoints: LightGBM fraud guardrail, HMM reliability,
TF-IDF/kNN skill-gap recommender and the GBDT dual-objective ranker.

Feature vectors are built in exactly the column order stored inside each
artifact (``feature_cols``) and passed as a named DataFrame, so LightGBM
validates names/shape and there can be no silent feature-order mismatch.
"""
from __future__ import annotations

import logging
from collections import Counter
from pathlib import Path

import joblib
import numpy as np
import pandas as pd

from .common import (
    SCAM_KEYWORDS,
    TRADE_CODE,
    TRADES,
    clean_text,
    commute_minutes,
    contains_any,
    extract_wage_bdt,
    haversine_km,
    in_dhaka_bounds,
    normalize_trade,
    wage_per_km,
)

log = logging.getLogger("kajcall.tabular")


def _frame(feature_cols: list[str], rows: list[dict]) -> pd.DataFrame:
    df = pd.DataFrame(rows)
    missing = [c for c in feature_cols if c not in df.columns]
    if missing:
        raise ValueError(f"missing features: {missing}")
    return df[feature_cols].astype("float64")


# --------------------------------------------------------------------------
# LightGBM fraud / anomaly guardrail (14 features)
# --------------------------------------------------------------------------
class FraudGuardrail:
    name = "lgbm_fraud_guardrail"

    def __init__(self, artifact: dict):
        self.model = artifact["model"]
        self.feature_cols: list[str] = list(artifact["feature_cols"])
        self.threshold = float(artifact.get("scam_flag_threshold", 0.35))
        self.anchor = (float(artifact["anchor_lat"]), float(artifact["anchor_lon"]))
        ws = artifact["wage_stats"]
        self.wage_stats = {
            str(r.trade): {
                "mean": float(r.trade_mean),
                "std": float(r.trade_std) or 1.0,
                "median": float(r.trade_median),
                "min": float(r.trade_min),
                "max": float(r.trade_max),
            }
            for r in ws.itertuples()
        }
        assert list(self.model.feature_name_) == self.feature_cols
        log.info("Fraud guardrail loaded (threshold %.2f)", self.threshold)

    @classmethod
    def load(cls, path: Path) -> "FraudGuardrail":
        return cls(joblib.load(path))

    def features(self, *, text: str, trade: str, offered_wage: float | None,
                 latitude: float | None, longitude: float | None) -> dict:
        trade = normalize_trade(trade)
        st = self.wage_stats[trade]
        wage = float(offered_wage if offered_wage else (extract_wage_bdt(text) or st["median"]))
        if latitude is not None and longitude is not None:
            dist = haversine_km(latitude, longitude, *self.anchor)
        else:
            dist = 3.0  # typical intra-Dhaka distance to anchor
        z = (wage - st["mean"]) / st["std"]
        cleaned = clean_text(text)
        return {
            "offered_wage": wage,
            "wage_z": z,
            "wage_abs_z": abs(z),
            "wage_ratio_median": wage / st["median"],
            "below_trade_min": float(wage < st["min"]),
            "above_trade_max": float(wage > st["max"]),
            "distance_km": dist,
            "est_commute_min": commute_minutes(dist),
            "wage_per_km": wage_per_km(wage, dist),
            "in_dhaka_bounds_num": float(in_dhaka_bounds(latitude, longitude)),
            "has_scam_keyword": float(bool(contains_any(text, SCAM_KEYWORDS))),
            "text_len": float(len(cleaned)),
            "word_count": float(len(cleaned.split())),
            "trade_code": float(TRADE_CODE[trade]),
        }

    def score(self, **kwargs) -> dict:
        """NOTE: the LightGBM positive class (1) is *legitimate* — verified by
        sensitivity probing (scam keywords, off-band wages and out-of-Dhaka
        locations all drive P(class=1) to 0). This matches the ranker feature
        ``legitimacy_score``. A post is flagged when legitimacy < threshold."""
        feats = self.features(**kwargs)
        legit = float(self.model.predict_proba(_frame(self.feature_cols, [feats]))[0, 1])
        proba = 1.0 - legit
        reasons = []
        if feats["has_scam_keyword"]:
            reasons.append("scam keyword (advance fee / OTP / deposit)")
        if feats["below_trade_min"]:
            reasons.append("wage below trade minimum")
        if feats["above_trade_max"]:
            reasons.append("wage above trade maximum")
        if not feats["in_dhaka_bounds_num"]:
            reasons.append("location outside Dhaka bounds")
        if feats["wage_abs_z"] > 2.5:
            reasons.append("wage is a statistical outlier")
        return {
            "fraud_probability": round(proba, 4),
            "legitimacy_score": round(legit, 4),
            "flagged": legit < self.threshold,
            "threshold": self.threshold,
            "reasons": reasons,
            "features": {k: round(v, 4) for k, v in feats.items()},
        }


# --------------------------------------------------------------------------
# HMM worker reliability (3 hidden states x 4 observations)
# --------------------------------------------------------------------------
class HmmReliability:
    name = "hmm_worker_reliability"

    def __init__(self, artifact: dict):
        self.pi = np.asarray(artifact["pi"], dtype=float)
        self.A = np.asarray(artifact["A"], dtype=float)
        self.B = np.asarray(artifact["B"], dtype=float)
        self.states: list[str] = list(artifact["state_names"])
        self.obs_to_id: dict[str, int] = dict(artifact["obs_to_id"])
        self.trade_medians: dict[str, float] = dict(artifact.get("trade_medians", {}))
        assert self.A.shape == (3, 3) and self.B.shape == (3, 4)

    @classmethod
    def load(cls, path: Path) -> "HmmReliability":
        return cls(joblib.load(path))

    def score(self, history: list[str] | None) -> dict:
        """Forward-filter the job-outcome history; reliability is the predicted
        probability that the *next* job is completed on time."""
        alpha = self.pi.copy()
        used = 0
        for obs in history or []:
            o = self.obs_to_id.get(str(obs).strip().lower())
            if o is None:
                continue
            if used > 0:
                alpha = alpha @ self.A
            alpha = alpha * self.B[:, o]
            s = alpha.sum()
            alpha = alpha / s if s > 0 else self.pi.copy()
            used += 1
        next_state = alpha @ self.A if used else alpha
        p_on_time = float(next_state @ self.B[:, self.obs_to_id["completed_on_time"]])
        return {
            "reliability_score": round(p_on_time, 4),
            "state": self.states[int(np.argmax(alpha))],
            "state_probabilities": {s: round(float(p), 4) for s, p in zip(self.states, alpha)},
            "observations_used": used,
        }


# --------------------------------------------------------------------------
# Skill-gap recommender (TF-IDF cosine kNN over 40k Dhaka job posts)
# --------------------------------------------------------------------------
class SkillGapRecommender:
    name = "skill_gap_recommender"

    def __init__(self, artifact: dict):
        self.vectorizer = artifact["vectorizer"]
        self.knn = artifact["knn"]
        self.pool: pd.DataFrame = artifact["pool_df"].reset_index(drop=True)
        self.trade_medians: dict[str, float] = dict(artifact["trade_medians"])
        self.top_k = int(artifact.get("top_k_skills", 4))
        assert self.knn.n_features_in_ == len(self.vectorizer.vocabulary_)
        # Per-trade skill demand and wage lift tables.
        self.trade_skill_stats: dict[str, list[dict]] = {}
        for trade in TRADES:
            sub = self.pool[self.pool["trade"] == trade]
            med = self.trade_medians.get(trade, float(sub["offered_wage"].median()))
            counts: Counter = Counter()
            wages: dict[str, list[float]] = {}
            for skills, wage in zip(sub["skills"], sub["offered_wage"]):
                for s in skills:
                    counts[s] += 1
                    wages.setdefault(s, []).append(float(wage))
            rows = []
            for s, c in counts.items():
                sm = float(np.median(wages[s]))
                rows.append({
                    "skill": s,
                    "demand_share": c / max(len(sub), 1),
                    "median_wage": sm,
                    "wage_lift_bdt": sm - med,
                })
            rows.sort(key=lambda r: -r["demand_share"])
            self.trade_skill_stats[trade] = rows
        self.all_skills = sorted({s for l in self.pool["skills"] for s in l})
        log.info("Skill recommender: %d pool jobs, %d skills", len(self.pool), len(self.all_skills))

    @classmethod
    def load(cls, path: Path) -> "SkillGapRecommender":
        return cls(joblib.load(path))

    def neighbours(self, text: str, k: int = 25) -> pd.DataFrame:
        vec = self.vectorizer.transform([clean_text(text)])
        k = min(k, len(self.pool))
        dist, idx = self.knn.kneighbors(vec, n_neighbors=k)
        out = self.pool.iloc[idx[0]].copy()
        out["similarity"] = 1.0 - dist[0]
        return out

    def required_skills(self, text: str, trade: str | None = None) -> dict:
        """Infer the skills a job needs from its nearest historical posts."""
        nb = self.neighbours(text)
        if trade:
            same = nb[nb["trade"] == normalize_trade(trade)]
            if len(same) >= 3:
                nb = same
        weights: Counter = Counter()
        total = float(nb["similarity"].clip(lower=0).sum()) or 1.0
        for skills, sim in zip(nb["skills"], nb["similarity"]):
            for s in skills:
                weights[s] += max(float(sim), 0.0)
        ranked = [(s, w / total) for s, w in weights.most_common()]
        required = [s for s, w in ranked if w >= 0.15][: self.top_k] or [s for s, _ in ranked[:1]]
        return {
            "required_skills": required,
            "skill_weights": {s: round(w, 4) for s, w in ranked[:8]},
            "neighbour_median_wage": float(nb["offered_wage"].median()) if len(nb) else None,
        }

    def wage_lift(self, trade: str, skills: list[str]) -> float:
        stats = {r["skill"]: r for r in self.trade_skill_stats.get(normalize_trade(trade), [])}
        lifts = [stats[s]["wage_lift_bdt"] for s in skills if s in stats]
        return float(np.mean(lifts)) if lifts else 0.0

    def recommend(self, *, trade: str, worker_skills: list[str], transcript: str | None, top_k: int | None) -> dict:
        trade = normalize_trade(trade)
        k = top_k or self.top_k
        have = {s.strip().lower() for s in worker_skills}
        local = self.required_skills(transcript, trade)["skill_weights"] if transcript else {}
        med = self.trade_medians.get(trade, 0.0)
        recs = []
        for r in self.trade_skill_stats.get(trade, []):
            if r["skill"] in have:
                continue
            local_boost = local.get(r["skill"], 0.0)
            priority = r["demand_share"] * (1.0 + max(r["wage_lift_bdt"], 0.0) / max(med, 1.0)) + local_boost
            recs.append({
                "skill": r["skill"],
                "label": r["skill"].replace("_", " ").title(),
                "demand_share": round(r["demand_share"], 4),
                "median_wage_bdt": round(r["median_wage"], 0),
                "wage_lift_bdt": round(r["wage_lift_bdt"], 0),
                "wage_lift_pct": round(100.0 * r["wage_lift_bdt"] / max(med, 1.0), 1),
                "local_demand": round(local_boost, 4),
                "priority": round(priority, 4),
            })
        recs.sort(key=lambda r: -r["priority"])
        covered = [r["skill"] for r in self.trade_skill_stats.get(trade, []) if r["skill"] in have]
        return {
            "trade": trade,
            "trade_median_wage_bdt": med,
            "current_skills": sorted(have),
            "covered_in_trade": covered,
            "recommendations": recs[:k],
        }


# --------------------------------------------------------------------------
# GBDT dual-objective ranker (fit regressor + accept classifier, 13 features)
# --------------------------------------------------------------------------
class DualObjectiveRanker:
    name = "gbdt_dual_objective_ranker"

    def __init__(self, artifact: dict):
        self.fit_model = artifact["fit_model"]
        self.accept_model = artifact["accept_model"]
        self.feature_cols: list[str] = list(artifact["feature_cols"])
        self.fit_w = float(artifact.get("fit_weight", 0.55))
        self.accept_w = float(artifact.get("accept_weight", 0.45))
        assert list(self.fit_model.feature_name_) == self.feature_cols
        assert list(self.accept_model.feature_name_) == self.feature_cols
        log.info("Dual ranker loaded (fit %.2f / accept %.2f)", self.fit_w, self.accept_w)

    @classmethod
    def load(cls, path: Path) -> "DualObjectiveRanker":
        return cls(joblib.load(path))

    def build_features(self, *, offered_wage: float, worker_wage: float, distance_km: float,
                       nlp_max_conf: float, nlp_worker_trade_prob: float, nlp_trade_match: bool,
                       legitimacy_score: float, flagged: bool, skill_overlap_ratio: float,
                       skill_wage_lift_norm: float, reliability: float) -> dict:
        return {
            "offered_wage": float(offered_wage),
            "wage_ratio_to_worker": float(offered_wage) / max(float(worker_wage), 1.0),
            "distance_km": float(distance_km),
            "est_commute_min": commute_minutes(distance_km),
            "wage_per_km": wage_per_km(offered_wage, distance_km),
            "nlp_max_conf": float(nlp_max_conf),
            "nlp_worker_trade_prob": float(np.clip(nlp_worker_trade_prob, 0.1, 0.9)),
            "nlp_trade_match": float(bool(nlp_trade_match)),
            "legitimacy_score": float(legitimacy_score),
            "is_flagged_scam": float(bool(flagged)),
            "skill_overlap_ratio": float(np.clip(skill_overlap_ratio, 0.0, 1.0)),
            "skill_wage_lift_norm": float(skill_wage_lift_norm),
            "worker_reliability_score": float(reliability),
        }

    def score(self, rows: list[dict]) -> list[dict]:
        if not rows:
            return []
        x = _frame(self.feature_cols, rows)
        fit = self.fit_model.predict(x)
        acc = self.accept_model.predict_proba(x)[:, 1]
        fit_n = np.clip(fit, 0.0, 1.0)
        final = self.fit_w * fit_n + self.accept_w * acc
        return [
            {"fit_score": round(float(f), 4), "accept_probability": round(float(a), 4), "score": round(float(s), 4)}
            for f, a, s in zip(fit, acc, final)
        ]
