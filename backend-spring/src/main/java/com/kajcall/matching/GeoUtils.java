package com.kajcall.matching;

/** Great-circle distance and Dhaka-specific travel-time estimates. */
public final class GeoUtils {

    private static final double EARTH_RADIUS_KM = 6371.0088;
    /** Matches the ML training data: est_commute_min ≈ 4.29 × km (~14 km/h Dhaka traffic). */
    private static final double MINUTES_PER_KM = 4.29;

    private GeoUtils() {
    }

    /** Haversine distance in kilometres. */
    public static double haversineKm(double lat1, double lon1, double lat2, double lon2) {
        double p1 = Math.toRadians(lat1);
        double p2 = Math.toRadians(lat2);
        double dp = p2 - p1;
        double dl = Math.toRadians(lon2 - lon1);
        double a = Math.sin(dp / 2) * Math.sin(dp / 2)
                + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
        return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(a));
    }

    public static int etaMinutes(double distanceKm) {
        return (int) Math.max(5, Math.round(distanceKm * MINUTES_PER_KM + 3));
    }

    public static double round1(double v) {
        return Math.round(v * 10.0) / 10.0;
    }
}
