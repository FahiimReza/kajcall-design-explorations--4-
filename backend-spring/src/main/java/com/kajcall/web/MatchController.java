package com.kajcall.web;

import java.util.Map;

import com.kajcall.matching.MatchingStrategyRegistry;
import com.kajcall.service.CallService;
import com.kajcall.web.dto.ApiDtos.DispatchRequest;
import com.kajcall.web.dto.ApiDtos.DispatchResponse;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/**
 * Job matching + dispatch. {@code /api/matching/dispatch} is the path the existing
 * frontend client calls; {@code /api/match} is the canonical alias.
 */
@RestController
public class MatchController {

    private final CallService calls;
    private final MatchingStrategyRegistry strategies;

    public MatchController(CallService calls, MatchingStrategyRegistry strategies) {
        this.calls = calls;
        this.strategies = strategies;
    }

    @PostMapping({"/api/match", "/api/matching/dispatch", "/api/jobs/dispatch"})
    public DispatchResponse dispatch(@RequestBody DispatchRequest req) {
        return calls.dispatch(req);
    }

    @GetMapping("/api/match/strategies")
    public Map<String, Object> strategies() {
        return Map.of("strategies", strategies.keys(), "default", "balanced");
    }
}
