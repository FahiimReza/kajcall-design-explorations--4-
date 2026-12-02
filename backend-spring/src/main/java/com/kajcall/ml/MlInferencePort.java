package com.kajcall.ml;

import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * Port (hexagonal style) for everything the backend needs from the ML service.
 * Every method returns {@link Optional#empty()} when the ML service is down so
 * callers can fall back to heuristics — the platform never hard-fails on ML.
 */
public interface MlInferencePort {

    Optional<TradePrediction> classifyTrade(String transcript, Integer offeredWage, Double lat, Double lon);

    Optional<RankingResult> rankWorkers(RankingRequest request);

    Optional<Map<String, Object>> recommendSkillGap(String trade, List<String> workerSkills, String transcript);

    Optional<Map<String, Object>> health();

    /** Result of BanglishBERT + TF-IDF/NB + LightGBM guardrail. confidence is 0..1. */
    record TradePrediction(String label, String display, double confidence, boolean implicitMatch,
                           boolean guardrailFlagged, List<String> cues,
                           List<Map<String, Object>> probabilities, Map<String, Double> allProbabilities,
                           String source) {
    }

    record Candidate(String id, String trade, String secondaryTrade, int dailyWage, double latitude,
                     double longitude, double distanceKm, List<String> skills, List<String> history,
                     double rating) {
    }

    record RankingRequest(String trade, int offeredWage, double latitude, double longitude, String transcript,
                          List<Candidate> workers) {
    }

    record WorkerScore(String id, double score, double fitScore, double acceptProbability,
                       double reliability, String reliabilityState) {
    }

    record RankingResult(Map<String, WorkerScore> scores, List<String> requiredSkills, double fraudProbability,
                         boolean guardrailFlagged, String model) {
    }
}
