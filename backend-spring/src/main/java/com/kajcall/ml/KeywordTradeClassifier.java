package com.kajcall.ml;

import java.util.ArrayList;
import java.util.EnumMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

import com.kajcall.domain.Trade;
import com.kajcall.ml.MlInferencePort.TradePrediction;
import org.springframework.stereotype.Component;

/**
 * Deterministic Bangla/Banglish keyword classifier used only when the FastAPI
 * ML service is unreachable (keeps the hotline working during ML outages).
 */
@Component
public class KeywordTradeClassifier {

    private static final Map<Trade, List<String>> EXPLICIT = new EnumMap<>(Trade.class);
    private static final Map<Trade, List<String>> IMPLICIT = new EnumMap<>(Trade.class);
    private static final List<String> SCAM = List.of("advance", "agrim", "অগ্রিম", "registration fee", "otp",
            "bkash first", "deposit", "jamanat", "জামানত", "lottery", "visa");

    static {
        EXPLICIT.put(Trade.ELECTRICAL, List.of("electrician", "ইলেকট্রিশিয়ান", "ইলেকট্রিক"));
        IMPLICIT.put(Trade.ELECTRICAL, List.of("switch", "spark", "current", "wire", "wiring", "breaker", "fuse",
                "ips", "fan", "light", "short circuit", "socket", "meter", "সুইচ", "কারেন্ট", "তার", "ফ্যান", "লাইট"));
        EXPLICIT.put(Trade.PLUMBING, List.of("plumber", "প্লাম্বার", "plumbing"));
        IMPLICIT.put(Trade.PLUMBING, List.of("pipe", "leak", "tap", "sink", "basin", "commode", "toilet", "tank",
                "drain", "pani", "পাইপ", "লিক", "কল", "বেসিন", "ট্যাংক", "পানি", "কমোড"));
        EXPLICIT.put(Trade.PAINTING, List.of("painter", "পেইন্টার", "rong mistri"));
        IMPLICIT.put(Trade.PAINTING, List.of("paint", "rong", "deyal", "wall", "putty", "primer", "distemper",
                "রং", "দেয়াল", "পুটিং"));
        EXPLICIT.put(Trade.MASONRY, List.of("mason", "রাজমিস্ত্রি", "rajmistri"));
        IMPLICIT.put(Trade.MASONRY, List.of("cement", "brick", "tiles", "plaster", "concrete", "roof", "crack",
                "সিমেন্ট", "ইট", "টাইলস", "প্লাস্টার", "ছাদ"));
        EXPLICIT.put(Trade.CARPENTRY, List.of("carpenter", "kathmistri", "কাঠমিস্ত্রি"));
        IMPLICIT.put(Trade.CARPENTRY, List.of("door", "dorja", "almari", "wardrobe", "furniture repair", "table",
                "chair", "khat", "drawer", "দরজা", "আলমারি", "খাট", "কাঠ"));
        EXPLICIT.put(Trade.GENERAL_LABOR, List.of("labor", "helper", "লেবার", "হেল্পার", "kuli"));
        IMPLICIT.put(Trade.GENERAL_LABOR, List.of("shift", "shifting", "loading", "box", "carry", "clean",
                "মাল", "বাসা বদল", "লোডিং"));
    }

    public TradePrediction classify(String transcript) {
        String text = transcript == null ? "" : transcript.toLowerCase(Locale.ROOT);
        Map<Trade, Double> score = new EnumMap<>(Trade.class);
        Map<Trade, Boolean> explicitHit = new EnumMap<>(Trade.class);
        List<String> cues = new ArrayList<>();
        for (Trade t : Trade.values()) {
            double s = 1.0;
            for (String k : EXPLICIT.get(t)) if (text.contains(k)) { s += 6; explicitHit.put(t, true); cues.add(k); }
            for (String k : IMPLICIT.get(t)) if (text.contains(k)) { s += 3; cues.add(k); }
            score.put(t, s);
        }
        double total = score.values().stream().mapToDouble(Double::doubleValue).sum();
        Trade best = score.entrySet().stream().max(Map.Entry.comparingByValue()).orElseThrow().getKey();
        Map<String, Double> all = new LinkedHashMap<>();
        List<Map<String, Object>> probs = new ArrayList<>();
        score.entrySet().stream()
                .sorted(Map.Entry.<Trade, Double>comparingByValue().reversed())
                .forEach(e -> {
                    double p = e.getValue() / total;
                    all.put(e.getKey().key(), p);
                    if (probs.size() < 4) {
                        probs.add(Map.of("trade", e.getKey().display(), "label", e.getKey().key(),
                                "score", Math.round(p * 1000) / 10.0));
                    }
                });
        boolean scam = SCAM.stream().anyMatch(text::contains);
        return new TradePrediction(best.key(), best.display(), all.get(best.key()),
                !explicitHit.getOrDefault(best, false), scam, cues.stream().distinct().limit(4).toList(),
                probs, all, "fallback:keywords");
    }
}
