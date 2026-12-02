package com.kajcall.web;

import java.util.List;

import com.kajcall.service.CallService;
import com.kajcall.web.dto.ApiDtos.CallDto;
import com.kajcall.web.dto.ApiDtos.OverrideRequest;
import com.kajcall.web.dto.ApiDtos.SimulateCallRequest;
import com.kajcall.web.dto.ApiDtos.SimulateCallResponse;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/calls")
public class CallController {

    private final CallService service;

    public CallController(CallService service) {
        this.service = service;
    }

    @GetMapping
    public List<CallDto> list() {
        return service.recent();
    }

    @GetMapping("/{id}")
    public CallDto get(@PathVariable String id) {
        return service.get(id);
    }

    @PostMapping("/simulate")
    public SimulateCallResponse simulate(@RequestBody(required = false) SimulateCallRequest req) {
        return service.simulate(req == null ? new SimulateCallRequest(null, null, null, null, null, null, null, null, null) : req);
    }

    @PostMapping("/{id}/override")
    public SimulateCallResponse override(@PathVariable String id, @RequestBody OverrideRequest req) {
        return service.override(id, req);
    }
}
