package com.kajcall.matching;

import java.util.List;

import com.kajcall.domain.Trade;

/** Immutable description of a job to be matched. */
public record MatchContext(
        Trade trade,
        String area,
        double latitude,
        double longitude,
        int maxDailyWageBdt,
        int qty,
        String transcript,
        String urgency,
        List<String> preferredWorkerCodes,
        double radiusKm) {

    public MatchContext withRadius(double km) {
        return new MatchContext(trade, area, latitude, longitude, maxDailyWageBdt, qty, transcript, urgency,
                preferredWorkerCodes, km);
    }

    public MatchContext withMaxWage(int wage) {
        return new MatchContext(trade, area, latitude, longitude, wage, qty, transcript, urgency,
                preferredWorkerCodes, radiusKm);
    }
}
