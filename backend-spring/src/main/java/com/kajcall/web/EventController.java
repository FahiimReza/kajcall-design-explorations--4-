package com.kajcall.web;

import java.util.List;

import com.kajcall.service.CallService;
import com.kajcall.service.EventService;
import com.kajcall.web.dto.ApiDtos.EventDto;
import com.kajcall.web.dto.ApiDtos.StatsDto;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Live-ops feed for the Admin Monitor: event stream + KPI counters. */
@RestController
public class EventController {

    private final EventService events;
    private final CallService calls;

    public EventController(EventService events, CallService calls) {
        this.events = events;
        this.calls = calls;
    }

    @GetMapping("/api/events")
    public List<EventDto> events(@RequestParam(defaultValue = "30") int limit) {
        return events.recent(limit).stream()
                .map(e -> new EventDto(e.getId(), e.getCallCode(), e.getType(), e.getSource(), e.getMessage(),
                        Boolean.TRUE.equals(e.getWarn()), e.getCreatedAt()))
                .toList();
    }

    @GetMapping("/api/stats")
    public StatsDto stats() {
        return calls.stats();
    }
}
