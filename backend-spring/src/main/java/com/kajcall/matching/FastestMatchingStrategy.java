package com.kajcall.matching;

import com.kajcall.domain.Worker;
import org.springframework.stereotype.Component;

/**
 * Minimises time-to-arrival for urgent (ASAP) calls: proximity dominates and the
 * ML ranker only nudges the order (30 %).
 */
@Component
public class FastestMatchingStrategy implements MatchingStrategy {

    @Override
    public String key() {
        return "fastest";
    }

    @Override
    public double heuristicScore(Worker w, double distanceKm, MatchContext ctx) {
        return 0.75 * proximity(distanceKm, ctx)
                + 0.15 * reliability(w)
                + 0.10 * ratingNorm(w);
    }

    @Override
    public double blend(double heuristic, double mlScore) {
        return 0.3 * mlScore + 0.7 * heuristic;
    }
}
