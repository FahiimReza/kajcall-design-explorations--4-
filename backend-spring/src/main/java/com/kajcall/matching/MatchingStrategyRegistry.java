package com.kajcall.matching;

import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;

import org.springframework.stereotype.Component;

/** Looks up a {@link MatchingStrategy} bean by key; new strategies register automatically. */
@Component
public class MatchingStrategyRegistry {

    private final Map<String, MatchingStrategy> strategies;
    private final MatchingStrategy fallback;

    public MatchingStrategyRegistry(List<MatchingStrategy> all, BalancedMatchingStrategy balanced) {
        this.strategies = all.stream().collect(Collectors.toMap(MatchingStrategy::key, Function.identity()));
        this.fallback = balanced;
    }

    public MatchingStrategy get(String key) {
        if (key == null) return fallback;
        return strategies.getOrDefault(key.toLowerCase(Locale.ROOT), fallback);
    }

    public List<String> keys() {
        return strategies.keySet().stream().sorted().toList();
    }
}
