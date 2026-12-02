package com.kajcall.matching;

import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;

/**
 * Dhaka area directory: label → centroid, Bangla name and the UI "zone" used for
 * filtering (the frontend filters on Banani / Mirpur / Uttara, not "Mirpur 10").
 */
public final class DhakaAreas {

    public record Area(String label, String zone, String bangla, double lat, double lon) {
    }

    private static final Map<String, Area> AREAS = new LinkedHashMap<>();

    static {
        add("Banani", "Banani", "বনানী", 23.7937, 90.4066);
        add("Dhanmondi", "Dhanmondi", "ধানমন্ডি", 23.7465, 90.3760);
        add("Gulshan", "Gulshan", "গুলশান", 23.7808, 90.4167);
        add("Mirpur 10", "Mirpur", "মিরপুর ১০", 23.8069, 90.3687);
        add("Uttara Sector 7", "Uttara", "উত্তরা সেক্টর ৭", 23.8701, 90.3990);
        add("Motijheel", "Motijheel", "মতিঝিল", 23.7330, 90.4172);
        add("Badda", "Badda", "বাড্ডা", 23.7806, 90.4265);
        add("Mohammadpur", "Mohammadpur", "মোহাম্মদপুর", 23.7662, 90.3589);
        add("Bashundhara", "Bashundhara", "বসুন্ধরা", 23.8193, 90.4526);
    }

    private DhakaAreas() {
    }

    private static void add(String label, String zone, String bn, double lat, double lon) {
        AREAS.put(label.toLowerCase(Locale.ROOT), new Area(label, zone, bn, lat, lon));
    }

    /** Resolve "Mirpur", "mirpur 10", "Uttara" ... to a known area (defaults to Banani). */
    public static Area resolve(String raw) {
        if (raw == null || raw.isBlank()) return AREAS.get("banani");
        String key = raw.trim().toLowerCase(Locale.ROOT);
        Area exact = AREAS.get(key);
        if (exact != null) return exact;
        return AREAS.values().stream()
                .filter(a -> a.zone().equalsIgnoreCase(raw.trim()) || key.startsWith(a.zone().toLowerCase(Locale.ROOT))
                        || a.label().toLowerCase(Locale.ROOT).startsWith(key))
                .findFirst()
                .orElse(AREAS.get("banani"));
    }

    public static Map<String, Area> all() {
        return AREAS;
    }

    /**
     * Project a worker onto the Admin "Dhaka radar", which is centred on the client pin
     * (50 %, 53 %) with the dashed ring ≈ 5 km. Returns {x%, y%} clamped to the canvas.
     */
    public static double[] radar(double callLat, double callLon, double lat, double lon) {
        double eastKm = (lon - callLon) * 111.32 * Math.cos(Math.toRadians(callLat));
        double northKm = (lat - callLat) * 110.57;
        double x = 50 + eastKm / 5.0 * 24;
        double y = 53 - northKm / 5.0 * 30;
        return new double[]{GeoUtils.round1(Math.max(6, Math.min(94, x))), GeoUtils.round1(Math.max(6, Math.min(94, y)))};
    }

    /** Project lat/lon to the 0-100 % canvas the dispatch map uses. */
    public static double mapX(double lon) {
        return GeoUtils.round1(Math.max(6, Math.min(94, (lon - 90.34) / 0.13 * 80 + 10)));
    }

    public static double mapY(double lat) {
        return GeoUtils.round1(Math.max(6, Math.min(94, (23.89 - lat) / 0.17 * 80 + 10)));
    }
}
