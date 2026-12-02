package com.kajcall.matching;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;

import com.kajcall.domain.Trade;
import com.kajcall.domain.Worker;
import org.junit.jupiter.api.Test;

class MatchingStrategyTest {

    private static Worker worker(double rating, double reliability, int wage) {
        Worker w = new Worker();
        w.setPrimaryTrade(Trade.ELECTRICAL);
        w.setRating(rating);
        w.setReliabilityScore(reliability);
        w.setDailyWage(wage);
        return w;
    }

    private static final MatchContext CTX = new MatchContext(Trade.ELECTRICAL, "Banani", 23.7937, 90.4066,
            1500, 1, "", "ASAP", List.of(), 5.0);

    @Test
    void haversineBananiToGulshanIsAboutTwoKm() {
        double d = GeoUtils.haversineKm(23.7937, 90.4066, 23.7808, 90.4167);
        assertTrue(d > 1.5 && d < 2.0, "got " + d);
    }

    @Test
    void fastestPrefersTheCloserWorker() {
        FastestMatchingStrategy s = new FastestMatchingStrategy();
        double near = s.heuristicScore(worker(4.5, 0.6, 1300), 0.5, CTX);
        double far = s.heuristicScore(worker(4.9, 0.8, 1300), 4.0, CTX);
        assertTrue(near > far);
    }

    @Test
    void balancedRewardsQualityOverSmallDistanceGap() {
        BalancedMatchingStrategy s = new BalancedMatchingStrategy();
        double good = s.heuristicScore(worker(4.9, 0.85, 1300), 1.6, CTX);
        double weak = s.heuristicScore(worker(3.8, 0.45, 1300), 1.2, CTX);
        assertTrue(good > weak);
    }

    @Test
    void tradeParserAcceptsUiAndMlNames() {
        assertEquals(Trade.ELECTRICAL, Trade.from("Electrician"));
        assertEquals(Trade.GENERAL_LABOR, Trade.from("General Labor"));
        assertEquals(Trade.CARPENTRY, Trade.from("carpentry"));
        assertEquals(Trade.MASONRY, Trade.from("Mason"));
    }

    @Test
    void areaResolverMapsZonesToDetailedLabels() {
        assertEquals("Mirpur 10", DhakaAreas.resolve("Mirpur").label());
        assertEquals("Uttara", DhakaAreas.resolve("Uttara Sector 7").zone());
    }
}
