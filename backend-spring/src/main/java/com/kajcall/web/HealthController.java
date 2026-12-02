package com.kajcall.web;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;

import com.kajcall.ml.MlInferencePort;
import com.kajcall.repository.CallSessionRepository;
import com.kajcall.repository.SmsDispatchLogRepository;
import com.kajcall.repository.VoiceCallRoomRepository;
import com.kajcall.repository.WorkerRepository;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class HealthController {

    private final WorkerRepository workers;
    private final CallSessionRepository calls;
    private final SmsDispatchLogRepository sms;
    private final VoiceCallRoomRepository rooms;
    private final MlInferencePort ml;
    private final javax.sql.DataSource dataSource;

    public HealthController(WorkerRepository workers, CallSessionRepository calls, SmsDispatchLogRepository sms,
                            VoiceCallRoomRepository rooms, MlInferencePort ml, javax.sql.DataSource dataSource) {
        this.workers = workers;
        this.calls = calls;
        this.sms = sms;
        this.rooms = rooms;
        this.ml = ml;
        this.dataSource = dataSource;
    }

    @GetMapping("/api/health")
    public Map<String, Object> health() {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("status", "UP");
        out.put("service", "kajcall-backend");
        out.put("time", Instant.now());
        String db;
        try (var c = dataSource.getConnection()) {
            db = c.getMetaData().getDatabaseProductName() + " " + c.getMetaData().getDatabaseProductVersion();
        } catch (Exception e) {
            db = "DOWN: " + e.getMessage();
        }
        out.put("database", db);
        out.put("counts", Map.of(
                "workers", workers.count(),
                "calls", calls.count(),
                "smsLogs", sms.count(),
                "voiceRooms", rooms.count()));
        Map<String, Object> mlInfo = ml.health()
                .<Map<String, Object>>map(h -> new LinkedHashMap<>(Map.of(
                        "reachable", true,
                        "status", String.valueOf(h.get("status")),
                        "device", String.valueOf(h.get("device")),
                        "loaded", h.getOrDefault("loaded", java.util.List.of()))))
                .orElseGet(() -> new LinkedHashMap<>(Map.of("reachable", false, "status", "OFFLINE")));
        out.put("ml", mlInfo);
        return out;
    }
}
