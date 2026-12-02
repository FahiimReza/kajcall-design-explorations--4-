package com.kajcall.matching;

import com.kajcall.domain.Worker;
import org.springframework.stereotype.Component;

/**
 * Balances proximity, quality (rating + HMM reliability) and affordability.
 * When the GBDT ranker is available it carries most of the weight (60 %).
 */
@Component
public class BalancedMatchingStrategy implements MatchingStrategy {

    @Override
    public String key() {
        return "balanced";
    }

    @Override
    public double heuristicScore(Worker w, double distanceKm, MatchContext ctx) {
        double affordability = ctx.maxDailyWageBdt() <= 0 ? 0.5
                : Math.max(0.0, Math.min(1.0, 1.0 - (double) w.getDailyWage() / ctx.maxDailyWageBdt() * 0.5));
        double tradeBonus = w.getPrimaryTrade() == ctx.trade() ? 1.0 : 0.6;
        return 0.32 * proximity(distanceKm, ctx)
                + 0.22 * ratingNorm(w)
                + 0.20 * reliability(w)
                + 0.14 * affordability
                + 0.12 * tradeBonus;
    }

    @Override
    public double blend(double heuristic, double mlScore) {
        return 0.6 * mlScore + 0.4 * heuristic;
    }
}
