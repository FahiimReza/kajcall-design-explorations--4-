package com.kajcall.service;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import com.kajcall.domain.Worker;
import com.kajcall.matching.GeoUtils;
import com.kajcall.matching.MatchContext;
import com.kajcall.matching.MatchingStrategy;
import com.kajcall.matching.MatchingStrategyRegistry;
import com.kajcall.matching.ScoredCandidate;
import com.kajcall.ml.MlInferencePort;
import com.kajcall.ml.MlInferencePort.Candidate;
import com.kajcall.ml.MlInferencePort.RankingRequest;
import com.kajcall.ml.MlInferencePort.RankingResult;
import com.kajcall.ml.MlInferencePort.WorkerScore;
import com.kajcall.repository.WorkerRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Spatial (Haversine, 5 km) candidate generation + strategy scoring + optional
 * GBDT/HMM re-ranking from the ML service.
 */
@Service
public class MatchingService {

    /** Outcome of one matching run. */
    public record MatchOutcome(List<ScoredCandidate> ranked, String rankingSource, List<String> relaxations,
                               List<String> requiredSkills, Double fraudProbability, boolean guardrailFlagged,
                               MatchContext effectiveContext, int poolTotal, int tradeCount, int radiusCount) {
    }

    private final WorkerRepository workers;
    private final MatchingStrategyRegistry strategies;
    private final MlInferencePort ml;

    public MatchingService(WorkerRepository workers, MatchingStrategyRegistry strategies, MlInferencePort ml) {
        this.workers = workers;
        this.strategies = strategies;
        this.ml = ml;
    }

    @Transactional
    public MatchOutcome match(MatchContext ctx, String strategyKey, double expandedRadiusKm) {
        MatchingStrategy strategy = strategies.get(strategyKey);
        List<String> relaxations = new ArrayList<>();
        List<Worker> available = workers.findAvailable();

        // Operator explicitly picked workers → respect that, skip filters.
        if (ctx.preferredWorkerCodes() != null && !ctx.preferredWorkerCodes().isEmpty()) {
            List<Worker> picked = available.stream()
                    .filter(w -> ctx.preferredWorkerCodes().contains(w.getWorkerCode()))
                    .toList();
            if (!picked.isEmpty()) {
                relaxations.add("operator-selected workers");
                return rank(picked, ctx, strategy, relaxations, true, available.size(), picked.size());
            }
        }

        MatchContext effective = ctx;
        List<Worker> pool = filter(available, effective);
        if (pool.isEmpty()) {
            effective = effective.withMaxWage((int) Math.round(ctx.maxDailyWageBdt() * 1.15));
            pool = filter(available, effective);
            if (!pool.isEmpty()) relaxations.add("wage ceiling +15%");
        }
        if (pool.isEmpty()) {
            effective = effective.withRadius(expandedRadiusKm);
            pool = filter(available, effective);
            if (!pool.isEmpty()) relaxations.add("radius expanded to " + expandedRadiusKm + " km");
        }
        int tradeCount = (int) available.stream().filter(w -> w.canDo(ctx.trade())).count();
        return rank(pool, effective, strategy, relaxations, false, available.size(), tradeCount);
    }

    private List<Worker> filter(List<Worker> available, MatchContext ctx) {
        return available.stream()
                .filter(w -> w.canDo(ctx.trade()))
                .filter(w -> ctx.maxDailyWageBdt() <= 0 || w.getDailyWage() <= ctx.maxDailyWageBdt())
                .filter(w -> distance(w, ctx) <= ctx.radiusKm())
                .toList();
    }

    private static double distance(Worker w, MatchContext ctx) {
        return GeoUtils.haversineKm(ctx.latitude(), ctx.longitude(), w.getLatitude(), w.getLongitude());
    }

    private MatchOutcome rank(List<Worker> pool, MatchContext ctx, MatchingStrategy strategy,
                              List<String> relaxations, boolean keepAll, int poolTotal, int tradeCount) {
        Optional<RankingResult> mlRank = pool.isEmpty() ? Optional.empty() : ml.rankWorkers(new RankingRequest(
                ctx.trade().key(),
                ctx.maxDailyWageBdt() > 0 ? ctx.maxDailyWageBdt() : 1350,
                ctx.latitude(),
                ctx.longitude(),
                ctx.transcript(),
                pool.stream().map(w -> new Candidate(
                        w.getWorkerCode(),
                        w.getPrimaryTrade().key(),
                        w.getSecondaryTrade() == null ? null : w.getSecondaryTrade().key(),
                        w.getDailyWage(),
                        w.getLatitude(),
                        w.getLongitude(),
                        distance(w, ctx),
                        w.skillList(),
                        w.historyList(),
                        w.getRating() == null ? 4.5 : w.getRating())).toList()));

        Map<String, WorkerScore> mlScores = mlRank.map(RankingResult::scores).orElse(Map.of());
        List<ScoredCandidate> scored = new ArrayList<>();
        for (Worker w : pool) {
            double d = distance(w, ctx);
            double h = strategy.heuristicScore(w, d, ctx);
            WorkerScore s = mlScores.get(w.getWorkerCode());
            if (s != null) {
                w.setReliabilityScore(s.reliability()); // persist HMM reliability from the ML service
            }
            Double mlScore = s == null ? null : s.score();
            double fin = mlScore == null ? h : strategy.blend(h, mlScore);
            scored.add(new ScoredCandidate(w, d, GeoUtils.etaMinutes(d), h, mlScore, fin));
        }
        if (!mlScores.isEmpty()) workers.saveAll(pool);

        scored.sort(Comparator.comparingDouble(ScoredCandidate::finalScore).reversed());
        int limit = keepAll ? scored.size() : Math.max(3, ctx.qty());
        List<ScoredCandidate> top = scored.subList(0, Math.min(limit, scored.size()));
        String source = mlRank.isPresent() ? "ml:" + mlRank.get().model() + "+" + strategy.key()
                : "heuristic:" + strategy.key();
        return new MatchOutcome(new ArrayList<>(top), source, relaxations,
                mlRank.map(RankingResult::requiredSkills).orElse(List.of()),
                mlRank.map(RankingResult::fraudProbability).orElse(null),
                mlRank.map(RankingResult::guardrailFlagged).orElse(false),
                ctx, poolTotal, tradeCount, pool.size());
    }
}
