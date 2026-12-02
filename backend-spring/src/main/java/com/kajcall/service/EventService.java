package com.kajcall.service;

import java.util.List;

import com.kajcall.domain.CallEvent;
import com.kajcall.repository.CallEventRepository;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Append-only operational event log that feeds the Admin "Event Stream". */
@Service
public class EventService {

    private final CallEventRepository events;

    public EventService(CallEventRepository events) {
        this.events = events;
    }

    @Transactional
    public CallEvent record(String callCode, String type, String source, String message, boolean warn) {
        CallEvent e = new CallEvent();
        e.setCallCode(callCode);
        e.setType(type);
        e.setSource(source);
        e.setMessage(message.length() > 400 ? message.substring(0, 397) + "…" : message);
        e.setWarn(warn);
        return events.save(e);
    }

    @Transactional(readOnly = true)
    public List<CallEvent> recent(int limit) {
        return events.findAllByOrderByCreatedAtDescIdDesc(PageRequest.of(0, Math.max(1, Math.min(limit, 200))));
    }
}
