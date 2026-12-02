package com.kajcall.config;

import java.util.List;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Typed configuration bound from {@code kajcall.*} in application.properties.
 */
@ConfigurationProperties(prefix = "kajcall")
public record KajCallProperties(Ml ml, Matching matching, Cors cors) {

    public KajCallProperties {
        if (ml == null) ml = new Ml(null, 0, 0);
        if (matching == null) matching = new Matching(0, 0);
        if (cors == null) cors = new Cors(null);
    }

    /** FastAPI ML service connection settings. */
    public record Ml(String baseUrl, int connectTimeoutMs, int readTimeoutMs) {
        public Ml {
            if (baseUrl == null || baseUrl.isBlank()) baseUrl = "http://localhost:8001";
            if (connectTimeoutMs <= 0) connectTimeoutMs = 800;
            if (readTimeoutMs <= 0) readTimeoutMs = 2500;
        }
    }

    /** Spatial matching radius and fallback radius in kilometres. */
    public record Matching(double radiusKm, double expandedRadiusKm) {
        public Matching {
            if (radiusKm <= 0) radiusKm = 5.0;
            if (expandedRadiusKm <= 0) expandedRadiusKm = 8.0;
        }
    }

    /** Origins allowed by the global CORS policy. */
    public record Cors(List<String> allowedOrigins) {
        public Cors {
            if (allowedOrigins == null || allowedOrigins.isEmpty()) {
                allowedOrigins = List.of("http://localhost:5173", "http://127.0.0.1:5173");
            }
        }
    }
}
