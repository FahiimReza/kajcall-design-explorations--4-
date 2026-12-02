package com.kajcall.ml;

import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import com.kajcall.config.KajCallProperties;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.reactive.function.client.WebClient;

/**
 * Adapter from {@link MlInferencePort} to the FastAPI service on :8001.
 * Responses are read as {@code Map<String, Object>} (schema-tolerant) and
 * mapped into typed records here, so the rest of the backend stays typed.
 */
@Component
public class MlHttpClientAdapter implements MlInferencePort {

    private static final Logger log = LoggerFactory.getLogger(MlHttpClientAdapter.class);
    private static final ParameterizedTypeReference<Map<String, Object>> JSON_MAP =
            new ParameterizedTypeReference<>() {
            };

    private final WebClient client;
    private final Duration timeout;

    public MlHttpClientAdapter(WebClient mlWebClient, KajCallProperties props) {
        this.client = mlWebClient;
        this.timeout = Duration.ofMillis(props.ml().readTimeoutMs() + 200L);
    }

    private Optional<Map<String, Object>> post(String path, Object body) {
        try {
            Map<String, Object> res = client.post()
                    .uri(path)
                    .contentType(MediaType.APPLICATION_JSON)
                    .bodyValue(body)
                    .retrieve()
                    .bodyToMono(JSON_MAP)
                    .block(timeout);
            return Optional.ofNullable(res);
        } catch (Exception ex) {
            log.warn("ML call {} failed: {}", path, ex.getMessage());
            return Optional.empty();
        }
    }

    @Override
    public Optional<TradePrediction> classifyTrade(String transcript, Integer offeredWage, Double lat, Double lon) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("transcript", transcript);
        body.put("language", "auto");
        if (offeredWage != null) body.put("offered_wage", offeredWage);
        if (lat != null) body.put("latitude", lat);
        if (lon != null) body.put("longitude", lon);
        return post("/api/nlp/classify-trade", body).map(m -> new TradePrediction(
                str(m.get("label"), "general_labor"),
                str(m.get("trade"), "General Labor"),
                num(m.get("confidence"), 0.0),
                bool(m.get("implicit_match")),
                bool(m.get("guardrail_flagged")),
                strList(m.get("cues")),
                mapList(m.get("probabilities")),
                doubleMap(m.get("all_probabilities")),
                "ml:" + str(m.get("model"), "ensemble")));
    }

    @Override
    public Optional<RankingResult> rankWorkers(RankingRequest req) {
        if (req.workers().isEmpty()) return Optional.empty();
        List<Map<String, Object>> workers = new ArrayList<>();
        for (Candidate c : req.workers()) {
            Map<String, Object> w = new LinkedHashMap<>();
            w.put("id", c.id());
            w.put("trade", c.trade());
            w.put("secondary_trade", c.secondaryTrade());
            w.put("daily_wage", c.dailyWage());
            w.put("latitude", c.latitude());
            w.put("longitude", c.longitude());
            w.put("distance_km", c.distanceKm());
            w.put("skills", c.skills());
            w.put("history", c.history());
            w.put("rating", c.rating());
            workers.add(w);
        }
        Map<String, Object> job = new LinkedHashMap<>();
        job.put("trade", req.trade());
        job.put("offered_wage", req.offeredWage());
        job.put("latitude", req.latitude());
        job.put("longitude", req.longitude());
        job.put("transcript", req.transcript() == null ? "" : req.transcript());
        return post("/api/rank/workers", Map.of("job", job, "workers", workers)).map(m -> {
            Map<String, WorkerScore> scores = new LinkedHashMap<>();
            for (Map<String, Object> r : mapList(m.get("ranked"))) {
                Map<String, Object> rel = asMap(r.get("reliability"));
                String id = str(r.get("id"), "");
                scores.put(id, new WorkerScore(id, num(r.get("score"), 0), num(r.get("fit_score"), 0),
                        num(r.get("accept_probability"), 0), num(rel.get("reliability_score"), 0.65),
                        str(rel.get("state"), "unknown")));
            }
            Map<String, Object> jobOut = asMap(m.get("job"));
            return new RankingResult(scores, strList(jobOut.get("required_skills")),
                    num(jobOut.get("fraud_probability"), 0), bool(jobOut.get("guardrail_flagged")),
                    str(m.get("model"), "gbdt_dual_objective_ranker"));
        });
    }

    @Override
    public Optional<Map<String, Object>> recommendSkillGap(String trade, List<String> workerSkills, String transcript) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("trade", trade);
        body.put("worker_skills", workerSkills);
        if (transcript != null && !transcript.isBlank()) body.put("transcript", transcript);
        return post("/api/recommend/skill-gap", body);
    }

    @Override
    public Optional<Map<String, Object>> health() {
        try {
            return Optional.ofNullable(client.get().uri("/health").retrieve().bodyToMono(JSON_MAP)
                    .block(Duration.ofMillis(1500)));
        } catch (Exception ex) {
            return Optional.empty();
        }
    }

    // ---- tolerant JSON helpers ---------------------------------------------

    private static String str(Object o, String def) {
        return o == null ? def : String.valueOf(o);
    }

    private static double num(Object o, double def) {
        return o instanceof Number n ? n.doubleValue() : def;
    }

    private static boolean bool(Object o) {
        return o instanceof Boolean b && b;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> asMap(Object o) {
        return o instanceof Map<?, ?> m ? (Map<String, Object>) m : Map.of();
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> mapList(Object o) {
        if (!(o instanceof List<?> l)) return List.of();
        List<Map<String, Object>> out = new ArrayList<>();
        for (Object e : l) if (e instanceof Map<?, ?> m) out.add((Map<String, Object>) m);
        return out;
    }

    private static List<String> strList(Object o) {
        if (!(o instanceof List<?> l)) return List.of();
        return l.stream().map(String::valueOf).toList();
    }

    private static Map<String, Double> doubleMap(Object o) {
        Map<String, Double> out = new LinkedHashMap<>();
        asMap(o).forEach((k, v) -> out.put(k, num(v, 0)));
        return out;
    }
}
