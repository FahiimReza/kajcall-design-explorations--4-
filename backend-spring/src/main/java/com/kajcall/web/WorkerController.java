package com.kajcall.web;

import java.util.List;
import java.util.Map;

import com.kajcall.service.WorkerService;
import com.kajcall.web.dto.ApiDtos.AvailabilityRequest;
import com.kajcall.web.dto.ApiDtos.CreateWorkerRequest;
import com.kajcall.web.dto.ApiDtos.WorkerDto;
import com.kajcall.web.dto.DtoMapper;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/workers")
public class WorkerController {

    private final WorkerService service;

    public WorkerController(WorkerService service) {
        this.service = service;
    }

    /** GET /api/workers?area=Banani&trade=Electrician&maxWage=1500&available=true&lat=..&lng=.. */
    @GetMapping
    public List<WorkerDto> list(@RequestParam(required = false) String area,
                                @RequestParam(required = false) String trade,
                                @RequestParam(required = false) Integer maxWage,
                                @RequestParam(required = false) Boolean available,
                                @RequestParam(required = false) Double lat,
                                @RequestParam(required = false) Double lng) {
        return service.list(area, trade, maxWage, available).stream()
                .map(w -> DtoMapper.worker(w, lat, lng, null, null))
                .toList();
    }

    @GetMapping("/{id}")
    public WorkerDto get(@PathVariable String id) {
        return DtoMapper.worker(service.get(id));
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public WorkerDto create(@Valid @RequestBody CreateWorkerRequest req) {
        return DtoMapper.worker(service.create(req));
    }

    @PatchMapping("/{id}/availability")
    public WorkerDto availability(@PathVariable String id, @Valid @RequestBody AvailabilityRequest req) {
        return DtoMapper.worker(service.setAvailability(id, req.available()));
    }

    /** Upskilling suggestions from the skill_gap_recommender checkpoint. */
    @GetMapping("/{id}/skill-gap")
    public Map<String, Object> skillGap(@PathVariable String id, @RequestParam(required = false) String transcript) {
        return service.skillGap(id, transcript);
    }
}
