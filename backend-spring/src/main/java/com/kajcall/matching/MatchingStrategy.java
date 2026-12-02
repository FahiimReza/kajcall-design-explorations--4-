package com.kajcall.matching;

import com.kajcall.domain.Worker;

/**
 * Strategy pattern: how a candidate worker is scored for a job.
 * <p>
 * {@link #heuristicScore} works with no ML at all; {@link #blend} combines it with
 * the GBDT dual-objective ranker score when the ML service is available.
 */
public interface MatchingStrategy {

    /** Strategy key as sent by the UI ("balanced", "fastest"). */
    String key();

    double heuristicScore(Worker worker, double distanceKm, MatchContext ctx);

    /** Combine heuristic and ML scores (both 0..1). */
    double blend(double heuristic, double mlScore);

    /** Normalised closeness inside the search radius: 1 at the job, 0 at the edge. */
    default double proximity(double distanceKm, MatchContext ctx) {
        return Math.max(0.0, 1.0 - distanceKm / Math.max(ctx.radiusKm(), 0.1));
    }

    default double reliability(Worker w) {
        return w.getReliabilityScore() == null ? 0.65 : w.getReliabilityScore();
    }

    default double ratingNorm(Worker w) {
        return w.getRating() == null ? 0.8 : Math.min(1.0, w.getRating() / 5.0);
    }
}
